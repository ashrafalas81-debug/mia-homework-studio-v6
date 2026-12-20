import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { Provider, modelChain, route, type BudgetDatabase, type Env } from '../server/ai';

const SimpleSchema = z.object({ answer: z.string() });
const DASHSCOPE_BASE = 'https://ws-123.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1';

function makeBudgetDb() {
  const boundCalls: unknown[][] = [];
  const db: BudgetDatabase = {
    prepare() {
      return {
        bind(...values: unknown[]) {
          boundCalls.push(values);
          return {
            async first<T = Record<string, unknown>>() {
              return { ok: 1, allowed: 1, reserved: 1 } as unknown as T;
            },
          };
        },
      };
    },
  };
  return { db, boundCalls };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('OpenAI-compatible provider (DashScope)', () => {
  it('posts to AI_BASE_URL/chat/completions with Bearer AI_API_KEY, downgrades json_schema to json_object, omits OpenRouter fields, and never hits OpenRouter endpoints', async () => {
    const { db, boundCalls } = makeBudgetDb();
    const env: Env = {
      AI_BASE_URL: `${DASHSCOPE_BASE}/`,
      AI_API_KEY: 'sk-dashscope-test',
      AI_MODEL_WRITER: 'qwen4-max',
      AI_MODEL_FAST: 'qwen3.8-flash',
      DB: db,
      PAID_GLOBAL_CAP_USD: '1',
      PAID_MAX_OPERATION_USD: '0.25',
    };

    const stubFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe(`${DASHSCOPE_BASE}/chat/completions`);
      expect(url).not.toContain('openrouter.ai');
      expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer sk-dashscope-test');

      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe('qwen4-max');
      expect(body.max_tokens).toBe(512);
      expect(body.max_completion_tokens).toBeUndefined();
      expect(body.provider).toBeUndefined();
      expect(body.reasoning).toBeUndefined();
      expect(body.reasoning_effort).toBeUndefined();
      expect(body.response_format).toEqual({ type: 'json_object' });

      return jsonResponse({
        choices: [{ message: { content: JSON.stringify({ answer: 'ok' }) }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    });

    const p = new Provider('openrouter', env, stubFetch as unknown as typeof fetch);
    await expect(p.getCapabilities()).resolves.toEqual({
      structured: false,
      vision: true,
      pricing: null,
    });
    expect(stubFetch).not.toHaveBeenCalled();

    const res = await route(
      env,
      SimpleSchema,
      'You are helpful.',
      'Say ok.',
      512,
      true,
      'user-1',
      undefined,
      stubFetch as unknown as typeof fetch,
      true
    );

    expect(res.data).toEqual({ answer: 'ok' });
    expect(boundCalls.length).toBeGreaterThan(0);
    expect(stubFetch).toHaveBeenCalledTimes(1);
  });

  it('selects AI_VISION_MODEL and sends image_url content array when imageData is present', async () => {
    const { db } = makeBudgetDb();
    const env: Env = {
      AI_BASE_URL: DASHSCOPE_BASE,
      AI_API_KEY: 'sk-dashscope-vision',
      AI_MODEL_FAST: 'qwen3.8-flash',
      AI_VISION_MODEL: 'qwen3.8-vl-plus',
      DB: db,
      PAID_GLOBAL_CAP_USD: '1',
      PAID_MAX_OPERATION_USD: '0.25',
    };
    const imageData = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

    expect(modelChain(env, 'writer', true)).toEqual(['qwen3.8-vl-plus', 'qwen3.8-flash']);
    expect(modelChain({ AI_BASE_URL: DASHSCOPE_BASE }, 'fast', false)).toEqual(['qwen3.8-flash']);

    const stubFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${DASHSCOPE_BASE}/chat/completions`);
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe('qwen3.8-vl-plus');
      expect(body.messages[1].content).toEqual([
        { type: 'text', text: expect.stringContaining('Read this page') },
        { type: 'image_url', image_url: { url: imageData } },
      ]);
      expect(body.response_format).toEqual({ type: 'json_object' });

      return jsonResponse({
        choices: [{ message: { content: JSON.stringify({ answer: 'Arabic text' }) }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 3000, completion_tokens: 20 },
      });
    });

    const res = await route(
      env,
      SimpleSchema,
      'Extract text.',
      'Read this page',
      512,
      true,
      'user-1',
      undefined,
      stubFetch as unknown as typeof fetch,
      true,
      imageData
    );

    expect(res.data).toEqual({ answer: 'Arabic text' });
    expect(stubFetch).toHaveBeenCalledTimes(1);
  });

  it('keeps OpenRouter URL, provider block, and endpoints price check unchanged when AI_BASE_URL is unset', async () => {
    const { db } = makeBudgetDb();
    const env: Env = {
      OPENROUTER_ENABLED: 'true',
      OPENROUTER_API_KEY: 'sk-or-test',
      OPENROUTER_MODEL: 'deepseek/deepseek-v4.1-flash',
      DB: db,
      PAID_GLOBAL_CAP_USD: '1',
      PAID_MAX_OPERATION_USD: '0.25',
    };

    const calls: string[] = [];
    const stubFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);

      if (url.includes('/api/v1/models/')) {
        return jsonResponse({
          data: {
            id: 'deepseek/deepseek-v4.1-flash',
            endpoints: [
              {
                status: 0,
                supported_parameters: ['response_format', 'max_tokens', 'temperature', 'structured_outputs'],
                pricing: { prompt: '0.000001', completion: '0.000002', request: '0' },
              },
            ],
          },
        });
      }

      expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
      expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer sk-or-test');
      const body = JSON.parse(String(init?.body));
      expect(body.provider).toBeDefined();
      expect(body.provider.sort).toBe('throughput');
      expect(body.enable_thinking).toBeUndefined();
      expect(body.provider.max_price).toEqual({
        prompt: 1,
        completion: 2,
        request: 0,
        image: 0,
      });

      return jsonResponse({
        choices: [{ message: { content: JSON.stringify({ answer: 'from-openrouter' }) }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    });

    const res = await route(
      env,
      SimpleSchema,
      'System',
      'User',
      512,
      true,
      'user-1',
      undefined,
      stubFetch as unknown as typeof fetch,
      true
    );

    expect(res.data).toEqual({ answer: 'from-openrouter' });
    expect(calls[0]).toContain('https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash/endpoints');
    expect(calls[1]).toBe('https://openrouter.ai/api/v1/chat/completions');
  });
});

describe('compatible provider enable_thinking', () => {
  const capture = async (overrides: Partial<Env>) => {
    const { db } = makeBudgetDb();
    let body: any;
    const stub = (async (_u: any, init: any) => {
      body = JSON.parse(String(init?.body));
      return jsonResponse({ choices: [{ message: { content: JSON.stringify({ answer: 'ok' }) } }], usage: { prompt_tokens: 5, completion_tokens: 2 } });
    }) as unknown as typeof fetch;
    await route(
      { AI_BASE_URL: DASHSCOPE_BASE, AI_API_KEY: 'k', AI_MODEL_WRITER: 'qwen4-max', DB: db, PAID_GLOBAL_CAP_USD: '1', PAID_MAX_OPERATION_USD: '0.25', ...overrides },
      SimpleSchema, 'sys', 'usr', 128, true, 'user-1', undefined, stub, true,
    );
    return body;
  };

  it('disables thinking for the compatible provider by default', async () => {
    expect((await capture({})).enable_thinking).toBe(false);
  });

  it('enables thinking only when AI_ENABLE_THINKING is exactly true', async () => {
    expect((await capture({ AI_ENABLE_THINKING: 'true' })).enable_thinking).toBe(true);
    expect((await capture({ AI_ENABLE_THINKING: 'TRUE' })).enable_thinking).toBe(false);
  });
});
