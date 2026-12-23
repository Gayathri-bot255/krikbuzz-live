import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { Running } from '../server/app.ts';
import { commentaryIsGrounded } from '../server/ai/guard.ts';
import { dataLine } from '../server/ai/commentary.ts';
import { CricbuzzClient, NotAllowed, type Settings } from '../server/cricbuzz/client.ts';
import { combine, totals } from '../server/cricbuzz/feed.ts';
import { legalBalls, readDelivery, readDismissal, readList, readPage, readState } from '../server/cricbuzz/read.ts';
import type { Db } from '../server/db.ts';
import type { Ball, MatchInfo, RealList } from '../shared/types.ts';
import { FakeService, REAL } from './fixtures/cricbuzz.ts';

// Before the imports below are run, because the settings are read once.
vi.hoisted(() => Object.assign(process.env, { ADMIN_EMAIL: 'admin@test.in', ADMIN_PASSWORD: 'admin-pass-1', TEST_FAN_EMAIL: 'fan@test.in', TEST_FAN_PASSWORD: 'fan-pass-1', DATABASE_URL: '', REDIS_URL: '' }));

const KEY = 'secret-key-abcdef123456';
const service = new FakeService();
let db: Db;
let app: Running;
let base = '';
let set: Settings;
beforeAll(async () => {
  const url = await service.start();
  set = { key: KEY, host: 'cricbuzz-cricket.p.rapidapi.com', url, location: 'IN', timezone: '+0530', dailyBudget: 1000, monthlyBudget: 1000, fastestMs: 3000, gapMs: 0 };
  db = await (await import('../server/db.ts')).openDb({ url: null, dir: 'memory://' });
  app = await (await import('../server/app.ts')).createApp(db, { simulate: false, cricbuzz: set });
  await new Promise<void>((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}, 60_000);
afterAll(async () => { await app?.close(); service.server.close(); await db?.close(); });

const wipe = async () => {
  for (const t of ['predictions', 'chat_messages', 'innings_summaries', 'balls']) await db.query(`DELETE FROM ${t} WHERE match_id LIKE 'c-%'`);
  await db.query(`DELETE FROM matches WHERE source = 'cricbuzz'`);
  await db.query(`DELETE FROM external_cache`);
  await db.query(`DELETE FROM settings WHERE key = 'cricbuzz'`);
  (app.feed as any).due.clear();
  (app.hub as any).rooms.clear();
  Object.assign(service, new FakeService(), { server: service.server, calls: [], requests: [] });
};
const get = async (path: string) => { const r = await fetch(base + path); return { status: r.status, body: await r.json() as any }; };
const post = async (path: string, body: unknown, token?: string) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
const login = async (who: 'admin' | 'fan') => (await post('/api/auth/login', { email: `${who}@test.in`, password: `${who}-pass-1` })).body.token as string;
const balls = async (since = 0) => (await get(`/api/matches/c-900/balls?since=${since}`)).body.balls as Ball[];
/** As if it were time to look again. */
const look = async () => {
  await db.query(`UPDATE matches SET state = jsonb_set(state, '{nextAt}', '1'), sim_lease_until = NULL WHERE id = 'c-900'`);
  (app.feed as any).due.clear();
  await app.feed.touch('c-900');
};
const truth = () => service.bowled;

describe('reading real answers', () => {
  it('reads a page: order, wides, boundaries and a wicket, and skips notes', () => {
    const { deliveries: d, before } = readPage(REAL);
    expect(d.map((x) => x.count)).toEqual([176, 177, 178, 179, 180, 181, 182, 183, 183]);
    expect(d.map((x) => x.batRuns + x.extras)).toEqual([0, 0, 1, 1, 1, 4, 4, 1, 1]);
    expect(d[0].wicket).toEqual({ kind: 'caught', player: 'Melie Kerr', fielder: 'Ritu Moni' });
    expect(d[7]).toMatchObject({ extraType: 'wide', bowler: 'Habiba Islam', batter: 'Jess Kerr' });
    expect(new Set(d.map((x) => x.sourceId)).size).toBe(9); // the wide and the ball after it share over and ball, not identity
    expect(before).toBe(1797997085692);
  });
  it('works totals back from the live score', () => {
    const { deliveries } = readPage(REAL);
    const t = totals(deliveries, (i) => (i === 2 ? { runs: 163, wickets: 5 } : null));
    expect(deliveries.map((d) => `${t.get(d.sourceId)!.runs}/${t.get(d.sourceId)!.wickets}`)).toEqual(['150/5', '150/5', '151/5', '152/5', '153/5', '157/5', '161/5', '162/5', '163/5']);
  });
  it('reads the match list past the advertising', () => {
    expect(readList(REAL.list)).toMatchObject([{ id: 'c-161454', format: 'ODI', state: 'completed', name: 'New Zealand Women v Bangladesh Women, 3rd ODI', startsAt: '2026-12-22T22:00:00.000Z',
      scores: [{ team: 'New Zealand Women', runs: 163, wickets: 5, overs: '30.3' }, { team: 'Bangladesh Women', runs: 162, overs: '49.4' }] }]);
    expect(readList(null)).toEqual([]);
    expect(readList({ typeMatches: [{ seriesMatches: [{ seriesAdWrapper: { matches: [{ matchInfo: { matchId: 1 } }, null] } }] }] })).toEqual([]);
  });
  it('reads each kind of delivery', () => {
    const d = (outcome: string, eventtype = 'NONE') => readDelivery({ commtxt: `A Bowler to B Batter, ${outcome}`, timestamp: 5, inningsid: 1, ballnbr: 7, eventtype })!;
    expect(d('no run')).toMatchObject({ batRuns: 0, extras: 0, sure: true });
    expect(d('3 runs, driven')).toMatchObject({ batRuns: 3 });
    expect(d('SIX', 'over-break,SIX')).toMatchObject({ batRuns: 6 });
    expect(d('2 wides')).toMatchObject({ extraType: 'wide', extras: 2 });
    expect(d('no ball, FOUR', 'FOUR')).toMatchObject({ extraType: 'noball', extras: 1, batRuns: 4 });
    expect(d('leg byes, 1 run')).toMatchObject({ extraType: 'legbye', extras: 1, batRuns: 0 });
    expect(d('byes, FOUR', 'FOUR')).toMatchObject({ extraType: 'bye', extras: 4, batRuns: 0 });
    expect(d('something new')).toMatchObject({ batRuns: 0, sure: false });
    expect(readDelivery({ commtxt: 'Drinks', timestamp: 5, inningsid: 1, ballnbr: 0 })).toBeNull();
    expect(readDelivery({})).toBeNull();
  });
  it('reads each kind of dismissal', () => {
    const w = (text: string) => { const r = readDismissal(text, 'Bat', 'Bowl'); return [r.kind, r.player, r.fielder]; };
    expect(w('out Bowled!! A B b C D 1(2)')).toEqual(['bowled', 'A B', null]);
    expect(w('out Lbw!! Bella James lbw b Rabeya Khan 4(9)')).toEqual(['lbw', 'Bella James', null]);
    expect(w('out Caught&Bowled!! A B c and b Bowl 1(2)')).toEqual(['caught', 'A B', 'Bowl']);
    expect(w('out Stumped!! A B st K P b Bowl 1(2)')).toEqual(['stumped', 'A B', 'K P']);
    expect(w('out Run Out!! Non Striker run out (F One/K P) 10(9)')).toEqual(['run out', 'Non Striker', 'F One']);
    expect(w('out')).toEqual(['out', 'Bat', null]);
  });
  it('takes a wicket from the scorebook line, never from the story told around it', () => {
    const item = (story: string, book: string) => ({ commtxt: `Asha Fast to Bela Bat, B0$ Caught by Chitra Deep!! ${story} B1$`, timestamp: 5, inningsid: 1, ballnbr: 9, eventtype: 'WICKET', commentaryformats: [{ type: 'bold', value: [{ id: 'B0$', value: 'out' }, { id: 'B1$', value: book }] }] });
    const want = { kind: 'caught', player: 'Bela Bat', fielder: 'Chitra Deep' };
    expect(readDelivery(item('And gone. She tried to clear the rope, but found the fielder.', 'Bela Bat c Chitra Deep b Asha Fast 21(22) [4s-1]'))!.wicket).toEqual(want);
    expect(readDelivery(item('And gone. She tried to clear the rope, and 20 (12) are needed.', ''))!.wicket).toEqual(want);
  });
  it('reads overs and match states', () => {
    expect([legalBalls(49.4), legalBalls('4.3'), legalBalls(29.6), legalBalls('30'), legalBalls(undefined)]).toEqual([298, 27, 180, 180, 0]);
    expect([readState('Complete', true, null), readState('In Progress', true, null), readState('Innings Break', true, null), readState('Preview', false, null), readState('', true, null), readState('Abandon', false, null)]).toEqual(['completed', 'live', 'live', 'upcoming', 'live', 'completed']);
  });
  it('writes plain lines without shots, and refuses AI lines that invent one or bring in another player', () => {
    const b = { type: 'ball', batter: 'Jess Kerr', bowler: 'Habiba Islam', batRuns: 4, runs: 4, extras: 0, extraType: null, wicket: null, length: '', shot: null, region: null, label: '30.1', battingTeam: 'New Zealand Women', freeHit: false, result: null, seq: 1, score: { runs: 157, wickets: 5, overs: '30.1', target: 163 } } as unknown as Ball;
    expect(dataLine(b)).toBe('Four! Jess Kerr finds the boundary off Habiba Islam. 157/5.');
    expect(commentaryIsGrounded('Four! Jess Kerr finds the rope off Habiba Islam.', b)).toBe(true);
    expect(commentaryIsGrounded('Four! Jess Kerr drives Habiba Islam through cover.', b)).toBe(false);
    expect(commentaryIsGrounded('Four! Smriti would be proud of that from Jess Kerr.', b)).toBe(false);
  });
});

describe('the allowance', () => {
  beforeEach(wipe);
  const client = (change: Partial<Settings> = {}) => new CricbuzzClient(db, { ...set, ...change }, 1);
  it('sends the key and the India headers, and never puts the key in the address', async () => {
    await client().get('/matches/v1/live', 'list');
    const [r] = service.requests;
    expect(r.headers).toMatchObject({ 'x-rapidapi-key': KEY, 'x-rapidapi-host': 'cricbuzz-cricket.p.rapidapi.com', 'cb-loc': 'IN', 'cb-tz': '+0530' });
    expect(r.url).not.toContain(KEY);
  });
  it('reads 204 as nothing to show', async () => { service.mode = 'empty'; expect(await client().get('/matches/v1/live', 'list')).toBeNull(); });
  it('stops at the daily budget even when many ask at once, and keeps some back for live matches', async () => {
    const c = client({ dailyBudget: 8 });
    const all = await Promise.allSettled(Array.from({ length: 20 }, () => c.get('/matches/v1/live', 'list')));
    expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(4); // half of 8
    await Promise.allSettled(Array.from({ length: 20 }, () => c.get('/matches/v1/live', 'live')));
    expect(service.calls).toHaveLength(8);
    await expect(c.get('/matches/v1/live', 'live')).rejects.toThrow(NotAllowed);
    expect(await c.usage()).toMatchObject({ today: 8, last31Days: 8, dailyBudget: 8 });
  });
  it('stops at the monthly budget, counted over any 31 days', async () => {
    const ago = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    await db.query(`INSERT INTO settings VALUES ('cricbuzz', $1)`, [JSON.stringify({ days: { [ago(40)]: 500, [ago(30)]: 60, [ago(2)]: 39 } })]);
    const c = client({ monthlyBudget: 100 });
    await c.get('/matches/v1/live', 'live');
    await expect(c.get('/matches/v1/live', 'live')).rejects.toThrow('used up');
    expect(service.calls).toHaveLength(1);
  });
  it('stops when the plan itself says nothing is left', async () => {
    service.remaining = 1;
    await client().get('/matches/v1/live', 'live');
    await expect(client().get('/matches/v1/live', 'live')).rejects.toThrow("This month's");
    expect(service.calls).toHaveLength(1);
  });
  it('rests after 429 or a refused key, on every instance', async () => {
    for (const mode of ['limit', 'refused'] as const) {
      await wipe();
      service.mode = mode;
      await expect(client().get('/x', 'live')).rejects.toThrow(NotAllowed);
      service.mode = 'ok';
      await expect(client().get('/matches/v1/live', 'live')).rejects.toThrow(NotAllowed);
      expect(service.calls).toHaveLength(mode === 'limit' ? 2 : 1); // "too fast" is tried once more, a refused key is not
    }
  });
  it('gets through when one request came too soon', async () => {
    service.hurry = true;
    expect(await client().get('/matches/v1/live', 'live')).toBeTruthy();
    expect(await client().allowance('live')).toBeGreaterThan(0);
  });
  it('tries a replaced key at once, and keeps the count', async () => {
    service.mode = 'refused';
    await expect(client().get('/x', 'live')).rejects.toThrow('refused the key');
    service.mode = 'ok';
    await expect(client().get('/matches/v1/live', 'live')).rejects.toThrow(NotAllowed);
    const fixed = client({ key: `${KEY}7` });
    expect(await fixed.get('/matches/v1/live', 'live')).toBeTruthy();
    expect((await fixed.usage()).today).toBe(2);
  });
  it('retries a failure once, then rests, and never shows the key', async () => {
    service.mode = 'down';
    const e: Error = await client().get('/matches/v1/live', 'live').then(() => { throw new Error('should fail'); }, (x) => x);
    expect(e.message).toContain('502');
    expect(e.message + e.stack).not.toContain(KEY);
    expect(service.calls).toHaveLength(2);
    await expect(client().get('/matches/v1/live', 'live')).rejects.toThrow('not answering');
    expect(service.calls).toHaveLength(2);
  });
  it('spaces requests out, across instances', async () => {
    await Promise.all([client({ gapMs: 120 }), client({ gapMs: 120 }), client({ gapMs: 120 })].map((c) => c.get('/matches/v1/live', 'live')));
    const at = service.requests.map((r) => r.at).sort((a, b) => a - b);
    expect(at[2] - at[0]).toBeGreaterThanOrEqual(200);
  });
  it('counts the space from the answer, so a slow request and a quick one never arrive together', async () => {
    const seen: [number, number][] = [];
    const slow = createServer((_q, r) => { const at = Date.now(); setTimeout(() => { seen.push([at, Date.now()]); r.end('{}'); }, seen.length ? 5 : 300); });
    await new Promise<void>((r) => slow.listen(0, r));
    const url = `http://127.0.0.1:${(slow.address() as AddressInfo).port}`;
    await Promise.all([1, 2, 3].map(() => client({ url, gapMs: 100 }).get('/x', 'live')));
    slow.close();
    expect(seen).toHaveLength(3);
    for (let i = 1; i < 3; i++) expect(seen[i][0] - seen[i - 1][1]).toBeGreaterThanOrEqual(90);
  });
});

describe('a real match on the site', () => {
  beforeEach(wipe);
  it('is listed, and opens with score, toss, captains, squads and scorecard', async () => {
    const list = (await get('/api/real')).body as RealList;
    expect(list.matches.map((m) => m.id)).toEqual(['c-900', 'c-903', 'r-cb902', 'c-901']);
    const { body } = await get('/api/matches/c-900');
    const m = body.match as MatchInfo;
    const t = truth().at(-1)!;
    expect(m).toMatchObject({ status: 'live', format: 'T20', nextOver: null, toss: { winner: 'North Lions', decision: 'bat' }, teams: [{ short: 'NOR', captain: 'Asha One' }, { short: 'SOU', captain: 'Lata Uno' }] });
    expect(m.scores).toEqual([{ team: 'North Lions', runs: t.total, wickets: t.wickets, overs: expect.any(String) }]);
    expect(m.real!.cards[0].batting.length).toBeGreaterThan(1);
    expect(m.real!.cards[0].batting.some((b) => b.name === 'Kala Eleven')).toBe(false); // still to bat
    expect(body.squads[0].players).toHaveLength(12);
    expect(JSON.stringify(body)).not.toContain('Coach');
    expect(service.calls).toEqual(expect.arrayContaining(['comm', 'comm:older', 'scard', 'teams']));
  });
  it('stores each ball once, in order, with the true running total', async () => {
    await get('/api/real'); await get('/api/matches/c-900');
    for (const now of [75, 75, 90, 118, 140, 171]) { service.now = now; await look(); }
    const list = await balls();
    expect(list.map((b) => b.seq)).toEqual(list.map((_, i) => i + 1));
    const want = truth().slice(-list.length);
    expect(list.map((b) => [b.innings, b.batter, b.runs, b.legal, b.score.runs, b.score.wickets])).toEqual(want.map((w) => [w.innings, w.batter, w.runs, w.legal, w.total, w.wickets]));
    expect(list.filter((b) => b.inningsEnd)).toHaveLength(1); // both innings meet cleanly
    expect(list.every((b) => b.commentary && b.shot === null)).toBe(true);
  });
  it('serves any number of fans from one set of requests', async () => {
    await get('/api/real');
    service.calls = [];
    await Promise.all(Array.from({ length: 60 }, () => get('/api/matches/c-900')));
    const used = service.calls.length;
    expect(used).toBeLessThanOrEqual(4);
    await Promise.all(Array.from({ length: 60 }, () => get('/api/matches/c-900')));
    expect(service.calls).toHaveLength(used);
  });
  it('spends nothing on made-up ids', async () => {
    await get('/api/real');
    service.calls = [];
    expect((await get('/api/matches/c-123456')).status).toBe(404);
    expect(service.calls).toHaveLength(0);
  });
  it('sends new balls to connected fans within a second, and missed ones on reconnect', async () => {
    await get('/api/real'); await get('/api/matches/c-900');
    const connect = async (since?: number) => {
      const got: any[] = [];
      const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?matchId=c-900${since === undefined ? '' : `&since=${since}`}`);
      ws.on('message', (d) => got.push({ ...JSON.parse(String(d)), heard: Date.now() }));
      await vi.waitFor(() => expect(got.some((m) => m.type === 'live')).toBe(true));
      return { ws, got };
    };
    const fan = await connect();
    const before = (await balls()).length;
    service.now += 12;
    await look();
    await vi.waitFor(() => expect(fan.got.filter((m) => m.type === 'ball')).toHaveLength(12));
    const [first, last] = [fan.got.find((m) => m.type === 'ball')!, fan.got.filter((m) => m.type === 'ball').at(-1)!];
    expect(last.heard - first.heard).toBeLessThan(1000);
    expect(fan.got.filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual(Array.from({ length: 12 }, (_, i) => before + 1 + i));
    expect(fan.got.find((m) => m.type === 'match').match.real.cards).toHaveLength(1);
    const back = await connect(before - 3);
    expect(back.got.filter((m) => m.type === 'ball')).toHaveLength(15);
    fan.ws.close(); back.ws.close();
  });
  it('takes corrections, withdrawn balls and balls added late', async () => {
    await get('/api/real'); await get('/api/matches/c-900');
    const heard: any[] = [];
    (app as any).feed.bus.subscribe((e: any) => heard.push(e.message));
    const n = (await balls()).length;
    // A single becomes a four: the ball and every total after it change, and their numbers do not.
    const i = service.now - 4;
    const old = service.balls[i];
    const extra = 4 - old.runs;
    service.balls[i] = { ...old, text: `${old.bowler} to ${old.batter}, B0$`, values: ['FOUR'], event: 'FOUR', runs: 4, legal: old.legal };
    for (let k = i; k < service.balls.length && service.balls[k].innings === old.innings; k++) service.balls[k] = { ...service.balls[k], total: service.balls[k].total + extra };
    await look();
    let list = await balls();
    expect(list).toHaveLength(n);
    expect(list.at(-1)!.score.runs).toBe(truth().at(-1)!.total);
    expect(list.at(-4)).toMatchObject({ batRuns: 4, seq: n - 3 });
    expect(list.at(-4)!.commentary).toContain('Four!');
    expect(heard.filter((m) => m.type === 'correction').length).toBeGreaterThanOrEqual(4);
    // One is withdrawn.
    const [gone] = service.balls.splice(service.now - 3, 1); service.now--;
    await look();
    expect((await balls()).some((b) => b.at === new Date(gone.time).toISOString())).toBe(false);
    // And comes back: it belongs before balls already stored, so the match is numbered again, still rising.
    service.balls.splice(service.now - 2, 0, gone); service.now++;
    const highest = (await balls()).at(-1)!.seq;
    await look();
    list = await balls();
    expect(list.map((b) => Date.parse(b.at))).toEqual(truth().slice(-list.length).map((b) => b.time));
    expect(list[0].seq).toBeGreaterThan(highest);
    expect((await get('/api/matches/c-900')).body.match.gameStartSeq).toBe(list[0].seq);
  });
  it('cannot be simulated or predicted, by anyone', async () => {
    await get('/api/real'); await get('/api/matches/c-900');
    const before = await balls();
    const admin = await login('admin');
    expect(await post('/api/matches/c-900/simulate', { event: 'six' }, admin)).toMatchObject({ status: 409, body: { code: 'real_match' } });
    expect(await post('/api/matches/c-900/predictions', { innings: 1, over: 15, bucket: '0-5' }, await login('fan'))).toMatchObject({ status: 409, body: { code: 'predictions_closed' } });
    expect(await app.store.catchUp('c-900', 1, () => '').catch((e) => e.code)).toBe('real_match');
    expect((await app.store.liveMatches()).map((m) => m.id)).not.toContain('c-900');
    await app.store.keepFixtures(new Date(Date.now() + 86_400_000)); await app.store.prune(5);
    expect(await balls()).toEqual(before);
  });
  it('leaves the simulated list as it was', async () => {
    await get('/api/real'); await get('/api/matches/c-900');
    const { matches } = (await get('/api/matches')).body;
    expect(matches[0].id).toBe('demo');
    expect(matches.every((m: MatchInfo) => !m.id.startsWith('c-') && !m.real)).toBe(true);
  });
  it('has its own chat, and answers questions from its own data', async () => {
    await get('/api/real'); await get('/api/matches/c-900');
    const fan = await login('fan');
    expect((await post('/api/matches/c-900/chat', { text: 'Great over from the Hawks' }, fan)).status).toBe(201);
    expect((await get('/api/matches/demo/chat')).body.messages).toHaveLength(0);
    const ask = async (question: string) => (await post('/api/matches/c-900/ask', { question })).body.answer as string;
    const t = truth().at(-1)!;
    expect(await ask('what is the score')).toContain(`${t.total}/${t.wickets}`);
    expect(await ask('who won the toss')).toBe('North Lions won the toss and chose to bat first.');
    expect(await ask('runs in over 2')).toContain('not stored');
    expect(await ask('who are the captains')).toContain('Lata Uno');
    expect(await ask('who will win tomorrow')).toContain("I can't answer");
  });
  it('says what is missing, and an admin can load every ball', async () => {
    await get('/api/real');
    const { match } = (await get('/api/matches/c-900')).body as { match: MatchInfo };
    expect(match.real!.coverage[0].stored).toBeLessThan(match.real!.coverage[0].bowled);
    expect(match.real!.cards[0].overLines.every((o) => o.over > 1)).toBe(true);
    expect((await post('/api/matches/c-900/load-balls', {}, await login('fan'))).status).toBe(403);
    service.now = 200;
    const r = await post('/api/matches/c-900/load-balls', {}, await login('admin'));
    expect(r.body).toEqual({ balls: 200, complete: true });
    const list = await balls();
    expect(list.map((b) => b.score.runs)).toEqual(truth().map((b) => b.total));
    const after = (await get('/api/matches/c-900')).body.match as MatchInfo;
    expect(after.real!.coverage.every((c) => c.stored === c.bowled)).toBe(true);
    // Next look adds to the end as usual.
    service.now = 206; await look();
    expect((await balls()).map((b) => b.score.runs)).toEqual(truth().map((b) => b.total));
  });
  it('finishes: result, summaries with 3 highlights, and no more requests', async () => {
    await get('/api/real'); await get('/api/matches/c-900');
    service.now = service.balls.length; service.state = 'Complete';
    await look();
    const { match } = (await get('/api/matches/c-900')).body as { match: MatchInfo };
    expect(match).toMatchObject({ status: 'completed', result: 'North Lions won by 5 runs', latest: { gameEnd: true }, real: { nextAt: null } });
    await vi.waitFor(async () => expect((await app.store.summaries('c-900')).map((s) => s.highlights.length)).toEqual([3, 3]));
    service.calls = [];
    (app.feed as any).due.clear();
    await app.feed.touch('c-900'); await get('/api/matches/c-900');
    expect(service.calls).toHaveLength(0);
    expect((await get('/api/real')).body.matches.find((m: any) => m.id === 'c-900').state).toBe('completed');
  });
  it('finds the balls behind pages of interviews after a match', async () => {
    service.now = service.balls.length; service.state = 'Complete'; service.talk = 2;
    await get('/api/real');
    const m = (await get('/api/matches/c-900')).body.match as MatchInfo;
    expect(m.status).toBe('completed');
    expect((await balls()).at(-1)!.score.runs).toBe(service.balls.at(-1)!.total);
    const r = await post('/api/matches/c-900/load-balls', {}, await login('admin'));
    expect(r.body).toEqual({ balls: service.balls.length, complete: true });
  });
  it('does not page back through a break when every ball is stored', async () => {
    await get('/api/real'); await get('/api/matches/c-900');
    service.talk = 2; service.calls = [];
    await look();
    expect(service.calls.filter((c) => c === 'comm:older')).toEqual([]);
  });
  it('keeps the last score and says so when the service fails', async () => {
    await get('/api/real'); await get('/api/matches/c-900');
    const before = await balls();
    service.mode = 'down';
    await look();
    const { status, body } = await get('/api/matches/c-900');
    expect(status).toBe(200);
    expect(body.match.real.problem).toContain('last score');
    expect(await balls()).toEqual(before);
    expect(JSON.stringify(body)).not.toContain(KEY);
  });
  it('offers the second service\'s newer score while this one is behind, without mixing them', async () => {
    await get('/api/real');
    const m = (await get('/api/matches/c-900')).body.match as MatchInfo;
    expect(m.real!.backup).toBeNull();
    const twin = { id: 'r-1', name: '', format: 'T20', venue: '', startsAt: m.startsAt, state: 'live', status: 'In play', teams: m.teams, scores: [{ team: m.teams[0].name, innings: 1, runs: 199, wickets: 3, overs: '19.0' }] };
    const feed = app.feed as any;
    const real = feed.opts.backup;
    feed.opts.backup = async () => ({ configured: true, matches: [twin], updatedAt: new Date().toISOString(), error: null });
    feed.second = null;
    try {
      expect((await get('/api/matches/c-900')).body.match.real.backup).toBeNull(); // ours is fresh
      await db.query(`UPDATE matches SET state = jsonb_set(state, '{updatedAt}', $1) WHERE id = 'c-900'`, [String(Date.now() - 10 * 60_000)]);
      const late = (await get('/api/matches/c-900')).body.match as MatchInfo;
      expect(late.real!.backup).toMatchObject({ source: 'CricketData.org', scores: [{ runs: 199 }] });
      expect(late.scores).toEqual(m.scores);
    } finally { feed.opts.backup = real; feed.second = null; }
  });
  it('spreads what is left of the day over what is left of the match', async () => {
    const wait = async (dailyBudget: number) => {
      await wipe();
      Object.assign((app.feed.api as any).set, { dailyBudget });
      await get('/api/real');
      const { match } = (await get('/api/matches/c-900')).body as { match: MatchInfo };
      return Date.parse(match.real!.nextAt!) - Date.now();
    };
    const [small, big] = [await wait(30), await wait(1000)];
    expect(small).toBeGreaterThan(big);
    expect(big).toBeLessThan(3 * 60_000);
  });
  it('shows a Test match as a scorecard', async () => {
    await get('/api/real');
    const { body } = await get('/api/real/r-cb902');
    expect(body).toMatchObject({ match: { format: 'TEST', source: 'Cricbuzz' }, innings: [{ title: 'North Lions Inning 1' }] });
  });
  it('gives admins the usage, without the key', async () => {
    await get('/api/real');
    const r = await fetch(`${base}/api/admin/provider`, { headers: { authorization: `Bearer ${await login('admin')}` } });
    const text = await r.text();
    expect(JSON.parse(text)).toMatchObject({ configured: true, today: 3 });
    expect(text).not.toContain(KEY);
    expect((await get('/api/admin/provider')).status).toBe(401);
  });
});

describe('two sources, one list', () => {
  const m = (id: string, state: 'live' | 'completed' | 'upcoming', runs: number) => ({ id, name: '', format: 'T20', venue: '', status: `${id} ${runs}`, startsAt: '2026-12-23T10:00:00.000Z', state, teams: [{ name: 'India', short: 'IND' }, { name: 'Nepal', short: 'NEP' }] as any, scores: [{ team: 'India', innings: 1, runs, wickets: 1, overs: '5.0' }] });
  const list = (matches: any[], updatedAt: string): RealList => ({ configured: true, matches, updatedAt, error: null });
  it('shows a match once, with the newer score, and opens the full page', () => {
    const out = combine(list([m('r-a', 'live', 90), { ...m('r-b', 'upcoming', 0), teams: [{ name: 'X' }, { name: 'Y' }] }], '2026-12-23T11:00:00Z'), list([m('c-1', 'live', 50)], '2026-12-23T10:30:00Z'));
    expect(out.matches.map((x) => [x.id, x.scores[0].runs])).toEqual([['c-1', 90], ['r-b', 0]]);
  });
  it('does not bring a finished match back to life, and changes nothing without a key', () => {
    expect(combine(list([m('r-a', 'live', 90)], '2026-12-23T11:00:00Z'), list([m('c-1', 'completed', 150)], '2026-12-23T10:30:00Z')).matches[0]).toMatchObject({ state: 'completed' });
    const other = list([m('r-a', 'live', 90)], 'x');
    expect(combine(other, { configured: false, matches: [], updatedAt: null, error: null })).toBe(other);
  });
});
