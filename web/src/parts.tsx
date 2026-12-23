import type { LucideIcon } from 'lucide-react';
import { ChevronRight, Info, TrendingUp } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { winChance } from '../../shared/analytics.ts';
import { ballMark } from '../../shared/cricket.ts';
import type { Ball } from '../../shared/types.ts';
import { Crest } from './art/crests.tsx';
import { matchName, oversOf, side, useApp } from './ctx.ts';
import { link } from './router.ts';

export function Card({ icon: Icon, title, action, children, className = '', flush }: { icon?: LucideIcon | typeof BatIcon; title?: string; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={`card ${flush ? 'flush ' : ''}${className}`} aria-label={title}>
      {title && <header>{Icon && <Icon className="ico" aria-hidden />}<h2>{title}</h2>{action && <div className="action">{action}</div>}</header>}
      {children}
    </section>
  );
}

export const BatIcon = ({ className }: { className?: string }) => (
  <svg className={className} width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m21 3-5.500 5.500M14 7l3 3-8.500 9.500a2.500 2.500 0 0 1-3.500 0l-.5-.5a2.500 2.500 0 0 1 0-3.500z" /><circle cx="19.500" cy="18.500" r="2" /></svg>
);

export const More = ({ href, children }: { href: string; children: ReactNode }) => <a className="more" href={href}>{children}<ChevronRight aria-hidden /></a>;

export function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, ReactNode])[]; onChange: (v: T) => void }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([v, n]) => <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{n}</button>)}</div>;
}

export function Empty({ icon: Icon, children, action }: { icon: LucideIcon; children: ReactNode; action?: ReactNode }) {
  return <div className="empty"><Icon aria-hidden /><p>{children}</p>{action}</div>;
}

export function BallDisc({ ball }: { ball: Ball }) {
  const kind = ball.wicket ? 'wicket' : ball.batRuns === 6 ? 'six' : ball.batRuns === 4 ? 'four' : ball.extraType ? 'extra' : ball.runs === 0 ? 'dot' : 'run';
  const mark = ballMark(ball);
  return <span className={`disc ${kind}`}>{mark === '•' ? '0' : mark}</span>;
}

export function describe(b: Ball) {
  if (b.wicket) return `Wicket, ${b.wicket.player}${b.wicket.kind === 'out' ? '' : ` ${b.wicket.kind}`}`;
  if (b.extraType === 'wide') return b.runs > 1 ? `${b.runs} wides` : 'Wide';
  if (b.extraType === 'noball') return b.batRuns ? `No-ball, plus ${b.batRuns}` : 'No-ball';
  if (b.extraType === 'bye') return `${b.runs} bye${b.runs > 1 ? 's' : ''}`;
  if (b.extraType === 'legbye') return `${b.runs} leg bye${b.runs > 1 ? 's' : ''}`;
  return b.runs === 0 ? 'No run' : b.batRuns === 4 ? 'Four' : b.batRuns === 6 ? 'Six' : `${b.runs} run${b.runs > 1 ? 's' : ''}`;
}

/** A dialog that closes on Escape, on its button, and on a click outside. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} aria-label={title} onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current!.close(); }}>
      <div className="modal"><header><h2>{title}</h2><button className="icon" aria-label="Close" onClick={() => ref.current!.close()}><svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19" /></svg></button></header>{children}</div>
    </dialog>
  );
}

export function WinCard() {
  const { match, last, past, say } = useApp();
  // The model was fitted to the simulated matches, so it would be a guess for a real one.
  if (!last || past || match.status !== 'live' || match.real) return null;
  const batting = Math.round(winChance(last) * 100);
  const share = (team: string) => (team === last.battingTeam ? batting : 100 - batting);
  const [a, b] = match.teams;
  return (
    <Card icon={TrendingUp} title="Win probability" className="win" action={<button className="icon" aria-label="How this is worked out" onClick={() => say('Worked out from runs, wickets and balls left, using thousands of simulated innings.')}><Info aria-hidden /></button>}>
      <p><span><Crest short={a.short} size={26} />{a.short} <strong>{share(a.name)}%</strong></span><span><strong>{share(b.name)}%</strong> {b.short}<Crest short={b.short} size={26} /></span></p>
      <div className="split" aria-hidden="true"><i className="a" style={{ flexGrow: Math.max(share(a.name), 1) }} /><i className="b" style={{ flexGrow: Math.max(share(b.name), 1) }} /></div>
    </Card>
  );
}

/** The one-line score shown at the top of every page but Live. */
export function Ribbon() {
  const { match, cards, last, route, past } = useApp();
  const card = cards.at(-1);
  const line = match.real ? match.real.status : !last ? '' : last.gameEnd ? last.result! : card?.target ? `${last.battingTeam.split(' ')[0]} need ${Math.max(card.target - card.runs, 0)} off ${oversOf(match) * 6 - card.legalBalls}` : `Run rate ${card?.runRate.toFixed(2)}`;
  return (
    <a className="ribbon" href={link(route, { page: 'live' })} aria-label={`Back to the ${past ? '' : 'live '}match`}>
      <span className={`chip ${past ? 'done' : match.status}`}>{past || match.status === 'completed' ? 'Result' : match.status === 'live' ? 'Live' : 'Upcoming'}</span>
      <span className="no">{matchName(match)}</span>
      <span className="teams">
        {match.teams.map((t, i) => { const c = cards.find((x) => x.team === t.name); return <span key={t.short}>{i > 0 && <em>vs</em>}<Crest short={t.short} size={26} /><b>{t.short}</b>{c ? <><strong>{c.runs}/{c.wickets}</strong><small>({c.overs})</small></> : <small>yet to bat</small>}</span>; })}
      </span>
      <span className="need">{line}<ChevronRight aria-hidden /></span>
    </a>
  );
}

export const TeamCrest = ({ team, size }: { team: string; size?: number }) => { const { match } = useApp(); return <Crest short={match.teams[side(match, team) === 'a' ? 0 : 1].short} size={size} />; };
