import { createContext, useContext } from 'react';
import type { InningsCard } from '../../shared/cricket.ts';
import type { Ball, InningsSummary, MatchInfo, RealList, TeamSquad, User } from '../../shared/types.ts';
import type { Route } from './router.ts';
import type { MatchState } from './useMatch.ts';

export type Lang = 'en' | 'hi';
export interface AppData {
  route: Route;
  match: MatchInfo;
  balls: Ball[];
  cards: InningsCard[];
  last: Ball | undefined;
  squads: TeamSquad[];
  summaries: InningsSummary[];
  state: MatchState;
  /** Looking back at a finished game: nothing here will change. */
  past: boolean;
  live: boolean;
  user: User | null;
  matches: MatchInfo[] | null;
  real: RealList | null;
  lang: Lang;
  setLang: (l: Lang) => void;
  askLogin: () => void;
  say: (text: string) => void;
}
export const Ctx = createContext<AppData | null>(null);
export const useApp = () => useContext(Ctx)!;

/** Each team keeps one colour everywhere: the first is blue, the second orange. */
export const side = (m: MatchInfo, team: string): 'a' | 'b' => (m.teams[0].name === team ? 'a' : 'b');
export const short = (m: MatchInfo, team: string) => m.teams.find((t) => t.name === team)?.short ?? team.slice(0, 3).toUpperCase();
/** "Mumbai Mavericks" -> "Mumbai". */
export const city = (team: string) => team.split(' ')[0];
export const KIT = { a: '#1c62b5', b: '#d4581c' };
/** Overs a side may bat. */
export const oversOf = (m: MatchInfo) => m.real?.overs ?? 20;
export const matchName = (m: { id: string; game: number }) => (m.id.startsWith('c-') ? 'Real match' : m.id === 'demo' ? `Match ${String(m.game).padStart(2, '0')}` : `Fixture ${m.id.slice(2).padStart(2, '0')}`);
