import type { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';

/** Sliding window. Uses Redis or Postgres when given one, so the limit holds across instances; otherwise memory. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private redis: Redis | null;
  private db: Db | null;
  constructor(redis: Redis | null, db: Db | null = null) {
    this.redis = redis;
    this.db = db;
    setInterval(() => { for (const [k, v] of this.hits) if (v[v.length - 1] < Date.now() - 60_000) this.hits.delete(k); }, 60_000).unref();
  }

  async check(key: string, max: number, windowMs: number, message: string) {
    const retryMs = this.db ? await this.viaPostgres(this.db, key, max, windowMs).catch(() => this.viaMemory(key, max, windowMs)) : this.redis?.status === 'ready' ? await this.viaRedis(key, max, windowMs).catch(() => this.viaMemory(key, max, windowMs)) : this.viaMemory(key, max, windowMs);
    if (retryMs > 0) {
      const s = Math.ceil(retryMs / 1000);
      throw new HttpError(429, 'rate_limited', `${message} Try again in ${s}s.`, { 'Retry-After': String(s) });
    }
  }

  private viaMemory(key: string, max: number, windowMs: number) {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - windowMs);
    if (recent.length >= max) { this.hits.set(key, recent); return recent[0] + windowMs - now; }
    recent.push(now);
    this.hits.set(key, recent);
    return 0;
  }

  /** One statement, so two instances cannot both take the last place. Keys hold addresses, so only a hash is stored. */
  private async viaPostgres(db: Db, key: string, max: number, windowMs: number): Promise<number> {
    const now = Date.now();
    const recent = 'ARRAY(SELECT h FROM unnest(r.hits) h WHERE h > $2::bigint - $3::bigint ORDER BY h)';
    const [r] = await db.query(
      `INSERT INTO rate_limits AS r (key, hits) VALUES ($1, ARRAY[$2::bigint])
       ON CONFLICT (key) DO UPDATE SET at = now(), denied = cardinality(${recent}) >= $4::int,
         hits = CASE WHEN cardinality(${recent}) >= $4::int THEN ${recent} ELSE ${recent} || $2::bigint END
       RETURNING denied, hits[1]::text AS first`,
      [createHash('sha256').update(key).digest('hex'), now, windowMs, max]);
    return r.denied ? Math.max(1, Number(r.first) + windowMs - now) : 0;
  }

  private async viaRedis(key: string, max: number, windowMs: number): Promise<number> {
    const now = Date.now();
    return Number(await this.redis!.eval(
      `redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[2])
       if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
         local first = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
         return math.max(1, math.ceil(first[2] + ARGV[2] - ARGV[1]))
       end
       redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4]); redis.call('PEXPIRE', KEYS[1], ARGV[2]); return 0`,
      1, `krikbuzz:${config.namespace}:rl:${key}`, now, windowMs, max, randomUUID()));
  }
}
