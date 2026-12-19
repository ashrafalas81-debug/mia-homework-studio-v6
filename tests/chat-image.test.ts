import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../server/app';
import type { BudgetDatabase, Env } from '../server/ai';

const SAMPLE_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

function createMigratedDb() {
  const db = new DatabaseSync(':memory:');
  const files = readdirSync('drizzle')
    .filter(f => /^000[01]_.*\.sql$/.test(f))
    .sort();
  expect(files.some(f => f.startsWith('0000_'))).toBe(true);
  expect(files.some(f => f.startsWith('0001_'))).toBe(true);
  for (const file of files) {
    db.exec(readFileSync(`drizzle/${file}`, 'utf8'));
  }
  const binding = {
    prepare(sql: string) {
      return {
        bind(...args: SQLInputValue[]) {
          return {
            async first() {
              return db.prepare(sql).get(...args) || null;
            },
            async all() {
              return { results: db.prepare(sql).all(...args) };
            },
            async run() {
              return db.prepare(sql).run(...args);
            },
          };
        },
      };
    },
  } as unknown as BudgetDatabase;
  return { db, binding };
}

function makeEnv(DB: BudgetDatabase | undefined, overrides: Partial<Env> = {}): Env {
  return {
    ...(DB ? { DB } : {}),
    SITES_AUTH_ENABLED: 'true',
    VISION_MODEL: 'z-ai/glm-5.3-flash',
    OPENROUTER_MODEL: 'z-ai/glm-5.3-flash',
    GROQ_API_KEY: 'test-groq-key',
    OPENROUTER_API_KEY: 'test-openrouter-key',
    OPENROUTER_ENABLED: 'true',
    OWNER_PAID_ENABLED: 'true',
    PAID_GLOBAL_CAP_USD: '0.05',
    ...overrides,
  };
}

function makeSitesAuthHeaders(userId = 'student-1') {
  return {
    'content-type': 'application/json',
    'oai-authenticated-user-id': userId,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('POST /api/v6/chat with attached image', () => {
  it('sends the user question and JPEG data URL in one provider request and reserves paid budget', async () => {
    const { db, binding } = createMigratedDb();
    const completionBodies: any[] = [];

    const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/models/') || url.includes('/endpoints')) {
        return new Response(
          JSON.stringify({
            data: {
              id: 'z-ai/glm-5.3-flash',
              architecture: { input_modalities: ['image'] },
              endpoints: [
                {
                  status: 0,
                  supported_parameters: ['structured_outputs', 'response_format', 'max_tokens', 'temperature'],
                  pricing: { prompt: '0.0000001', completion: '0.0000002' },
                },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      const body = JSON.parse(String(init?.body || '{}'));
      completionBodies.push(body);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reply: '- النقطة الأولى من الصفحة\n- النقطة الثانية من الصفحة',
                  offer: 'none',
                  title: '',
                  pages: 0,
                  slides: 0,
                  language: 'Arabic',
                  references: 0,
                  followUps: ['اشرح النقطة الأولى'],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 45 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    vi.stubGlobal('fetch', fakeFetch);

    const res = await app.request(
      '/api/v6/chat',
      {
        method: 'POST',
        headers: makeSitesAuthHeaders('student-42'),
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'لخصلي الصفحة دي في نقاط' }],
          image: SAMPLE_JPEG,
        }),
      },
      makeEnv(binding),
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as { reply: string };
    expect(json.reply).toContain('النقطة الأولى');

    // Exactly one provider completion call with both the user's Arabic question and the JPEG data URL.
    expect(completionBodies).toHaveLength(1);
    const serialized = JSON.stringify(completionBodies[0]);
    expect(serialized).toContain('لخصلي الصفحة دي في نقاط');
    expect(serialized).toContain(SAMPLE_JPEG);

    // Paid ledger reservation occurred before external completion.
    const budgetRow = db.prepare('SELECT reserved_microusd FROM mia_ai_budget').get() as
      | { reserved_microusd: number }
      | undefined;
    expect((budgetRow?.reserved_microusd ?? 0) > 0).toBe(true);
  });

  it('rejects oversized or invalid image payloads without calling the provider', async () => {
    const { binding } = createMigratedDb();
    const fakeFetch = vi.fn();
    vi.stubGlobal('fetch', fakeFetch);

    const res = await app.request(
      '/api/v6/chat',
      {
        method: 'POST',
        headers: makeSitesAuthHeaders('student-42'),
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'لخصلي الصفحة دي في نقاط' }],
          image: 'data:text/plain;base64,SGVsbG8=',
        }),
      },
      makeEnv(binding),
    );

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it('returns a friendly Arabic error when paid vision is unavailable without silently falling back', async () => {
    const { binding } = createMigratedDb();
    const fakeFetch = vi.fn();
    vi.stubGlobal('fetch', fakeFetch);

    const res = await app.request(
      '/api/v6/chat',
      {
        method: 'POST',
        headers: makeSitesAuthHeaders('student-42'),
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'لخصلي الصفحة دي في نقاط' }],
          image: SAMPLE_JPEG,
        }),
      },
      makeEnv(binding, { OPENROUTER_ENABLED: 'false', OWNER_PAID_ENABLED: 'false' }),
    );

    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe('VISION_UNAVAILABLE');
    expect(body.message).toContain('قراءة الصور غير متاحة');
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it('fails closed with no completion when DB is absent and PAID_LEDGER_OPTIONAL is off', async () => {
    const fakeFetch = vi.fn();
    vi.stubGlobal('fetch', fakeFetch);

    const res = await app.request(
      '/api/v6/chat',
      {
        method: 'POST',
        headers: makeSitesAuthHeaders(),
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'اشرحلي المسألة دي' }],
          image: SAMPLE_JPEG,
        }),
      },
      makeEnv(undefined, { PAID_LEDGER_OPTIONAL: 'false' }),
    );

    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe('PAID_DISABLED');
    expect(body.message).toContain('قراءة الصور غير متاحة');
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it('allows exactly one mocked paid image-chat completion in local mode when PAID_LEDGER_OPTIONAL=true and no DB is configured', async () => {
    const completionBodies: any[] = [];
    const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/models/') || url.includes('/endpoints')) {
        return new Response(
          JSON.stringify({
            data: {
              id: 'z-ai/glm-5.3-flash',
              architecture: { input_modalities: ['image'] },
              endpoints: [
                {
                  status: 0,
                  supported_parameters: ['structured_outputs', 'response_format', 'max_tokens', 'temperature'],
                  pricing: { prompt: '0.0000001', completion: '0.0000002' },
                },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      completionBodies.push(JSON.parse(String(init?.body || '{}')));
      return new Response(
        JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                reply: 'الإجابة هي 42.',
                offer: 'none',
                title: '',
                pages: 0,
                slides: 0,
                language: 'Arabic',
                references: 0,
                followUps: [],
              }),
            },
          }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fakeFetch);

    const res = await app.request(
      '/api/v6/chat',
      {
        method: 'POST',
        headers: makeSitesAuthHeaders(),
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'حل المسألة في الصورة' }],
          image: SAMPLE_JPEG,
        }),
      },
      makeEnv(undefined, { PAID_LEDGER_OPTIONAL: 'true', PAID_MAX_OPERATION_USD: '0.25' }),
    );

    expect(res.status).toBe(200);
    expect(completionBodies).toHaveLength(1);
    const serialized = JSON.stringify(completionBodies[0]);
    expect(serialized).toContain(SAMPLE_JPEG);
    expect(serialized).toContain('حل المسألة في الصورة');
  });

  it('never bypasses a configured durable ledger on budget exhaustion even when PAID_LEDGER_OPTIONAL=true', async () => {
    const { binding } = createMigratedDb();
    const completionBodies: any[] = [];
    const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/models/') || url.includes('/endpoints')) {
        return new Response(
          JSON.stringify({
            data: {
              id: 'z-ai/glm-5.3-flash',
              architecture: { input_modalities: ['image'] },
              endpoints: [
                {
                  status: 0,
                  supported_parameters: ['structured_outputs', 'response_format', 'max_tokens', 'temperature'],
                  pricing: { prompt: '0.0000001', completion: '0.0000002' },
                },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      completionBodies.push(JSON.parse(String(init?.body || '{}')));
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fakeFetch);

    const res = await app.request(
      '/api/v6/chat',
      {
        method: 'POST',
        headers: makeSitesAuthHeaders(),
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'اشرحلي الرسمة دي' }],
          image: SAMPLE_JPEG,
        }),
      },
      makeEnv(binding, { PAID_LEDGER_OPTIONAL: 'true', PAID_GLOBAL_CAP_USD: '0.000001' }),
    );

    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe('BUDGET_EXHAUSTED');
    expect(body.message).toContain('رصيد');
    expect(completionBodies).toHaveLength(0);
  });
});
