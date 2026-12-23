import { useEffect, useState } from 'react';

export const PAGES = ['live', 'analytics', 'players', 'history', 'feed', 'predict', 'chat', 'ask', 'board', 'scorecard'] as const;
export type Page = (typeof PAGES)[number];
/** `match` is home (the list of real matches), demo, m-<n>, c-<id> (a real match with every page) or r-<id> (a real match with a scorecard only). `game` is set only when looking back at an earlier game of the demo match. */
export interface Route { match: string; game: number | null; page: Page }

const LIST = PAGES.join('|');
const FULL = new RegExp(`^(demo|m-\\d+|c-\\d+|r-[\\w-]+?)(?:-g(\\d+))?(?:-(${LIST}))?$`);

const DEMO: Route = { match: 'demo', game: null, page: 'live' };
/** The browser-only demo has no real scores, so it opens on its match. */
export const HOME: Route = import.meta.env?.VITE_DEMO ? DEMO : { match: 'home', game: null, page: 'live' };
/** Matches with the full set of pages. The front page and scorecard-only matches have none. */
export const isRealMatch = (id: string) => id.startsWith('c-');
export const hasPages = (r: Route) => r.match !== 'home' && !r.match.startsWith('r-');

/** The address is a plain #name: #demo-analytics, #m-12-players, #demo-g4-scorecard. */
export function read(hash: string, now: Route): Route {
  const h = hash.replace(/^#/, '');
  if (!h || h === 'home') return HOME;
  if ((PAGES as readonly string[]).includes(h)) return { ...(hasPages(now) ? now : DEMO), page: h as Page };
  const m = FULL.exec(h);
  return m ? { match: m[1], game: m[2] ? Number(m[2]) : null, page: (m[3] as Page) ?? 'live' } : now;
}
export const link = (r: Route, change: Partial<Route> = {}) => {
  const n = { ...r, ...change };
  return `#${n.match}${n.game ? `-g${n.game}` : ''}${n.page === 'live' ? '' : `-${n.page}`}`;
};

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => read(location.hash, HOME));
  useEffect(() => {
    const change = () => { setRoute((now) => read(location.hash, now)); };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  return route;
}
