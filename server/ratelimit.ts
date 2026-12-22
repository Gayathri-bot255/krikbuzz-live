import type { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { HttpError } from './errors.ts';

/** Sliding window. Uses Redis when present so the limit holds across instances; otherwise memory. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private redis: Redis | null;
  constructor(redis: Redis | null) {
    this.redis = redis;
    setInterval(() => { for (const [k, v] of this.hits) if (v[v.length - 1] < Date.now() - 60_000) this.hits.delete(k); }, 60_000).unref();
  }

  async check(key: string, max: number, windowMs: number, message: string) {
    const retryMs = this.redis?.status === 'ready' ? await this.viaRedis(key, max, windowMs).catch(() => this.viaMemory(key, max, windowMs)) : this.viaMemory(key, max, windowMs);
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

  private async viaRedis(key: string, max: number, windowMs: number): Promise<number> {
    const now = Date.now();
    return Number(await this.redis!.eval(
      `redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[2])
       if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
         local first = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
         return math.max(1, math.ceil(first[2] + ARGV[2] - ARGV[1]))
       end
       redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4]); redis.call('PEXPIRE', KEYS[1], ARGV[2]); return 0`,
      1, `krikbuzz:rl:${key}`, now, windowMs, max, randomUUID()));
  }
}
