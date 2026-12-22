import { useEffect, useState } from 'react';

export const PAGES = ['live', 'analytics', 'players', 'history', 'feed', 'predict', 'chat', 'ask', 'board', 'scorecard'] as const;
export type Page = (typeof PAGES)[number];
/** `match` is demo, m-<n> or r-<id>. `game` is set only when looking back at an earlier game of the demo match. */
export interface Route { match: string; game: number | null; page: Page }

const LIST = PAGES.join('|');
const FULL = new RegExp(`^(demo|m-\\d+|r-[\\w-]+?)(?:-g(\\d+))?(?:-(${LIST}))?$`);

/** The address is a plain #name: #demo-analytics, #m-12-players, #demo-g4-scorecard. */
export function read(hash: string, now: Route): Route {
  const h = hash.replace(/^#/, '');
  if ((PAGES as readonly string[]).includes(h)) return { ...now, page: h as Page };
  const m = FULL.exec(h);
  return m ? { match: m[1], game: m[2] ? Number(m[2]) : null, page: (m[3] as Page) ?? 'live' } : now;
}
export const link = (r: Route, change: Partial<Route> = {}) => {
  const n = { ...r, ...change };
  return `#${n.match}${n.game ? `-g${n.game}` : ''}${n.page === 'live' ? '' : `-${n.page}`}`;
};

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => read(location.hash, { match: 'demo', game: null, page: 'live' }));
  useEffect(() => {
    const change = () => { setRoute((now) => read(location.hash, now)); };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  return route;
}
