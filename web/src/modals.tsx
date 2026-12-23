import { Download, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Ball } from '../../shared/types.ts';
import { Alerts } from './Alerts.tsx';
import { Avatar } from './art/avatar.tsx';
import { KIT, side, useApp } from './ctx.ts';
import { Ground } from './Ground.tsx';
import { BallDisc, Modal, describe } from './parts.tsx';

/** Plays the last two overs again, ball by ball, on a map of the ground. */
export function Replay({ onClose }: { onClose: () => void }) {
  const { balls } = useApp();
  // Fixed when it opens, so new balls do not move the replay.
  const [list] = useState<Ball[]>(() => { const l = balls.at(-1)!; return balls.filter((b) => b.innings === l.innings && b.over > l.over - 2); });
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(true);
  useEffect(() => {
    if (!playing) return;
    if (i >= list.length - 1) return setPlaying(false);
    const t = setTimeout(() => setI(i + 1), 1500);
    return () => clearTimeout(t);
  }, [playing, i, list]);
  const b = list[i];
  const go = (n: number) => { setPlaying(false); setI(Math.min(list.length - 1, Math.max(0, n))); };
  return (
    <Modal title="Replay" onClose={onClose}>
      <Ground balls={list.slice(0, i + 1).filter((x) => x.over === b.over)} />
      <div className="replay-line" aria-live="polite"><BallDisc ball={b} /><p><b>{b.label} {b.bowler} to {b.batter}</b>{b.commentary ?? describe(b)}</p><strong>{b.score.runs}/{b.score.wickets}</strong></div>
      <div className="player">
        <button className="icon" aria-label="Ball before" disabled={i === 0} onClick={() => go(i - 1)}><SkipBack aria-hidden /></button>
        <button className="primary" onClick={() => { if (!playing && i === list.length - 1) setI(0); setPlaying(!playing); }}>{playing ? <><Pause aria-hidden />Pause</> : <><Play aria-hidden />Play</>}</button>
        <button className="icon" aria-label="Next ball" disabled={i === list.length - 1} onClick={() => go(i + 1)}><SkipForward aria-hidden /></button>
        <input type="range" min={0} max={list.length - 1} value={i} aria-label="Ball" aria-valuetext={`Ball ${b.label}`} onChange={(e) => go(Number(e.target.value))} style={{ '--at': `${(i * 100) / Math.max(list.length - 1, 1)}%` } as any} />
      </div>
    </Modal>
  );
}

/** How each batter at the crease has done against each bowler so far. */
export function Matchups({ onClose }: { onClose: () => void }) {
  const { balls, match, cards } = useApp();
  const last = balls.at(-1)!;
  const card = cards.at(-1)!;
  const batters = card.batting.map((b) => b.name);
  const [who, setWho] = useState((last.wicket && last.nonStriker) || last.batter);
  const rows = useMemo(() => {
    const by = new Map<string, { bowler: string; runs: number; balls: number; dots: number; boundaries: number; out: boolean }>();
    for (const b of balls) if (b.innings === last.innings && b.batter === who) {
      const r = by.get(b.bowler) ?? { bowler: b.bowler, runs: 0, balls: 0, dots: 0, boundaries: 0, out: false };
      r.runs += b.batRuns;
      if (b.extraType !== 'wide') r.balls++;
      if (b.legal && b.runs === 0) r.dots++;
      if (b.batRuns >= 4) r.boundaries++;
      if (b.wicket && b.wicket.kind !== 'run out') r.out = true;
      by.set(b.bowler, r);
    }
    return [...by.values()].sort((a, b) => b.balls - a.balls);
  }, [balls, who, last.innings]);
  return (
    <Modal title="Matchups" onClose={onClose}>
      <label className="pick"><Avatar name={who} colour={KIT[side(match, card.team)]} size={48} /><span className="sr">Batter</span><select value={who} onChange={(e) => setWho(e.target.value)}>{batters.map((n) => <option key={n}>{n}</option>)}</select></label>
      {match.real && match.real.coverage.some((c) => c.innings === last.innings && c.stored < c.bowled) && <p className="hint">Counts only the balls stored for this match.</p>}
      {rows.length === 0 ? <p className="hint">{match.real ? `No stored ball was faced by ${who}.` : `${who} has not faced a ball yet.`}</p> : (
        <div className="scroll"><table className="data"><thead><tr><th scope="col">Against</th><th scope="col">Runs</th><th scope="col">Balls</th><th scope="col">Dots</th><th scope="col">4s and 6s</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.bowler}><th scope="row">{r.bowler}{r.out && <em className="red">got him out</em>}</th><td className="r">{r.runs}</td><td>{r.balls}</td><td>{r.dots}</td><td>{r.boundaries}</td></tr>)}</tbody></table></div>
      )}
    </Modal>
  );
}

// The browser offers installation once, early on. Keep the offer for when the fan asks.
let offer: any = null;
if (typeof window !== 'undefined') window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; });
export async function install(say: (t: string) => void) {
  if (import.meta.env.VITE_DEMO) return say('Installing works on the deployed app, not in this demo.');
  if (window.matchMedia('(display-mode: standalone)').matches) return say('The app is already installed.');
  if (!offer) return say(/iphone|ipad/i.test(navigator.userAgent) ? 'Tap Share, then Add to Home Screen.' : 'Open your browser menu and choose Install app.');
  await offer.prompt();
  offer = null;
}

export function Preferences({ onClose }: { onClose: () => void }) {
  const { match, user, askLogin, say } = useApp();
  return (
    <Modal title="Match preferences" onClose={onClose}>
      <ul className="prefs">
        <Alerts matchId={match.id} user={user} askLogin={() => { onClose(); askLogin(); }} say={say} />
        <li><button className="line" onClick={() => void install(say)}><Download aria-hidden /><span>Install app</span></button></li>
      </ul>
    </Modal>
  );
}
