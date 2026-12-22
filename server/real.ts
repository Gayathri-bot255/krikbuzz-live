/**
 * Real cricket scores from CricketData.org (the CricAPI v1 service).
 *
 * The key stays on the server. Every answer is stored in Postgres and shared by all fans and
 * all instances, so the number of fans never changes how many calls are made. Calls happen
 * only when someone is looking, and are spread over what is left of the day's allowance.
 */
import type { Db } from './db.ts';
import { config } from './config.ts';
import { HttpError } from './errors.ts';
import type { RealBatter, RealBowler, RealDetail, RealList, RealMatch, RealSquad } from '../shared/types.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : 0);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** The service sends GMT times without saying so. */
const gmt = (v: unknown) => { const s = str(v); const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`); return s && !Number.isNaN(d.getTime()) ? d.toISOString() : null; };

/** Every field is optional: a feed that changes shape should lose a detail, not break the page. */
export function readMatch(m: any): RealMatch | null {
  const teams = arr(m?.teams).map(str).filter(Boolean);
  if (!str(m?.id) || teams.length !== 2) return null;
  const info = arr(m.teamInfo);
  return {
    id: `r-${str(m.id)}`, name: str(m.name), format: str(m.matchType).toUpperCase() || 'Cricket', venue: str(m.venue), status: str(m.status), startsAt: gmt(m.dateTimeGMT),
    state: m.matchEnded === true ? 'completed' : m.matchStarted === true ? 'live' : 'upcoming',
    teams: teams.map((name) => ({ name, short: str(info.find((t) => str(t?.name).toLowerCase() === name.toLowerCase())?.shortname) || name.slice(0, 3).toUpperCase() })) as RealMatch['teams'],
    scores: arr(m.score).map((s) => {
      const label = str(s?.inning);
      // "India Inning 1". The longer team name is tried first, so "India A" is not read as "India".
      const team = [...teams].sort((a, b) => b.length - a.length).find((t) => label.toLowerCase().startsWith(t.toLowerCase()));
      return { team: team ?? label, innings: num(/inning\s*(\d)/i.exec(label)?.[1]) || 1, runs: num(s?.r), wickets: num(s?.w), overs: String(s?.o ?? '0') };
    }),
  };
}

export function readToss(info: any): RealDetail['toss'] {
  const winner = str(info?.tossWinner);
  const choice = str(info?.tossChoice).toLowerCase();
  if (!winner || !choice) return null;
  const team = arr(info.teams).map(str).find((t) => t.toLowerCase() === winner.toLowerCase());
  return { winner: team ?? winner, decision: choice.startsWith('bat') ? 'bat' : 'bowl' };
}

export function readSquads(data: any): RealSquad[] {
  return arr(data).map((t) => ({ team: str(t?.teamName), players: arr(t?.players).map((p) => ({ name: str(p?.name), role: str(p?.role) })).filter((p) => p.name) })).filter((t) => t.team && t.players.length);
}

export function readCard(data: any): RealDetail['innings'] {
  return arr(data?.scorecard).map((i) => ({
    title: str(i?.inning),
    batting: arr(i?.batting).map((b): RealBatter => ({ name: str(b?.batsman?.name), runs: num(b?.r), balls: num(b?.b), fours: num(b?.['4s']), sixes: num(b?.['6s']), out: str(b?.['dismissal-text']) || 'not out' })).filter((b) => b.name),
    bowling: arr(i?.bowling).map((b): RealBowler => ({ name: str(b?.bowler?.name), overs: String(b?.o ?? '0'), maidens: num(b?.m), runs: num(b?.r), wickets: num(b?.w), economy: num(b?.eco) })).filter((b) => b.name),
  })).filter((i) => i.batting.length);
}

interface Saved { data: any; at: number }

export class RealScores {
  private db: Db;
  private url: string;
  private key: string | null;
  private jobs = new Map<string, Promise<Saved & { error: string | null }>>();
  constructor(db: Db, key = config.cricket.key, url = config.cricket.url) { this.db = db; this.key = key; this.url = url; }

  /** How long the match list may be reused: slower as the day's calls run out. */
  private async listAge(): Promise<number> {
    const saved = await this.read('usage');
    const midnight = DAY - (Date.now() % DAY);
    const usage = saved && Math.floor(saved.at / DAY) === Math.floor(Date.now() / DAY) ? saved.data : { used: 0, limit: config.cricket.dailyCalls };
    const left = Math.max(usage.limit - usage.used, 0);
    // Nothing left: keep what we have. At midnight the count above starts again from 0, which ends the wait.
    if (left < 2) return DAY;
    // 60% of what is left goes on the list, the rest on matches people open.
    return Math.min(Math.max(midnight / (left * 0.6), config.cricket.fastestMs), 30 * MINUTE);
  }

  private async read(key: string): Promise<Saved | null> {
    const [r] = await this.db.query('SELECT data, fetched_at FROM external_cache WHERE key = $1 AND data IS NOT NULL', [key]);
    return r ? { data: r.data, at: new Date(r.fetched_at).getTime() } : null;
  }

  private write(key: string, data: unknown) {
    return this.db.query(
      `INSERT INTO external_cache (key, data, fetched_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE SET data = excluded.data, fetched_at = now(), claimed_until = NULL`, [key, JSON.stringify(data)]);
  }

  private async call(path: string, params: Record<string, string>): Promise<any> {
    const res = await fetch(`${this.url}/${path}?${new URLSearchParams({ apikey: this.key!, offset: '0', ...params })}`, { signal: AbortSignal.timeout(10_000) });
    const body: any = await res.json().catch(() => null);
    if (num(body?.info?.hitsLimit)) await this.write('usage', { used: num(body.info.hitsToday), limit: num(body.info.hitsLimit) });
    // The address holds the key, so it must never reach a log or a reply.
    if (body?.status !== 'success') throw new Error(`${path}: ${str(body?.reason) || `the service answered ${res.status}`}`.replaceAll(this.key!, '***'));
    return body.data;
  }

  /**
   * A saved answer if it is young enough. Otherwise one instance claims the refresh and the
   * rest go on using the old answer. A failure is not retried for a minute.
   */
  private cached(key: string, maxAge: number, load: () => Promise<any>): Promise<Saved & { error: string | null }> {
    // Fans who ask while a refresh is under way wait for that one.
    let job = this.jobs.get(key);
    if (!job) this.jobs.set(key, (job = this.refresh(key, maxAge, load).finally(() => this.jobs.delete(key))));
    return job;
  }

  private async refresh(key: string, maxAge: number, load: () => Promise<any>): Promise<Saved & { error: string | null }> {
    const saved = await this.read(key);
    if (saved && Date.now() - saved.at < maxAge) return { ...saved, error: null };
    const [claim] = await this.db.query(
      `INSERT INTO external_cache (key, claimed_until) VALUES ($1, now() + interval '1 minute')
       ON CONFLICT (key) DO UPDATE SET claimed_until = excluded.claimed_until WHERE external_cache.claimed_until IS NULL OR external_cache.claimed_until < now() RETURNING key`, [key]);
    if (claim) {
      try {
        const data = await load();
        await this.write(key, data);
        return { data, at: Date.now(), error: null };
      } catch (e) { console.error('[real]', (e as Error).message); }
    }
    if (saved) return { ...saved, error: 'Showing the last scores received.' };
    return { data: null, at: Date.now(), error: 'The score service did not answer. It is tried again every minute.' };
  }

  async list(): Promise<RealList> {
    if (!this.key) return { configured: false, matches: [], updatedAt: null, error: null };
    const r = await this.cached('list', await this.listAge(), () => this.call('currentMatches', {}));
    const order = { live: 0, upcoming: 1, completed: 2 };
    const matches = arr(r.data).map(readMatch).filter((m) => m !== null).sort((a, b) => order[a.state] - order[b.state] || (a.startsAt ?? '').localeCompare(b.startsAt ?? ''));
    return { configured: true, matches, updatedAt: r.data ? new Date(r.at).toISOString() : null, error: r.error };
  }

  async detail(id: string): Promise<RealDetail> {
    const list = await this.list();
    // Only matches on the list can be opened, so made-up ids cannot use up the allowance.
    const match = list.matches.find((m) => m.id === id);
    if (!match) throw new HttpError(404, 'match_not_found', 'That match is no longer in the live feed.');
    const raw = id.slice(2);
    const age = await this.listAge();
    const started = match.state !== 'upcoming';
    const settled = match.state === 'completed' ? DAY : age;
    const [info, squad, card] = await Promise.all([
      this.cached(`info:${raw}`, started ? DAY : 30 * MINUTE, () => this.call('match_info', { id: raw })),
      this.cached(`squad:${raw}`, 6 * 60 * MINUTE, () => this.call('match_squad', { id: raw })),
      started ? this.cached(`card:${raw}`, settled, () => this.call('match_scorecard', { id: raw })) : null,
    ]);
    return { match, toss: readToss(info.data), squads: readSquads(squad.data), innings: readCard(card?.data), updatedAt: list.updatedAt };
  }

  prune() { return this.db.query(`DELETE FROM external_cache WHERE key LIKE '%:%' AND coalesce(fetched_at, claimed_until) < now() - interval '3 days'`); }
}
