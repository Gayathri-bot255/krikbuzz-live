/**
 * Real matches, ball by ball.
 *
 * service -> read and check -> Postgres -> bus -> WebSocket rooms. Real balls go into the same table, rooms and
 * replay as simulated ones, marked `source = 'cricbuzz'` so the simulator can never add to them.
 *
 * Fans never cause requests. A match is asked about only while someone watches it, by one instance at
 * a time, and no more often than the remaining allowance can keep up until the match ends.
 */
import type { Bus } from '../bus.ts';
import type { Db } from '../db.ts';
import { HttpError } from '../errors.ts';
import { dataLine } from '../ai/commentary.ts';
import { insertBalls, isRealId, PREDICTIONS_CLOSED, rowToBall } from '../store.ts';
import { oversText, runRate, type InningsCard } from '../../shared/cricket.ts';
import type { Ball, MatchInfo, RealDetail, RealList, RealMatch, TeamSquad, Toss } from '../../shared/types.ts';
import { NotAllowed, type CricbuzzClient, type Priority } from './client.ts';
import { FOLLOWED, follows, freshen, inOrder, legalAfter, readCards, readList, readLive, readPage, readSquads, squadsFromCards, type Delivery, type Live, type Page } from './read.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Older pages fetched at one time to close the gap since the last look. A page holds about 18 balls. */
const FILL_PAGES = 3;
/** About how long one ball takes, wickets and breaks between overs included. */
const BALL_MS = 42_000;
/** The newest balls of a batch get an AI line when that is available. The rest keep the plain one. */
const AI_LINES = 12;

/** Kept in matches.state. */
interface Saved {
  info: RealMatch;
  live: Live | null;
  cards: InningsCard[];
  /** Wickets and innings the stored scorecard covers, to know when it is out of date. */
  cardKey: string | null;
  cardFinal: boolean;
  squads: TeamSquad[] | null;
  /** Every page back to the first ball has been fetched. */
  updatedAt: number | null;
  nextAt: number | null;
  delayMs: number | null;
  problem: string | null;
}
type Row = { state: Saved; status: MatchInfo['status']; last_seq: number; game_start_seq: number };

const cardKey = (live: Live | null) => (live ? live.innings.map((i) => `${i.innings}:${i.wickets}`).join() : '');
const plain = (id: string) => id.replace(/^(c-|r-cb)/, '');
const names = (m: RealMatch) => m.teams.map((t) => t.name.toLowerCase().replace(/[^a-z0-9]/g, '')).sort().join('|');

const same = (a: RealMatch, b: RealMatch) => names(a) === names(b) && a.format === b.format && !!a.startsAt && !!b.startsAt && Math.abs(Date.parse(a.startsAt) - Date.parse(b.startsAt)) < 12 * HOUR;

/**
 * One list from both services. The same match in both is shown once: it opens the page with ball-by-ball,
 * and carries whichever score was read later.
 */
export function combine(other: RealList, mine: RealList): RealList {
  if (!mine.configured) return other;
  const used = new Set<RealMatch>();
  const newer = (other.updatedAt ?? '') > (mine.updatedAt ?? '');
  const matches = mine.matches.map((m) => {
    const twin = other.matches.find((o) => !used.has(o) && same(o, m));
    if (!twin) return m;
    used.add(twin);
    // A finished match never goes back to being live because the other list is behind.
    return newer && twin.scores.length && m.state !== 'completed' ? { ...m, scores: twin.scores, state: twin.state, status: twin.status } : m;
  }).concat(other.matches.filter((o) => !used.has(o)));
  const order = { live: 0, upcoming: 1, completed: 2 };
  matches.sort((a, b) => order[a.state] - order[b.state] || (a.startsAt ?? '').localeCompare(b.startsAt ?? '') * (a.state === 'completed' ? -1 : 1));
  return { configured: true, matches, updatedAt: [other.updatedAt, mine.updatedAt].filter(Boolean).sort().at(-1) ?? null, error: matches.length ? null : mine.error ?? other.error };
}

/**
 * Running totals, worked back from the live score: the service does not give a score with each ball.
 * `anchor` is the total after the newest delivery of each innings.
 */
export function totals(deliveries: Delivery[], anchor: (innings: 1 | 2) => { runs: number; wickets: number } | null): Map<string, { runs: number; wickets: number }> {
  const out = new Map<string, { runs: number; wickets: number }>();
  for (const innings of [1, 2] as const) {
    const list = deliveries.filter((d) => d.innings === innings).sort(inOrder);
    const known = anchor(innings);
    if (!known) continue;
    let { runs, wickets } = known;
    for (const d of list.reverse()) {
      out.set(d.sourceId, { runs: Math.max(runs, 0), wickets: Math.max(wickets, 0) });
      runs -= d.batRuns + d.extras;
      if (d.wicket) wickets--;
    }
  }
  return out;
}

export interface FeedOptions { onBalls?: (fresh: Ball[], opened: boolean) => void; onChange?: (id: string) => void; /** The second service's list. */ backup?: () => Promise<RealList> }

export class RealFeed {
  private db: Db;
  private bus: Bus;
  readonly api: CricbuzzClient;
  private opts: FeedOptions;
  /** When this instance should next look, so most ticks cost nothing. */
  private due = new Map<string, number>();
  private busy = new Map<string, Promise<void>>();
  private lists: Promise<unknown> | null = null;

  constructor(db: Db, bus: Bus, api: CricbuzzClient, opts: FeedOptions = {}) { this.db = db; this.bus = bus; this.api = api; this.opts = opts; }

  /* ---------- The list ---------- */

  private async saved(key: string): Promise<{ data: any; at: number } | null> {
    const [r] = await this.db.query('SELECT data, fetched_at FROM external_cache WHERE key = $1 AND data IS NOT NULL', [key]);
    return r ? { data: r.data, at: new Date(r.fetched_at).getTime() } : null;
  }

  /** One instance claims a refresh; the others go on with what is stored. A failure is tried again after ten minutes. */
  private async refresh(key: string, maxAge: number, load: () => Promise<any>) {
    const saved = await this.saved(key);
    if (saved && Date.now() - saved.at < maxAge) return saved;
    const [claim] = await this.db.query(
      `INSERT INTO external_cache (key, claimed_until) VALUES ($1, now() + interval '10 minutes')
       ON CONFLICT (key) DO UPDATE SET claimed_until = excluded.claimed_until WHERE external_cache.claimed_until IS NULL OR external_cache.claimed_until < now() RETURNING key`, [key]);
    if (!claim) return saved;
    try {
      const data = await load();
      await this.db.query('UPDATE external_cache SET data = $2, fetched_at = now(), claimed_until = NULL WHERE key = $1', [key, JSON.stringify(data)]);
      return { data, at: Date.now() };
    } catch (e) { this.log(e); return saved; }
  }

  /** On a bigger plan the lists are read more often, in proportion. */
  private get pace() { return Math.min(1, Math.max(1 / 60, 200 / Math.max(this.api.set.monthlyBudget, 1))); }

  /** Upcoming and recent once a day. That already gives the id of nearly every match; `live` finds the few it missed. */
  private async refreshLists() {
    const load = (type: string) => async () => readList(await this.api.get(`/matches/v1/${type}`, 'list'));
    const upcoming = await this.refresh('cb-upcoming', DAY * this.pace, load('upcoming'));
    await this.refresh('cb-recent', DAY * this.pace, load('recent'));
    const known = (upcoming?.data ?? []) as RealMatch[];
    const now = Date.now();
    const playing = known.some((m) => m.startsAt && Date.parse(m.startsAt) <= now && now - Date.parse(m.startsAt) < 9 * HOUR);
    await this.refresh('cb-live', (playing ? 6 * HOUR : DAY) * this.pace, load('live'));
  }

  async list(): Promise<RealList> {
    if (!this.api.on) return { configured: false, matches: [], updatedAt: null, error: null };
    this.lists ??= this.refreshLists().finally(() => { this.lists = null; });
    await this.lists;
    const kept = await Promise.all(['cb-upcoming', 'cb-recent', 'cb-live'].map((k) => this.saved(k)));
    const by = new Map<string, { m: RealMatch; at: number }>();
    const put = (m: RealMatch, at: number) => { const old = by.get(m.id); if (!old || (old.at <= at && !(old.m.state === 'completed' && m.state !== 'completed'))) by.set(m.id, { m, at }); };
    for (const k of kept) for (const m of (k?.data ?? []) as RealMatch[]) put(m, k!.at);
    // Matches someone has opened: the newest score of all, and kept after the service drops them from its lists.
    for (const r of await this.db.query(`SELECT state FROM matches WHERE source = 'cricbuzz' ORDER BY starts_at DESC NULLS LAST LIMIT 40`)) {
      const s = r.state as Saved;
      if (s.updatedAt) put(this.current(s), s.updatedAt);
    }
    const now = Date.now();
    const matches = [...by.values()].map(({ m }) => m)
      // Listed as upcoming long after it was due, and never seen since: nothing true can be said about it.
      .filter((m) => m.state !== 'upcoming' || !m.startsAt || now - Date.parse(m.startsAt) < 12 * HOUR)
      .map((m) => (m.state === 'upcoming' && m.startsAt && Date.parse(m.startsAt) < now ? { ...m, status: 'Due to have started. Open it for the score.' } : m));
    const times = [...by.values()].map((x) => x.at);
    return { configured: true, matches, updatedAt: times.length ? new Date(Math.max(...times)).toISOString() : null, error: times.length ? null : (await this.api.usage()).reason ?? 'The score service did not answer. It is tried again later.' };
  }

  /** The listed match, with the score from its own page. */
  private current(s: Saved): RealMatch {
    if (!s.live) return s.info;
    return { ...s.info, state: s.live.state, status: s.live.status, scores: s.live.innings.length ? s.live.innings.map((i) => ({ team: i.team, innings: 1, runs: i.runs, wickets: i.wickets, overs: oversText(i.legalBalls) })) : s.info.scores };
  }

  /** Tests and The Hundred: more innings or shorter overs than the ball-by-ball pages can hold, so a scorecard only. */
  async detail(id: string): Promise<RealDetail> {
    const match = (await this.list()).matches.find((m) => m.id === id);
    if (!match) throw new HttpError(404, 'match_not_found', 'That match is no longer in the live feed.');
    const base = `/mcenter/v1/${plain(id)}`;
    const age = match.state === 'completed' ? 3 * DAY : match.state === 'live' ? 2 * HOUR * this.pace : 12 * HOUR;
    const started = match.state !== 'upcoming';
    const card = started ? await this.refresh(`cb-card:${plain(id)}`, age, () => this.api.get(`${base}/${match.format === 'HUN' ? 'hscard' : 'scard'}`, 'open').then((r) => r ?? {})) : null;
    const teams = await this.refresh(`cb-teams:${plain(id)}`, 3 * DAY, () => this.api.get(`${base}/teams`, 'open').then((r) => r ?? {}));
    const innings = ((card?.data?.scorecard ?? []) as any[]).flatMap((i) => {
      // Read one at a time: a Test has four, and each is numbered as a first innings here only so it can be read.
      const [c] = readCards({ scorecard: [{ ...i, inningsid: 1 }] }, match.teams);
      return c ? [{ title: `${c.team} Inning ${i.inningsid > 2 ? 2 : 1}`, batting: c.batting.map((b) => ({ ...b, out: b.out ?? 'not out' })), bowling: c.bowling }] : [];
    });
    return { match, toss: null, squads: readSquads(teams?.data), innings, updatedAt: card ? new Date(card.at).toISOString() : (await this.list()).updatedAt };
  }

  /* ---------- One match ---------- */

  private second: { at: number; list: Promise<RealList> } | null = null;
  /** The second service's score, when it was read clearly later than ours. */
  private async backup(m: RealMatch, readAt: number | null): Promise<NonNullable<MatchInfo['real']>['backup']> {
    if (!this.opts.backup || m.state === 'completed' || Date.now() - (readAt ?? 0) < 2 * MINUTE) return null;
    if (!this.second || Date.now() - this.second.at > 30_000) this.second = { at: Date.now(), list: this.opts.backup() };
    const list = await this.second.list.catch((e) => { this.log(e); return null; });
    const twin = list?.matches.find((o) => same(o, m));
    if (!twin?.scores.length || !list!.updatedAt || Date.parse(list!.updatedAt) < (readAt ?? 0) + MINUTE) return null;
    return { source: 'CricketData.org', at: list!.updatedAt, status: twin.status, scores: twin.scores };
  }

  private async row(id: string): Promise<Row | null> {
    const [r] = await this.db.query(`SELECT state, status, last_seq, game_start_seq FROM matches WHERE id = $1 AND source = 'cricbuzz'`, [id]);
    return r ?? null;
  }

  /**
   * Makes sure a match has been loaded. Only matches on the list can be opened, so made-up ids cannot use up the allowance.
   * The first visitor waits for the service; everyone after that gets what is stored, and any refresh runs behind them.
   */
  async open(id: string, background: (work: Promise<unknown>) => void = () => {}): Promise<void> {
    let row = await this.row(id);
    if (!row) {
      const info = (await this.list()).matches.find((m) => m.id === id);
      if (!info) throw new HttpError(404, 'match_not_found', 'No match with that id.');
      const state: Saved = { info, live: null, cards: [], cardKey: null, cardFinal: false, squads: null, updatedAt: null, nextAt: Date.now(), delayMs: null, problem: null };
      await this.db.query(
        `INSERT INTO matches (id, title, venue, state, status, starts_at, source) VALUES ($1,$2,$3,$4,$5,$6,'cricbuzz') ON CONFLICT DO NOTHING`,
        [id, info.teams.map((t) => t.name).join(' v '), info.venue, JSON.stringify(state), info.state, info.startsAt]);
      row = (await this.row(id))!;
    }
    if (row.state.updatedAt === null) await this.touch(id);
    else if (row.state.nextAt !== null && row.state.nextAt <= Date.now()) background(this.touch(id));
  }

  /** Called every few seconds for each match somebody is watching. Asks the service only when it is time. */
  touch(id: string): Promise<void> {
    if (!this.api.on || !isRealId(id) || (this.due.get(id) ?? 0) > Date.now()) return this.busy.get(id) ?? Promise.resolve();
    let job = this.busy.get(id);
    if (!job) this.busy.set(id, (job = this.turn(id).catch((e) => this.log(e)).finally(() => this.busy.delete(id))));
    return job;
  }

  private async turn(id: string) {
    const row = await this.row(id);
    if (!row) return;
    const { nextAt } = row.state;
    // Another instance may have looked since: go by the stored time, and check again no later than in 15 seconds.
    if (nextAt === null || nextAt > Date.now()) { this.due.set(id, Math.min(nextAt ?? Infinity, Date.now() + 15_000)); return; }
    const [claim] = await this.db.query(
      `UPDATE matches SET sim_lease_until = now() + interval '60 seconds' WHERE id = $1 AND source = 'cricbuzz' AND (sim_lease_until IS NULL OR sim_lease_until < now()) RETURNING id`, [id]);
    if (!claim) { this.due.set(id, Date.now() + 3000); return; }
    try { await this.poll(id); } finally { await this.db.query('UPDATE matches SET sim_lease_until = NULL WHERE id = $1', [id]); }
  }

  private async poll(id: string) {
    const before = (await this.row(id))!;
    const first = before.state.updatedAt === null;
    const path = `/mcenter/v1/${plain(id)}`;
    const priority: Priority = before.status === 'live' ? 'live' : 'open';
    let next = { ...before.state };
    try {
      const raw = await this.api.get(`${path}/comm`, priority);
      const live = raw ? readLive(raw, next.info) : null;
      next = { ...next, live: live ?? next.live, updatedAt: Date.now(), problem: null };
      let page = raw ? readPage(raw) : { deliveries: [], before: null };
      const received = Date.now();
      if (!page.deliveries.length && live && !(await this.upToDate(id, live))) page = await this.pastTalk(path, page, live, priority).catch((e) => { this.log(e); return page; });
      let found = page.deliveries;
      if (found.length) found = await this.close(id, path, found, page.before, live, first);
      next = await this.extras(id, path, next, first);
      await this.store(id, found, next, received, first);
    } catch (e) {
      this.log(e);
      const until = e instanceof NotAllowed ? e.until : Date.now() + 10 * MINUTE;
      await this.keep(id, { ...next, nextAt: Math.max(Date.now() + MINUTE, Math.min(until, Date.now() + HOUR)), problem: `${e instanceof NotAllowed ? e.message : 'The score service did not answer.'} ${next.updatedAt ? 'Showing the last score received.' : ''}`.trim() });
    }
    this.opts.onChange?.(id);
  }

  /** Whether the newest ball bowled is stored already. */
  private async upToDate(id: string, live: Live) {
    const now = live.innings.at(-1);
    if (!now) return true;
    const [last] = (await this.db.query('SELECT innings, score_legal_balls AS legal FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1', [id])) as any[];
    return !!last && last.innings === now.innings && last.legal >= now.legalBalls;
  }

  /** After a match, and in breaks, the newest page can be all interviews and notes. Reads back to the last page with balls. */
  private async pastTalk(path: string, page: Page, live: Live, priority: Priority): Promise<Page> {
    const innings = live.innings.at(-1)?.innings;
    for (let i = 0; i < FILL_PAGES && innings && !page.deliveries.length && page.before !== null; i++) {
      const older = readPage(await this.api.get(`${path}/comm`, priority, { iid: innings, tms: page.before }));
      if (older.before === null || older.before >= page.before) break;
      page = older;
    }
    return page;
  }

  /** Fetches older pages until they meet the balls already stored, so nothing is missing in between. */
  private async close(id: string, path: string, found: Delivery[], before: number | null, live: Live | null, first: boolean): Promise<Delivery[]> {
    const [last] = (await this.db.query('SELECT source_id, innings, score_legal_balls AS legal FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1', [id])) as any[];
    const meets = () => {
      const [oldest] = found;
      if (last && found.some((d) => d.sourceId === last.source_id)) return true;
      if (last && oldest.innings === last.innings && oldest.count <= last.legal + 1) return true;
      return oldest.innings === 1 && oldest.count === 1;
    };
    // A match opened part-way: one older page is enough to show the last few overs. A finished one: none.
    const pages = last ? FILL_PAGES : first && live?.state === 'live' ? 1 : 0;
    try {
      for (let i = 0; i < pages && before !== null && !meets(); i++) {
        const older = await this.older(path, found[0].innings, before, 'live');
        if (!older.deliveries.length) break;
        found = [...older.deliveries.filter((d) => !found.some((f) => f.sourceId === d.sourceId)), ...found].sort(inOrder);
        before = older.before;
      }
    } catch (e) { this.log(e); } // a gap is better than losing the balls already in hand; coverage says so
    return found;
  }

  /** The page before `before`. Without the innings number the service ignores the time stamp. */
  private async older(path: string, innings: 1 | 2, before: number, priority: Priority) {
    let page = readPage(await this.api.get(`${path}/comm`, priority, { iid: innings, tms: before }));
    if (!page.deliveries.length && innings === 2) page = readPage(await this.api.get(`${path}/comm`, priority, { iid: 1, tms: before }));
    return page;
  }

  /** The scorecard and squads: only when missing, or when a wicket has made the scorecard out of date. */
  private async extras(id: string, path: string, s: Saved, first: boolean): Promise<Saved> {
    const state = s.live?.state ?? s.info.state;
    const started = !!s.live?.innings.length;
    const over = state === 'completed';
    try {
      if (started && !s.cardFinal && (over || (s.cardKey !== cardKey(s.live) && (first || !(await this.allStored(id, s.live!)))))) {
        const cards = readCards(await this.api.get(`${path}/scard`, 'open'), s.info.teams);
        if (cards.length) s = { ...s, cards, cardKey: cardKey(s.live), cardFinal: over };
      }
      const named = s.squads?.some((t) => t.players.some((p) => p.playing !== null));
      if (!s.squads || (!named && s.live?.toss)) {
        const squads = readSquads(await this.api.get(`${path}/teams`, 'open'));
        s = { ...s, squads: squads.length ? squads : s.squads ?? [] };
      }
    } catch (e) { this.log(e); }
    return s;
  }

  private async covered(id: string): Promise<{ innings: 1 | 2; stored: number }[]> {
    return this.db.query('SELECT innings::int AS innings, count(*) FILTER (WHERE legal)::int AS stored FROM balls WHERE match_id = $1 GROUP BY innings ORDER BY innings', [id]);
  }
  private async allStored(id: string, live: Live) {
    const have = await this.covered(id);
    // The newest over or two may not be stored yet at this point.
    return live.innings.every((i) => (have.find((h) => h.innings === i.innings)?.stored ?? 0) >= i.legalBalls - 30);
  }

  private keep(id: string, s: Saved) {
    this.due.set(id, s.nextAt === null ? Date.now() + 15_000 : Math.min(s.nextAt, Date.now() + 15_000));
    return this.db.query('UPDATE matches SET state = $2, status = $3 WHERE id = $1', [id, JSON.stringify(s), s.live?.state ?? s.info.state]);
  }

  /** How long until the next look: what is left of today's allowance, spread over what is left of the match. */
  private async nextLook(s: Saved): Promise<number | null> {
    const state = s.live?.state ?? s.info.state;
    const now = Date.now();
    if (state === 'completed') return s.cardFinal ? null : now + 30 * MINUTE;
    if (state === 'upcoming') {
      const start = s.info.startsAt ? Date.parse(s.info.startsAt) : now;
      return start > now ? Math.max(Math.min(start, now + 6 * HOUR), now + 10 * MINUTE) : now + 20 * MINUTE;
    }
    const left = await this.api.allowance('live');
    if (left < 1) return Math.min((Math.floor(now / DAY) + 1) * DAY, now + HOUR);
    const limit = (FOLLOWED[s.info.format] ?? 20) * 6;
    const played = s.live?.innings ?? [];
    const balls = played.length > 1 ? limit - played[1].legalBalls : 2 * limit - (played[0]?.legalBalls ?? 0);
    const untilMidnight = DAY - (now % DAY);
    // A look costs about two requests: the newest page, and one older page to join it to what is stored.
    return now + Math.min(Math.max(Math.min(Math.max(balls, 6) * BALL_MS, untilMidnight) / Math.max(left / 2, 1), this.api.set.fastestMs), 30 * MINUTE);
  }

  private toBalls(id: string, found: Delivery[], s: Saved, scoreOf: Map<string, { runs: number; wickets: number }>): (Ball & { sourceId: string })[] {
    const live = s.live;
    const over = live?.state === 'completed';
    const two = !!live?.innings.some((i) => i.innings === 2);
    const team = (innings: 1 | 2) => live?.innings.find((i) => i.innings === innings)?.team;
    const batting = (innings: 1 | 2) => team(innings) ?? s.info.teams.find((t) => t.name !== team(innings === 1 ? 2 : 1))!.name;
    const target = live?.target ?? (live?.innings[0]?.innings === 1 && two ? live.innings[0].runs + 1 : null);
    return found.map((d, i) => {
      const next = found[i + 1];
      const legal = d.extraType !== 'wide' && d.extraType !== 'noball';
      const score = scoreOf.get(d.sourceId) ?? { runs: 0, wickets: 0 };
      const legalNow = legalAfter(d);
      const newest = !next;
      const ends = next ? next.innings !== d.innings : over || (d.innings === 1 && two);
      const gameEnd = newest && over;
      const partner = newest && !d.wicket && !over ? live?.batters.find((b) => b.name !== d.batter)?.name : undefined;
      const [overNo, ballNo] = [Math.floor((d.count - 1) / 6) + 1, ((d.count - 1) % 6) + 1];
      return {
        type: 'ball', matchId: id, seq: 0, game: 1, innings: d.innings, over: overNo, ball: ballNo, label: `${overNo - 1}.${ballNo}`, legal,
        battingTeam: batting(d.innings), bowlingTeam: s.info.teams.find((t) => t.name !== batting(d.innings))!.name,
        batter: d.batter, nonStriker: partner ?? '', bowler: d.bowler, runs: d.batRuns + d.extras, batRuns: d.batRuns, extras: d.extras, extraType: d.extraType, wicket: d.wicket,
        freeHit: false, shot: null, region: null, length: '', // not in the feed, so left empty rather than guessed
        score: { ...score, legalBalls: legalNow, overs: oversText(legalNow), runRate: runRate(score.runs, legalNow), target: d.innings === 2 ? target : null },
        inningsEnd: ends, gameEnd, result: gameEnd ? live!.status : null, commentary: null, commentarySource: null, at: new Date(d.time).toISOString(), sourceId: d.sourceId,
      };
    });
  }

  /**
   * Writes a batch in one transaction, then publishes it. New balls get the next numbers. A ball the
   * service has changed keeps its number and goes out as a correction. If something new belongs
   * before a ball already stored, the match is numbered again from the next free number, so order always holds.
   */
  private async store(id: string, found: Delivery[], s: Saved, received: number, first: boolean, renumber = false) {
    const anchor = (innings: 1 | 2) => s.live?.innings.find((i) => i.innings === innings) ?? null;
    const batch = this.toBalls(id, found, s, totals(found, anchor)).map((b) => ({ ...b, commentary: dataLine(b), commentarySource: 'data' as const }));
    const out = await this.db.tx(async (sql) => {
      const [m] = await sql.query('SELECT last_seq, game_start_seq FROM matches WHERE id = $1 FOR UPDATE', [id]);
      const rows = await sql.query('SELECT * FROM balls WHERE match_id = $1 ORDER BY seq', [id]);
      const stored = new Map(rows.map((r: any) => [r.source_id as string, rowToBall(r)]));
      const unclear = found.filter((d) => !d.sure && !stored.has(d.sourceId));
      if (unclear.length) console.warn(`[cricbuzz] wording not known for ${unclear.length} balls of ${id}: ${unclear.map((d) => d.sourceId).join(', ')}`);
      const time = (sourceId: string) => { const [i, t] = sourceId.split(':').map(Number); return i * 1e14 + t; };
      const newestStored = Math.max(0, ...[...stored.keys()].map(time));
      const oldestFound = batch.length ? time(batch[0].sourceId) : Infinity;
      const fresh = batch.filter((b) => !stored.has(b.sourceId));
      const same = (a: Ball, b: Ball) => JSON.stringify([a.runs, a.batRuns, a.extraType, a.wicket, a.batter, a.bowler, a.over, a.ball, a.score, a.inningsEnd, a.gameEnd]) === JSON.stringify([b.runs, b.batRuns, b.extraType, b.wicket, b.batter, b.bowler, b.over, b.ball, b.score, b.inningsEnd, b.gameEnd]);
      const changed = batch.filter((b) => stored.has(b.sourceId) && !same(stored.get(b.sourceId)!, b)).map((b) => {
        const old = stored.get(b.sourceId)!;
        const words = dataLine(old) !== b.commentary; // the line is rewritten only if the event itself changed
        return { ...b, seq: old.seq, nonStriker: b.nonStriker || old.nonStriker, ...(words ? {} : { commentary: old.commentary, commentarySource: old.commentarySource as 'data' }) };
      });
      // Inside the stretch just read, a stored ball that is no longer there has been withdrawn.
      const gone = batch.length ? [...stored].filter(([k]) => time(k) >= oldestFound && !batch.some((b) => b.sourceId === k)).map(([k, b]) => ({ k, seq: b.seq })) : [];
      const inBetween = renumber || (stored.size > 0 && fresh.some((b) => time(b.sourceId) < newestStored));
      let lastSeq = m.last_seq as number;
      let start = m.game_start_seq as number;
      if (inBetween) {
        const all = new Map<string, Ball & { sourceId: string }>([...stored].map(([k, b]) => [k, { ...b, sourceId: k }]));
        gone.forEach((g) => all.delete(g.k));
        for (const b of batch) all.set(b.sourceId, b);
        const list = [...all.values()].sort((a, b) => time(a.sourceId) - time(b.sourceId));
        start = lastSeq + 1;
        await sql.query('DELETE FROM balls WHERE match_id = $1', [id]);
        await insertBalls(sql, id, list.map((b) => ({ ...b, seq: ++lastSeq })));
      } else {
        fresh.forEach((b) => { b.seq = ++lastSeq; });
        const drop = [...changed.map((b) => b.seq), ...gone.map((g) => g.seq)];
        if (drop.length) await sql.query('DELETE FROM balls WHERE match_id = $1 AND seq = ANY($2::int[])', [id, drop]);
        if (fresh.length || changed.length) await insertBalls(sql, id, [...changed, ...fresh]);
      }
      const newest = fresh.at(-1);
      const next: Saved = { ...s, delayMs: newest && !first && !renumber ? Math.max(0, received - Date.parse(newest.at)) : s.delayMs };
      next.nextAt = null;
      await sql.query(
        `UPDATE matches SET state = $2, status = $3, last_seq = $4, game_start_seq = $5, toss_decision = $6 WHERE id = $1`,
        [id, JSON.stringify(next), next.live?.state ?? next.info.state, lastSeq, start, next.live?.toss?.decision ?? null]);
      return { fresh: inBetween ? [] : fresh, changed: inBetween ? [] : changed, gone: inBetween ? [] : gone, next };
    });
    // After the commit: the allowance is read here, once this batch has been paid for.
    await this.keep(id, { ...out.next, nextAt: await this.nextLook(out.next) });
    const bare = ({ sourceId: _, ...b }: Ball & { sourceId?: string }): Ball => b;
    for (const c of out.changed) this.bus.publish(id, { type: 'correction', seq: c.seq, ball: bare(c) });
    for (const g of out.gone) this.bus.publish(id, { type: 'correction', seq: g.seq, ball: null });
    const fresh = out.fresh.map(bare);
    for (const b of fresh) this.bus.publish(id, b);
    if (fresh.length) this.opts.onBalls?.(fresh.slice(-AI_LINES), first);
  }

  /**
   * Every ball of a match, back to the first. Costs about one request for 18 balls, so an admin asks for it.
   * The admin login is public, for reviewers, so this may use only half of a day's budget.
   * It stops early if the allowance runs out, and keeps what it has.
   */
  async loadAll(id: string): Promise<{ balls: number; complete: boolean }> {
    const row = await this.row(id);
    if (!row) throw new HttpError(404, 'match_not_found', 'No match with that id.');
    const [claim] = await this.db.query(
      `UPDATE matches SET sim_lease_until = now() + interval '4 minutes' WHERE id = $1 AND (sim_lease_until IS NULL OR sim_lease_until < now()) RETURNING id`, [id]);
    if (!claim) throw new HttpError(409, 'busy', 'This match is being refreshed. Try again in a minute.');
    try {
      const path = `/mcenter/v1/${plain(id)}`;
      let raw: any;
      try { raw = await this.api.get(`${path}/comm`, 'list'); } catch (e) { throw new HttpError(503, 'score_service', (e as Error).message); }
      if (!raw) throw new HttpError(409, 'no_balls', 'The score service has no ball-by-ball for this match.');
      const live = readLive(raw, row.state.info);
      let page = readPage(raw);
      if (!page.deliveries.length) page = await this.pastTalk(path, page, live, 'list').catch((e) => { this.log(e); return page; });
      let { deliveries: found, before } = page;
      const begun = () => found.length > 0 && found[0].innings === 1 && found[0].count === 1;
      try {
        while (!begun() && before !== null && found.length) {
          const older = await this.older(path, found[0].innings, before, 'list');
          const more = older.deliveries.filter((d) => !found.some((f) => f.sourceId === d.sourceId));
          if (!more.length) break;
          found = [...more, ...found].sort(inOrder);
          before = older.before;
        }
      } catch (e) { this.log(e); }
      const s = await this.extras(id, path, { ...row.state, live, updatedAt: Date.now(), problem: null }, false);
      if (found.length) await this.store(id, found, s, Date.now(), false, true);
      this.opts.onChange?.(id);
      return { balls: found.length, complete: begun() && found.every((d, i) => !i || d.innings !== found[i - 1].innings || follows(found[i - 1], d)) };
    } finally { await this.db.query('UPDATE matches SET sim_lease_until = NULL WHERE id = $1', [id]); }
  }

  /* ---------- What the pages read ---------- */

  private overLines(balls: Ball[], card: InningsCard): InningsCard['overLines'] {
    const by = new Map<number, Ball[]>();
    for (const b of balls) if (b.innings === card.innings) by.set(b.over, [...(by.get(b.over) ?? []), b]);
    // Only overs with every ball stored: part of an over would read as a cheap one.
    return [...by].filter(([over, l]) => l.filter((b) => b.legal).length === Math.min(6, card.legalBalls - (over - 1) * 6) && l[0].ball === 1).sort((a, b) => a[0] - b[0])
      .map(([over, l]) => ({ over, runs: l.reduce((n, b) => n + b.runs, 0), wickets: l.filter((b) => b.wicket).length, bowler: l.at(-1)!.bowler }));
  }

  async match(id: string): Promise<MatchInfo> {
    const row = await this.row(id);
    if (!row) throw new HttpError(404, 'match_not_found', 'No match with that id.');
    const s = row.state;
    const m = this.current(s);
    const balls = (await this.db.query('SELECT * FROM balls WHERE match_id = $1 ORDER BY seq', [id])).map(rowToBall);
    const cards = freshen(s.cards, s.live, m.teams).map((c) => ({ ...c, overLines: this.overLines(balls, c) }));
    const have = await this.covered(id);
    const captain = (name: string) => s.squads?.find((t) => t.team === name)?.players.find((p) => p.captain)?.name ?? '';
    const toss: Toss | null = s.live?.toss ?? null;
    return {
      id, title: m.teams.map((t) => t.name).join(' v '), venue: m.venue, format: m.format, status: m.state, startsAt: m.startsAt,
      teams: m.teams.map((t) => ({ ...t, captain: captain(t.name) })) as MatchInfo['teams'], toss, tossAt: null,
      scores: cards.map((c) => ({ team: c.team, runs: c.runs, wickets: c.wickets, overs: c.overs })), result: m.state === 'completed' ? m.status : null,
      lastSeq: row.last_seq, game: 1, gameStartSeq: row.game_start_seq, nextOver: null, latest: balls.at(-1) ?? null,
      real: {
        source: 'Cricbuzz', series: m.series ?? '', status: m.status, overs: FOLLOWED[m.format] ?? 20, ballsLeft: s.live?.ballsLeft ?? null, target: cards[1]?.target ?? null,
        updatedAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : null, nextAt: s.nextAt ? new Date(s.nextAt).toISOString() : null, delayMs: s.delayMs, cards,
        coverage: cards.map((c) => ({ innings: c.innings, stored: have.find((h) => h.innings === c.innings)?.stored ?? 0, bowled: c.legalBalls })), predictionsClosed: PREDICTIONS_CLOSED, problem: s.problem, backup: await this.backup(m, s.updatedAt),
      },
    };
  }

  async squads(id: string): Promise<TeamSquad[]> {
    const row = await this.row(id);
    if (!row) return [];
    if (row.state.squads?.length) return row.state.squads;
    return squadsFromCards(freshen(row.state.cards, row.state.live, row.state.info.teams), row.state.info.teams);
  }

  private log(e: unknown) { console.error('[cricbuzz]', (e as Error).message); }
}
