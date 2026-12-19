/**
 * Daily and hourly request limits. Durable when D1 or Supabase is configured;
 * in-memory fallback is used only when no datastore is configured (local dev/tests).
 */
import { createClient } from '@supabase/supabase-js';
import { AIError, type Env } from './ai';

export type QuotaKind = 'research' | 'deck' | 'edit' | 'chat';
export const LOCAL_ACTOR = 'local-private';

const DEFAULTS: Record<QuotaKind, number> = { research: 5, deck: 5, edit: 60, chat: 400 };
const NAMES: Record<QuotaKind, string> = { research: 'أبحاث', deck: 'عروض', edit: 'تعديلات', chat: 'رسائل' };
const HOURLY_DEFAULT = 400;
const HOURLY_WINDOW_SEC = 3600;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const dailyMemory = new Map<string, number>();
const hourlyMemory = new Map<string, { at: number; n: number }>();

const todayUtc = () => new Date().toISOString().slice(0, 10);
const utcDayStartIso = () => `${todayUtc()}T00:00:00.000Z`;
const hasSupabase = (env: Env) => Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
const isUuid = (actor: string) => UUID_RE.test(actor);

function normalizeActor(actor?: string | null): string {
  const trimmed = typeof actor === 'string' ? actor.trim() : '';
  if (!trimmed || trimmed === 'local') return LOCAL_ACTOR;
  return trimmed;
}

function supabaseClient(env: Env) {
  return createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
}

export function quotaLimit(env: Env, kind: QuotaKind) {
  const raw = (env as any)[`DAILY_${kind.toUpperCase()}_LIMIT`];
  const n = raw === undefined || raw === '' ? DEFAULTS[kind] : Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : DEFAULTS[kind];
}

export function hourlyLimit(env: Env) {
  const raw = env.REQUESTS_PER_HOUR;
  const n = raw === undefined || raw === '' ? HOURLY_DEFAULT : Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : HOURLY_DEFAULT;
}

/** Consumes one daily unit. Limit 0 = unlimited. Throws 503 on store failure, 429 on exhaustion. */
export async function takeQuota(env: Env, actor: string, kind: QuotaKind) {
  const limit = quotaLimit(env, kind);
  if (limit === 0) return { used: 0, limit: 0 };

  const bucket = normalizeActor(actor);
  const key = `${kind}:${bucket}:${todayUtc()}`;
  let used: number | null = null;

  if (env.DB) {
    try {
      const r: any = await env.DB.prepare(
        `INSERT INTO mia_ai_quota (actor_day, requests) VALUES (?, 1)
         ON CONFLICT(actor_day) DO UPDATE SET requests = requests + 1 WHERE requests < ?
         RETURNING requests`
      ).bind(key, limit).first();
      used = r ? Number(r.requests) : null;
    } catch {
      throw new AIError('QUOTA_UNAVAILABLE', 'مقدرناش نتأكد من الحد اليومي دلوقتي. جرّب تاني بعد شوية.', 503);
    }
  } else if (hasSupabase(env)) {
    try {
      const db = supabaseClient(env);
      const r = isUuid(bucket)
        ? await db.rpc('mia_take_kind_quota', { user_uuid: bucket, kind, daily_limit: limit })
        : await db.rpc('mia_take_window_quota', {
            p_key: `daily:${kind}:${LOCAL_ACTOR}`,
            p_limit: limit,
            p_window_seconds: 86400,
            p_utc_day: true,
          });
      if (r.error) throw r.error;
      used = typeof r.data === 'number' ? r.data : null;
    } catch (e) {
      if (e instanceof AIError) throw e;
      throw new AIError('QUOTA_UNAVAILABLE', 'مقدرناش نتأكد من الحد اليومي دلوقتي. جرّب تاني بعد شوية.', 503);
    }
  } else {
    const n = dailyMemory.get(key) || 0;
    if (n < limit) dailyMemory.set(key, n + 1);
    used = n < limit ? n + 1 : null;
  }

  if (used === null) {
    throw new AIError(
      'QUOTA_REACHED',
      `خلصت الحد اليومي (${limit} ${NAMES[kind]} في اليوم). الحد بيتجدد بكرة الساعة 2 الصبح بتوقيت مصر.`,
      429
    );
  }
  return { used, limit };
}

/**
 * Consumes one hourly unit in a rolling fixed 1-hour window starting at the first request.
 * Limit 0 = deny all. Throws 503 on store failure, 429 on exhaustion.
 */
export async function takeHourlyQuota(env: Env, actor: string) {
  const limit = hourlyLimit(env);
  if (limit === 0) {
    throw new AIError(
      'RATE_LIMIT',
      'Workspace request limit reached. Retry later.',
      429
    );
  }

  const bucket = normalizeActor(actor);
  const key = `hourly:${bucket}`;
  let used: number | null = null;

  if (env.DB) {
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const r: any = await env.DB.prepare(
        `INSERT INTO mia_ai_hourly_quota (actor, window_start, requests)
         VALUES (?, ?, 1)
         ON CONFLICT(actor) DO UPDATE SET
           window_start = CASE
             WHEN (? - mia_ai_hourly_quota.window_start) >= ${HOURLY_WINDOW_SEC}
               THEN ?
             ELSE mia_ai_hourly_quota.window_start
           END,
           requests = CASE
             WHEN (? - mia_ai_hourly_quota.window_start) >= ${HOURLY_WINDOW_SEC}
               THEN 1
             ELSE mia_ai_hourly_quota.requests + 1
           END
         WHERE (? - mia_ai_hourly_quota.window_start) >= ${HOURLY_WINDOW_SEC}
            OR mia_ai_hourly_quota.requests < ?
         RETURNING requests`
      ).bind(bucket, nowSec, nowSec, nowSec, nowSec, nowSec, limit).first();
      used = r ? Number(r.requests) : null;
    } catch {
      throw new AIError('QUOTA_UNAVAILABLE', 'Workspace rate limit check unavailable. Retry later.', 503);
    }
  } else if (hasSupabase(env)) {
    try {
      const db = supabaseClient(env);
      const r = await db.rpc('mia_take_window_quota', {
        p_key: key,
        p_limit: limit,
        p_window_seconds: HOURLY_WINDOW_SEC,
        p_utc_day: false,
      });
      if (r.error) throw r.error;
      used = typeof r.data === 'number' ? r.data : null;
    } catch (e) {
      if (e instanceof AIError) throw e;
      throw new AIError('QUOTA_UNAVAILABLE', 'Workspace rate limit check unavailable. Retry later.', 503);
    }
  } else {
    const now = Date.now();
    const prev = hourlyMemory.get(bucket);
    const v = prev && now - prev.at < HOURLY_WINDOW_SEC * 1000 ? prev : { at: now, n: 0 };
    if (v.n < limit) {
      v.n += 1;
      hourlyMemory.set(bucket, v);
      used = v.n;
    } else {
      used = null;
    }
  }

  if (used === null) {
    throw new AIError('RATE_LIMIT', 'Workspace request limit reached. Retry later.', 429);
  }
  return { used, limit };
}

export async function readQuota(env: Env, actor: string) {
  const bucket = normalizeActor(actor);
  const day = todayUtc();
  const dayStartMs = Date.parse(utcDayStartIso());
  const out: Record<string, { used: number | null; limit: number }> = {};

  for (const kind of ['research', 'deck', 'edit', 'chat'] as QuotaKind[]) {
    const key = `${kind}:${bucket}:${day}`;
    let used: number | null = null;

    if (env.DB) {
      try {
        const r: any = await env.DB.prepare('SELECT requests FROM mia_ai_quota WHERE actor_day = ?')
          .bind(key)
          .first();
        used = r ? Number(r.requests) : 0;
      } catch {
        used = null;
      }
    } else if (hasSupabase(env)) {
      try {
        const db = supabaseClient(env);
        if (isUuid(bucket)) {
          const r = await db
            .from('mia_daily_kind_quota')
            .select('requests')
            .eq('user_id', bucket)
            .eq('day', day)
            .eq('kind', kind)
            .maybeSingle();
          if (r.error) used = null;
          else used = r.data ? Number((r.data as any).requests) : 0;
        } else {
          const r = await db
            .from('mia_private_quota')
            .select('requests, window_start')
            .eq('bucket_key', `daily:${kind}:${LOCAL_ACTOR}`)
            .maybeSingle();
          if (r.error) used = null;
          else if (!r.data) used = 0;
          else {
            const ws = Date.parse(String((r.data as any).window_start));
            used = Number.isFinite(ws) && ws >= dayStartMs ? Number((r.data as any).requests) : 0;
          }
        }
      } catch {
        used = null;
      }
    } else {
      used = dailyMemory.get(key) || 0;
    }

    out[kind] = { used, limit: quotaLimit(env, kind) };
  }
  return out;
}

/** Never derive quota keys from arbitrary forwarded headers; unauthenticated traffic shares LOCAL_ACTOR. */
export const actorOf = (c: any) => c.get('userId') || LOCAL_ACTOR;

/** Test-only helper to clear local in-memory fallback maps. */
export function _resetMemoryQuotasForTest() {
  dailyMemory.clear();
  hourlyMemory.clear();
}
