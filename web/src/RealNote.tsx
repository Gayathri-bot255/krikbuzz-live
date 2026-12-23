import { useEffect, useState } from 'react';
import { ApiError, api } from './api.ts';
import { useApp } from './ctx.ts';
import { ago, clock, useNow } from './format.ts';

/** Where a real match's score comes from, how old it is, and what is missing. */
export function RealNote() {
  const { match, route } = useApp();
  const now = useNow(15_000);
  const r = match.real!;
  const gaps = r.coverage.filter((c) => c.stored < c.bowled);
  const live = match.status === 'live';
  const next = r.nextAt ? Date.parse(r.nextAt) : 0;
  const balls = ['live', 'analytics', 'players', 'feed', 'ask'].includes(route.page);
  return (
    <p className="notice real" role="status">
      <span><b>Real match.</b> Score from {r.source}{r.updatedAt && `, read ${ago(r.updatedAt, now)}`}.{live && (next > now ? ` Next check at about ${clock(r.nextAt!)}.` : ' Checking again now.')}</span>
      {r.problem && <span>{r.problem}</span>}
      {r.backup && <span><b>Newer score</b> from {r.backup.source}, read {ago(r.backup.at, now)}: {r.backup.scores.map((s) => `${s.team} ${s.runs}/${s.wickets} (${s.overs})`).join(', ')}. The pages below catch up at the next check.</span>}
      {live && r.delayMs !== null && r.delayMs > 90_000 && <span>New balls last arrived about {Math.round(r.delayMs / 60_000)} minutes after they were bowled.</span>}
      {balls && gaps.length > 0 && <span>Ball-by-ball is stored for {gaps.map((c) => `${c.stored} of ${c.bowled} balls in innings ${c.innings}`).join(' and ')}. Totals and the scorecard cover the whole match.</span>}
    </p>
  );
}

interface Usage { today: number; dailyBudget: number; last31Days: number; monthlyBudget: number; planRemaining: number | null; reason: string | null }

/** Admins only: what is left of the allowance, and a way to fetch the balls that are missing. */
export function RealAdmin() {
  const { match, say } = useApp();
  const [usage, setUsage] = useState<Usage | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Usage>('/admin/provider').then(setUsage, () => {}); }, [match.id, busy]);
  const missing = match.real!.coverage.reduce((n, c) => n + c.bowled - c.stored, 0);
  const all = match.real!.coverage.reduce((n, c) => n + c.bowled, 0);
  async function load() {
    setBusy(true);
    try {
      const r = await api<{ balls: number; complete: boolean }>(`/matches/${match.id}/load-balls`, {});
      say(r.complete ? `All ${r.balls} balls are stored.` : `${r.balls} balls are stored. Some are still missing.`);
    } catch (e) { say((e as ApiError).message); } finally { setBusy(false); }
  }
  return (
    <div className="admin" role="group" aria-label="Admin: score service">
      {usage && <span>Score requests: {usage.today} of {usage.dailyBudget} today, {usage.last31Days} of {usage.monthlyBudget} in 31 days{usage.planRemaining !== null && `, ${usage.planRemaining} left on the plan`}{usage.reason && `. ${usage.reason}`}</span>}
      {missing > 0 && <button className="soft" disabled={busy} onClick={() => void load()}>{busy ? 'Loading balls' : `Load every ball (about ${Math.ceil(all / 18) + 1} requests)`}</button>}
    </div>
  );
}
