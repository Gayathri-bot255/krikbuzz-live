import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { Running } from '../server/app.ts';
import type { Db } from '../server/db.ts';

// The mode used on Vercel: nothing runs while nobody is here, and missed balls are bowled when someone arrives.
let app: Running;
let db: Db;
let base = '';
beforeAll(async () => {
  Object.assign(process.env, { DATABASE_URL: '', REDIS_URL: '', CRICKET_API_KEY: '' });
  const { openDb } = await import('../server/db.ts');
  const { createApp } = await import('../server/app.ts');
  db = await openDb({ url: null, dir: 'memory://' });
  app = await createApp(db, { serverless: true });
  await new Promise<void>((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}, 60_000);
afterAll(async () => { await app?.close(); await db?.close(); });

const get = async (path: string) => (await fetch(base + path)).json() as Promise<any>;
const post = (path: string, body: unknown, token?: string) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const demo = async () => (await get('/api/matches')).matches.find((m: any) => m.id === 'demo');
/** As if the last ball was bowled this long ago and every instance then went to sleep. */
const asleepFor = async (ms: number) => { await sleep(1000); await db.query(`UPDATE matches SET sim_lease_until = now() - $1::int * interval '1 millisecond' + interval '2900 milliseconds' WHERE id = 'demo'`, [ms]); };

describe('serverless mode', () => {
  it('starts a brand-new match on the first request', async () => {
    await get('/api/matches');
    expect((await app.store.seqRange('demo'))!.last).toBeGreaterThan(0);
  });
  it('bowls nothing while nobody is here', async () => {
    await app.simulator.bowlNow('demo', 1, 'dot');
    await asleepFor(0);
    const before = (await app.store.seqRange('demo'))!.last;
    await sleep(3000);
    expect((await app.store.seqRange('demo'))!.last).toBe(before);
  });
  it('plays the missed balls when someone asks: right number, no gaps, each stamped when it was due', async () => {
    const since = (await app.store.seqRange('demo'))!.last;
    await asleepFor(61_000);
    const { balls } = await get(`/api/matches/demo/balls?since=${since}`);
    expect(balls).toHaveLength(24);
    expect(balls.map((b: any) => b.seq)).toEqual(balls.map((_: any, i: number) => since + 1 + i));
    const times = balls.map((b: any) => Date.parse(b.at));
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBe(2500);
    expect(Date.now() - times.at(-1)).toBeLessThan(2500 + 1500);
    expect(balls.every((b: any) => b.commentary)).toBe(true);
  });
  it('leaves the match alone when it is up to date, and when many ask at once', async () => {
    await asleepFor(30_000);
    const since = (await app.store.seqRange('demo'))!.last;
    const all = await Promise.all(Array.from({ length: 20 }, () => get(`/api/matches/demo/balls?since=${since}`)));
    for (const r of all) expect(r.balls).toHaveLength(12);
  });
  it('two instances waking together do not bowl the same balls twice', async () => {
    await asleepFor(30_000);
    const line = () => '';
    const out = await Promise.all([app.store.catchUp('demo', 2500, line), app.store.catchUp('demo', 2500, line)]);
    expect(out.filter(Boolean)).toHaveLength(1);
  });
  it('scores a prediction whose over was bowled during the gap', async () => {
    const { token } = await (await post('/api/auth/signup', { email: 'gap@test.in', password: 'secret-1', name: 'Gap' })).json() as any;
    const { nextOver: n } = await demo();
    expect((await post('/api/matches/demo/predictions', { innings: n.innings, over: n.over, bucket: '6-10' }, token)).status).toBe(201);
    await asleepFor(120_000);
    await demo();
    const mine = await (await fetch(`${base}/api/matches/demo/predictions/me`, { headers: { authorization: `Bearer ${token}` } })).json() as any;
    expect(mine.predictions[0].points).not.toBeNull();
  });
  it('after days away: results are kept, the score is consistent, and another match is live too', async () => {
    await asleepFor(3 * 86_400_000);
    await db.query(`UPDATE matches SET starts_at = starts_at - interval '3 days', sim_lease_until = NULL WHERE id <> 'demo'`);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{lastStart}', to_jsonb((value->>'lastStart')::bigint - 3 * 86400000)) WHERE key = 'fixtures'`);
    await sleep(2500);
    const { matches } = await get('/api/matches');
    expect(matches.filter((m: any) => m.status === 'live').length).toBeGreaterThanOrEqual(1);
    const { results } = await get('/api/results');
    expect(results.filter((r: any) => r.matchId === 'demo').length).toBeGreaterThanOrEqual(3);
    const m = await demo();
    const balls = await app.store.ballsOfGame('demo', m.game);
    let runs = 0;
    for (const b of balls.filter((x) => x.innings === balls.at(-1)!.innings)) expect(b.score.runs).toBe(runs += b.runs);
    expect(balls[0].seq).toBe(m.gameStartSeq);
    expect((await get('/api/matches/demo')).summaries.length).toBeGreaterThan(0);
  });
  it('runs live while a fan is connected, replays first, and stops when they leave', async () => {
    await asleepFor(20_000);
    const since = (await app.store.seqRange('demo'))!.last;
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?matchId=demo&since=${since}`);
    const seqs: number[] = [];
    ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.type === 'ball') seqs.push(m.seq); });
    await sleep(8500);
    expect(seqs.length).toBeGreaterThanOrEqual(8 + 2);
    expect(seqs).toEqual(seqs.map((_, i) => since + 1 + i));
    ws.close();
    await sleep(500);
    const left = (await app.store.seqRange('demo'))!.last;
    await sleep(3500);
    expect((await app.store.seqRange('demo'))!.last).toBe(left);
  });
  it('counts chat messages in the database, so the limit holds across instances', async () => {
    const { token } = await (await post('/api/auth/signup', { email: 'chatty@test.in', password: 'secret-1', name: 'Chatty' })).json() as any;
    const codes = await Promise.all(Array.from({ length: 7 }, (_, i) => post('/api/matches/demo/chat', { text: `hello ${i}` }, token).then((r) => r.status)));
    expect(codes.filter((c) => c === 201)).toHaveLength(5);
    expect(codes.filter((c) => c === 429)).toHaveLength(2);
    expect((await db.query('SELECT key FROM rate_limits')).every((r) => /^[0-9a-f]{64}$/.test(r.key))).toBe(true);
  });
});
