import { describe, expect, it } from 'vitest';
import { createFallbackBus, type Bus, type Envelope } from '../server/bus.ts';

/** Two instances share each wire, as they would share one Redis or one Postgres. */
function wire() {
  const ends: { origin: string; fns: ((e: Envelope) => void)[] }[] = [];
  const w = { up: true, stuck: false, sent: 0, deaf: '', end(origin: string): Bus {
    const me = { origin, fns: [] as ((e: Envelope) => void)[] };
    ends.push(me);
    const relay = async (e: Envelope) => { if (!w.up) throw new Error('down'); if (w.stuck) return new Promise<void>(() => {}); w.sent++; for (const x of ends) if (x.origin !== e.origin && x.origin !== w.deaf) x.fns.forEach((f) => f(e)); };
    return { redis: null, relay, publish: () => {}, subscribe: (f) => void me.fns.push(f), close() {} };
  } };
  return w;
}

describe('Redis with Postgres behind it', () => {
  const redis = wire(); const pg = wire();
  const a = createFallbackBus(redis.end('a'), pg.end('a'), 'a', 50);
  const b = createFallbackBus(redis.end('b'), pg.end('b'), 'b', 50);
  const atA: any[] = []; const atB: any[] = [];
  a.subscribe((e) => atA.push(e.message)); b.subscribe((e) => atB.push(e.message));
  it('sends both ways, and delivers once everywhere', async () => {
    a.publish('demo', 1);
    expect(atA).toEqual([1]);
    await new Promise((r) => setTimeout(r));
    expect([atA, atB, redis.sent, pg.sent]).toEqual([[1], [1], 1, 1]);
  });
  it('goes through Postgres when Redis is down, and back again after', async () => {
    redis.up = false; a.publish('demo', 2);
    await new Promise((r) => setTimeout(r));
    redis.up = true; b.publish('demo', 3);
    await new Promise((r) => setTimeout(r));
    expect([atA, atB, redis.sent, pg.sent]).toEqual([[1, 2, 3], [1, 2, 3], 2, 3]);
  });
  it('does not wait long for a Redis that never answers', async () => {
    await new Promise((r) => setTimeout(r, 60));
    redis.stuck = true; const at = Date.now();
    a.publish('demo', 4);
    while (atB.length < 4 && Date.now() - at < 2000) await new Promise((r) => setTimeout(r, 5));
    expect(Date.now() - at).toBeLessThan(900);
    a.publish('demo', 5);
    await new Promise((r) => setTimeout(r));
    expect(atB).toEqual([1, 2, 3, 4, 5]);
  });
  it('still reaches an instance that lost its own Redis connection while the sender kept theirs', async () => {
    await new Promise((r) => setTimeout(r, 60));
    redis.stuck = false; redis.deaf = 'b'; const before = redis.sent;
    a.publish('demo', 6);
    await new Promise((r) => setTimeout(r));
    expect(redis.sent).toBe(before + 1); // the sender saw nothing wrong
    expect(atB).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it('sends fan counts through Redis only, unless Redis is down', async () => {
    redis.deaf = ''; const before = pg.sent;
    a.publish('demo', { type: '_fans', fans: 3 });
    await new Promise((r) => setTimeout(r));
    expect([atB.at(-1), pg.sent]).toEqual([{ type: '_fans', fans: 3 }, before]);
    redis.up = false; a.publish('demo', { type: '_fans', fans: 4 });
    await new Promise((r) => setTimeout(r));
    expect([atB.at(-1), pg.sent]).toEqual([{ type: '_fans', fans: 4 }, before + 1]);
    redis.up = true;
    await new Promise((r) => setTimeout(r, 60));
  });
  it('still works when it is Postgres that is down', async () => {
    redis.deaf = ''; pg.up = false;
    a.publish('demo', 7);
    await new Promise((r) => setTimeout(r));
    expect(atB.at(-1)).toBe(7);
    pg.up = true;
  });
});
