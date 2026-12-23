import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../server/db.ts';
import { RealScores, readCard, readInnings, readMatch, refreshEvery, readToss } from '../server/real.ts';

/** A stand-in for the score service, with answers in the shape its docs describe. */
const KEY = 'secret-key-123';
let calls: string[] = [];
let mode: 'ok' | 'down' | 'quota' = 'ok';
let used = 5;
const raw = {
  id: 'abc-1', name: 'India A vs India, 1st T20', matchType: 't20', status: 'India A need 20 runs in 12 balls', venue: 'Some Ground', dateTimeGMT: '2026-12-22T14:00:00',
  teams: ['India', 'India A'], teamInfo: [{ name: 'India', shortname: 'IND' }, { name: 'India A', shortname: 'INDA' }],
  score: [{ r: 171, w: 6, o: 20, inning: 'India Inning 1' }, { r: 152, w: 4, o: 18, inning: 'India A Inning 1' }], matchStarted: true, matchEnded: false,
};
const service = createServer((req, res) => {
  const url = new URL(req.url!, 'http://x');
  calls.push(url.pathname.slice(1));
  used++;
  const data = { currentMatches: [raw, { id: 'broken' }], match_info: { ...raw, tossWinner: 'india a', tossChoice: 'bowl' },
    match_squad: [{ teamName: 'India', players: [{ name: 'Player One', role: 'Batsman' }] }, { teamName: 'India A', players: [{ name: 'Player Two', role: 'Bowler' }] }],
    match_scorecard: { scorecard: [{ inning: 'India Inning 1', batting: [{ batsman: { name: 'Player One' }, 'dismissal-text': 'c Two b Two', r: 50, b: 30, '4s': 5, '6s': 2 }], bowling: [{ bowler: { name: 'Player Two' }, o: 4, m: 0, r: 30, w: 2, eco: 7.5 }] }] } }[url.pathname.slice(1)];
  res.setHeader('content-type', 'application/json');
  if (mode === 'down') { res.statusCode = 500; return void res.end('oops'); }
  if (mode === 'quota') return void res.end(JSON.stringify({ status: 'failure', reason: `hits today exceeded hits limit for ${url.searchParams.get('apikey')}` }));
  res.end(JSON.stringify({ status: 'success', data, info: { hitsToday: used, hitsLimit: 100 } }));
});
let db: Db;
let url = '';
beforeAll(async () => {
  await new Promise<void>((r) => service.listen(0, r));
  url = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  db = await (await import('../server/db.ts')).openDb({ url: null, dir: 'memory://' });
}, 60_000);
afterAll(async () => { service.close(); await db.close(); });
beforeEach(async () => { calls = []; mode = 'ok'; used = 5; await db.query('DELETE FROM external_cache'); });
const real = () => new RealScores(db, KEY, url);
const age = (minutes: number) => db.query(`UPDATE external_cache SET fetched_at = fetched_at - $1 * interval '1 minute', claimed_until = NULL WHERE key <> 'usage'`, [minutes]);

describe('reading the feed', () => {
  it('maps teams, scores and time, and does not mix up India with India A', () => {
    expect(readMatch(raw)).toMatchObject({ id: 'r-abc-1', format: 'T20', state: 'live', startsAt: '2026-12-22T14:00:00.000Z',
      teams: [{ short: 'IND' }, { short: 'INDA' }], scores: [{ team: 'India', runs: 171 }, { team: 'India A', runs: 152, wickets: 4, overs: '18' }] });
  });
  it('drops a match it cannot read, and survives missing fields', () => {
    expect(readMatch({ id: 'x' })).toBeNull();
    expect(readMatch(null)).toBeNull();
    expect(readMatch({ id: 'x', teams: ['A', 'B'] })).toMatchObject({ state: 'upcoming', scores: [], startsAt: null });
    expect(readToss({})).toBeNull();
  });
});

describe('an innings label that names both teams', () => {
  it('goes to the team that has not batted yet', () => {
    const m = readMatch({ id: 'x', teams: ['Gujarat', 'Hyderabad'], matchEnded: true, dateTimeGMT: '2026-12-19T03:30:00', score: [{ r: 289, w: 10, o: 49.5, inning: 'gujarat Inning 1' }, { r: 265, w: 10, o: 47.3, inning: 'Gujarat,Hyderabad Inning 1' }] })!;
    expect(m.scores.map((s) => [s.team, s.runs])).toEqual([['Gujarat', 289], ['Hyderabad', 265]]);
    expect(readInnings(['singapore Inning 1', 'Philippines,Singapore Inning 1'], ['Philippines', 'Singapore']).map((i) => i.team)).toEqual(['Singapore', 'Philippines']);
  });
  it('is not guessed when it comes first', () => expect(readInnings(['India,India A Inning 1'], ['India', 'India A'])[0].team).toBeNull());
  it('is named properly on the scorecard', () => {
    const batting = [{ batsman: { name: 'P' }, r: 1 }];
    expect(readCard({ scorecard: [{ inning: 'singapore Inning 1', batting }, { inning: 'Philippines,Singapore Inning 1', batting }] }, ['Philippines', 'Singapore']).map((i) => i.title)).toEqual(['Singapore Inning 1', 'Philippines Inning 1']);
  });
});

describe('how often real scores are refreshed', () => {
  const MIN = 60_000, HOUR = 60 * MIN, now = Date.parse('2026-12-23T03:30:00Z'), midnight = 20.5 * HOUR;
  const match = (state: string, format: string, startsAt: string) => ({ ...readMatch(raw)!, state, format, startsAt }) as any;
  const minutes = (matches: any[], left = 95, at = now) => refreshEvery(matches, left, midnight, at, MIN) / MIN;
  it('is every few minutes while a match is on, and slow when none is', () => {
    expect(minutes([match('live', 'T20', '2026-12-23T03:30:00Z')])).toBeLessThan(5);
    expect(minutes([match('live', 'ODI', '2026-12-23T03:30:00Z')])).toBeLessThan(10);
    expect(minutes([match('completed', 'T20', '2026-12-21T03:30:00Z')])).toBe(30);
  });
  it('looks again when the next match is due to start', () => {
    expect(minutes([match('upcoming', 'T20', '2026-12-23T03:42:00Z')])).toBe(12);
    expect(minutes([match('upcoming', 'T20', '2026-12-23T03:20:00Z')])).toBe(5);
  });
  it('lasts a whole one-day match on the free plan, with scorecards open too', () => {
    const live = [match('live', 'ODI', '2026-12-23T03:30:00Z')];
    let left = 95;
    for (let t = 0; t < 9 * HOUR; t += refreshEvery(live, left, midnight - t, now + t, MIN)) left -= 1.4;
    expect(left).toBeGreaterThan(5);
  });
  it('slows down when calls are nearly gone, and never beats the fastest setting', () => {
    expect(minutes([match('live', 'T20', '2026-12-23T03:30:00Z')], 11)).toBe(30);
    expect(minutes([match('live', 'T20', '2026-12-23T03:30:00Z')], 100_000)).toBe(1);
  });
});

describe('using the daily allowance', () => {
  it('makes one call however many fans ask', async () => {
    const r = real();
    await r.list();
    const all = await Promise.all(Array.from({ length: 50 }, () => r.list()));
    expect(all.every((l) => l.matches.length === 1)).toBe(true);
    expect(calls).toEqual(['currentMatches']);
  });
  it('refreshes when old, and slows down as the allowance runs out', async () => {
    const r = real();
    await r.list(); await age(31); await r.list();
    expect(calls).toHaveLength(2);
    await age(31);
    await db.query(`UPDATE external_cache SET data = '{"used":99,"limit":100}', fetched_at = now() WHERE key = 'usage'`);
    await r.list();
    expect(calls).toHaveLength(2);
  });
  it('opens a listed match with toss, squads and scorecard, and refuses made-up ids without a call', async () => {
    const r = real();
    const d = await r.detail('r-abc-1');
    expect(d.toss).toEqual({ winner: 'India A', decision: 'bowl' });
    expect(d.squads.flatMap((s) => s.players)).toHaveLength(2);
    expect(d.innings[0].batting[0]).toMatchObject({ name: 'Player One', runs: 50, out: 'c Two b Two' });
    expect(calls.sort()).toEqual(['currentMatches', 'match_info', 'match_scorecard', 'match_squad']);
    await expect(r.detail('r-made-up')).rejects.toMatchObject({ status: 404 });
    await r.detail('r-abc-1');
    expect(calls).toHaveLength(4);
  });
});

describe('when the service fails', () => {
  it('keeps the last scores, says so, and does not hammer it', async () => {
    const r = real();
    await r.list(); await age(31); mode = 'down';
    const again = await r.list();
    expect(again).toMatchObject({ matches: [{ id: 'r-abc-1' }], error: expect.any(String) });
    await r.list(); await r.list();
    expect(calls).toHaveLength(2);
  });
  it('never puts the key in a log or a reply', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mode = 'quota';
    const out = await real().list();
    expect(JSON.stringify(out) + JSON.stringify(log.mock.calls)).not.toContain(KEY);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
