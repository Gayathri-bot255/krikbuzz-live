import { BarChart3, Bell, Download, History as Past, List, ListChecks, MessageCircle, MoreHorizontal, Moon, Radio, Sparkles, Sun, Target, Trophy, User as Person, Users, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Ball, RealMatch, User } from '../../shared/types.ts';
import { install } from './modals.tsx';
import { Modal } from './parts.tsx';
import { HOME, hasPages, isRealMatch, link, type Page, type Route } from './router.ts';

const NAV: [Page, string, LucideIcon][] = [['live', import.meta.env.VITE_DEMO ? 'Live' : 'Simulated', Radio], ['analytics', 'Analytics', BarChart3], ['players', 'Players', Users], ['history', 'History', Past], ['feed', 'Feed', List], ['predict', 'Predict', Target], ['chat', 'Chat', MessageCircle], ['ask', 'Ask', Sparkles], ['board', 'Board', Trophy]];
/** These four always show their icon in the top bar; the rest only when open. */
const ALWAYS = new Set<Page>(['live', 'analytics', 'predict', 'ask']);
const PHONE: Page[] = ['live', 'feed', 'predict', 'chat'];

export const Logo = () => (
  <span className="logo"><svg viewBox="0 0 60 40" aria-hidden="true"><g fill="none" stroke="var(--lime-line)" strokeWidth="4" strokeLinecap="round"><path d="M6 13h15M2 21h16M8 29h12" /></g><circle cx="39" cy="20" r="17" fill="var(--lime-line)" /><g fill="none" stroke="var(--nav)" strokeLinecap="round"><path d="M28 32C35 26 45 15 50 7" strokeWidth="2.500" /><path d="m31 26-3-3M35 22l-3-3M39.500 17l-3-3M43.500 12l-3-3M36 31l-3-3M40 27l-3-3M44.500 22l-3-3M49 17l-3-3" strokeWidth="1.800" /></g></svg>
    <b>Krikbuzz <i>Live</i></b></span>
);

/** Dark is the default look; the choice is remembered on this device. */
export function useLook() {
  const [look, setLook] = useState<'dark' | 'light'>(() => { try { return localStorage.getItem('krikbuzz:look') === 'light' ? 'light' : 'dark'; } catch { return 'dark'; } });
  useEffect(() => {
    document.documentElement.dataset.look = look;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', look === 'dark' ? '#0f1217' : '#ffffff');
    try { localStorage.setItem('krikbuzz:look', look); } catch { /* private mode */ }
  }, [look]);
  return { look, flip: () => setLook(look === 'dark' ? 'light' : 'dark') };
}

export function Header({ route, user, connection, onLogin, onLogout, onBell, bell, last }: { route: Route; user: User | null; connection: string | null; onLogin: () => void; onLogout: () => void; onBell: () => void; bell: boolean; last?: Ball }) {
  const { look, flip } = useLook();
  const [more, setMore] = useState(false);
  const demo = import.meta.env.VITE_DEMO;
  // Scorecard-only matches have one page, so the menu leads back to the main match.
  const base: Route = hasPages(route) ? route : { match: 'demo', game: null, page: 'live' };
  const scores = !demo && <a href={link(HOME)} aria-current={!hasPages(route) || (isRealMatch(route.match) && route.page === 'live') ? 'page' : undefined}><ListChecks aria-hidden />Scores</a>;
  const item = ([page, name, Icon]: (typeof NAV)[number], always?: boolean) => {
    // "Simulated" always means the simulated match, also while a real one is open.
    const other = page === 'live' && isRealMatch(route.match);
    const on = route.page === page && hasPages(route) && !other;
    return <a key={page} href={other ? '#demo' : link(base, { page })} aria-current={on ? 'page' : undefined}>{(always || on || ALWAYS.has(page)) && <Icon aria-hidden />}{name}</a>;
  };
  useEffect(() => setMore(false), [route]);
  return (
    <>
      <header className="nav"><div>
        <a className="brand" href={link(HOME)} aria-label="Krikbuzz Live, home"><Logo /></a>
        <nav aria-label="Pages">{scores}{NAV.map((n) => item(n))}</nav>
        {last && <span className="score-now" aria-hidden="true"><b>{last.score.runs}/{last.score.wickets}</b> ({last.score.overs})</span>}
        <div className="right">
          {connection && <span className="connection" role="status">{connection}</span>}
          <button className="icon" aria-label={look === 'dark' ? 'Use the light theme' : 'Use the dark theme'} onClick={flip}>{look === 'dark' ? <Sun aria-hidden /> : <Moon aria-hidden />}</button>
          {bell && <button className="icon" aria-label="Match preferences" onClick={onBell}><Bell aria-hidden /></button>}
          {user ? <button className="soft" onClick={onLogout} title={user.name}>{demo ? 'Leave' : 'Log out'}</button> : <button className="primary" onClick={onLogin}><Person aria-hidden />{demo ? 'Join' : 'Log in'}</button>}
        </div>
      </div></header>
      <nav className="dock" aria-label="Pages">{scores}{NAV.filter(([p]) => PHONE.includes(p)).map((n) => item(n, true))}<button aria-expanded={more} aria-current={hasPages(route) && !PHONE.includes(route.page) ? 'page' : undefined} onClick={() => setMore(true)}><MoreHorizontal aria-hidden />More</button></nav>
      {more && <Modal title="More" onClose={() => setMore(false)}><div className="sheet">{NAV.filter(([p]) => !PHONE.includes(p)).map((n) => item(n, true))}</div></Modal>}
    </>
  );
}

const sources = (list: RealMatch[]) => [...new Set(list.map((m) => m.source ?? 'CricketData.org'))].sort().join(' and ');

export const Footer = ({ real, say }: { real: RealMatch[]; say: (t: string) => void }) => (
  <footer className="foot"><p>{real.length ? `Real scores come from ${sources(real)}. All other matches are simulated.` : 'Simulated T20 match.'} Players in simulated matches are invented and their portraits are drawn.{import.meta.env.VITE_DEMO && ' This is a browser demo: the matches run on this page, for you alone, with rule-based commentary instead of AI.'}</p>
    <button className="more" onClick={() => void install(say)}><Download aria-hidden />Install app</button></footer>
);
