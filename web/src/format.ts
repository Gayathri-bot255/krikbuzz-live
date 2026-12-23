import { useEffect, useState } from 'react';
import type { MatchInfo, Toss } from '../../shared/types.ts';

/** "9:40 pm" in the fan's own time zone. */
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase();

/** The same, with the day when it is not today: "Wed 9:40 pm". */
export const dayClock = (iso: string) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? clock(iso) : `${d.toLocaleDateString('en-IN', { weekday: 'short' })} ${clock(iso)}`;
};

export const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
export const ago = (iso: string, now: number) => { const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000)); return m < 1 ? 'less than a minute ago' : m < 120 ? `${m} minute${m === 1 ? '' : 's'} ago` : m < 2880 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`; };

export const tossText = (t: Toss) => `${t.winner} won the toss and chose to ${t.decision}`;
export const shortName = (m: MatchInfo, team: string) => m.teams.find((t) => t.name === team)?.short ?? team;
export const isCaptain = (m: MatchInfo, player: string) => m.teams.some((t) => t.captain === player);

export function startsIn(iso: string, now: number) {
  const min = Math.ceil((new Date(iso).getTime() - now) / 60_000);
  return min <= 0 ? 'Starting now' : min < 60 ? `Starts in ${min} minute${min === 1 ? '' : 's'}` : `Starts in ${Math.floor(min / 60)} h ${min % 60} min`;
}

export function useNow(everyMs = 5000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(t); }, [everyMs]);
  return now;
}
