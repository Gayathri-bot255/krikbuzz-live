import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { Running } from '../server/app.ts';
import type { Db } from '../server/db.ts';

// Runs on embedded Postgres by default. Set TEST_DATABASE_URL to run on a real, empty database.
let app: Running;
let db: Db;
let base = '';
beforeAll(async () => {
  Object.assign(process.env, { ADMIN_EMAIL: 'admin@test.in', ADMIN_PASSWORD: 'admin-pass-1', DATABASE_URL: '', REDIS_URL: '', CRICKET_API_KEY: '' });
  const { openDb } = await import('../server/db.ts');
  const { createApp } = await import('../server/app.ts');
  db = await openDb({ url: process.env.TEST_DATABASE_URL ?? null, dir: 'memory://' });
  app = await createApp(db, { simulate: false }); // the tests decide when a ball is bowled
  await new Promise<void>((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}, 60_000);
afterAll(async () => { await app?.close(); await db?.close(); });

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, headers: res.headers, body: await res.json() as any };
}
let n = 0;
async function fan() {
  const r = await call('POST', '/api/auth/signup', { email: `fan${++n}@test.in`, password: 'secret-1', name: `Fan ${n}` });
  return r.body as { token: string; user: { id: string; role: string } };
}
const bowl = (event = 'dot') => app.simulator.bowlNow('demo', 1, event as any);
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
function socket(query: string) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?${query}`);
  const messages: any[] = [];
  ws.on('message', (m) => messages.push(JSON.parse(String(m))));
  const until = async (type: string) => { for (let i = 0; i < 100; i++) { const m = messages.find((x) => x.type === type); if (m) return m; await tick(20); } throw new Error(`no ${type} message`); };
  return { ws, messages, seqs: () => messages.filter((m) => m.type === 'ball').map((m) => m.seq), until };
}

describe('health, auth and roles', () => {
  it('GET /api/health', async () => expect((await call('GET', '/api/health')).body).toEqual({ status: 'ok' }));
  it('signs up and logs in with { token, user }', async () => {
    const s = await call('POST', '/api/auth/signup', { email: 'Asha@Test.in', password: 'secret-1', name: 'Asha' });
    expect(s.body).toMatchObject({ token: expect.any(String), user: { email: 'asha@test.in', name: 'Asha', role: 'fan' } });
    expect(JSON.stringify(s.body)).not.toMatch(/hash/);
    expect((await call('POST', '/api/auth/login', { email: 'asha@test.in', password: 'secret-1' })).body.token).toBeTruthy();
    expect((await call('POST', '/api/auth/login', { email: 'asha@test.in', password: 'wrong' })).status).toBe(401);
    expect((await call('POST', '/api/auth/signup', { email: 'asha@test.in', password: 'secret-1', name: 'A' })).status).toBe(409);
    expect((await call('POST', '/api/auth/signup', { email: 'nope', password: 'secret-1', name: 'A' })).status).toBe(400);
  });
  it('ignores a role sent at sign-up', async () => {
    const r = await call('POST', '/api/auth/signup', { email: 'sly@test.in', password: 'secret-1', name: 'Sly', role: 'admin' });
    expect(r.body.user.role).toBe('fan');
  });
  it('simulate is admin only: 401 without a token, 403 for a fan, 200 for the admin', async () => {
    expect((await call('POST', '/api/matches/demo/simulate', {})).status).toBe(401);
    expect((await call('POST', '/api/matches/demo/simulate', {}, 'not-a-token')).status).toBe(401);
    expect((await call('POST', '/api/matches/demo/simulate', {}, (await fan()).token)).status).toBe(403);
    const admin = (await call('POST', '/api/auth/login', { email: 'admin@test.in', password: 'admin-pass-1' })).body.token;
    const r = await call('POST', '/api/matches/demo/simulate', { event: 'four' }, admin);
    expect(r.status).toBe(200);
    expect(r.body.balls[0]).toMatchObject({ type: 'ball', batRuns: 4 });
  });
});

describe('live feed', () => {
  it('lists matches and returns every ball after seq, in order', async () => {
    await bowl(); await bowl('single'); await bowl('wide');
    const { matches } = (await call('GET', '/api/matches')).body;
    const last = matches.find((m: any) => m.id === 'demo').lastSeq;
    const { balls } = (await call('GET', '/api/matches/demo/balls?since=1')).body;
    expect(balls.map((b: any) => b.seq)).toEqual(Array.from({ length: last - 1 }, (_, i) => i + 2));
    expect((await call('GET', `/api/matches/demo/balls?since=${last}`)).body).toEqual({ balls: [] });
    expect((await call('GET', '/api/matches/nope/balls?since=0')).status).toBe(404);
  });
});

describe('realtime', () => {
  it('replays missed balls in order, then goes live, with no gap or repeat', async () => {
    const a = socket('matchId=demo&since=0');
    await a.until('live');
    await bowl(); await tick();
    const cut = a.seqs().at(-1)!;
    a.ws.close();
    await bowl(); await bowl('four'); await bowl();
    // Bowl during the reconnect too: this is where races would show.
    const b = socket(`matchId=demo&since=${cut}`);
    await Promise.all([bowl(), bowl('single'), b.until('live')]);
    await bowl(); await tick(150);
    const seqs = b.seqs();
    expect(seqs[0]).toBe(cut + 1);
    expect(seqs).toEqual(seqs.map((_, i) => cut + 1 + i));
    expect(seqs.length).toBe(6);
    b.ws.close();
  });
  it('delivers every ball to 50 fans within a second', async () => {
    const fans = Array.from({ length: 50 }, () => socket('matchId=demo'));
    await Promise.all(fans.map((f) => f.until('live')));
    const sent: number[] = [];
    for (let i = 0; i < 10; i++) { const [b] = await bowl(); sent.push(b.seq); }
    await tick(300);
    for (const f of fans) { expect(f.seqs()).toEqual(sent); f.ws.close(); }
  });
  it('refuses a socket for an unknown match', async () => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?matchId=nope&since=0`);
    expect(await new Promise((r) => { ws.on('unexpected-response', (_q, res) => r(res.statusCode)); ws.on('error', () => {}); })).toBe(404);
  });
});

describe('predictions and leaderboard', () => {
  const next = async () => (await call('GET', '/api/matches')).body.matches[0].nextOver;
  const finishOver = async () => { let b; do { [b] = await bowl('dot'); } while (b.ball !== 6 || !b.legal); };

  it('takes one prediction per over, locks on the first ball and scores 10 / 3 / 0', async () => {
    await finishOver();
    const { innings, over } = await next();
    const [exact, near, far] = [await fan(), await fan(), await fan()];
    const predict = (u: any, bucket: string, o = over) => call('POST', '/api/matches/demo/predictions', { innings, over: o, bucket }, u.token);
    expect((await predict(exact, '11+')).status).toBe(201);
    expect((await predict(near, '6-10')).status).toBe(201);
    expect((await predict(far, '0-5')).status).toBe(201);
    expect((await predict(exact, '0-5')).status).toBe(409);
    expect((await predict(await fan(), '7-9')).status).toBe(400);
    expect((await call('POST', '/api/matches/demo/predictions', { innings, over, bucket: '0-5' })).status).toBe(401);
    await bowl('six');
    const late = await predict(await fan(), '11+');
    expect(late).toMatchObject({ status: 409, body: { code: 'over_locked' } });
    await bowl('six'); await finishOver();
    const { leaderboard } = (await call('GET', '/api/matches/demo/leaderboard')).body;
    const points = (u: any) => leaderboard.find((r: any) => r.userId === u.user.id).points;
    expect([points(exact), points(near), points(far)]).toEqual([10, 3, 0]);
    expect((await predict(await fan(), '11+', over)).status).toBe(409);
  });

  it('ten requests at the same moment still store one prediction', async () => {
    const { innings, over } = await next();
    const u = await fan();
    const codes = await Promise.all(Array.from({ length: 10 }, () => call('POST', '/api/matches/demo/predictions', { innings, over, bucket: '6-10' }, u.token).then((r) => r.status)));
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(9);
  });
});

describe('chat and ask', () => {
  it('delivers chat live, blocks abuse with 422 and the 6th message in 10 seconds with 429', async () => {
    const u = await fan();
    const s = socket('matchId=demo');
    await s.until('live');
    const say = (text: string) => call('POST', '/api/matches/demo/chat', { text }, u.token);
    expect((await say('What a shot!')).status).toBe(201);
    expect((await s.until('chat')).message.text).toBe('What a shot!');
    expect((await say('you are a stupid idiot')).status).toBe(422);
    for (let i = 0; i < 3; i++) expect((await say(`message ${i}`)).status).toBe(201);
    const sixth = await say('one more');
    expect(sixth.status).toBe(429);
    expect(Number(sixth.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await call('POST', '/api/matches/demo/chat', { text: 'hi' })).status).toBe(401);
    expect((await call('GET', '/api/matches/demo/chat')).body.messages.some((m: any) => /idiot/.test(m.text))).toBe(false);
    s.ws.close();
  });
  it('sends a reaction to everyone in the match, and refuses an unknown one', async () => {
    const s = socket('matchId=demo');
    await s.until('live');
    expect((await call('POST', '/api/matches/demo/reactions', { kind: 'fire' })).status).toBe(202);
    expect(await s.until('reaction')).toEqual({ type: 'reaction', kind: 'fire' });
    expect((await call('POST', '/api/matches/demo/reactions', { kind: 'nope' })).status).toBe(400);
    s.ws.close();
  });
  it('answers from data and refuses the rest', async () => {
    const a = (await call('POST', '/api/matches/demo/ask', { question: 'What is the score?' })).body;
    const { latest } = (await call('GET', '/api/matches')).body.matches[0];
    expect(a.answer).toContain(`${latest.score.runs}/${latest.score.wickets}`);
    expect((await call('POST', '/api/matches/demo/ask', { question: 'Who will win the next World Cup?' })).body.answerable).toBe(false);
  });
});

describe('several matches', () => {
  const list = async () => (await call('GET', '/api/matches')).body.matches as any[];
  it('lists live and upcoming fixtures with captains, and the toss once it is held', async () => {
    await app.store.keepFixtures(new Date());
    await tick(1100); // these tests change storage directly, so wait out the list cache
    const all = await list();
    expect(all[0].id).toBe('demo');
    expect(all.filter((m) => m.status === 'live')).toHaveLength(2);
    const upcoming = all.filter((m) => m.status === 'upcoming');
    expect(upcoming.length).toBeGreaterThanOrEqual(3);
    for (const m of all) {
      expect(m.teams[0].captain && m.teams[1].captain).toBeTruthy();
      if (m.status === 'live') expect(m.toss).toMatchObject({ winner: expect.any(String), decision: expect.stringMatching(/^(bat|bowl)$/) });
    }
    // Within 30 minutes of the start the toss has happened; before that its time is given.
    for (const m of upcoming) expect(!!m.toss).toBe(new Date(m.startsAt).getTime() - Date.now() <= 30 * 60_000);
    expect(upcoming.map((m) => m.startsAt)).toEqual([...upcoming.map((m) => m.startsAt)].sort());
  });
  it('gives all 26 players, naming the elevens only after the toss', async () => {
    for (const m of await list()) {
      const { squads } = (await call('GET', `/api/matches/${m.id}`)).body;
      const players = squads.flatMap((s: any) => s.players);
      expect(players).toHaveLength(26);
      expect(players.filter((p: any) => p.captain).map((p: any) => p.name)).toEqual(m.teams.map((t: any) => t.captain));
      expect(players.filter((p: any) => p.playing)).toHaveLength(m.toss ? 22 : 0);
    }
  });
  it('starts a match when it is due, with the toss deciding who bats, and tells the fans waiting', async () => {
    const next = (await list()).find((m) => m.status === 'upcoming')!;
    const u = await fan();
    expect((await call('POST', `/api/matches/${next.id}/predictions`, { innings: 1, over: 1, bucket: '6-10' }, u.token)).status).toBe(201);
    await expect(app.simulator.bowlNow(next.id, 1, 'dot')).rejects.toMatchObject({ status: 409 });
    expect(await app.store.keepFixtures(new Date(next.startsAt))).toContain(next.id);
    const [ball] = await app.simulator.bowlNow(next.id, 1, 'four');
    const { match } = (await call('GET', `/api/matches/${next.id}`)).body;
    expect(ball).toMatchObject({ seq: 1, matchId: next.id });
    expect(ball.battingTeam === match.toss.winner).toBe(match.toss.decision === 'bat');
  });
  it('keeps matches apart: balls, chat and predictions reach only their own', async () => {
    const other = (await call('GET', '/api/matches')).body.matches.find((m: any) => m.id !== 'demo' && m.status === 'live').id;
    const [a, b] = [socket('matchId=demo'), socket(`matchId=${other}`)];
    await Promise.all([a.until('live'), b.until('live')]);
    const u = await fan();
    const [x] = await app.simulator.bowlNow(other, 1, 'dot');
    await call('POST', `/api/matches/${other}/chat`, { text: 'Hello from here' }, u.token);
    await tick(150);
    expect(b.seqs()).toEqual([x.seq]);
    expect(a.seqs()).toEqual([]);
    expect(a.messages.some((m) => m.type === 'chat')).toBe(false);
    a.ws.close(); b.ws.close();
  });
  it('finishes a fixture for good: result kept, no more balls or predictions', async () => {
    const id = (await call('GET', '/api/matches')).body.matches.find((m: any) => m.id !== 'demo' && m.status === 'live').id;
    let last: any;
    do { [last] = await app.simulator.bowlNow(id, 1, 'auto'); } while (!last.gameEnd);
    const { match } = (await call('GET', `/api/matches/${id}`)).body;
    expect(match).toMatchObject({ status: 'completed', result: last.result, nextOver: null });
    expect(match.scores).toHaveLength(2);
    await tick(200);
    const { results, standings } = (await call('GET', '/api/results')).body;
    expect(results[0]).toMatchObject({ matchId: id, result: last.result, scores: match.scores, toss: match.toss });
    expect(standings.reduce((n: number, t: any) => n + t.won - t.lost, 0)).toBe(0);
    expect((await call('GET', `/api/results?team=${encodeURIComponent('Nobody FC')}`)).body.results).toEqual([]);
    await expect(app.simulator.bowlNow(id, 1, 'auto')).rejects.toMatchObject({ code: 'match_not_live' });
    expect((await call('POST', `/api/matches/${id}/predictions`, { innings: 2, over: 20, bucket: '0-5' }, (await fan()).token)).body.code).toBe('match_over');
  }, 60_000);
});

describe('real scores without a key', () => {
  it('says it is not set up, and leaves everything else alone', async () => {
    expect((await call('GET', '/api/real')).body).toEqual({ configured: false, matches: [], updatedAt: null, error: null });
    expect((await call('GET', '/api/real/r-1')).status).toBe(404);
  });
});

describe('a whole match', () => {
  it('ends both innings, writes both summaries and starts the next game without a gap in seq', async () => {
    const start = (await call('GET', '/api/matches')).body.matches[0];
    let b;
    do { [b] = await bowl('auto'); } while (!b.gameEnd);
    const [first] = await bowl();
    expect(first).toMatchObject({ seq: b.seq + 1, game: start.game + 1, innings: 1, over: 1 });
    await tick(300);
    const detail = (await call('GET', '/api/matches/demo')).body;
    expect(detail.match.gameStartSeq).toBe(first.seq);
    expect(detail.summaries.map((s: any) => s.innings).sort()).toEqual([1, 2]);
    detail.summaries.forEach((s: any) => expect(s.highlights).toHaveLength(3));
    // The finished game can still be opened and asked about, although a new one is under way.
    const old = (await call('GET', `/api/matches/demo/games/${b.game}`)).body;
    expect(old.balls.at(-1)).toMatchObject({ seq: b.seq, gameEnd: true, result: b.result });
    expect(old.summaries).toHaveLength(2);
    expect(old.result.stored).toBe(true);
    const asked = (await call('POST', '/api/matches/demo/ask', { question: 'who won the previous match?' })).body;
    expect(asked).toMatchObject({ answerable: true, game: b.game });
    expect(asked.answer).toContain(b.result);
    expect((await call('GET', '/api/matches/demo/games/999')).status).toBe(404);
    expect((await call('POST', '/api/matches/demo/ask', { question: 'top scorer in match 999' })).body.answerable).toBe(false);
  }, 60_000);
});
