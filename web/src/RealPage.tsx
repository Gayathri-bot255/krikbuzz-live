import { MapPin } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RealDetail } from '../../shared/types.ts';
import { ApiError, api } from './api.ts';
import { Avatar } from './art/avatar.tsx';
import stadium from './art/stadium.webp';
import { clock, startsIn, tossText, useNow } from './format.ts';
import { BatIcon, Card, Seg } from './parts.tsx';

const ago = (iso: string, now: number) => { const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000)); return m < 1 ? 'less than a minute ago' : `${m} minute${m === 1 ? '' : 's'} ago`; };

/** A real match from the score service. With no ball-by-ball feed there is nothing honest to predict or comment on. */
export function RealPage({ id }: { id: string }) {
  const [d, setD] = useState<RealDetail | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const now = useNow(15_000);
  useEffect(() => {
    let on = true;
    setD(null); setError(null); setPick(null);
    const load = () => { if (document.visibilityState === 'visible') api<RealDetail>(`/real/${id}`).then((r) => { if (on) { setD(r); setError(null); } }, (e) => { if (on) setError(e); }); };
    load();
    const t = setInterval(load, 60_000);
    return () => { on = false; clearInterval(t); };
  }, [id]);
  if (!d) return error ? <div className="broken"><h1>{error.status === 404 ? 'That match is no longer listed' : "The score didn't load"}</h1><p>{error.message}</p><a className="primary" href="#demo">Go to the live simulated match</a></div> : <div className="card wait hero-wait" aria-label="Loading the match" />;
  const { match: m, toss, squads, innings } = d;
  const card = innings.find((i) => i.title === pick) ?? innings.at(-1);
  return (
    <>
      <section className="hero" aria-label="Score">
        <div className="scene" style={{ backgroundImage: `url(${stadium})` }}>
          <p className="meta"><span className={`chip ${m.state}`}>{m.state === 'live' ? 'Live' : m.state === 'completed' ? 'Result' : 'Upcoming'}</span><span>{m.format}</span><span>Real match</span>{m.venue && <span className="venue"><MapPin aria-hidden />{m.venue}</span>}</p>
          <div className="face-off plain">{m.teams.map((t, i) => { const s = m.scores.filter((x) => x.team === t.name); return <div key={t.name} className={`team ${i ? 'right' : 'left'}`}><div><h2>{t.name}</h2>{s.length ? s.map((x) => <p key={x.innings}><strong>{x.runs}/{x.wickets}</strong> <span>({x.overs})</span></p>) : <p className="yet">{m.state === 'upcoming' && m.startsAt ? clock(m.startsAt) : 'Yet to bat'}</p>}</div></div>; })}<span className="vs" aria-hidden="true">VS</span></div>
          <p className="situation">{m.status || (m.startsAt ? startsIn(m.startsAt, now) : '')}</p>
        </div>
        <div className="strip"><p>{toss ? tossText(toss) : m.state === 'upcoming' ? 'The toss has not been held' : 'The score service gives no toss for this match'}</p></div>
      </section>
      <p className="notice">Score from CricketData.org{d.updatedAt && `, updated ${ago(d.updatedAt, now)}`}. Predictions, chat and commentary run on the simulated matches.</p>
      <div className="two"><div className="col">
        <Card icon={BatIcon} title="Scorecard" flush action={innings.length > 1 && card ? <Seg label="Innings" value={card.title} options={innings.map((i) => [i.title, i.title] as const)} onChange={setPick} /> : undefined}>
          {!card ? <p className="hint pad">{m.state === 'upcoming' ? 'The scorecard opens when play starts.' : 'The score service has no scorecard for this match.'}</p> : <div className="scroll"><table className="data"><thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th></tr></thead><tbody>{card.batting.map((b) => <tr key={b.name}><th scope="row">{b.name}<small>{b.out}</small></th><td className="r">{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td></tr>)}</tbody></table>
            <table className="data"><thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead><tbody>{card.bowling.map((b) => <tr key={b.name}><th scope="row">{b.name}</th><td>{b.overs}</td><td>{b.runs}</td><td className="r">{b.wickets}</td><td>{b.economy.toFixed(1)}</td></tr>)}</tbody></table></div>}
        </Card></div>
        <div className="col"><Card title="Squads" className="squads">{!squads.length ? <p className="hint">The score service has not listed the squads.</p> : squads.map((s, i) => <section key={s.team}><h3>{s.team}</h3><ol>{s.players.map((p) => <li key={p.name}><Avatar name={p.name} colour={i ? '#d4581c' : '#1c62b5'} size={30} /><span><b>{p.name}</b><small>{p.role}</small></span></li>)}</ol></section>)}</Card></div></div>
    </>
  );
}
