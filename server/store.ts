/** All reads and writes of match data. SQL lives here and nowhere else. */
import { randomUUID } from 'node:crypto';
import type { Db, Sql } from './db.ts';
import { config } from './config.ts';
import { HttpError } from './errors.ts';
import { isOverOpen, newGame, nextBall, tossUp, type Forced, type Sides, type SimState, type Step } from './engine.ts';
import { DEMO_TEAMS, FIXTURES, TEAMS, eleven } from './teams.ts';
import { bucketFor, nextOverAfter, oversText, pointsFor, runRate, scorecard } from '../shared/cricket.ts';
import { BUCKETS, type Ball, type Bucket, type ChatMessage, type GameResult, type PastGame, type Standing, type Toss, type InningsSummary, type LeaderRow, type MatchInfo, type Prediction, type TeamSquad } from '../shared/types.ts';

export const rowToBall = (r: any): Ball => ({
  type: 'ball', matchId: r.match_id, seq: r.seq, game: r.game, innings: r.innings, over: r.over_no, ball: r.ball_no,
  label: `${r.over_no - 1}.${r.ball_no}`, legal: r.legal, battingTeam: r.batting_team, bowlingTeam: r.bowling_team,
  batter: r.batter, nonStriker: r.non_striker, bowler: r.bowler,
  runs: r.bat_runs + r.extras, batRuns: r.bat_runs, extras: r.extras, extraType: r.extra_type,
  wicket: r.wicket_kind ? { kind: r.wicket_kind, player: r.player_out, fielder: r.fielder } : null,
  freeHit: r.free_hit, shot: r.shot, region: r.region, length: r.length,
  score: {
    runs: r.score_runs, wickets: r.score_wickets, legalBalls: r.score_legal_balls,
    overs: oversText(r.score_legal_balls), runRate: runRate(r.score_runs, r.score_legal_balls), target: r.target,
  },
  inningsEnd: r.innings_end, gameEnd: r.game_end, result: r.result,
  commentary: r.commentary, commentarySource: r.commentary_source, at: new Date(r.bowled_at).toISOString(),
});

/** Many balls in one statement. `sourceId` is set on real balls only. */
export async function insertBalls(sql: Sql, matchId: string, balls: (Ball & { sourceId?: string })[]) {
  await sql.query(
    `INSERT INTO balls (match_id, seq, game, innings, over_no, ball_no, legal, batting_team, bowling_team, batter, non_striker, bowler,
       bat_runs, extras, extra_type, wicket_kind, player_out, fielder, free_hit, shot, region, length,
       score_runs, score_wickets, score_legal_balls, target, innings_end, game_end, result, commentary, commentary_source, bowled_at, source_id)
     SELECT $1, * FROM jsonb_to_recordset($2::jsonb) AS x(seq int, game int, innings smallint, over_no smallint, ball_no smallint, legal boolean, batting_team text, bowling_team text,
       batter text, non_striker text, bowler text, bat_runs smallint, extras smallint, extra_type text, wicket_kind text, player_out text, fielder text, free_hit boolean, shot text, region text, length text,
       score_runs smallint, score_wickets smallint, score_legal_balls smallint, target smallint, innings_end boolean, game_end boolean, result text, commentary text, commentary_source text, bowled_at timestamptz, source_id text)`,
    [matchId, JSON.stringify(balls.map((b) => ({
      seq: b.seq, game: b.game, innings: b.innings, over_no: b.over, ball_no: b.ball, legal: b.legal, batting_team: b.battingTeam, bowling_team: b.bowlingTeam, batter: b.batter, non_striker: b.nonStriker, bowler: b.bowler,
      bat_runs: b.batRuns, extras: b.extras, extra_type: b.extraType, wicket_kind: b.wicket?.kind ?? null, player_out: b.wicket?.player ?? null, fielder: b.wicket?.fielder ?? null, free_hit: b.freeHit, shot: b.shot, region: b.region, length: b.length,
      score_runs: b.score.runs, score_wickets: b.score.wickets, score_legal_balls: b.score.legalBalls, target: b.score.target, innings_end: b.inningsEnd, game_end: b.gameEnd, result: b.result, commentary: b.commentary, commentary_source: b.commentarySource, bowled_at: b.at, source_id: b.sourceId ?? null,
    })))]);
}

/** Real balls arrive minutes late, so an over can be finished before this server hears it began. No fair lock is possible. */
export const PREDICTIONS_CLOSED = 'Real scores arrive minutes late, so an over may already be bowled before its predictions could be locked. Predictions run on the simulated match, where the lock is exact.';

export interface Bowled {
  ball: Ball;
  overDone: Step['overDone'];
  /** The toss of the game this ball belongs to. */
  toss: Toss | null;
}

export const isRealId = (id: string) => id.startsWith('c-');

const MINUTE = 60_000;
/** Fixtures start 20 minutes apart and last about 21, so one is always live beside the demo match. */
const FIXTURE_GAP = 20 * MINUTE;
const TOSS_BEFORE = 30 * MINUTE;
const UPCOMING = 4;
const RESULTS_SHOWN = 4;
/** How long after a ball was due another instance waits before taking over. */
export const LEASE_SLACK = 400;
/** About an hour of the demo match, or six games. */
const CATCH_UP = 1500;

export class Store {
  db: Db;
  constructor(db: Db) { this.db = db; }

  /** Answers for `c-` ids: matches played for real, whose data comes from a score service. */
  real?: { match(id: string): Promise<MatchInfo>; squads(id: string): Promise<TeamSquad[]> };

  /** The two playing XIs of each match, which never change once the match exists. */
  private sides = new Map<string, Sides>();

  /** Teams, players and the demo match. Safe to run on every start. */
  async seed() {
    for (const t of Object.values(TEAMS)) {
      await this.db.query('INSERT INTO teams VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [t.short, t.name, t.ground]);
      await this.db.query(
        `INSERT INTO players SELECT $1, * FROM jsonb_to_recordset($2::jsonb) AS x(no smallint, name text, role text) ON CONFLICT DO NOTHING`,
        [t.short, JSON.stringify(t.players)]);
    }
    await this.db.query(`INSERT INTO settings VALUES ('fixtures', '{"made":0,"lastStart":0}') ON CONFLICT DO NOTHING`);
    await this.db.tx((sql) => this.createMatch(sql, { id: 'demo', teams: DEMO_TEAMS, status: 'live', startsAt: null }));
    // A demo match stored before tosses existed: record who is batting first in its current game.
    await this.db.query(
      `UPDATE matches SET toss_decision = 'bat', toss_winner = CASE WHEN ((state->>'batting')::int = 0) = (state->>'innings' = '1') THEN home_team ELSE away_team END
       WHERE id = 'demo' AND toss_winner IS NULL`);
  }

  private async createMatch(sql: Sql, m: { id: string; teams: readonly [string, string]; status: 'live' | 'upcoming'; startsAt: Date | null }) {
    const [home, away] = m.teams.map((t) => TEAMS[t]);
    const toss = m.startsAt ? null : tossUp();
    await sql.query(
      `INSERT INTO matches (id, title, venue, state, status, loops, home_team, away_team, starts_at, toss_winner, toss_decision)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (id) DO UPDATE SET home_team = excluded.home_team, away_team = excluded.away_team, loops = excluded.loops`,
      [m.id, `${home.name} v ${away.name}`, home.ground, JSON.stringify(newGame(1, toss ?? undefined)), m.status, m.id === 'demo', home.short, away.short,
        m.startsAt, toss ? m.teams[toss.winner] : null, toss?.decision ?? null]);
    for (const t of [home, away]) {
      const rows = t.players.map((p) => ({ no: p.no, playing: p.no <= 11, captain: p.no === t.captain, keeper: p.role === 'Wicketkeeper' }));
      await sql.query(
        `INSERT INTO match_squads SELECT $1, $2, * FROM jsonb_to_recordset($3::jsonb) AS x(no smallint, playing boolean, captain boolean, keeper boolean) ON CONFLICT DO NOTHING`,
        [m.id, t.short, JSON.stringify(rows)]);
    }
  }

  /**
   * Moves the fixture list along: adds upcoming matches, holds tosses, starts matches that are due.
   * Every instance calls this; the row lock on the counter means each step happens once.
   * Returns the ids of matches that changed.
   */
  keepFixtures(now = new Date()): Promise<string[]> {
    return this.db.tx(async (sql) => {
      const [{ value }] = await sql.query(`SELECT value FROM settings WHERE key = 'fixtures' FOR UPDATE`);
      const book = value as { made: number; lastStart: number };
      const changed: string[] = [];
      const [{ n }] = await sql.query(`SELECT count(*)::int AS n FROM matches WHERE status = 'upcoming' AND source = 'sim'`);
      for (let i = n; i < UPCOMING; i++) {
        // The very first fixture starts at once. After that, on the next free 20-minute mark.
        // If the list has run dry because nothing was running, begin with the one that should be live now.
        const start = book.made === 0 ? now.getTime() : book.lastStart < now.getTime() - FIXTURE_GAP ? Math.floor(now.getTime() / FIXTURE_GAP) * FIXTURE_GAP : (Math.floor(Math.max(book.lastStart, now.getTime()) / FIXTURE_GAP) + 1) * FIXTURE_GAP;
        const id = `m-${++book.made}`;
        await this.createMatch(sql, { id, teams: FIXTURES[(book.made - 1) % FIXTURES.length] as [string, string], status: 'upcoming', startsAt: new Date(start) });
        book.lastStart = start;
        changed.push(id);
      }
      if (n < UPCOMING) await sql.query(`UPDATE settings SET value = $1 WHERE key = 'fixtures'`, [JSON.stringify(book)]);

      const due = await sql.query(
        `SELECT id, home_team, away_team FROM matches WHERE status = 'upcoming' AND source = 'sim' AND toss_winner IS NULL AND starts_at <= $1`, [new Date(now.getTime() + TOSS_BEFORE)]);
      for (const m of due) {
        const toss = tossUp();
        await sql.query('UPDATE matches SET toss_winner = $2, toss_decision = $3, state = $4 WHERE id = $1',
          [m.id, toss.winner === 0 ? m.home_team : m.away_team, toss.decision, JSON.stringify(newGame(1, toss))]);
        changed.push(m.id);
      }
      const started = await sql.query(`UPDATE matches SET status = 'live' WHERE status = 'upcoming' AND source = 'sim' AND starts_at <= $1 RETURNING id`, [now]);
      return [...new Set([...changed, ...started.map((m) => m.id)])];
    });
  }

  /** Simulated matches only: these are the ones the simulator bowls. */
  async liveMatches(): Promise<{ id: string; loops: boolean }[]> {
    return this.db.query(`SELECT id, loops FROM matches WHERE status = 'live' AND source = 'sim'`);
  }

  private async sidesOf(matchId: string): Promise<Sides> {
    let s = this.sides.get(matchId);
    if (!s) {
      const [m] = await this.db.query('SELECT home_team, away_team, source FROM matches WHERE id = $1', [matchId]);
      if (!m) throw new HttpError(404, 'match_not_found', 'No match with that id.');
      // Every way of bowling a ball asks for the sides first, so this is what keeps made-up balls out of real matches.
      if (m.source !== 'sim') throw new HttpError(409, 'real_match', 'This is a real match. Only simulated matches can be bowled from here.');
      s = [eleven(TEAMS[m.home_team]), eleven(TEAMS[m.away_team])];
      this.sides.set(matchId, s);
    }
    return s;
  }

  /** Both full squads. Who is in the XI stays null until the toss. */
  async squads(matchId: string): Promise<TeamSquad[]> {
    if (this.real && isRealId(matchId)) return this.real.squads(matchId);
    const rows = await this.db.query(
      `SELECT s.*, p.name, p.role, t.name AS team_name, m.toss_winner IS NOT NULL AS tossed
       FROM match_squads s JOIN players p ON p.team = s.team AND p.squad_no = s.squad_no JOIN teams t ON t.short = s.team JOIN matches m ON m.id = s.match_id
       WHERE s.match_id = $1 AND s.team IN (m.home_team, m.away_team) ORDER BY s.team = m.home_team DESC, s.squad_no`, [matchId]);
    const out: TeamSquad[] = [];
    for (const r of rows as any[]) {
      if (out.at(-1)?.short !== r.team) out.push({ team: r.team_name, short: r.team, players: [] });
      out.at(-1)!.players.push({ no: r.squad_no, name: r.name, role: r.role, captain: r.captain, keeper: r.keeper, playing: r.tossed ? r.playing : null });
    }
    return out;
  }

  /**
   * Bowl one delivery. One transaction, holding the match row lock, does all of:
   * next seq, ball insert, state update, and scoring the over if it just ended.
   * Because predictions take the same lock, an over can never start mid-prediction.
   * When another instance holds the simulator lease, nothing is bowled and `waitMs` says when it expires.
   */
  async bowl(matchId: string, opts: { owner: string; leaseMs?: number; forced?: Forced; manual?: boolean }): Promise<Bowled | { waitMs: number }> {
    const sides = await this.sidesOf(matchId);
    return this.db.tx(async (sql) => {
      const [m] = await sql.query('SELECT *, (extract(epoch FROM sim_lease_until - now()) * 1000)::int AS lease_ms FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
      if (!m) throw new HttpError(404, 'match_not_found', 'No match with that id.');
      if (m.status !== 'live') throw new HttpError(409, 'match_not_live', m.status === 'upcoming' ? 'This match has not started yet.' : 'This match is over.');
      if (!opts.manual && m.lease_ms > 0 && m.sim_owner !== opts.owner) return { waitMs: m.lease_ms };

      const seq = m.last_seq + 1;
      const step = nextBall(m.state as SimState, sides, Math.random, opts.forced);
      const b = step.ball;
      const at = new Date();
      await sql.query(
        `INSERT INTO balls (match_id, seq, game, innings, over_no, ball_no, legal, batting_team, bowling_team, batter, non_striker, bowler,
           bat_runs, extras, extra_type, wicket_kind, player_out, fielder, free_hit, shot, region, length,
           score_runs, score_wickets, score_legal_balls, target, innings_end, game_end, result, bowled_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)`,
        [matchId, seq, b.game, b.innings, b.over, b.ball, b.legal, b.battingTeam, b.bowlingTeam, b.batter, b.nonStriker, b.bowler,
          b.batRuns, b.extras, b.extraType, b.wicket?.kind ?? null, b.wicket?.player ?? null, b.wicket?.fielder ?? null, b.freeHit, b.shot, b.region, b.length,
          b.score.runs, b.score.wickets, b.score.legalBalls, b.score.target, b.inningsEnd, b.gameEnd, b.result, at],
      );
      await sql.query(
        `UPDATE matches SET state = $2, last_seq = $3,
           game_start_seq = CASE WHEN $4 THEN $3 ELSE game_start_seq END,
           sim_owner = CASE WHEN $5 THEN sim_owner ELSE $6 END,
           sim_lease_until = CASE WHEN $5 THEN sim_lease_until ELSE now() + ($7::int * interval '1 millisecond') END
         WHERE id = $1`,
        [matchId, JSON.stringify(step.state), seq, b.innings === 1 && b.over === 1 && b.ball === 1 && (m.state as SimState).overBalls === 0,
          !!opts.manual, opts.owner, opts.leaseMs ?? 0],
      );
      if (step.nextToss) {
        // The demo match goes straight on to its next game. A fixture is finished.
        if (m.loops) await sql.query('UPDATE matches SET toss_winner = $2, toss_decision = $3 WHERE id = $1', [matchId, sides[step.nextToss.winner].short, step.nextToss.decision]);
        else await sql.query(`UPDATE matches SET status = 'completed', ended_at = now() WHERE id = $1`, [matchId]);
      }
      if (step.overDone) await this.scoreOver(sql, matchId, step.overDone, b.inningsEnd);
      const toss = m.toss_winner ? { winner: TEAMS[m.toss_winner].name, decision: m.toss_decision } : null;
      return { ball: { ...b, matchId, seq, at: at.toISOString() }, overDone: step.overDone, toss };
    });
  }

  private async scoreOver(sql: Sql, matchId: string, overDone: NonNullable<Step['overDone']>, inningsEnd: boolean) {
    const { game, innings, over, runs } = overDone;
    const actual = bucketFor(runs);
    const [low, mid, high] = BUCKETS.map((g) => pointsFor(g, actual));
    await sql.query(
      `UPDATE predictions SET over_runs = $5, points = CASE bucket WHEN '0-5' THEN $6::int WHEN '6-10' THEN $7::int ELSE $8::int END
       WHERE match_id = $1 AND game = $2 AND innings = $3 AND over_no = $4 AND points IS NULL`,
      [matchId, game, innings, over, runs, low, mid, high],
    );
    if (inningsEnd) {
      // Overs that will never be bowled (all out, or target reached) score nothing.
      await sql.query(
        `UPDATE predictions SET points = 0, void = true WHERE match_id = $1 AND game = $2 AND innings = $3 AND points IS NULL`,
        [matchId, game, innings],
      );
    }
  }

  /**
   * Bowls every ball that was due while no instance was running, each stamped with the time it was due,
   * so the match reads as if it never stopped. Does nothing while a running instance holds the lease.
   * After a very long gap only the last CATCH_UP balls are played.
   */
  async catchUp(matchId: string, every: number, line: (b: Ball) => string): Promise<{ last: Ball; innings: { game: number; innings: 1 | 2 }[]; games: { game: number; toss: Toss | null }[] } | null> {
    const sides = await this.sidesOf(matchId);
    return this.db.tx(async (sql) => {
      // The lease is always set to one interval plus LEASE_SLACK after a ball, so it also says when that ball was bowled.
      // A new demo match has neither a ball nor a start time: its first ball is due now.
      const [m] = await sql.query(
        `SELECT *, (extract(epoch FROM now() - coalesce(sim_lease_until - $2::int * interval '1 millisecond', starts_at,
           CASE WHEN loops THEN now() - $2::int * interval '1 millisecond' END)) * 1000)::float8 AS idle_ms, now() AS clock
         FROM matches WHERE id = $1 AND status = 'live' FOR UPDATE`, [matchId, every + LEASE_SLACK]);
      if (!m || m.idle_ms === null || m.idle_ms < every + LEASE_SLACK) return null;
      const due = Math.floor(m.idle_ms / every);
      const count = Math.min(due, CATCH_UP);
      const lastAt = new Date(m.clock).getTime() - (m.idle_ms - due * every);

      let state = m.state as SimState;
      let toss: Toss | null = m.toss_winner ? { winner: TEAMS[m.toss_winner].name, decision: m.toss_decision } : null;
      let tossRow = [m.toss_winner, m.toss_decision];
      let gameStart = m.game_start_seq;
      let over = false;
      const balls: Ball[] = [];
      const innings: { game: number; innings: 1 | 2 }[] = [];
      const games: { game: number; toss: Toss | null }[] = [];
      const overs: [NonNullable<Step['overDone']>, boolean][] = [];
      for (let i = 0; i < count && !over; i++) {
        const seq = m.last_seq + i + 1;
        const step = nextBall(state, sides);
        const b = step.ball;
        if (b.innings === 1 && b.over === 1 && b.ball === 1 && state.overBalls === 0) gameStart = seq;
        balls.push({ ...b, matchId, seq, at: new Date(lastAt - (count - 1 - i) * every).toISOString() });
        if (step.overDone) overs.push([step.overDone, b.inningsEnd]);
        if (b.inningsEnd) innings.push({ game: b.game, innings: b.innings });
        if (b.gameEnd) games.push({ game: b.game, toss });
        if (step.nextToss) {
          if (m.loops) {
            const side = sides[step.nextToss.winner];
            toss = { winner: side.name, decision: step.nextToss.decision };
            tossRow = [side.short, step.nextToss.decision];
          } else over = true;
        }
        state = step.state;
      }
      const last = balls[balls.length - 1];
      await insertBalls(sql, matchId, balls.map((b) => ({ ...b, commentary: line(b), commentarySource: 'data' as const })));
      await sql.query(
        `UPDATE matches SET state = $2, last_seq = $3, game_start_seq = $4, toss_winner = $5, toss_decision = $6, sim_lease_until = $7,
           status = CASE WHEN $8 THEN 'completed' ELSE status END, ended_at = CASE WHEN $8 THEN $9::timestamptz ELSE ended_at END WHERE id = $1`,
        [matchId, JSON.stringify(state), last.seq, gameStart, ...tossRow, new Date(lastAt + every + LEASE_SLACK), over, last.at]);
      // Most gaps have no predictions in them, so do not send an update for each over that nobody guessed.
      const open = await sql.query('SELECT DISTINCT game, innings, over_no FROM predictions WHERE match_id = $1 AND points IS NULL', [matchId]);
      for (const [o, ended] of overs) if (open.some((p: any) => p.game === o.game && p.innings === o.innings && (p.over_no === o.over || ended))) await this.scoreOver(sql, matchId, o, ended);
      return { last, innings, games };
    });
  }

  /** The demo loops forever, so finished games older than the retention window are dropped. */
  async prune(currentGame: number) {
    await this.db.query(`DELETE FROM balls WHERE match_id = 'demo' AND game < $1`, [currentGame - config.retainGames]);
    await this.db.query(`DELETE FROM chat_messages WHERE match_id = 'demo' AND created_at < now() - interval '2 days'`);
    await this.db.query(`DELETE FROM rate_limits WHERE at < now() - interval '1 day'`);
    // Finished fixtures are kept for three days.
    const old = `SELECT id FROM matches WHERE status = 'completed' AND source = 'sim' AND ended_at < now() - interval '3 days'`;
    for (const table of ['predictions', 'chat_messages', 'innings_summaries', 'wicket_alerts', 'balls']) await this.db.query(`DELETE FROM ${table} WHERE match_id IN (${old})`);
    await this.db.query(`DELETE FROM matches WHERE id IN (${old})`);
  }

  async seqRange(matchId: string): Promise<{ last: number; oldest: number } | null> {
    const [r] = await this.db.query(
      `SELECT last_seq, (SELECT min(seq) FROM balls WHERE match_id = m.id) AS oldest FROM matches m WHERE id = $1`, [matchId]);
    return r ? { last: r.last_seq, oldest: r.oldest ?? 1 } : null;
  }

  async ballsSince(matchId: string, since: number, limit?: number): Promise<Ball[]> {
    const rows = await this.db.query(
      `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ${limit ? `LIMIT ${Math.floor(limit)}` : ''}`, [matchId, since]);
    return rows.map(rowToBall);
  }

  async ballsOfGame(matchId: string, game: number): Promise<Ball[]> {
    return (await this.db.query('SELECT * FROM balls WHERE match_id = $1 AND game = $2 ORDER BY seq', [matchId, game])).map(rowToBall);
  }

  async match(id: string): Promise<MatchInfo> {
    if (this.real && isRealId(id)) return this.real.match(id);
    const [m] = await this.matches(id);
    if (!m) throw new HttpError(404, 'match_not_found', 'No match with that id.');
    return m;
  }

  /** Live matches first with the demo at the top, then upcoming by start time, then the latest results. */
  async matches(id?: string): Promise<MatchInfo[]> {
    const rows = await this.db.query(
      `SELECT m.*, h.name AS home_name, a.name AS away_name, hp.name AS home_captain, ap.name AS away_captain, w.name AS toss_winner_name FROM matches m
       JOIN teams h ON h.short = m.home_team JOIN teams a ON a.short = m.away_team
       JOIN match_squads hs ON hs.match_id = m.id AND hs.team = m.home_team AND hs.captain JOIN players hp ON hp.team = hs.team AND hp.squad_no = hs.squad_no
       JOIN match_squads aw ON aw.match_id = m.id AND aw.team = m.away_team AND aw.captain JOIN players ap ON ap.team = aw.team AND ap.squad_no = aw.squad_no
       LEFT JOIN teams w ON w.short = m.toss_winner
       WHERE ${id ? 'm.id = $1' : `m.source = 'sim' AND (m.status <> 'completed' OR m.id IN (SELECT id FROM matches WHERE status = 'completed' AND source = 'sim' ORDER BY ended_at DESC LIMIT ${RESULTS_SHOWN}))`}
       ORDER BY m.loops DESC, array_position(ARRAY['live','upcoming','completed'], m.status), m.ended_at DESC NULLS LAST, m.starts_at`, id ? [id] : []);
    // The last ball of each innings of the current game holds that innings' score.
    const lasts = (await this.db.query(
      `SELECT DISTINCT ON (b.match_id, b.innings) b.* FROM balls b JOIN matches m ON m.id = b.match_id AND b.seq >= m.game_start_seq
       WHERE b.match_id = ANY($1::text[]) ORDER BY b.match_id, b.innings, b.seq DESC`, [rows.map((m: any) => m.id)])).map(rowToBall);
    return rows.map((m: any) => {
      const innings = lasts.filter((b) => b.matchId === m.id);
      const last = innings.at(-1) ?? null;
      return {
        id: m.id, title: m.title, venue: m.venue, format: 'T20', status: m.status,
        startsAt: m.starts_at ? new Date(m.starts_at).toISOString() : null,
        teams: [{ name: m.home_name, short: m.home_team, captain: m.home_captain }, { name: m.away_name, short: m.away_team, captain: m.away_captain }],
        toss: m.toss_winner ? { winner: m.toss_winner_name, decision: m.toss_decision } : null,
        tossAt: !m.toss_winner && m.starts_at ? new Date(new Date(m.starts_at).getTime() - TOSS_BEFORE).toISOString() : null,
        scores: innings.map((b) => ({ team: b.battingTeam, runs: b.score.runs, wickets: b.score.wickets, overs: b.score.overs })),
        result: last?.result ?? null,
        lastSeq: m.last_seq, game: last?.game ?? 1, gameStartSeq: m.game_start_seq,
        nextOver: m.status === 'completed' ? null : last ? nextOverAfter(last) : { game: 1, innings: 1 as const, over: 1 },
        latest: last,
      };
    });
  }

  /** Keeps the outcome of a finished game for good, after its balls are gone. */
  async saveResult(balls: Ball[], match: { title: string; venue: string }, toss: Toss | null) {
    const last = balls[balls.length - 1];
    const cards = scorecard(balls);
    const [bat] = cards.flatMap((c) => c.batting).sort((a, b) => b.runs - a.runs || a.balls - b.balls);
    const [bowl] = cards.flatMap((c) => c.bowling).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
    const [first, second] = cards;
    const winner = second.runs === first.runs ? null : second.runs > first.runs ? second.team : first.team;
    await this.db.query(
      `INSERT INTO game_results VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING`,
      [last.matchId, last.game, match.title, match.venue, last.at, toss ? JSON.stringify(toss) : null,
        JSON.stringify(cards.map((c) => ({ team: c.team, runs: c.runs, wickets: c.wickets, overs: c.overs }))), cards.map((c) => c.team), last.result, winner,
        JSON.stringify({ name: bat.name, runs: bat.runs, balls: bat.balls }), JSON.stringify({ name: bowl.name, wickets: bowl.wickets, runs: bowl.runs }), balls.filter((b) => b.batRuns >= 4).length]);
  }

  async results(o: { team?: string; before?: string; limit?: number; matchId?: string; game?: number } = {}): Promise<GameResult[]> {
    const rows = await this.db.query(
      `SELECT r.*, EXISTS (SELECT 1 FROM balls b WHERE b.match_id = r.match_id AND b.game = r.game) AS stored FROM game_results r
       WHERE ($4::text IS NULL OR match_id = $4) AND ($5::int IS NULL OR game = $5) AND ($1::text IS NULL OR $1 = ANY(teams)) AND ($2::timestamptz IS NULL OR ended_at < $2) ORDER BY ended_at DESC LIMIT $3`,
      [o.team ?? null, o.before ?? null, o.limit ?? 20, o.matchId ?? null, o.game ?? null]);
    return rows.map((r: any) => ({ matchId: r.match_id, game: r.game, title: r.title, venue: r.venue, endedAt: new Date(r.ended_at).toISOString(), toss: r.toss,
      scores: r.scores, result: r.result, winner: r.winner, topScorer: r.top_scorer, bestBowler: r.best_bowler, boundaries: r.boundaries, stored: r.stored }));
  }

  /** One finished game with all its balls, or null if they are no longer kept. */
  async pastGame(matchId: string, game: number): Promise<PastGame | null> {
    const [result] = await this.results({ matchId, game, limit: 1 });
    if (!result?.stored) return null;
    const rows = await this.db.query('SELECT * FROM innings_summaries WHERE match_id = $1 AND game = $2 ORDER BY innings', [matchId, game]);
    return { result, balls: await this.ballsOfGame(matchId, game), summaries: rows.map((r: any) => ({ game: r.game, innings: r.innings, summary: r.summary, highlights: r.highlights, source: r.source })) };
  }

  async standings(): Promise<Standing[]> {
    return this.db.query(
      `SELECT t AS team, count(*)::int AS played, (count(*) FILTER (WHERE winner = t))::int AS won,
              (count(*) FILTER (WHERE winner <> t))::int AS lost, (count(*) FILTER (WHERE winner IS NULL))::int AS tied
       FROM game_results, unnest(teams) AS t GROUP BY t ORDER BY won DESC, lost, t`);
  }

  setCommentary(matchId: string, seq: number, text: string, source: 'ai' | 'data') {
    return this.db.query('UPDATE balls SET commentary = $3, commentary_source = $4 WHERE match_id = $1 AND seq = $2', [matchId, seq, text, source]);
  }

  /** Locks the match row, so the "has this over started?" check and the insert are one step. */
  predict(matchId: string, userId: string, innings: 1 | 2, over: number, bucket: Bucket): Promise<Prediction> {
    return this.db.tx(async (sql) => {
      const [m] = await sql.query('SELECT state, status, source FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
      if (!m) throw new HttpError(404, 'match_not_found', 'No match with that id.');
      if (m.source !== 'sim') throw new HttpError(409, 'predictions_closed', PREDICTIONS_CLOSED);
      if (m.status === 'completed') throw new HttpError(409, 'match_over', 'This match is over, so predictions are closed.');
      const state = m.state as SimState;
      if (!isOverOpen(state, { innings, over })) {
        throw new HttpError(409, 'over_locked', `Over ${over} of innings ${innings} has already started, so predictions are locked.`);
      }
      const rows = await sql.query(
        `INSERT INTO predictions (match_id, game, innings, over_no, user_id, bucket) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT DO NOTHING RETURNING game`, [matchId, state.game, innings, over, userId, bucket]);
      if (!rows.length) throw new HttpError(409, 'already_predicted', `You have already predicted over ${over}. One prediction per over.`);
      return { game: state.game, innings, over, bucket, points: null, overRuns: null, void: false };
    });
  }

  async myPredictions(matchId: string, userId: string): Promise<Prediction[]> {
    const rows = await this.db.query(
      'SELECT * FROM predictions WHERE match_id = $1 AND user_id = $2 ORDER BY game DESC, innings DESC, over_no DESC LIMIT 30', [matchId, userId]);
    return rows.map((r: any) => ({ game: r.game, innings: r.innings, over: r.over_no, bucket: r.bucket, points: r.points, overRuns: r.over_runs, void: r.void }));
  }

  async leaderboard(matchId: string, limit = 50): Promise<LeaderRow[]> {
    const rows = await this.db.query(
      `SELECT u.id, u.name, coalesce(sum(p.points), 0)::int AS points,
              (count(*) FILTER (WHERE p.points = 10))::int AS exact, (count(*) FILTER (WHERE p.points IS NOT NULL AND NOT p.void))::int AS played,
              (rank() OVER (ORDER BY coalesce(sum(p.points), 0) DESC))::int AS rank
       FROM predictions p JOIN users u ON u.id = p.user_id WHERE p.match_id = $1
       GROUP BY u.id, u.name ORDER BY points DESC, exact DESC, min(p.created_at) LIMIT $2`, [matchId, limit]);
    return rows.map((r: any) => ({ rank: r.rank, userId: r.id, name: r.name, points: r.points, exact: r.exact, played: r.played }));
  }

  async addChat(matchId: string, user: { id: string; name: string }, text: string): Promise<ChatMessage> {
    const id = randomUUID();
    const [r] = await this.db.query(
      'INSERT INTO chat_messages (id, match_id, user_id, text) VALUES ($1,$2,$3,$4) RETURNING created_at', [id, matchId, user.id, text]);
    return { id, userId: user.id, name: user.name, text, at: new Date(r.created_at).toISOString() };
  }

  async recentChat(matchId: string): Promise<ChatMessage[]> {
    const rows = await this.db.query(
      `SELECT c.*, u.name FROM chat_messages c JOIN users u ON u.id = c.user_id WHERE match_id = $1 ORDER BY c.created_at DESC LIMIT 50`, [matchId]);
    return rows.reverse().map((r: any) => ({ id: r.id, userId: r.user_id, name: r.name, text: r.text, at: new Date(r.created_at).toISOString() }));
  }

  saveSummary(matchId: string, s: InningsSummary) {
    return this.db.query(
      `INSERT INTO innings_summaries VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
      [matchId, s.game, s.innings, s.summary, JSON.stringify(s.highlights), s.source]);
  }

  /** The newest two: after innings 1 that is this game's; early in a game it is the previous game's. */
  async summaries(matchId: string): Promise<InningsSummary[]> {
    const rows = await this.db.query(
      'SELECT * FROM innings_summaries WHERE match_id = $1 ORDER BY game DESC, innings DESC LIMIT 2', [matchId]);
    return rows.map((r: any) => ({ game: r.game, innings: r.innings, summary: r.summary, highlights: r.highlights, source: r.source }));
  }
}
