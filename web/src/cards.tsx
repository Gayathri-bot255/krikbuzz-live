import { ArrowUpRight, AudioLines, ChevronRight, Clock, FastForward, Headphones, History as Past, Info, Languages, List, Lock, MessageCircle, Swords, Target, Timer, Trophy, Users } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { analyse, catchUp } from '../../shared/analytics.ts';
import { nextOverAfter } from '../../shared/cricket.ts';
import { hindiLine } from '../../shared/hindi.ts';
import { BUCKETS, type Ball, type Bucket, type MatchInfo, type Prediction, type RealMatch } from '../../shared/types.ts';
import { ApiError, api } from './api.ts';
import { Avatar } from './art/avatar.tsx';
import { Crest } from './art/crests.tsx';
import { KIT, oversOf, short, side, useApp } from './ctx.ts';
import { Donut } from './charts.tsx';
import { clock, dayClock, shortDate, tossText } from './format.ts';
import { Matchups, Replay } from './modals.tsx';
import { BallDisc, BatIcon, Card, Empty, Modal, More, describe } from './parts.tsx';
import { link } from './router.ts';

/* ---------- Tiles under the score ---------- */
export function Tiles() {
  const { balls, cards, match, route } = useApp();
  const card = cards.at(-1);
  if (!card) return null;
  const a = analyse(balls, card, oversOf(match));
  const recent = a.overs.slice(-5);
  const peak = Math.max(...recent.map((o) => o.runs), 1);
  const best = cards.flatMap((c) => c.batting.map((b) => ({ ...b, team: c.team }))).sort((x, y) => y.runs - x.runs || x.balls - y.balls)[0];
  if (!best) return null; // a real innings whose scorecard has not arrived yet
  const share = card.runs ? Math.round((a.boundaryRuns * 100) / card.runs) : 0;
  const code = short(match, card.team);
  return (
    <div className="tiles">
      <a className="card" href={link(route, { page: 'analytics' })}><div><small>Last {recent.length} over{recent.length === 1 ? '' : 's'}, {code}</small><p>{recent.length ? <><strong>{recent.reduce((n, o) => n + o.runs, 0)}</strong> / {recent.reduce((n, o) => n + o.wickets, 0)}</> : 'No full over yet'}</p></div>
        <span className="spark" aria-hidden="true">{a.overs.slice(-10).map((o) => <i key={o.over} style={{ height: `${Math.max((o.runs * 100) / Math.max(peak, ...a.overs.slice(-10).map((x) => x.runs)), 6)}%` }} />)}</span><ArrowUpRight className="go" aria-hidden /></a>
      <a className="card" href={link(route, { page: 'analytics' })}><div><small>Boundary runs, {code}</small><p><strong>{a.boundaryRuns}</strong> of {card.runs}</p></div>
        <Donut size={52} parts={[{ value: a.boundaryRuns, colour: 'var(--blue)' }, { value: card.runs - a.boundaryRuns, colour: 'transparent' }]}><b>{share}%</b></Donut><ArrowUpRight className="go" aria-hidden /></a>
      <a className="card" href={link(route, { page: 'players' })}><div><small>Top scorer, {short(match, best.team)}</small><p className="name"><b>{best.name}</b> <em>{best.runs} ({best.balls})</em></p></div>
        <Avatar name={best.name} colour={KIT[side(match, best.team)]} size={52} /><ArrowUpRight className="go" aria-hidden /></a>
    </div>
  );
}

/* ---------- Every match ---------- */
function Ticket({ m }: { m: MatchInfo }) {
  const { route } = useApp();
  const foot = m.status === 'completed' ? m.result : m.toss ? `${m.teams.find((t) => t.name === m.toss!.winner)?.short} won the toss, chose to ${m.toss.decision}` : `Toss at ${clock(m.tossAt!)}`;
  return (
    <a className="ticket" href={link(route, { match: m.id, game: null, page: 'live' })} aria-current={m.id === route.match && !route.game ? 'page' : undefined}>
      <span className={`when ${m.status}`}>{m.status === 'live' ? 'Live' : m.status === 'completed' ? 'Result' : clock(m.startsAt!)}</span>
      {m.teams.map((t) => { const s = m.scores.find((x) => x.team === t.name); return <span className="side" key={t.short}><Crest short={t.short} size={20} /><span>{t.name}</span><b>{s && `${s.runs}/${s.wickets}`}</b></span>; })}
      <small>{foot}</small>
    </a>
  );
}
export function RealTicket({ m }: { m: RealMatch }) {
  return (
    <a className="ticket" href={`#${m.id}`} title={m.series || undefined}>
      <span className={`when ${m.state}`}>{m.state === 'live' ? `Live, ${m.format}` : m.state === 'completed' ? `Result, ${m.format}${m.startsAt ? `, ${shortDate(m.startsAt)}` : ''}` : `${m.startsAt ? dayClock(m.startsAt) : 'Soon'}, ${m.format}`}</span>
      {m.teams.map((t) => <span className="side" key={t.name}><span>{t.name}</span><b>{m.scores.filter((s) => s.team === t.name).map((s) => `${s.runs}/${s.wickets}`).join(' & ')}</b></span>)}
      <small>{m.status}</small>
    </a>
  );
}
export function Matches() {
  const { matches, real, route, match, cards, past } = useApp();
  if (!matches) return null;
  // The list is polled. The match on screen gets every ball, so its card uses that newer score.
  const fresh = (m: MatchInfo) => (m.id === match.id && !past && cards.length ? { ...m, scores: cards } : m);
  return (
    <Card icon={List} title="Matches" className="matches" action={<More href={link(route, { game: null, page: 'history' })}>All results</More>}>
      {!!real?.matches.length && <><h3>Real cricket</h3><div className="rail">{real.matches.map((m) => <RealTicket key={m.id} m={m} />)}</div><h3>Simulated</h3></>}
      <div className="rail">{matches.map((m) => <Ticket key={m.id} m={fresh(m)} />)}</div>
    </Card>
  );
}

export function MatchFacts() {
  const { match, squads, route } = useApp();
  return (
    <Card icon={Info} title="Match details" className="facts" action={<More href={link(route, { page: 'players' })}>Squads</More>}>
      <dl>
        <div><dt>Toss</dt><dd>{match.toss ? tossText(match.toss) : match.tossAt ? `Due at ${clock(match.tossAt)}` : 'Not given yet'}</dd></div>
        {match.real?.series && <div><dt>Series</dt><dd>{match.real.series}</dd></div>}
        {match.teams.filter((t) => t.captain).map((t) => <div key={t.short}><dt>{t.short} captain</dt><dd>{t.captain}</dd></div>)}
        <div><dt>Players</dt><dd>{squads.reduce((n, s) => n + s.players.length, 0)} across both squads</dd></div>
        {match.startsAt && <div><dt>Start</dt><dd>{dayClock(match.startsAt)}</dd></div>}
      </dl>
    </Card>
  );
}

/* ---------- Scorecard ---------- */
function useListen() {
  const { balls, lang } = useApp();
  const [on, setOn] = useState(false);
  const spoken = useRef(0);
  const ready = lang === 'hi' ? balls.at(-1) : balls.findLast((b) => b.commentary);
  useEffect(() => {
    if (!on || !ready || ready.seq <= spoken.current) return;
    spoken.current = ready.seq;
    // If the voice has fallen behind, it skips to the newest ball.
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance((lang === 'hi' ? hindiLine(ready) : ready.commentary!).replace(/(\d+)\/(\d+)/g, '$1 for $2'));
    u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
    window.speechSynthesis.speak(u);
  }, [on, ready, lang]);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);
  return { on, toggle: () => { if (on) window.speechSynthesis.cancel(); setOn(!on); } };
}

export function Tools() {
  const { balls, past } = useApp();
  const [open, setOpen] = useState<'replay' | 'matchups' | null>(null);
  const listen = useListen();
  if (!balls.length) return null;
  return (
    <div className="tools">
      <button onClick={() => setOpen('replay')}><Past aria-hidden />Replay</button>
      <button onClick={() => setOpen('matchups')}><Swords aria-hidden />Matchups</button>
      {'speechSynthesis' in window && !past && <button aria-pressed={listen.on} onClick={listen.toggle}><Headphones aria-hidden />{listen.on ? 'Listening' : 'Listen'}</button>}
      {open === 'replay' && <Replay onClose={() => setOpen(null)} />}{open === 'matchups' && <Matchups onClose={() => setOpen(null)} />}
    </div>
  );
}

export function MiniScorecard() {
  const { cards, last, match, route } = useApp();
  const card = cards.at(-1);
  if (!card || !last) return <Card icon={BatIcon} title="Scorecard"><Empty icon={Clock}>{match.startsAt ? `The scorecard opens at ${clock(match.startsAt)}.` : 'The scorecard opens with the first ball.'}</Empty></Card>;
  const people = match.real ? card.batting.filter((b) => !b.out).slice(-2) : [last.batter, last.nonStriker].map((n) => card.batting.find((b) => b.name === n)!);
  const bowler = card.bowling.find((b) => b.name === last.bowler) ?? card.bowling.at(-1);
  const { partnership: p } = card;
  const kit = KIT[side(match, card.team)];
  return (
    <Card icon={BatIcon} title="Scorecard" flush action={<More href={link(route, { page: 'scorecard' })}>Full scorecard</More>}>
      <table className="data mini">
        <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead>
        <tbody>{people.map((b) => <tr key={b.name}><th scope="row"><span><Avatar name={b.name} colour={kit} size={30} />{b.name}{b.name === last.batter && !b.out && <i className="star" title="Faced the last ball">*</i>}{b.out && <em className="red">out</em>}</span></th><td className="r">{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{b.strikeRate.toFixed(2)}</td></tr>)}</tbody>
        <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">M</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
        <tbody>{bowler && <tr><th scope="row"><span><Avatar name={bowler.name} colour={KIT[side(match, card.bowlingTeam)]} size={30} />{bowler.name}</span></th><td className="r">{bowler.overs}</td><td>{bowler.maidens}</td><td>{bowler.runs}</td><td className="r">{bowler.wickets}</td><td>{bowler.economy.toFixed(2)}</td></tr>}</tbody>
      </table>
      <p className="stand"><Users aria-hidden />Partnership <strong>{p.runs}</strong> ({p.balls})</p>
      <Tools />
    </Card>
  );
}

/* ---------- Ball by ball ---------- */
export function BallRow({ ball: b }: { ball: Ball }) {
  const { lang } = useApp();
  const text = lang === 'hi' ? hindiLine(b) : b.commentary;
  return (
    <li className="ball"><span className="label">{b.label}</span><BallDisc ball={b} />
      <div><p><b>{b.bowler} to {b.batter}</b>{b.freeHit && <em>free hit</em>}</p><p className="line" lang={lang}>{text ?? `${describe(b)}.`}{lang === 'en' && b.commentarySource === 'ai' && <span className="ai" title="Written by AI from this ball's data, then checked against it">AI</span>}</p></div>
    </li>
  );
}

export function CatchUp() {
  const { balls, match } = useApp();
  const [lines, setLines] = useState<string[] | null>(null);
  if (!balls.length) return null;
  return <><button className="more" onClick={() => setLines(catchUp(balls, 3, oversOf(match)))}><FastForward aria-hidden />Catch me up</button>
    {lines && <Modal title="Catch me up" onClose={() => setLines(null)}><div className="recap">{lines.map((l) => <p key={l}>{l}</p>)}</div></Modal>}</>;
}

export function FeedCard() {
  const { balls, route, match } = useApp();
  return (
    <Card icon={AudioLines} title="Ball by ball" flush action={<CatchUp />}>
      {!balls.length ? <Empty icon={AudioLines}>{match.startsAt ? `Every ball appears here from ${clock(match.startsAt)}.` : 'Every ball appears here as it is bowled.'}</Empty>
        : <><ol className="balls">{balls.slice(-5).reverse().map((b) => <BallRow key={b.seq} ball={b} />)}</ol><a className="all" href={link(route, { page: 'feed' })}>See all deliveries<ChevronRight aria-hidden /></a></>}
    </Card>
  );
}

const FILTERS = { all: ['All balls', () => true], wickets: ['Wickets', (b: Ball) => !!b.wicket], boundaries: ['Boundaries', (b: Ball) => b.batRuns >= 4], extras: ['Extras', (b: Ball) => !!b.extraType], dots: ['Dot balls', (b: Ball) => b.legal && !b.runs] } as const;

export function FullFeed() {
  const { balls, lang, setLang, cards } = useApp();
  const [filter, setFilter] = useState<keyof typeof FILTERS>('all');
  const [shown, setShown] = useState(40);
  const list = balls.filter(FILTERS[filter][1] as (b: Ball) => boolean).reverse();
  return (
    <Card icon={AudioLines} title="Ball by ball" flush action={<CatchUp />}>
      <Tools />
      <div className="bar"><label><span className="sr">Show</span><select value={filter} onChange={(e) => { setFilter(e.target.value as keyof typeof FILTERS); setShown(40); }}>{Object.entries(FILTERS).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}</select></label>
        <button className="soft" aria-label={`Commentary language: ${lang === 'en' ? 'English' : 'Hindi'}. Switch`} onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}><Languages aria-hidden />{lang === 'en' ? 'English' : 'हिन्दी'}</button></div>
      {!list.length ? <Empty icon={AudioLines}>{balls.length ? 'No balls like that yet.' : 'Every ball appears here as it is bowled.'}</Empty>
        : <ol className="balls">{list.slice(0, shown).map((b, i) => <li key={b.seq} className="wrap">{(i === 0 || list[i - 1].innings !== b.innings) && cards.length > 1 && <h3 className="innings">{b.battingTeam} innings</h3>}<ol><BallRow ball={b} /></ol></li>)}</ol>}
      {list.length > shown && <button className="all" onClick={() => setShown(shown + 60)}>Show earlier balls</button>}
    </Card>
  );
}

/* ---------- Predictions ---------- */
/** Seconds until the next over starts, judged from the pace of recent balls. */
function useCountdown(last: Ball | undefined, balls: Ball[]) {
  const arrived = useRef(Date.now());
  useEffect(() => { arrived.current = Date.now(); }, [last?.seq]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);
  if (!last) return null;
  const gaps = balls.slice(-7).map((b, i, a) => (i ? Date.parse(b.at) - Date.parse(a[i - 1].at) : 0)).filter((g) => g > 500 && g < 15_000).sort((a, b) => a - b);
  const beat = gaps[Math.floor(gaps.length / 2)] ?? 2500;
  const left = last.inningsEnd || (last.legal && last.ball === 6) ? 0 : 6 - last.ball + (last.legal ? 0 : 1);
  return Math.max(0, Math.round((arrived.current + beat * (left + 1) - now) / 1000));
}

/** One place that knows the fan's predictions, so every card agrees. */
export function usePredictions() {
  const { match, user, state } = useApp();
  const [mine, setMine] = useState<Prediction[]>([]);
  const refresh = useCallback(() => { if (!user) return setMine([]); api(`/matches/${match.id}/predictions/me`).then((r) => setMine(r.predictions), () => {}); }, [match.id, user]);
  useEffect(refresh, [refresh, state.overResult, state.leaderboard]);
  return { mine, add: (p: Prediction) => setMine((m) => [p, ...m]), refresh };
}

export function PredictCard({ rules }: { rules?: boolean }) {
  const { match, last, balls, user, live, askLogin, past } = useApp();
  const { mine, add, refresh } = usePredictions();
  const [pick, setPick] = useState<Bucket | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const left = useCountdown(last, balls);
  const closed = past || match.status === 'completed';
  const next = closed || match.real ? null : last ? nextOverAfter(last) : match.nextOver;
  const key = next && `${next.game}.${next.innings}.${next.over}`;
  useEffect(() => { setError(''); setPick(null); }, [key]);
  const placed = next && mine.find((p) => p.game === next.game && p.innings === next.innings && p.over === next.over);

  async function lock() {
    if (!user) return askLogin();
    if (!pick || !next) return setError('Pick a range first.');
    setBusy(true); setError('');
    try { const { prediction } = await api(`/matches/${match.id}/predictions`, { innings: next.innings, over: next.over, bucket: pick }); add(prediction); }
    catch (e) { setError((e as ApiError).message); refresh(); } finally { setBusy(false); }
  }
  return (
    <Card icon={Target} title="Predict the next over" className="predict" action={next && left !== null && <span className="timer" title="An estimate"><Timer aria-hidden />{`${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`}</span>}>
      {match.real ? <><p className="hint">{match.real.predictionsClosed}</p><a className="primary wide" href="#demo-predict">Predict the simulated match</a></> : !next ? <p className="hint">{closed ? 'This match is over. Pick a live or upcoming match to predict.' : 'That was the last over to predict. It opens again with the next match.'}</p> : <>
        <p className="ask-line">How many runs in <b>over {next.over}</b>?{!last && match.startsAt && ` Locks at ${clock(match.startsAt)}.`}</p>
        <div className="buckets" role="group" aria-label={`Runs in over ${next.over}`}>{BUCKETS.map((b) => <button key={b} disabled={!!placed || busy || !live} aria-pressed={(placed?.bucket ?? pick) === b} onClick={() => { setPick(b); setError(''); }}><strong>{b.replace('-', '–')}</strong>runs</button>)}</div>
        <button className="primary wide" disabled={!!placed || busy || !live} onClick={lock}>{placed ? `Locked in: ${placed.bucket.replace('-', '–')} runs` : 'Lock prediction'}<Lock aria-hidden /></button>
        <p className="error" role="alert">{error}</p>
        {rules && <p className="hint">Earn 10 points for the right range or 3 for the one next to it. The timer is an estimate. Picks close on the first ball of the over.</p>}
      </>}
    </Card>
  );
}

export function MyPredictions() {
  const { user, askLogin, match } = useApp();
  const { mine } = usePredictions();
  return (
    <Card icon={Past} title="Your predictions">
      {!user ? <Empty icon={Lock} action={<button className="soft" onClick={askLogin}>{import.meta.env.VITE_DEMO ? 'Join to see your picks' : 'Log in to see your picks'}</button>}>{import.meta.env.VITE_DEMO ? 'Pick a name to start predicting.' : 'Your picks and points are kept with your account.'}</Empty>
        : !mine.length ? <Empty icon={Target}>{match.real ? 'Predictions are closed on real matches, so there are no picks here.' : 'No picks in this match yet. The next over is open.'}</Empty>
        : <table className="data"><thead><tr><th scope="col">Over</th><th scope="col">Pick</th><th scope="col">Runs</th><th scope="col">Points</th></tr></thead>
            <tbody>{mine.slice(0, 12).map((p) => <tr key={`${p.game}.${p.innings}.${p.over}`}><th scope="row">Over {p.over}, innings {p.innings}</th><td>{p.bucket.replace('-', '–')}</td><td>{p.overRuns ?? '–'}</td><td className="r">{p.void ? 'Not bowled' : p.points === null ? 'Waiting' : `+${p.points}`}</td></tr>)}</tbody></table>}
    </Card>
  );
}

export function Leaderboard({ full }: { full?: boolean }) {
  const { state: { leaderboard: rows }, user, route, match } = useApp();
  return (
    <Card icon={Trophy} title="Leaderboard" className="board" action={!full && <More href={link(route, { page: 'board' })}>View all</More>}>
      {rows === null ? <div className="wait" aria-label="Loading leaderboard" />
        : !rows.length && match.real ? <Empty icon={Trophy} action={<More href="#demo-board">See the simulated match's board</More>}>Predictions are closed on real matches, so there are no points to rank.</Empty>
        : !rows.length ? <Empty icon={Trophy} action={<More href={link(route, { page: 'predict' })}>Make a prediction</More>}>The first prediction sets the rankings.</Empty>
        : <ol>{rows.slice(0, full ? 50 : 5).map((r) => <li key={r.userId} className={r.userId === user?.id ? 'me' : ''}><span className="rank">{r.rank}</span><span className="face" aria-hidden="true">{r.name[0].toUpperCase()}</span><span><b>{r.name}{r.userId === user?.id && ' (you)'}</b><small>{r.exact}/{r.played} correct</small></span><strong>{r.points} pts</strong></li>)}</ol>}
    </Card>
  );
}

/* ---------- Chat ---------- */
export function ChatCard({ full }: { full?: boolean }) {
  const { match, state: { chat }, user, live, askLogin, route } = useApp();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const pinned = useRef(true);
  useLayoutEffect(() => { const el = list.current; if (el && pinned.current) el.scrollTop = el.scrollHeight; }, [chat]);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true); setError('');
    try { await api(`/matches/${match.id}/chat`, { text }); setText(''); pinned.current = true; } catch (err) { setError((err as ApiError).message); } finally { setBusy(false); }
  }
  const shown = useMemo(() => (full ? chat : chat?.slice(-20)) ?? null, [chat, full]);
  return (
    <Card icon={MessageCircle} title="Fan chat" flush className={`chat${full ? ' full' : ''}`} action={!full && <More href={link(route, { page: 'chat' })}>Open chat</More>}>
      {shown === null ? <div className="wait" aria-label="Loading chat" /> : !shown.length ? <Empty icon={MessageCircle}>Start the conversation.</Empty>
        : <ol ref={list} tabIndex={0} role="log" aria-label="Messages" onScroll={(e) => { const t = e.currentTarget; pinned.current = t.scrollHeight - t.scrollTop - t.clientHeight < 40; }}>
            {shown.map((m) => <li key={m.id} className={m.userId === user?.id ? 'me' : ''}><span className="face" aria-hidden="true">{m.name[0].toUpperCase()}</span><div><p><b>{m.name}</b><time dateTime={m.at}>{clock(m.at)}</time></p><p>{m.text}</p></div></li>)}</ol>}
      <footer>{!user ? <button className="soft wide" onClick={askLogin}>{import.meta.env.VITE_DEMO ? 'Join to chat' : 'Log in to chat'}</button> : (
        <form onSubmit={send}><label className="sr" htmlFor="chat-text">Message</label><input id="chat-text" value={text} maxLength={280} autoComplete="off" enterKeyHint="send" placeholder="Write a message" onChange={(e) => { setText(e.target.value); setError(''); }} /><button className="primary" disabled={busy || !live || !text.trim()}>{busy ? 'Sending' : 'Send'}</button></form>
      )}<p className="error" role="alert">{error}</p></footer>
    </Card>
  );
}
