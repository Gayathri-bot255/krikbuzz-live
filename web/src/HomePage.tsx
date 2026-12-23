import { CalendarClock, ListChecks, Radio, Target } from 'lucide-react';
import type { RealList, RealMatch } from '../../shared/types.ts';
import { RealTicket } from './cards.tsx';
import { ago, useNow } from './format.ts';
import { Card, More } from './parts.tsx';

const GROUPS = [['live', 'Live now', Radio], ['upcoming', 'Upcoming', CalendarClock], ['completed', 'Latest results', ListChecks]] as const;

/** Real matches only. The simulated match is one clearly named link away. */
export function HomePage({ real, failed }: { real: RealList | null; failed: boolean }) {
  const now = useNow(15_000);
  const all: RealMatch[] = real?.matches ?? [];
  const problem = failed && !real ? "The scores can't be reached right now. They are tried again every minute."
    : real && !real.configured ? 'Real scores are not set up on this server.'
      : real?.error ?? (real && !all.length ? 'The score service lists no matches right now.' : null);
  return (
    <div className="page">
      <div className="home-head"><h1>Real cricket scores</h1>{real?.updatedAt && <p className="hint">From {[...new Set(all.map((m) => m.source ?? 'CricketData.org'))].sort().join(' and ') || 'CricketData.org'}, updated {ago(real.updatedAt, now)}</p>}</div>
      {problem && <p className="notice" role="status">{problem}</p>}
      {!real && !failed && <div className="card wait hero-wait" aria-busy="true" aria-label="Loading the scores" />}
      {!!all.length && !all.some((m) => m.state === 'live') && <p className="notice">No real match is being played right now. Live ones appear here first when they start.</p>}
      {GROUPS.map(([state, title, icon]) => {
        const list = all.filter((m) => m.state === state);
        return !!list.length && <Card key={state} icon={icon} title={title}><div className="tickets">{list.map((m) => <RealTicket key={m.id} m={m} />)}</div></Card>;
      })}
      <Card icon={Target} title="Simulated match" action={<More href="#demo">Open it</More>}>
        <p className="hint">Not a real game. It runs all day with invented players, so predictions, chat, AI commentary and Ask always have a ball-by-ball match to work on.</p>
      </Card>
    </div>
  );
}
