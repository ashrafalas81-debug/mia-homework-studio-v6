import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AIError, type BudgetDatabase, type Env } from '../server/ai';

const mockRpc = vi.fn();
const mockFrom = vi.fn();

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    rpc: mockRpc,
    from: mockFrom,
  })),
}));

import {
  actorOf,
  LOCAL_ACTOR,
  readQuota,
  takeHourlyQuota,
  takeQuota,
  _resetMemoryQuotasForTest,
} from '../server/quota';

function createD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync('drizzle/0000_ai_budget.sql', 'utf8'));
  db.exec(readFileSync('drizzle/0001_ai_hourly_quota.sql', 'utf8'));
  const binding: BudgetDatabase = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first<T = Record<string, unknown>>() {
              return (db.prepare(sql).get(...(args as any[])) as T) || null;
            },
          };
        },
      };
    },
  };
  return { db, binding };
}

function createFailingD1(): BudgetDatabase {
  return {
    prepare() {
      return {
        bind() {
          return {
            async first() {
              throw new Error('D1_UNAVAILABLE');
            },
          };
        },
      };
    },
  };
}

describe('durable quota counters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetMemoryQuotasForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('actorOf ignores forwarded headers and uses shared local-private bucket when unauthenticated', () => {
    const unauthCtx = {
      get: () => null,
      req: {
        header: (name: string) =>
          name === 'cf-connecting-ip' ? '203.0.113.10' : '198.51.100.7, 10.0.0.1',
      },
    };
    expect(actorOf(unauthCtx)).toBe(LOCAL_ACTOR);

    const authCtx = {
      get: () => '11111111-1111-4111-8111-111111111111',
      req: { header: () => '203.0.113.10' },
    };
    expect(actorOf(authCtx)).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('D1 daily quota enforces atomic concurrency, supports limit 0, and matches readQuota', async () => {
    const { binding } = createD1();
    const env: Env = { DB: binding, DAILY_RESEARCH_LIMIT: '3', DAILY_DECK_LIMIT: '0' };

    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => takeQuota(env, LOCAL_ACTOR, 'research'))
    );
    const fulfilled = results.filter(r => r.status === 'fulfilled');
    const rejected = results.filter(r => r.status === 'rejected') as PromiseRejectedResult[];

    expect(fulfilled).toHaveLength(3);
    expect(rejected).toHaveLength(5);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(AIError);
      expect(r.reason.status).toBe(429);
      expect(r.reason.code).toBe('QUOTA_REACHED');
    }

    expect(await takeQuota(env, LOCAL_ACTOR, 'deck')).toEqual({ used: 0, limit: 0 });

    const snapshot = await readQuota(env, LOCAL_ACTOR);
    expect(snapshot.research).toEqual({ used: 3, limit: 3 });
    expect(snapshot.deck).toEqual({ used: 0, limit: 0 });
  });

  it('D1 hourly quota enforces atomic concurrency and resets after 1-hour fixed window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T12:00:00.000Z'));

    const { binding } = createD1();
    const env: Env = { DB: binding, REQUESTS_PER_HOUR: '4' };

    const burst = await Promise.allSettled(
      Array.from({ length: 7 }, () => takeHourlyQuota(env, LOCAL_ACTOR))
    );
    expect(burst.filter(r => r.status === 'fulfilled')).toHaveLength(4);
    const denied = burst.filter(r => r.status === 'rejected') as PromiseRejectedResult[];
    expect(denied).toHaveLength(3);
    for (const r of denied) {
      expect(r.reason).toBeInstanceOf(AIError);
      expect(r.reason.status).toBe(429);
      expect(r.reason.code).toBe('RATE_LIMIT');
    }

    vi.advanceTimersByTime(3599 * 1000);
    await expect(takeHourlyQuota(env, LOCAL_ACTOR)).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMIT',
    });

    vi.advanceTimersByTime(1000);
    expect(await takeHourlyQuota(env, LOCAL_ACTOR)).toEqual({ used: 1, limit: 4 });
  });

  it('D1 fails closed with 503 and readQuota returns honest null on store errors', async () => {
    const env: Env = { DB: createFailingD1(), DAILY_RESEARCH_LIMIT: '5', REQUESTS_PER_HOUR: '10' };

    await expect(takeQuota(env, LOCAL_ACTOR, 'research')).rejects.toMatchObject({
      status: 503,
      code: 'QUOTA_UNAVAILABLE',
    });
    await expect(takeHourlyQuota(env, LOCAL_ACTOR)).rejects.toMatchObject({
      status: 503,
      code: 'QUOTA_UNAVAILABLE',
    });

    const snapshot = await readQuota(env, LOCAL_ACTOR);
    expect(snapshot.research).toEqual({ used: null, limit: 5 });
  });

  it('Supabase routes UUID daily to legacy RPC, local-private daily & hourly to private RPC, and fails closed', async () => {
    const env: Env = {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role',
      DAILY_RESEARCH_LIMIT: '2',
      REQUESTS_PER_HOUR: '2',
    };
    const uuid = '11111111-1111-4111-8111-111111111111';

    let uuidCount = 0;
    let localDailyCount = 0;
    let hourlyCount = 0;

    mockRpc.mockImplementation(async (fn: string, params: any) => {
      if (fn === 'mia_take_kind_quota') {
        if (uuidCount < params.daily_limit) return { data: ++uuidCount, error: null };
        return { data: null, error: null };
      }
      if (fn === 'mia_take_window_quota' && params.p_utc_day) {
        if (localDailyCount < params.p_limit) return { data: ++localDailyCount, error: null };
        return { data: null, error: null };
      }
      if (fn === 'mia_take_window_quota' && !params.p_utc_day) {
        if (hourlyCount < params.p_limit) return { data: ++hourlyCount, error: null };
        return { data: null, error: null };
      }
      return { data: null, error: { message: 'unexpected rpc' } };
    });

    const uuidBurst = await Promise.allSettled(
      Array.from({ length: 4 }, () => takeQuota(env, uuid, 'research'))
    );
    expect(uuidBurst.filter(r => r.status === 'fulfilled')).toHaveLength(2);
    expect(mockRpc).toHaveBeenCalledWith('mia_take_kind_quota', {
      user_uuid: uuid,
      kind: 'research',
      daily_limit: 2,
    });

    const localDailyBurst = await Promise.allSettled(
      Array.from({ length: 4 }, () => takeQuota(env, LOCAL_ACTOR, 'research'))
    );
    expect(localDailyBurst.filter(r => r.status === 'fulfilled')).toHaveLength(2);
    expect(mockRpc).toHaveBeenCalledWith('mia_take_window_quota', {
      p_key: `daily:research:${LOCAL_ACTOR}`,
      p_limit: 2,
      p_window_seconds: 86400,
      p_utc_day: true,
    });

    const hourlyBurst = await Promise.allSettled(
      Array.from({ length: 4 }, () => takeHourlyQuota(env, LOCAL_ACTOR))
    );
    expect(hourlyBurst.filter(r => r.status === 'fulfilled')).toHaveLength(2);

    // Fail-closed on Supabase store error (never silently fall back to memory)
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'db down' } });
    await expect(takeQuota(env, LOCAL_ACTOR, 'research')).rejects.toMatchObject({
      status: 503,
      code: 'QUOTA_UNAVAILABLE',
    });

    mockRpc.mockRejectedValueOnce(new Error('network down'));
    await expect(takeHourlyQuota(env, LOCAL_ACTOR)).rejects.toMatchObject({
      status: 503,
      code: 'QUOTA_UNAVAILABLE',
    });

    // readQuota returns honest null when Supabase select fails
    mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: { message: 'read failed' } }),
        }),
      }),
    });
    const snapshot = await readQuota(env, LOCAL_ACTOR);
    expect(snapshot.research).toEqual({ used: null, limit: 2 });
  });

  it('no-DB local fallback works in memory for dev and tests', async () => {
    const env: Env = { DAILY_RESEARCH_LIMIT: '2', REQUESTS_PER_HOUR: '2' };
    expect(await takeQuota(env, LOCAL_ACTOR, 'research')).toEqual({ used: 1, limit: 2 });
    expect(await takeQuota(env, LOCAL_ACTOR, 'research')).toEqual({ used: 2, limit: 2 });
    await expect(takeQuota(env, LOCAL_ACTOR, 'research')).rejects.toMatchObject({
      status: 429,
      code: 'QUOTA_REACHED',
    });

    expect(await takeHourlyQuota(env, LOCAL_ACTOR)).toEqual({ used: 1, limit: 2 });
    expect(await takeHourlyQuota(env, LOCAL_ACTOR)).toEqual({ used: 2, limit: 2 });
    await expect(takeHourlyQuota(env, LOCAL_ACTOR)).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMIT',
    });

    const snapshot = await readQuota(env, LOCAL_ACTOR);
    expect(snapshot.research).toEqual({ used: 2, limit: 2 });
  });
});

describe('zero-limit semantics', () => {
  beforeEach(() => {
    _resetMemoryQuotasForTest();
  });

  it('denies all requests with 429 when REQUESTS_PER_HOUR is 0 while keeping DAILY_*_LIMIT=0 unlimited', async () => {
    const { binding } = createD1();
    const env = {
      DB: binding,
      REQUESTS_PER_HOUR: '0',
      DAILY_RESEARCH_LIMIT: '0',
    } as unknown as Env;

    await expect(takeHourlyQuota(env, LOCAL_ACTOR)).rejects.toMatchObject({
      status: 429,
    });

    const daily1 = await takeQuota(env, LOCAL_ACTOR, 'research');
    const daily2 = await takeQuota(env, LOCAL_ACTOR, 'research');
    expect(daily1).toEqual({ used: 0, limit: 0 });
    expect(daily2).toEqual({ used: 0, limit: 0 });
  });
});
