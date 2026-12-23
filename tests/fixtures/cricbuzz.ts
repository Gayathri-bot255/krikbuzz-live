/**
 * A stand-in for Cricbuzz Cricket on RapidAPI.
 *
 * REAL holds pieces of real answers, read on 23 December 2026 (match 161454), cut down by hand. FakeService
 * plays an invented match and answers in those same shapes: the newest page has 10 items and the
 * live score, older pages (iid and tms) have 20 items and no score, and no data is 204 with no body.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const bold = (...values: string[]) => [{ type: 'bold', value: values.map((value, i) => ({ id: `B${i}$`, value })) }];
const item = (commtxt: string, timestamp: number, overnum: number, ballnbr: number, eventtype = 'NONE', commentaryformats: unknown[] = [], inningsid = 2) =>
  ({ commentary: { commtxt, timestamp, overnum, inningsid, eventtype, commentaryformats, ballnbr, batteamscore: 0 } });

export const REAL = {
  comwrapper: [
    item('B0$ B1$ New Zealand Women won by 5 wkts', 1797997349789, 0, 0, 'NONE', bold('Match over')),
    item('Habiba Islam to Jess Kerr, 1 run', 1797997341201, 30.3, 183),
    item('Habiba Islam to Jess Kerr, B0$', 1797997302439, 30.3, 183, 'NONE', bold('wide')),
    item('Habiba Islam to Jess Kerr, B0$', 1797997256073, 30.2, 182, 'FOUR', bold('FOUR')),
    item('Habiba Islam to Jess Kerr, B0$', 1797997253828, 30.1, 181, 'FOUR', bold('FOUR')),
    item('B0$', 1797997249508, 0, 0, 'NONE', bold('A note between overs')),
    item('Jannatul Ferdus to Jess Kerr, 1 run', 1797997227031, 29.6, 180, 'over-break'),
    item('Jannatul Ferdus to Izzy Sharp, 1 run', 1797997224498, 29.5, 179),
    item('Jannatul Ferdus to Jess Kerr, 1 run', 1797997096721, 29.4, 178),
    item('Jannatul Ferdus to Jess Kerr, no run', 1797997093223, 29.3, 177),
    item('Jannatul Ferdus to Melie Kerr, B0$ Caught by Ritu Moni!! B1$', 1797997089651, 29.2, 176, 'WICKET', bold('out', 'Melie Kerr c Ritu Moni b Jannatul Ferdus 68(67) [4s-9]')),
    item('Jannatul Ferdus to Melie Kerr, B0$ Caught!!', 1797997085692, 0, 0, 'NONE', bold('THATS OUT!!')),
  ],
  list: { typeMatches: [{ matchType: 'Women', seriesMatches: [{ adDetail: {} }, { seriesAdWrapper: { seriesId: 1, seriesName: 'Bangladesh Women tour of New Zealand, 2026', matches: [{
    matchInfo: { matchId: 161454, matchDesc: '3rd ODI', matchFormat: 'ODI', startDate: '1797976800000', state: 'Complete', status: 'New Zealand Women won by 5 wkts',
      team1: { teamId: 98, teamName: 'New Zealand Women', teamSName: 'NZW' }, team2: { teamId: 329, teamName: 'Bangladesh Women', teamSName: 'BANW' }, venueInfo: { ground: 'Test Ground', city: 'Test City', timezone: '+13:00' }, seriesName: 'Bangladesh Women tour of New Zealand, 2026' },
    matchScore: { team1Score: { inngs1: { inningsId: 2, runs: 163, wickets: 5, overs: 30.3 } }, team2Score: { inngs1: { inningsId: 1, runs: 162, wickets: 10, overs: 49.4 } } } }] } }] }], responseLastUpdated: '1797997400' },
};

const A = ['Asha One', 'Bela Two', 'Chitra Three', 'Devi Four', 'Esha Five', 'Farah Six', 'Gita Seven', 'Hema Eight', 'Indu Nine', 'Jaya Ten', 'Kala Eleven'];
const B = ['Lata Uno', 'Mala Dos', 'Nila Tres', 'Oma Quatro', 'Puja Cinco', 'Rani Seis', 'Sita Siete', 'Tara Ocho', 'Uma Nueve', 'Veda Diez', 'Wafa Once'];
export const TEAM = [{ id: 1, name: 'North Lions', short: 'NOR', players: A }, { id: 2, name: 'South Hawks', short: 'SOU', players: B }];

export interface Truth { innings: 1 | 2; count: number; time: number; text: string; values: string[]; event: string; runs: number; legal: boolean; out: boolean; total: number; wickets: number; batter: string; bowler: string }

/** Two innings, made the same way every time. */
export function script(overs = 20, start = 1_797_990_000_000): Truth[] {
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const out: Truth[] = [];
  let time = start;
  for (const innings of [1, 2] as const) {
    const [bat, bowl] = innings === 1 ? [A, B] : [B, A];
    let [total, wickets, legal, striker, next] = [0, 0, 0, 0, 2];
    const at = [0, 1];
    while (legal < overs * 6 && wickets < 10) {
      const batter = bat[at[striker]];
      const bowler = bowl[6 + (Math.floor(legal / 6) % 5)];
      const r = rnd();
      time += 38_000;
      const b: Truth = { innings, count: legal + 1, time, text: '', values: [], event: 'NONE', runs: 0, legal: true, out: false, total: 0, wickets: 0, batter, bowler };
      const head = `${bowler} to ${batter}, `;
      if (r < 0.04) Object.assign(b, { text: `${head}B0$`, values: ['wide'], runs: 1, legal: false });
      else if (r < 0.06) Object.assign(b, { text: `${head}B0$, 1 run`, values: ['no ball'], runs: 2, legal: false });
      else if (r < 0.08) Object.assign(b, { text: `${head}leg byes, 2 runs`, runs: 2 });
      else if (r < 0.12 && next < 11) {
        Object.assign(b, { text: `${head}B0$ Caught by ${bowl[2]}!! B1$`, values: ['out', `${batter} c ${bowl[2]} b ${bowler} 12(10) [4s-1]`], event: 'WICKET', out: true });
        at[striker] = next++; wickets++;
      } else if (r < 0.42) b.text = `${head}no run`;
      else if (r < 0.78) b.text = `${head}1 run`, b.runs = 1;
      else if (r < 0.86) b.text = `${head}2 runs`, b.runs = 2;
      else if (r < 0.96) Object.assign(b, { text: `${head}B0$`, values: ['FOUR'], event: 'FOUR', runs: 4 });
      else Object.assign(b, { text: `${head}B0$`, values: ['SIX'], event: 'SIX', runs: 6 });
      total += b.runs;
      if (b.legal) legal++;
      if (b.legal && b.runs % 2) striker = 1 - striker;
      if (b.legal && legal % 6 === 0) { striker = 1 - striker; if (b.event === 'NONE') b.event = 'over-break'; else b.event = `over-break,${b.event}`; }
      out.push({ ...b, total, wickets });
    }
    time += 900_000;
  }
  return out;
}

const oversOf = (legal: number) => Number(`${Math.floor(legal / 6)}.${legal % 6}`);
const legalOf = (b: Truth) => (b.legal ? b.count : b.count - 1);

export class FakeService {
  balls: Truth[] = script();
  /** Balls bowled so far. */
  now = 60;
  state = 'In Progress';
  mode: 'ok' | 'down' | 'limit' | 'empty' | 'refused' = 'ok';
  /** Refuse only the next request, as when two come too close together. */
  hurry = false;
  /** Pages of interviews on top of the newest ball, as after a real match. */
  talk = 0;
  remaining: number | null = null;
  /** Kinds of request received, such as "comm", "comm:older", "scard". */
  calls: string[] = [];
  requests: { url: string; headers: IncomingMessage['headers']; at: number }[] = [];
  format = 'T20';
  server = createServer((q, s) => this.answer(q, s));

  async start() { await new Promise<void>((r) => this.server.listen(0, r)); return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`; }
  get bowled() { return this.balls.slice(0, this.now); }

  private match(id: number, state: string, startDate = this.balls[0].time - 60_000) {
    const last = (i: 1 | 2) => this.bowled.filter((b) => b.innings === i).at(-1);
    const score = (i: 1 | 2) => { const b = last(i); return b && state !== 'Preview' ? { inngs1: { inningsId: i, runs: b.total, wickets: b.wickets, overs: oversOf(legalOf(b)) } } : undefined; };
    return { matchInfo: { matchId: id, matchDesc: '1st T20', matchFormat: id === 902 ? 'TEST' : this.format, startDate: String(startDate), state, status: state === 'Complete' ? 'North Lions won by 5 runs' : 'North Lions opt to bat', seriesName: 'Test Series',
      team1: { teamId: 1, teamName: TEAM[0].name, teamSName: 'NOR' }, team2: { teamId: 2, teamName: TEAM[1].name, teamSName: 'SOU' }, venueInfo: { ground: 'Test Ground', city: 'Test City' } }, matchScore: { team1Score: score(1), team2Score: score(2) } };
  }
  private wrap(matches: unknown[]) { return { typeMatches: [{ matchType: 'International', seriesMatches: [{ adDetail: {} }, { seriesAdWrapper: { seriesName: 'Test Series', matches } }] }] }; }
  private items(list: Truth[]) { return [...list].reverse().map((b) => ({ commentary: { commtxt: b.text, timestamp: b.time, overnum: 0, inningsid: b.innings, eventtype: b.event, commentaryformats: b.values.length ? bold(...b.values) : [], ballnbr: b.count, batteamscore: 0 } })); }

  private answer(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url!, 'http://x');
    const kind = url.pathname.split('/').at(-1)! + (url.searchParams.has('iid') ? ':older' : '');
    this.calls.push(kind);
    this.requests.push({ url: req.url!, headers: req.headers, at: Date.now() });
    if (this.remaining !== null) { this.remaining = Math.max(this.remaining - 1, 0); res.setHeader('x-ratelimit-requests-limit', 200); res.setHeader('x-ratelimit-requests-remaining', this.remaining); res.setHeader('x-ratelimit-requests-reset', 3600); }
    if (this.mode === 'down') { res.statusCode = 502; return void res.end('bad gateway'); }
    if (this.hurry) { this.hurry = false; res.statusCode = 429; return void res.end('{}'); }
    if (this.mode === 'limit') { res.statusCode = 429; return void res.end('{"message":"Too many requests"}'); }
    if (this.mode === 'refused') { res.statusCode = 403; return void res.end('{"message":"You are not subscribed to this API."}'); }
    if (this.mode === 'empty') { res.statusCode = 204; return void res.end(); }
    const send = (body: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
    if (kind === 'live') return send(this.wrap([this.match(900, this.state)]));
    if (kind === 'recent') return send(this.wrap([this.match(901, 'Complete', this.balls[0].time - 86_400_000), this.match(902, 'Complete')]));
    if (kind === 'upcoming') return send(this.wrap([this.match(903, 'Preview', Date.now() + 5 * 3_600_000)]));
    const last = this.bowled.at(-1)!;
    const chat = (page: number) => Array.from({ length: 10 }, (_, i) => (i % 3 ? { commentary: { commtxt: `B0$ [On the pitch] It was good, ${page}`, timestamp: last.time + (this.talk - page) * 1_000_000 + 900_000 - i * 1000, overnum: 0, inningsid: last.innings, eventtype: 'NONE', ballnbr: 0 } } : {}));
    if (kind === 'comm:older') {
      const page = this.talk - Math.floor((Number(url.searchParams.get('tms')) - last.time) / 1_000_000) + 1;
      if (Number(url.searchParams.get('tms')) > last.time && page < this.talk) return send({ inningsid: 0, comwrapper: chat(page), matchheaders: {} });
      const [iid, tms] = [Number(url.searchParams.get('iid')), Number(url.searchParams.get('tms'))];
      return send({ inningsid: 0, comwrapper: this.items(this.bowled.filter((b) => b.innings === iid && b.time < tms).slice(-20)), matchheaders: {} });
    }
    const line = (name: string) => { const l = this.bowled.filter((b) => b.batter === name && b.innings === last.innings); return { name, balls: l.length, runs: l.reduce((n, b) => n + b.runs, 0), fours: l.filter((b) => /FOUR/.test(b.event)).length, sixes: l.filter((b) => /SIX/.test(b.event)).length, strkrate: '100.00' }; };
    const innings = ([1, 2] as const).flatMap((i) => { const b = this.bowled.filter((x) => x.innings === i).at(-1); return b ? [{ inningsid: i, batteamshortname: TEAM[i - 1].short, runs: b.total, wickets: b.wickets, overs: oversOf(legalOf(b)) }] : []; });
    if (kind === 'comm') return send({
      inningsid: last.innings, comwrapper: this.talk ? chat(0) : this.items(this.bowled.slice(-10)),
      miniscore: { batsmanstriker: line(last.batter), batsmannonstriker: {}, bowlerstriker: { name: last.bowler, overs: '1.2', maidens: 0, wickets: 0, runs: 8, economy: '6.00' }, inningsscores: { inningsscore: innings }, partnership: '13(7)', target: innings[1] ? innings[0].runs + 1 : 0, ballsrem: 0 },
      matchheaders: { state: this.state, status: this.state === 'Complete' ? 'North Lions won by 5 runs' : 'North Lions opt to bat', matchstarttimestamp: this.balls[0].time, tossresults: { tosswinnerid: 1, tosswinnername: 'North Lions', decision: 'Batting' } },
    });
    if (kind === 'scard') return send({ scorecard: innings.map((s) => {
      const list = this.bowled.filter((b) => b.innings === s.inningsid);
      const [bat, bowl] = s.inningsid === 1 ? [A, B] : [B, A];
      const outs = list.filter((b) => b.out);
      return { inningsid: s.inningsid, batteamname: TEAM[s.inningsid - 1].name, batteamsname: TEAM[s.inningsid - 1].short, score: s.runs, wickets: s.wickets, overs: s.overs,
        batsman: bat.map((name, i) => { const mine = list.filter((b) => b.batter === name); const o = outs.find((b) => b.batter === name); return { id: i + 1, name, balls: mine.length, runs: mine.filter((b) => b.legal && !/bye/.test(b.text)).reduce((n, b) => n + b.runs, 0), fours: mine.filter((b) => /FOUR/.test(b.event)).length, sixes: mine.filter((b) => /SIX/.test(b.event)).length, strkrate: '100.0', outdec: o ? `c ${bowl[2]} b ${o.bowler}` : mine.length ? 'not out' : '' }; }),
        bowler: [...new Set(list.map((b) => b.bowler))].map((name) => { const mine = list.filter((b) => b.bowler === name); return { name, overs: String(oversOf(mine.filter((b) => b.legal).length)), maidens: 0, wickets: mine.filter((b) => b.out).length, runs: mine.reduce((n, b) => n + b.runs, 0), economy: '7.5' }; }),
        extras: { wides: 1, noballs: 1, legbyes: 2, byes: 0, total: 4 }, fow: { fow: outs.map((b) => ({ batsmanname: b.batter, runs: b.total, overnbr: oversOf(legalOf(b)) })) }, partnership: { partnership: [] } };
    }) });
    if (kind === 'teams') {
      const team = (t: (typeof TEAM)[number]) => ({ team: { teamid: t.id, teamname: t.name, teamsname: t.short }, players: [
        { category: 'playing XI', player: t.players.map((name, i) => ({ id: String(i), name, role: i === 1 ? 'WK-Batter' : i < 5 ? 'Batter' : i < 7 ? 'Bowling Allrounder' : 'Bowler', captain: i === 0, keeper: i === 1 })) },
        { category: 'bench', player: [{ id: '99', name: `${t.short} Spare`, role: 'Bowler', captain: false, keeper: false }] },
        { category: 'support staff', player: [{ id: '100', name: `${t.short} Coach`, role: 'Head Coach', captain: false, keeper: false }] }] });
      return send({ team1: team(TEAM[0]), team2: team(TEAM[1]) });
    }
    res.statusCode = 404;
    res.end('{}');
  }
}
