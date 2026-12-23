/**
 * Turns Cricbuzz answers into this app's own shapes. Pure functions, tested against saved answers.
 * Field names were read from real answers on 23 December 2026. Every field is optional here: if
 * the service changes one, a detail goes missing and the page still works.
 */
import { oversText, runRate, type InningsCard } from '../../shared/cricket.ts';
import type { ExtraType, PlayerRole, RealMatch, TeamSquad, Toss, WicketKind } from '../../shared/types.ts';

export const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
export const num = (v: unknown) => { const n = typeof v === 'string' && !v.trim() ? NaN : Number(v); return v !== null && Number.isFinite(n) ? n : 0; };
export const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** Formats whose balls this app can follow: two innings, six-ball overs. Others get a scorecard page. */
export const FOLLOWED: Record<string, number> = { T20: 20, ODI: 50 };

/** 49.4 overs is 298 balls. The service writes the end of an over as either 29.6 or 30. */
export const legalBalls = (overs: unknown) => { const [o, b] = str(overs).split('.'); return num(o) * 6 + Math.min(num(b?.[0]), 6); };

const when = (v: unknown) => (num(v) > 0 ? new Date(num(v)).toISOString() : null);

/** Only "Complete" has been seen in a real answer. The rest are read by meaning, then by whether there is a score. */
export function readState(state: string, hasScore: boolean, startsAt: string | null, now = Date.now()): RealMatch['state'] {
  if (/complete|abandon|cancel|no result/i.test(state)) return 'completed';
  if (/progress|break|stumps|lunch|tea|drink|live|rain|bad light|super over|innings/i.test(state)) return 'live';
  if (/preview|upcoming|toss|delay|scheduled/i.test(state)) return 'upcoming';
  return hasScore ? 'live' : startsAt && Date.parse(startsAt) <= now ? 'live' : 'upcoming';
}

export function readMatch(m: any): RealMatch | null {
  const i = m?.matchInfo;
  const teams = [i?.team1, i?.team2].map((t) => ({ name: str(t?.teamName), short: str(t?.teamSName) || str(t?.teamName).slice(0, 3).toUpperCase() }));
  if (!num(i?.matchId) || !teams[0].name || !teams[1].name) return null;
  const format = str(i.matchFormat).toUpperCase();
  const scores: RealMatch['scores'] = [];
  for (const [t, s] of [[teams[0], m.matchScore?.team1Score], [teams[1], m.matchScore?.team2Score]] as const) {
    for (const [n, k] of ['inngs1', 'inngs2'].entries()) if (s?.[k]) scores.push({ team: t.name, innings: n + 1, runs: num(s[k].runs), wickets: num(s[k].wickets), overs: oversText(legalBalls(s[k].overs)) });
  }
  const startsAt = when(i.startDate);
  const place = [str(i.venueInfo?.ground), str(i.venueInfo?.city)].filter(Boolean).join(', ');
  return {
    id: `${FOLLOWED[format] ? 'c-' : 'r-cb'}${num(i.matchId)}`, source: 'Cricbuzz', series: str(i.seriesName),
    name: [`${teams[0].name} v ${teams[1].name}`, str(i.matchDesc)].filter(Boolean).join(', '), format: format || 'Cricket', venue: place,
    status: str(i.status), startsAt, state: readState(str(i.state), scores.length > 0, startsAt), teams: teams as RealMatch['teams'], scores,
  };
}

/** The live, recent and upcoming lists share one shape, with advertising slots mixed in. */
export const readList = (raw: any): RealMatch[] => arr(raw?.typeMatches).flatMap((t) => arr(t?.seriesMatches)).flatMap((s) => arr(s?.seriesAdWrapper?.matches)).map(readMatch).filter((m) => m !== null);

/* ---------- Ball by ball ---------- */

export interface Delivery {
  /** Innings and time stamp. Over and ball will not do: a wide shares both with the ball that replaces it. */
  sourceId: string;
  innings: 1 | 2;
  time: number;
  /** Legal balls in the innings once this ball, or the one that replaces it, is bowled. */
  count: number;
  bowler: string;
  batter: string;
  batRuns: number;
  extras: number;
  extraType: ExtraType | null;
  wicket: { kind: WicketKind; player: string; fielder: string | null } | null;
  /** False when the words did not match a known pattern, so the runs are a best reading. */
  sure: boolean;
}

/** The text has holes such as B0$, whose words are listed beside it. */
function fill(c: any): string {
  const words = new Map(arr(c?.commentaryformats).flatMap((f) => arr(f?.value)).map((v) => [str(v?.id), str(v?.value)]));
  return str(c?.commtxt).replace(/[A-Z]\d+\$/g, (id) => words.get(id) ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** The scorebook line of a wicket, which the service lists apart from its story of the ball. */
const bookLine = (c: any) => arr(c?.commentaryformats).flatMap((f) => arr(f?.value)).map((v) => str(v?.value)).find((v) => /\d+\s*\(\d+\)/.test(v)) ?? '';

/** "Melie Kerr c Ritu Moni b Jannatul Ferdus 68(67) [4s-9]" */
export function readDismissal(text: string, batter: string, bowler: string): NonNullable<Delivery['wicket']> {
  // Names only: anything as long as a sentence, or with its punctuation, is the service's story and not a scorebook line.
  const found = /(?:.*!!)?\s*(.+?)\s+\d+\s*\(\d+\)/.exec(text)?.[1] ?? '';
  const line = found.length <= 90 && !/[!?,]|\. [A-Z][a-z]+ [a-z]/.test(found) ? found : '';
  const by = (re: RegExp) => re.exec(line);
  const m = by(/^(.+?) run out ?\(?([^)/]*)/i);
  if (m) return { kind: 'run out', player: m[1], fielder: m[2].trim() || null };
  const st = by(/^(.+?) st (.+?) b /);
  if (st) return { kind: 'stumped', player: st[1], fielder: st[2] };
  const own = by(/^(.+?) c (?:and|&) b /);
  if (own) return { kind: 'caught', player: own[1], fielder: bowler };
  const c = by(/^(.+?) c (.+?) b /);
  if (c) return { kind: 'caught', player: c[1], fielder: c[2].replace(/^\(?sub\)?\s*/i, '') };
  const lbw = by(/^(.+?) lbw b /i);
  if (lbw) return { kind: 'lbw', player: lbw[1], fielder: null };
  const hit = by(/^(.+?) hit ?wicket /i);
  if (hit) return { kind: 'hit wicket', player: hit[1], fielder: null };
  const b = by(/^(.+?) b /);
  if (b) return { kind: 'bowled', player: b[1], fielder: null };
  const taken = /\bcaught by ([^!.,]{2,40})!!/i.exec(text)?.[1];
  if (taken) return { kind: 'caught', player: batter, fielder: taken.trim() };
  const said = /\b(run out|stumped|lbw|bowled|hit wicket)\b/i.exec(text)?.[1].toLowerCase() as WicketKind | undefined;
  return { kind: said ?? 'out', player: batter, fielder: null };
}

export function readDelivery(c: any): Delivery | null {
  const count = num(c?.ballnbr);
  const innings = num(c?.inningsid);
  if (count < 1 || num(c?.timestamp) <= 0 || (innings !== 1 && innings !== 2)) return null;
  const text = fill(c);
  const m = /^(.+?) to (.+?), ?(.*)$/s.exec(text);
  if (!m) return null;
  const [, bowler, batter, outcome] = m;
  const event = str(c.eventtype).toUpperCase();
  const [lead, next = ''] = outcome.toLowerCase().split(',').map((s) => s.trim().replace(/[.!]+$/, ''));
  const runsIn = (s: string) => (s === 'no run' ? 0 : /^four\b/.test(s) ? 4 : /^six\b/.test(s) ? 6 : /^(\d+) runs?\b/.exec(s) ? Number(/^\d+/.exec(s)![0]) : null);
  const base = { sourceId: `${innings}:${num(c.timestamp)}`, innings: innings as 1 | 2, time: num(c.timestamp), count, bowler: bowler.trim(), batter: batter.trim(), batRuns: 0, extras: 0, extraType: null, wicket: null, sure: true };

  if (/\bWICKET\b/.test(event) || /^out\b/.test(lead)) {
    const done = /(\d+) runs? completed/i.exec(outcome);
    return { ...base, batRuns: done ? Number(done[1]) : 0, wicket: readDismissal(bookLine(c) || outcome, base.batter, base.bowler) };
  }
  if (/^\d* ?wides?\b/.test(lead)) return { ...base, extraType: 'wide', extras: Number(/^\d+/.exec(lead)?.[0] ?? 1), sure: runsIn(next) === null };
  if (/^no.?ball/.test(lead)) return { ...base, extraType: 'noball', extras: 1, batRuns: runsIn(next) ?? 0 };
  if (/^(leg.?)?byes?\b/.test(lead)) return { ...base, extraType: lead.startsWith('leg') ? 'legbye' : 'bye', extras: runsIn(next) ?? 1, sure: runsIn(next) !== null };
  const runs = runsIn(lead);
  return { ...base, batRuns: runs ?? (/\bSIX\b/.test(event) ? 6 : /\bFOUR\b/.test(event) ? 4 : 0), sure: runs !== null };
}

export interface Page { deliveries: Delivery[]; /** Time stamp to ask for the page before this one. */ before: number | null }
/** Oldest first. The page itself comes newest first. */
export function readPage(raw: any): Page {
  const items = arr(raw?.comwrapper).map((w) => w?.commentary);
  const times = items.map((c) => num(c?.timestamp)).filter((t) => t > 0);
  const seen = new Map(items.map(readDelivery).filter((d) => d !== null).map((d) => [d.sourceId, d]));
  return { deliveries: [...seen.values()].sort(inOrder), before: times.length ? Math.min(...times) : null };
}
export const inOrder = (a: Delivery, b: Delivery) => a.innings - b.innings || a.count - b.count || a.time - b.time;

const legal = (d: Delivery) => d.extraType !== 'wide' && d.extraType !== 'noball';
export const legalAfter = (d: Delivery) => (legal(d) ? d.count : d.count - 1);

/** Nothing can be missing between two neighbours: the count goes up by one after a legal ball and stays after a wide or no-ball. */
export const follows = (a: Delivery, b: Delivery) => a.innings === b.innings && b.count === legalAfter(a) + 1;

/* ---------- Live score ---------- */

export interface Live {
  state: RealMatch['state'];
  status: string;
  toss: Toss | null;
  innings: { innings: 1 | 2; team: string; runs: number; wickets: number; legalBalls: number }[];
  batters: { name: string; runs: number; balls: number; fours: number; sixes: number; strikeRate: number }[];
  bowlers: { name: string; overs: string; maidens: number; runs: number; wickets: number; economy: number }[];
  partnership: { runs: number; balls: number } | null;
  target: number | null;
  ballsLeft: number | null;
}

/** The score that comes with the newest page of commentary. Older pages do not carry it. */
export function readLive(raw: any, info: RealMatch): Live {
  const h = raw?.matchheaders ?? {};
  const s = raw?.miniscore ?? {};
  const byShort = (v: string) => info.teams.find((t) => t.short === v || t.name === v)?.name;
  const innings = arr(s.inningsscores?.inningsscore).filter((i) => num(i?.inningsid) === 1 || num(i?.inningsid) === 2).map((i) => ({
    innings: num(i.inningsid) as 1 | 2, team: byShort(str(i.batteamshortname)) ?? str(i.batteamshortname), runs: num(i.runs), wickets: num(i.wickets), legalBalls: legalBalls(i.overs),
  })).sort((a, b) => a.innings - b.innings);
  const winner = str(h.tossresults?.tosswinnername);
  const bat = (b: any) => ({ name: str(b?.name), runs: num(b?.runs), balls: num(b?.balls), fours: num(b?.fours), sixes: num(b?.sixes), strikeRate: num(b?.strkrate) });
  const bowl = (b: any) => ({ name: str(b?.name), overs: oversText(legalBalls(b?.overs)), maidens: num(b?.maidens), runs: num(b?.runs), wickets: num(b?.wickets), economy: num(b?.economy) });
  const stand = /^(\d+)\s*\((\d+)\)/.exec(str(s.partnership));
  return {
    state: readState(str(h.state), innings.length > 0, when(h.matchstarttimestamp) ?? info.startsAt), status: str(h.status) || str(s.custstatus) || info.status,
    toss: winner ? { winner: byShort(winner) ?? winner, decision: /^bat/i.test(str(h.tossresults.decision)) ? 'bat' : 'bowl' } : null,
    innings,
    batters: [s.batsmanstriker, s.batsmannonstriker].map(bat).filter((b) => b.name), bowlers: [s.bowlerstriker, s.bowlernonstriker].map(bowl).filter((b) => b.name),
    partnership: stand ? { runs: Number(stand[1]), balls: Number(stand[2]) } : null,
    target: num(h.revisedtarget) || num(s.target) || null, ballsLeft: num(s.ballsrem) || null,
  };
}

/* ---------- Scorecard and squads ---------- */

export function readCards(raw: any, teams: RealMatch['teams']): InningsCard[] {
  const cards: InningsCard[] = [];
  for (const i of arr(raw?.scorecard)) {
    const innings = num(i?.inningsid);
    const team = teams.find((t) => t.name === str(i?.batteamname) || t.short === str(i?.batteamsname));
    if ((innings !== 1 && innings !== 2) || !team) continue;
    const balls = legalBalls(i.overs);
    // The list also names players still to bat. Those who have batted faced a ball, are out, or shared a partnership.
    const stood = new Set(arr(i.partnership?.partnership).flatMap((p) => [str(p?.bat1id), str(p?.bat2id)]).filter((id) => id && id !== '0'));
    const batting = arr(i.batsman).map((b) => ({ id: str(b?.id), line: { name: str(b?.name), runs: num(b?.runs), balls: num(b?.balls), fours: num(b?.fours), sixes: num(b?.sixes), strikeRate: num(b?.strkrate), out: /^(not out|batting)?$/i.test(str(b?.outdec)) ? null : str(b.outdec) } }))
      .filter(({ id, line }) => line.name && (line.balls > 0 || line.out !== null || stood.has(id))).map((b) => b.line);
    const e = i.extras ?? {};
    const falls = arr(i.fow?.fow).map((f) => ({ runs: num(f?.runs), player: str(f?.batsmanname), overs: oversText(legalBalls(f?.overnbr)) })).filter((f) => f.player);
    const stand = arr(i.partnership?.partnership).at(-1);
    const runs = num(i.score);
    cards.push({
      innings, team: team.name, bowlingTeam: teams.find((t) => t !== team)!.name, runs, wickets: num(i.wickets), legalBalls: balls, overs: oversText(balls), runRate: runRate(runs, balls), target: null,
      extras: { wide: num(e.wides), noball: num(e.noballs), bye: num(e.byes), legbye: num(e.legbyes), total: num(e.total) }, batting,
      bowling: arr(i.bowler).map((b) => ({ name: str(b?.name), legalBalls: legalBalls(b?.overs), overs: oversText(legalBalls(b?.overs)), maidens: num(b?.maidens), runs: num(b?.runs), wickets: num(b?.wickets), economy: num(b?.economy) })).filter((b) => b.name),
      fallOfWickets: falls.map((f, n) => ({ wicket: n + 1, ...f })), overLines: [],
      partnership: num(i.wickets) < 10 && stand ? { runs: num(stand.totalruns), balls: num(stand.totalballs) } : { runs: 0, balls: 0 },
    });
  }
  cards.sort((a, b) => a.innings - b.innings);
  if (cards[1]) cards[1].target = cards[0].runs + 1;
  return cards;
}

/** Brings a scorecard that may be some overs old up to the live score. */
export function freshen(cards: InningsCard[], live: Live | null, teams: RealMatch['teams']): InningsCard[] {
  if (!live) return cards;
  const out = cards.map((c) => ({ ...c, batting: [...c.batting], bowling: [...c.bowling] }));
  for (const s of live.innings) {
    let c = out.find((x) => x.innings === s.innings);
    const team = teams.find((t) => t.name === s.team);
    if (!team) continue;
    if (!c) {
      c = { innings: s.innings, team: team.name, bowlingTeam: teams.find((t) => t !== team)!.name, runs: 0, wickets: 0, legalBalls: 0, overs: '0.0', runRate: 0, target: null,
        extras: { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 }, batting: [], bowling: [], fallOfWickets: [], overLines: [], partnership: { runs: 0, balls: 0 } };
      out.push(c);
    }
    if (s.legalBalls >= c.legalBalls) Object.assign(c, { runs: s.runs, wickets: s.wickets, legalBalls: s.legalBalls, overs: oversText(s.legalBalls), runRate: runRate(s.runs, s.legalBalls) });
  }
  out.sort((a, b) => a.innings - b.innings);
  const now = out.find((c) => c.innings === live.innings.at(-1)?.innings);
  if (now) {
    for (const b of live.batters) {
      const at = now.batting.findIndex((x) => x.name === b.name);
      if (at < 0) now.batting.push({ ...b, out: null });
      else if (b.balls >= now.batting[at].balls) now.batting[at] = { ...now.batting[at], ...b };
    }
    for (const b of live.bowlers) {
      const line = { ...b, legalBalls: legalBalls(b.overs) };
      const at = now.bowling.findIndex((x) => x.name === b.name);
      if (at < 0) now.bowling.push(line);
      else if (line.legalBalls >= now.bowling[at].legalBalls) now.bowling[at] = line;
    }
    if (live.partnership) now.partnership = live.partnership;
  }
  if (out[1]) out[1].target = live.target ?? (out[0].innings === 1 ? out[0].runs + 1 : null);
  return out;
}

const role = (r: string): PlayerRole => (/^wk|keeper/i.test(r) ? 'Wicketkeeper' : /all.?round/i.test(r) ? 'All-rounder' : /bowl/i.test(r) ? 'Bowler' : /bat/i.test(r) ? 'Batter' : 'Player');

/** Before the toss there may be no "playing XI" group. Everyone is then listed as not yet named. */
export function readSquads(raw: any): TeamSquad[] {
  return [raw?.team1, raw?.team2].map((t) => {
    const groups = arr(t?.players).filter((g) => !/staff|coach/i.test(str(g?.category)));
    const named = groups.some((g) => /playing/i.test(str(g?.category)));
    let no = 0;
    return {
      team: str(t?.team?.teamname), short: str(t?.team?.teamsname),
      players: groups.flatMap((g) => arr(g?.player).map((p) => ({ name: str(p?.name).replace(/\s*\((c|wk|c & wk)\)/gi, ''), role: role(str(p?.role)), captain: p?.captain === true, keeper: p?.keeper === true, playing: named ? /playing/i.test(str(g.category)) : null })))
        .filter((p) => p.name).map((p) => ({ no: ++no, ...p })),
    };
  }).filter((t) => t.team && t.players.length);
}

/** With no squad list, the scorecard still names who has played. Roles are left open. */
export const squadsFromCards = (cards: InningsCard[], teams: RealMatch['teams']): TeamSquad[] => teams.map((t) => {
  const names = [...new Set(cards.flatMap((c) => [...(c.team === t.name ? c.batting : []), ...(c.bowlingTeam === t.name ? c.bowling : [])].map((p) => p.name)))];
  return { team: t.name, short: t.short, players: names.map((name, i) => ({ no: i + 1, name, role: 'Player' as const, captain: false, keeper: false, playing: true })) };
}).filter((s) => s.players.length);

