import { Activity, BarChart3, CircleCheck, CircleDot, Crosshair, Flag, Flame, Gauge, History as Past, List, Sparkles, Swords, Target, Trophy, Users } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { InningsCard } from '../../shared/cricket.ts';
import type { GameResult, Standing } from '../../shared/types.ts';
import { AskPanel } from './AskPanel.tsx';
import { ApiError, api } from './api.ts';
import { Avatar } from './art/avatar.tsx';
import { Crest } from './art/crests.tsx';
import { ChatCard, FeedCard, FullFeed, Leaderboard, MatchFacts, Matches, MiniScorecard, MyPredictions, PredictCard, RealTicket, Tiles } from './cards.tsx';
import { Donut, Insights, Pace, useAnalysis } from './charts.tsx';
import { KIT, city, matchName, oversOf, short, side, useApp } from './ctx.ts';
import { clock, isCaptain } from './format.ts';
import { Hero } from './Hero.tsx';
import { BallDisc, BatIcon, Card, Empty, Seg, TeamCrest, WinCard } from './parts.tsx';
import { link } from './router.ts';

const Two = ({ main, aside }: { main: ReactNode; aside: ReactNode }) => <div className="two"><div className="col">{main}</div><div className="col">{aside}</div></div>;
const Jump = ({ page, icon: Icon, children }: { page: 'analytics' | 'players' | 'ask'; icon: typeof Users; children: string }) => { const { route } = useApp(); return <a className="soft" href={link(route, { page })}><Icon aria-hidden />{children}</a>; };
function Title({ children, over, actions }: { children: string; over?: string; actions?: ReactNode }) {
  const { match } = useApp();
  return <div className="title"><div><p>{over ?? `Match centre / ${matchName(match)}`}</p><h1>{children}</h1></div><div className="buttons">{actions}</div></div>;
}

export const LivePage = () => {
  const { past } = useApp();
  return <><Hero /><Tiles /><Matches /><Two main={<><MiniScorecard /><FeedCard /><Insights /></>} aside={<><WinCard />{!past && <PredictCard />}<MatchFacts />{!past && <><Leaderboard /><ChatCard /></>}</>} /></>;
};
export const FeedPage = () => { const { past } = useApp(); return <Two main={<FullFeed />} aside={<><WinCard />{past ? <MatchFacts /> : <PredictCard />}</>} />; };
export const PredictPage = () => <Two main={<><PredictCard rules /><MyPredictions /></>} aside={<><Leaderboard /><WinCard /></>} />;
export const ChatPage = () => <Two main={<ChatCard full />} aside={<><WinCard /><FeedCard /></>} />;
export const AskPage = () => { const { route } = useApp(); return <Two main={<AskPanel key={`${route.match}.${route.game}`} />} aside={<><WinCard /><FeedCard /></>} />; };
export const BoardPage = () => <Two main={<Leaderboard full />} aside={<><PredictCard /><WinCard /></>} />;

/* ---------- Analytics ---------- */
export function AnalyticsPage() {
  const { match, cards, balls, summaries, last } = useApp();
  const all = useAnalysis();
  const [team, setTeam] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const actions = <><Jump page="players" icon={Users}>Players</Jump><Jump page="ask" icon={Sparkles}>Ask</Jump></>;
  const a = all.find((s) => s.team === team) ?? all.at(-1);
  if (!a) return <><Title actions={actions}>Match analytics</Title><Card><Empty icon={BarChart3}>{match.status !== 'upcoming' && match.real ? 'The score service has sent no score for this match yet.' : match.startsAt ? `Charts start with the first over, at ${clock(match.startsAt)}.` : 'Charts start with the first over.'}</Empty></Card></>;
  const card = cards.find((c) => c.innings === a.innings)!;
  const now = over ?? a.overs.at(-1)?.over ?? 0;
  const cell = a.overs.find((o) => o.over === now);
  const sources = [['Boundary runs', a.boundaryRuns, 'var(--lime-line)'], ['Running', a.runningRuns, 'var(--blue)'], ['Extras', a.extras, 'var(--orange)']] as const;
  const most = Math.max(...a.phases.map((p) => p.runs), 1);
  return (
    <>
      <Title actions={<><Seg label="Team" value={a.team} options={match.teams.filter((t) => all.some((s) => s.team === t.name)).map((t) => [t.name, <><Crest short={t.short} size={18} />{t.short}</>] as const)} onChange={(t) => { setTeam(t); setOver(null); }} />{actions}</>}>Match analytics</Title>
      <div className="stats">
        <Card><p><BatIcon className="ico" />Score</p><strong>{card.runs}/{card.wickets}</strong><small>{card.team}</small></Card>
        <Card><p><Gauge className="ico blue" aria-hidden />Run rate</p><strong>{card.runRate.toFixed(2)}</strong><small>{card.overs} overs</small></Card>
        <Card><p><Flame className="ico orange" aria-hidden />Boundaries</p><strong>{a.fours + a.sixes}</strong><small>{a.fours} four{a.fours === 1 ? '' : 's'}, {a.sixes} six{a.sixes === 1 ? '' : 'es'}</small></Card>
        <Card><p><CircleDot className="ico purple" aria-hidden />Dot balls</p><strong>{a.dots}</strong><small>{a.dotShare}% of {a.complete ? 'legal balls' : 'the balls stored'}</small></Card>
      </div>
      <Two main={<>
        <Card icon={Activity} title="Scoring pace"><Pace key={a.team} focus={a} /></Card>
        <Card icon={Crosshair} title="Over by over">
          <ol className="overs">{Array.from({ length: oversOf(match) }, (_, i) => a.overs.find((o) => o.over === i + 1) ?? i + 1).map((o) => typeof o === 'number'
            ? <li key={o}><span>{String(o).padStart(2, '0')}</span><b>–</b></li>
            : <li key={o.over}><button className={o.runs > 10 ? 'high' : o.runs > 5 ? 'mid' : ''} aria-pressed={o.over === now} aria-label={`Over ${o.over}, ${o.runs} runs, ${o.wickets} wickets`} onClick={() => setOver(o.over)}><span>{String(o.over).padStart(2, '0')}</span><b>{o.runs}</b>{o.wickets > 0 && <i />}</button></li>)}</ol>
          <p className="legend centre"><span><i className="low" />0–5</span><span><i className="mid" />6–10</span><span><i className="high" />11+</span><span><i className="out" />Wicket</span></p>
          {cell && <div className="one-over"><p><b>Over {cell.over}</b><small>{cell.bowler}</small></p><ol>{balls.filter((b) => b.innings === a.innings && b.over === cell.over).map((b) => <li key={b.seq}><BallDisc ball={b} /></li>)}</ol><b>{cell.runs} run{cell.runs === 1 ? '' : 's'}</b></div>}
        </Card>
        <Insights />
      </>} aside={<>
        <Card icon={Target} title="Where runs came from"><div className="sources"><Donut parts={sources.map(([, value, colour]) => ({ value, colour }))}><strong>{a.total ? Math.round((a.boundaryRuns * 100) / a.total) : 0}%</strong><small>Boundaries</small></Donut><ul>{sources.map(([n, v, c]) => <li key={n}><i style={{ background: c }} />{n}<b>{v}</b></li>)}</ul></div></Card>
        <Card icon={Gauge} title="Innings phases"><ul className="phases">{a.phases.map((p) => <li key={p.name}><p><b>{p.name}</b><small>Overs {p.overs}</small><strong>{p.known && (p.legalBalls || p.runs) ? `${p.runs}/${p.wickets}` : '–'}</strong></p><div className={side(match, a.team)}><i style={{ width: `${p.known ? (p.runs * 100) / most : 0}%` }} /></div><small>{!p.known ? 'Some of its balls are not stored' : p.legalBalls || p.runs ? `Rate ${p.runRate.toFixed(2)}, ${p.boundaries} boundar${p.boundaries === 1 ? 'y' : 'ies'}, ${p.dots} dots` : 'Not played yet'}</small></li>)}</ul></Card>
        <Card icon={Flag} title="Fall of wickets">{card.fallOfWickets.length ? <ul className="fow">{card.fallOfWickets.map((f) => <li key={f.wicket}><Avatar name={f.player} colour={KIT[side(match, a.team)]} size={28} /><b>{f.player}</b><small>{f.overs} ov</small><strong>{f.runs}/{f.wicket}</strong></li>)}</ul> : <p className="hint">No wicket has fallen.</p>}</Card>
        <WinCard />
        {summaries.filter((s) => s.game === last?.game).map((s) => <Card key={s.innings} icon={CircleCheck} title={`Innings ${s.innings} highlights`}><p className="hint">{s.summary}{s.source === 'ai' && <span className="ai">AI</span>}</p><ul className="points">{s.highlights.map((h) => <li key={h}>{h}</li>)}</ul></Card>)}
      </>} />
    </>
  );
}

/* ---------- Players ---------- */
interface Line { name: string; team: string; [k: string]: number | string }
type Measure = [name: string, key: string, show?: (v: number) => string, lowWins?: boolean];
const pct = (v: number) => `${Math.round(v)}%`;
const BAT: Measure[] = [['Runs', 'runs'], ['Balls faced', 'balls'], ['Strike rate', 'strikeRate', (v) => v.toFixed(1)], ['Fours', 'fours'], ['Sixes', 'sixes'], ['Boundary share', 'share', pct], ['Dot balls', 'dots', undefined, true]];
const BOWL: Measure[] = [['Wickets', 'wickets'], ['Balls bowled', 'legalBalls'], ['Runs given', 'runs', undefined, true], ['Economy', 'economy', (v) => v.toFixed(2), true], ['Dot balls', 'dots'], ['Maidens', 'maidens']];

export function PlayersPage() {
  const { match, balls, cards, squads } = useApp();
  const [kind, setKind] = useState<'bat' | 'bowl'>('bat');
  const [picked, setPicked] = useState<Record<string, [string, string]>>({});
  const lines = useMemo<Line[]>(() => {
    const dots = (name: string, by: 'batter' | 'bowler') => balls.filter((b) => b[by] === name && b.legal && b.runs === 0).length;
    return kind === 'bat'
      ? cards.flatMap((c: InningsCard) => c.batting.map((b) => ({ ...b, out: '', team: c.team, share: b.runs ? ((b.fours * 4 + b.sixes * 6) * 100) / b.runs : 0, dots: dots(b.name, 'batter') }))).sort((x, y) => y.runs - x.runs || y.strikeRate - x.strikeRate)
      : cards.flatMap((c) => c.bowling.map((b) => ({ ...b, team: c.bowlingTeam, dots: dots(b.name, 'bowler') }))).sort((x, y) => y.wickets - x.wickets || x.economy - y.economy);
  }, [balls, cards, kind]);
  // Start with the best of each side when both have played.
  const first = lines.find((l) => l.name === picked[kind]?.[0]) ?? lines.find((l) => l.team === match.teams[0].name) ?? lines[0];
  const second = lines.find((l) => l.name === picked[kind]?.[1] && l !== first) ?? lines.find((l) => l !== first && l.team !== first?.team) ?? lines.find((l) => l !== first);
  const choose = (i: 0 | 1, name: string) => setPicked({ ...picked, [kind]: i ? [name === first.name ? second!.name : first.name, name] : [name, name === second!.name ? first.name : second!.name] });
  const top = kind === 'bat' ? 'runs' : 'wickets';
  const peak = Math.max(...lines.map((l) => Number(l[top])), 1);
  const colour = (l: Line, i: 0 | 1) => (first && second && first.team === second.team ? (i ? 'other' : side(match, l.team)) : side(match, l.team));
  return (
    <>
      <Title actions={<><Jump page="analytics" icon={BarChart3}>Analytics</Jump><Jump page="ask" icon={Sparkles}>Ask</Jump></>}>Player comparison</Title>
      <Two main={<><Card icon={Swords} title="Head to head" action={<Seg label="Compare" value={kind} options={[['bat', 'Batting'], ['bowl', 'Bowling']]} onChange={setKind} />}>
        {!first || !second ? <Empty icon={Users}>{lines.length ? 'A second bowler comes on in over 2.' : 'Players appear here once they bat or bowl.'}</Empty> : <>
          <div className="duel">{([first, second] as const).map((p, i) => <label key={i} className={`${colour(p, i as 0 | 1)}`}><Avatar name={p.name} colour={KIT[side(match, p.team)]} size={84} /><small><TeamCrest team={p.team} size={18} />{short(match, p.team)}</small><span className="sr">{i ? 'Second' : 'First'} player</span>
            <select value={p.name} onChange={(e) => choose(i as 0 | 1, e.target.value)}>{lines.map((l) => <option key={l.name}>{l.name}</option>)}</select></label>)}<span className="vs" aria-hidden="true">VS</span></div>
          <table className="versus"><caption className="sr">{first.name} against {second.name}</caption><tbody>{(kind === 'bat' ? BAT : BOWL).map(([n, k, show, low]) => {
            const [x, y] = [Number(first[k]), Number(second[k])];
            const max = Math.max(x, y, 0.001);
            const wins = x === y ? 0 : (x > y) !== !!low ? 1 : 2;
            return <tr key={n}><td className={wins === 1 ? 'r' : ''}>{show ? show(x) : x}<div className={colour(first, 0)}><i style={{ width: `${(x * 100) / max}%` }} /></div></td><th scope="row">{n}</th><td className={wins === 2 ? 'r' : ''}>{show ? show(y) : y}<div className={colour(second, 1)}><i style={{ width: `${(y * 100) / max}%` }} /></div></td></tr>;
          })}</tbody></table></>}
      </Card>
      <Card icon={Users} title="Squads" className="squads" action={<span className="hint">{squads.reduce((n, s) => n + s.players.length, 0)} players</span>}>
        {!squads.length ? <p className="hint">{match.real ? 'The score service has not listed the squads yet.' : 'Squads load when you are back online.'}</p> : <div className="pair">{squads.map((s) => {
          const named = s.players.some((p) => p.playing !== null);
          const row = (list: typeof s.players) => <ol>{list.map((p) => <li key={p.no}><Avatar name={p.name} colour={KIT[side(match, s.team)]} size={34} /><span><b>{p.name}{p.captain && <abbr title="Captain"> (c)</abbr>}{p.keeper && <abbr title="Wicketkeeper"> (wk)</abbr>}</b><small>{p.role}</small></span>{!match.real && <small>{p.no}</small>}</li>)}</ol>;
          return <section key={s.short} aria-label={`${s.team} squad`}><h3><Crest short={s.short} size={26} />{s.team}</h3><h4>{named ? 'Playing eleven' : `Squad of ${s.players.length}, eleven named at the toss`}</h4>{row(named ? s.players.filter((p) => p.playing) : s.players)}{named && <><h4>Reserves</h4>{row(s.players.filter((p) => !p.playing))}</>}</section>;
        })}</div>}
      </Card>
      </>} aside={<Card icon={Trophy} title={kind === 'bat' ? 'Batting leaders' : 'Bowling leaders'}>
        <p className="hint">{kind === 'bat' ? 'Ranked by runs, then strike rate' : 'Ranked by wickets, then economy'}</p>
        {!lines.length ? <Empty icon={Trophy}>The list starts with the first ball.</Empty> : <ol className="leads">{lines.slice(0, 15).map((l, i) => <li key={l.name} className={side(match, l.team)}><span className="rank">{String(i + 1).padStart(2, '0')}</span><Avatar name={l.name} colour={KIT[side(match, l.team)]} size={34} /><div><b>{l.name}</b><small>{short(match, l.team)}, {kind === 'bat' ? `${l.balls} balls` : `${l.overs} overs for ${l.runs}`}</small><i style={{ width: `${(Number(l[top]) * 100) / peak}%` }} /></div><strong>{l[top]}</strong></li>)}</ol>}
      </Card>} />
    </>
  );
}

/* ---------- Full scorecard ---------- */
export function ScorecardPage() {
  const { match, cards, summaries, last } = useApp();
  const [team, setTeam] = useState<string | null>(null);
  const card = cards.find((c) => c.team === team) ?? cards.at(-1);
  if (!card) return <><Title>Full scorecard</Title><Card><Empty icon={List}>{match.startsAt ? `The scorecard opens at ${clock(match.startsAt)}.` : 'The scorecard opens with the first ball.'}</Empty></Card></>;
  const x = card.extras;
  const summary = summaries.find((s) => s.game === last?.game && s.innings === card.innings);
  return (
    <>
      <Title actions={<Seg label="Innings" value={card.team} options={cards.map((c) => [c.team, <><Crest short={short(match, c.team)} size={18} />{short(match, c.team)} {c.runs}/{c.wickets}</>] as const)} onChange={setTeam} />}>Full scorecard</Title>
      {summary && <Card icon={CircleCheck} title={`${card.team} innings in short`}><p className="hint">{summary.summary}{summary.source === 'ai' && <span className="ai">AI</span>}</p><ul className="points">{summary.highlights.map((h) => <li key={h}>{h}</li>)}</ul></Card>}
      <Card icon={BatIcon} title="Batting" flush><div className="scroll" tabIndex={0} role="region" aria-label="Batting table"><table className="data"><thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead>
        <tbody>{card.batting.map((b) => <tr key={b.name}><th scope="row"><span><Avatar name={b.name} colour={KIT[side(match, card.team)]} size={32} /><span>{b.name}{isCaptain(match, b.name) && ' (c)'}<small>{b.out ?? 'not out'}</small></span></span></th><td className="r">{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{b.strikeRate.toFixed(1)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">Extras<small>{x.wide} wide, {x.noball} no-ball, {x.bye} bye, {x.legbye} leg bye</small></th><td className="r">{x.total}</td><td colSpan={4} /></tr><tr><th scope="row">Total<small>{card.overs} overs at {card.runRate.toFixed(2)}</small></th><td className="r">{card.runs}/{card.wickets}</td><td colSpan={4} /></tr></tfoot></table></div></Card>
      <Card icon={CircleDot} title="Bowling" flush><div className="scroll" tabIndex={0} role="region" aria-label="Bowling table"><table className="data"><thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">M</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
        <tbody>{card.bowling.map((b) => <tr key={b.name}><th scope="row"><span><Avatar name={b.name} colour={KIT[side(match, card.bowlingTeam)]} size={32} />{b.name}{isCaptain(match, b.name) && ' (c)'}</span></th><td>{b.overs}</td><td>{b.maidens}</td><td>{b.runs}</td><td className="r">{b.wickets}</td><td>{b.economy.toFixed(2)}</td></tr>)}</tbody></table></div></Card>
      {card.fallOfWickets.length > 0 && <Card icon={Flag} title="Fall of wickets"><ul className="fow">{card.fallOfWickets.map((f) => <li key={f.wicket}><b>{f.player}</b><small>{f.overs} ov</small><strong>{f.runs}/{f.wicket}</strong></li>)}</ul></Card>}
    </>
  );
}

/* ---------- History ---------- */
const stamp = (iso: string) => `${new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${clock(iso)}`;

export function HistoryPage() {
  const { matches, route, real } = useApp();
  const realOnes = (real?.matches ?? []).filter((m) => m.state === 'completed');
  const demo = matches?.find((m) => m.id === 'demo');
  const [list, setList] = useState<GameResult[] | null>(null);
  const [table, setTable] = useState<Standing[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'demo' | 'other' | 'real'>(route.match.startsWith('c-') ? 'real' : 'all');
  const load = async (before?: string) => {
    setError('');
    try {
      const r = await api<{ results: GameResult[]; standings: Standing[] }>(`/results${before ? `?before=${encodeURIComponent(before)}` : ''}`);
      setList((old) => (before && old ? [...old, ...r.results] : r.results));
      setTable(r.standings); setMore(r.results.length === 20);
    } catch (e) { setError((e as ApiError).message); setList((old) => old ?? []); }
  };
  useEffect(() => { void load(); }, []);
  const [a, b] = demo?.teams ?? [];
  const won = (t?: string) => table.find((s) => s.team === t)?.won ?? 0;
  const played = table.find((s) => s.team === a?.name);
  const recent = (list ?? []).filter((r) => r.matchId === 'demo').slice(0, 5).reverse();
  const peak = Math.max(...recent.flatMap((r) => r.scores.map((s) => s.runs)), 1);
  const shown = (list ?? []).filter((r) => filter === 'all' || (r.matchId === 'demo') === (filter === 'demo'));
  const count = filter === 'real' ? realOnes.length : shown.length;
  const code = (team: string) => matches?.flatMap((m) => m.teams).find((t) => t.name === team)?.short ?? team.slice(0, 3).toUpperCase();
  return (
    <>
      <Title over="Archive" actions={<Jump page="ask" icon={Sparkles}>Ask the match</Jump>}>Match history</Title>
      {a && b && <section className="card record" aria-label="Head-to-head record"><Trophy className="ico" aria-hidden /><div><b>Head-to-head record</b><small>{played?.played ?? 0} completed, {played?.tied ?? 0} tied</small></div>
        <div className="tug"><p><span><Crest short={a.short} size={26} />{city(a.name)} <strong>{won(a.name)}</strong></span><span><strong>{won(b.name)}</strong> {city(b.name)}<Crest short={b.short} size={26} /></span></p><div className="split"><i className="a" style={{ flexGrow: won(a.name) + 0.02 }} /><i className="b" style={{ flexGrow: won(b.name) + 0.02 }} /></div></div>
        <div className="recent" role="img" aria-label="Totals in the last matches">{recent.map((r) => <span key={r.game}>{[a, b].map((t, i) => <i key={t.short} className={i ? 'b' : 'a'} style={{ height: `${((r.scores.find((s) => s.team === t.name)?.runs ?? 0) * 100) / peak}%` }} />)}</span>)}</div></section>}
      <div className="row spread-row"><Seg label="Show" value={filter} options={[['all', 'All'], ['demo', a && b ? `${a.short} v ${b.short}` : 'Main match'], ['other', 'Other fixtures'], ['real', 'Real cricket']]} onChange={setFilter} /><span className="hint">{count} match{count === 1 ? '' : 'es'}</span></div>
      <p className="error" role="alert">{error}</p>
      {filter === 'real' && (realOnes.length ? <Card icon={List} title="Real results"><div className="tickets">{realOnes.map((m) => <RealTicket key={m.id} m={m} />)}</div></Card> : <Card><Empty icon={Past}>No finished real match is listed right now.</Empty></Card>)}
      {filter === 'real' ? null : list === null ? <div className="grid3">{[1, 2, 3].map((i) => <div key={i} className="card wait tall" />)}</div> : !shown.length && !error ? <Card><Empty icon={Past}>No match here has finished yet. Results appear as soon as one does.</Empty></Card> : (
        <ul className="grid3">{shown.map((r) => {
          const to = r.matchId === 'demo' ? { match: 'demo', game: r.game } : { match: r.matchId, game: null };
          return <li key={`${r.matchId}.${r.game}`} className="card result"><p className="top"><b>{matchName({ id: r.matchId, game: r.game })}</b><small>{stamp(r.endedAt)}</small></p>
            {r.scores.map((s) => <p key={s.team} className={`line${r.winner === s.team ? ' won' : ''}`}><Crest short={code(s.team)} size={26} /><span>{s.team}</span><strong>{s.runs}/{s.wickets}</strong></p>)}
            <p className="hint">{r.result}, {r.boundaries} boundaries. {r.topScorer.name} {r.topScorer.runs} ({r.topScorer.balls}).</p>
            {r.stored ? <div className="links"><a href={link(route, { ...to, page: 'analytics' })}><BarChart3 aria-hidden />Analytics</a><a href={link(route, { ...to, page: 'scorecard' })}>Scorecard</a><a href={link(route, { ...to, page: 'ask' })}><Sparkles aria-hidden />Ask</a></div> : <div className="links"><small>Only the result is kept for older matches</small></div>}</li>;
        })}</ul>
      )}
      {more && filter !== 'real' && <button className="soft wide" onClick={() => void load(list!.at(-1)!.endedAt)}>Older matches</button>}
      {table.length > 0 && <Card icon={List} title="Table" flush><div className="scroll"><table className="data"><thead><tr><th scope="col">Team</th><th scope="col">Played</th><th scope="col">Won</th><th scope="col">Lost</th><th scope="col">Tied</th></tr></thead><tbody>{table.map((t) => <tr key={t.team}><th scope="row"><span><Crest short={code(t.team)} size={26} />{t.team}</span></th><td>{t.played}</td><td className="r">{t.won}</td><td>{t.lost}</td><td>{t.tied}</td></tr>)}</tbody></table></div></Card>}
    </>
  );
}
