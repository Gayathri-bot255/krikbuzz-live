/**
 * Stands in for the server so the website can run as a single page with no backend.
 * It reuses the real teams, simulator, scoring, question and moderation code. What it
 * leaves out is the database, other fans and the LLM. Must be imported before the app.
 */
import { dataLine } from '../server/ai/commentary.ts';
import { REFUSAL, pickGame, readByRules, runCalls } from '../server/ai/ask.ts';
import { moderateByRules } from '../server/ai/moderation.ts';
import { summaryFromData } from '../server/ai/summary.ts';
import { isOverOpen, newGame, nextBall, tossUp, type Sides, type SimState, type TossResult } from '../server/engine.ts';
import { DEMO_TEAMS, FIXTURES, TEAMS, eleven } from '../server/teams.ts';
import { bucketFor, nextOverAfter, pointsFor, scorecard } from '../shared/cricket.ts';
import { BUCKETS, type Ball, type Bucket, type ChatMessage, type GameResult, type InningsSummary, type LeaderRow, type MatchInfo, type Prediction, type TeamSquad } from '../shared/types.ts';

const MINUTE = 60_000;
const GAP = 20 * MINUTE;
type Entry = Prediction & { userId: string };
const BOTS = ['Asha', 'Karthik', 'Divya', 'Faizan'].map((n) => ({ id: `bot-${n}`, name: `${n} (bot)` }));
const names = new Map(BOTS.map((b) => [b.id, b.name]));
const sentAt: number[] = [];
/** Newest first. */
const results: GameResult[] = [];
/** Balls and summaries of finished games of the main match, for looking back. */
const archive = new Map<number, { balls: Ball[]; summaries: InningsSummary[] }>();

function keepResult(balls: Ball[], m: MatchInfo, endedAt: number) {
  const cards = scorecard(balls);
  const [bat] = cards.flatMap((c) => c.batting).sort((a, b) => b.runs - a.runs);
  const [bowl] = cards.flatMap((c) => c.bowling).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  const [x, y] = cards;
  const last = balls[balls.length - 1];
  results.unshift({ matchId: m.id, game: last.game, title: m.title, venue: m.venue, endedAt: new Date(endedAt).toISOString(), toss: m.toss,
    scores: cards.map((c) => ({ team: c.team, runs: c.runs, wickets: c.wickets, overs: c.overs })), result: last.result!, winner: x.runs === y.runs ? null : x.runs > y.runs ? x.team : y.team,
    topScorer: { name: bat.name, runs: bat.runs, balls: bat.balls }, bestBowler: { name: bowl.name, wickets: bowl.wickets, runs: bowl.runs }, boundaries: balls.filter((b) => b.batRuns >= 4).length, stored: true });
  results.sort((a, b) => b.endedAt.localeCompare(a.endedAt));
}

function standings() {
  return [...new Set(results.flatMap((r) => r.scores.map((s) => s.team)))].map((team) => {
    const mine = results.filter((r) => r.scores.some((s) => s.team === team));
    return { team, played: mine.length, won: mine.filter((r) => r.winner === team).length, lost: mine.filter((r) => r.winner && r.winner !== team).length, tied: mine.filter((r) => !r.winner).length };
  }).sort((a, b) => b.won - a.won || a.lost - b.lost);
}

class Match {
  state: SimState = newGame(1);
  status: MatchInfo['status'] = 'upcoming';
  toss: TossResult | null = null;
  balls: Ball[] = [];
  seq = 0;
  summaries: InningsSummary[] = [];
  predictions: Entry[] = [];
  chat: ChatMessage[] = [];
  sockets = new Set<DemoSocket>();
  id: string;
  sides: Sides;
  startsAt: number | null;
  constructor(id: string, teams: readonly [string, string], startsAt: number | null) {
    this.id = id;
    this.sides = [TEAMS[teams[0]], TEAMS[teams[1]]];
    this.startsAt = startsAt;
  }

  send(m: unknown) { this.sockets.forEach((s) => s.push(m)); }
  holdToss() { this.toss = tossUp(); this.state = newGame(1, this.toss); }

  info(): MatchInfo {
    const latest = this.balls.at(-1) ?? null;
    const [home] = this.sides;
    const ends = ([1, 2] as const).map((n) => this.balls.findLast((b) => b.innings === n)).filter((b) => !!b);
    return {
      id: this.id, title: `${this.sides[0].name} v ${this.sides[1].name}`, venue: home.ground, format: 'T20', status: this.status,
      startsAt: this.startsAt ? new Date(this.startsAt).toISOString() : null,
      teams: this.sides.map((t) => ({ name: t.name, short: t.short, captain: t.players[t.captain - 1].name })) as MatchInfo['teams'],
      toss: this.toss ? { winner: this.sides[this.toss.winner].name, decision: this.toss.decision } : null,
      tossAt: !this.toss && this.startsAt ? new Date(this.startsAt - 30 * MINUTE).toISOString() : null,
      scores: ends.map((b) => ({ team: b.battingTeam, runs: b.score.runs, wickets: b.score.wickets, overs: b.score.overs })),
      result: latest?.result ?? null, lastSeq: this.seq, game: latest?.game ?? 1, gameStartSeq: this.balls[0]?.seq ?? 1,
      nextOver: this.status === 'completed' ? null : latest ? nextOverAfter(latest) : { game: 1, innings: 1, over: 1 }, latest,
    };
  }

  squads(): TeamSquad[] {
    return this.sides.map((t) => ({ team: t.name, short: t.short, players: t.players.map((p) => ({
      no: p.no, name: p.name, role: p.role, captain: p.no === t.captain, keeper: p.role === 'Wicketkeeper', playing: this.toss ? p.no <= 11 : null })) }));
  }

  leaderboard(): LeaderRow[] {
    const rows = new Map<string, Omit<LeaderRow, 'rank'>>();
    for (const p of this.predictions) {
      const r = rows.get(p.userId) ?? { userId: p.userId, name: names.get(p.userId)!, points: 0, exact: 0, played: 0 };
      r.points += p.points ?? 0;
      if (p.points === 10) r.exact++;
      if (p.points !== null && !p.void) r.played++;
      rows.set(p.userId, r);
    }
    const sorted = [...rows.values()].sort((a, b) => b.points - a.points || b.exact - a.exact);
    return sorted.map((r) => ({ ...r, rank: 1 + sorted.filter((x) => x.points > r.points).length }));
  }

  bowl(at = Date.now()) {
    const step = nextBall(this.state, [eleven(this.sides[0]), eleven(this.sides[1])]);
    const ball: Ball = { ...step.ball, matchId: this.id, seq: ++this.seq, at: new Date().toISOString() };
    this.state = step.state;
    if (this.balls[0] && this.balls[0].game !== ball.game) this.balls = [];
    this.balls.push(ball);
    this.send({ ...ball });
    ball.commentary = dataLine(ball);
    ball.commentarySource = 'data';
    setTimeout(() => this.send({ type: 'commentary', seq: ball.seq, text: ball.commentary, source: 'data' }), 500);

    if (step.overDone) {
      const { game, innings, over, runs } = step.overDone;
      for (const p of this.predictions) {
        if (p.points !== null || p.game !== game || p.innings !== innings) continue;
        if (p.over === over) { p.overRuns = runs; p.points = pointsFor(p.bucket, bucketFor(runs)); }
        else if (ball.inningsEnd) { p.points = 0; p.void = true; }
      }
      this.send({ type: 'over_result', ...step.overDone, bucket: bucketFor(runs) });
      const next = nextOverAfter(ball);
      if (next) for (const b of BOTS) {
        if (!this.predictions.some((p) => p.userId === b.id && p.game === next.game && p.innings === next.innings && p.over === next.over)) {
          this.predictions.push({ ...next, userId: b.id, bucket: BUCKETS[Math.floor(Math.random() * 3)], points: null, overRuns: null, void: false });
        }
      }
      this.send({ type: 'leaderboard', rows: this.leaderboard() });
    }
    if (ball.inningsEnd) {
      const summary: InningsSummary = { game: ball.game, innings: ball.innings, ...summaryFromData(this.balls, ball.innings) };
      this.summaries = [summary, ...this.summaries].slice(0, 2);
      this.send({ type: 'summary', summary });
    }
    if (step.nextToss) {
      keepResult(this.balls, this.info(), at);
      if (this.id === 'demo') {
        archive.set(ball.game, { balls: this.balls, summaries: this.summaries.filter((s) => s.game === ball.game).reverse() });
        for (const g of archive.keys()) if (g < ball.game - 7) { archive.delete(g); results.forEach((r) => { if (r.matchId === 'demo' && r.game === g) r.stored = false; }); }
      }
      if (this.id === 'demo') this.toss = step.nextToss; else this.status = 'completed';
      this.send({ type: 'match', match: this.info() });
    }
  }
}

const matches: Match[] = [];
const get = (id: string) => matches.find((m) => m.id === id);
let made = 0;
let lastStart = 0;
function addFixture(startsAt: number) {
  const m = new Match(`m-${++made}`, FIXTURES[(made - 1) % FIXTURES.length], startsAt);
  lastStart = startsAt;
  matches.push(m);
  return m;
}

// Open mid-use: the demo match in a chase, one result, one fixture under way, four to come.
const demo = new Match('demo', DEMO_TEAMS, null);
matches.push(demo);
demo.holdToss();
demo.status = 'live';
// Four earlier games for the history page, each about 11 minutes long.
while (demo.state.game < 5) demo.bowl(Date.now() - (5 - demo.state.game) * 11 * MINUTE);
while (!(demo.state.innings === 2 && demo.state.legalBalls >= 45)) demo.bowl();
const slot = Math.floor(Date.now() / GAP) * GAP;
const done = addFixture(slot - GAP);
done.holdToss();
done.status = 'live';
while (done.status === 'live') done.bowl(slot);
const under = addFixture(slot);
under.holdToss();
under.status = 'live';
for (let i = Math.min(Math.floor((Date.now() - slot) / 5000), 190); i > 0 && under.status === 'live'; i--) under.bowl();

function keepFixtures() {
  while (matches.filter((m) => m.status === 'upcoming').length < 4) addFixture(Math.max(lastStart, slot) + GAP);
  for (const m of matches) {
    if (m.status !== 'upcoming') continue;
    let changed = false;
    if (!m.toss && m.startsAt! - 30 * MINUTE <= Date.now()) { m.holdToss(); changed = true; }
    if (m.startsAt! <= Date.now()) { m.status = 'live'; changed = true; }
    if (changed) m.send({ type: 'match', match: m.info() });
  }
}
keepFixtures();
setInterval(keepFixtures, 2000);
setInterval(() => demo.bowl(), 2500);
setInterval(() => matches.forEach((m) => { if (m !== demo && m.status === 'live') m.bowl(); }), 5000);
setInterval(() => matches.forEach((m) => m.send({ type: 'presence', fans: 1 })), 5000);

class DemoSocket {
  static OPEN = 1;
  readyState = 0;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  private match: Match | undefined;
  constructor(url: string) {
    const q = new URL(url).searchParams;
    const match = (this.match = get(q.get('matchId') ?? ''));
    setTimeout(() => {
      if (this.readyState === 3) return;
      if (!match) return this.close();
      const since = Number(q.get('since') ?? match.seq);
      this.readyState = 1;
      match.sockets.add(this);
      this.push({ type: 'hello', matchId: match.id, lastSeq: match.seq, oldestSeq: match.balls[0]?.seq ?? 1, since });
      const missed = match.balls.filter((b) => b.seq > since);
      missed.forEach((b) => this.push(b));
      this.push({ type: 'live', seq: match.seq, replayed: missed.length });
    }, 30);
  }
  push(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.match?.sockets.delete(this); this.onclose?.(); }
}

class Refused extends Error { status: number; code: string; constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; } }

function answer(path: string, body: any, userId: string | null): unknown {
  const url = new URL(path, 'http://demo');
  if (url.pathname === '/api/matches') {
    const rank = { live: 0, upcoming: 1, completed: 2 };
    return { matches: matches.filter((m) => m.status !== 'completed' || matches.length - matches.indexOf(m) < 12).map((m) => m.info())
      .sort((a, b) => rank[a.status] - rank[b.status] || (a.startsAt ?? '').localeCompare(b.startsAt ?? '')) };
  }
  if (url.pathname === '/api/results') {
    const team = url.searchParams.get('team');
    const before = url.searchParams.get('before');
    return { results: results.filter((r) => (!team || r.scores.some((s) => s.team === team)) && (!before || r.endedAt < before)).slice(0, 20), standings: standings() };
  }
  if (url.pathname === '/api/real') return { configured: false, matches: [], updatedAt: null, error: null };
  const [, id, part = ''] = /^\/api\/matches\/([^/]+)\/?(.*)$/.exec(url.pathname) ?? [];
  const m = get(id ?? '');
  if (!m) throw new Refused(404, 'match_not_found', 'No match with that id.');
  if (part === '') return { fans: 1, summaries: m.summaries, squads: m.squads(), match: m.info() };
  if (part === 'balls') return { balls: m.balls.filter((b) => b.seq > Number(url.searchParams.get('since') ?? 0)) };
  if (part === 'leaderboard') return { leaderboard: m.leaderboard() };
  const old = /^games\/(\d+)$/.exec(part);
  if (old) {
    const kept = m === demo ? archive.get(Number(old[1])) : undefined;
    if (!kept) throw new Refused(404, 'game_not_found', 'The balls of that match are no longer kept.');
    return { ...kept, result: results.find((r) => r.matchId === 'demo' && r.game === Number(old[1])) };
  }
  if (part === 'reactions') { m.send({ type: 'reaction', kind: body.kind }); return { sent: true }; }
  if (part === 'chat' && !body) return { messages: m.chat };
  if (part === 'ask') {
    const now = m.info();
    const named = m === demo ? pickGame(String(body.question), now.game) : null;
    const wanted = named?.game ?? body.game ?? now.game;
    if (wanted !== now.game) {
      const old = archive.get(wanted);
      const result = results.find((r) => r.matchId === 'demo' && r.game === wanted);
      if (!old || !result) return { answer: `The balls of match ${wanted} are not stored, so I can't answer that.`, answerable: false };
      const past = { match: { ...now, game: wanted, status: 'completed' as const, toss: result.toss, result: result.result }, squads: m.squads(), balls: old.balls, previous: null };
      const said = runCalls(past, readByRules(named?.question || String(body.question), past));
      return said ? { answer: `Match ${wanted}: ${said}`, answerable: true, game: wanted } : { answer: REFUSAL, answerable: false };
    }
    const data = { match: now, squads: m.squads(), balls: m.balls, previous: results.find((r) => (m === demo ? r.matchId === 'demo' && r.game < m.info().game : r.matchId !== m.id)) ?? null };
    const text = runCalls(data, readByRules(String(body.question), data));
    return { answer: text ?? REFUSAL, answerable: !!text, asOf: m.balls.at(-1)?.score.overs };
  }
  if (!userId || !names.has(userId)) throw new Refused(401, 'not_logged_in', 'Join to do that.');
  if (part === 'predictions/me') return { predictions: m.predictions.filter((p) => p.userId === userId).reverse().slice(0, 30) };
  if (part === 'predictions') {
    const { innings, over, bucket } = body as { innings: 1 | 2; over: number; bucket: Bucket };
    if (m.status === 'completed') throw new Refused(409, 'match_over', 'This match is over, so predictions are closed.');
    if (!isOverOpen(m.state, { innings, over })) throw new Refused(409, 'over_locked', `Over ${over} has already started, so predictions are locked.`);
    if (m.predictions.some((p) => p.userId === userId && p.game === m.state.game && p.innings === innings && p.over === over)) throw new Refused(409, 'already_predicted', `You have already predicted over ${over}.`);
    const prediction: Entry = { userId, game: m.state.game, innings, over, bucket, points: null, overRuns: null, void: false };
    m.predictions.push(prediction);
    setTimeout(() => m.send({ type: 'leaderboard', rows: m.leaderboard() }), 0);
    return { prediction };
  }
  if (part === 'chat') {
    const now = Date.now();
    while (sentAt.length && sentAt[0] <= now - 10_000) sentAt.shift();
    if (sentAt.length >= 5) throw new Refused(429, 'rate_limited', `You can send 5 messages every 10 seconds. Try again in ${Math.ceil((sentAt[0] + 10_000 - now) / 1000)}s.`);
    sentAt.push(now);
    const verdict = moderateByRules(String(body.text));
    if (!verdict.ok) throw new Refused(422, 'message_blocked', `Not sent: ${verdict.reason}. Keep it about the cricket.`);
    const message: ChatMessage = { id: `m${now}${Math.random()}`, userId, name: names.get(userId)!, text: String(body.text).trim(), at: new Date().toISOString() };
    m.chat.push(message);
    m.send({ type: 'chat', message });
    return { message };
  }
  throw new Refused(404, 'not_found', 'No such endpoint.');
}

/** The demo has no accounts: a fan just picks a name. */
export function join(name: string) {
  const user = { id: `fan-${Date.now()}`, name, email: '', role: 'fan' as const };
  names.set(user.id, name);
  return { token: user.id, user };
}

// Anything saved by an earlier visit points at matches that no longer exist.
try { localStorage.removeItem('krikbuzz:session'); localStorage.removeItem('krikbuzz:scorecard'); } catch { /* storage blocked */ }

(window as any).WebSocket = DemoSocket;
window.fetch = async (input, init) => {
  const userId = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '') ?? null;
  const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  try { return reply(200, answer(String(input), init?.body ? JSON.parse(String(init.body)) : null, userId)); }
  catch (e) { if (e instanceof Refused) return reply(e.status, { error: e.message, code: e.code }); throw e; }
};
