import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { scorecard } from '../../shared/cricket.ts';
import type { MatchInfo, PastGame, RealList } from '../../shared/types.ts';
import { ApiError, api, saveSession, savedSession, type Session } from './api.ts';
import { AuthDialog } from './AuthDialog.tsx';
import { Ctx, type AppData, type Lang } from './ctx.ts';
import { clock } from './format.ts';
import { HomePage } from './HomePage.tsx';
import { Preferences } from './modals.tsx';
import { AnalyticsPage, AskPage, BoardPage, ChatPage, FeedPage, HistoryPage, LivePage, PlayersPage, PredictPage, ScorecardPage } from './pages.tsx';
import { Ribbon } from './parts.tsx';
import { RealPage } from './RealPage.tsx';
import { RealAdmin, RealNote } from './RealNote.tsx';
import { link, hasPages, useRoute, type Page } from './router.ts';
import { Footer, Header } from './Shell.tsx';
import { useMatch } from './useMatch.ts';

const PAGE: Record<Page, () => React.ReactNode> = { live: LivePage, analytics: AnalyticsPage, players: PlayersPage, history: HistoryPage, feed: FeedPage, predict: PredictPage, chat: ChatPage, ask: AskPage, board: BoardPage, scorecard: ScorecardPage };
const EVENTS = [['auto', 'Any ball'], ['four', 'Four'], ['six', 'Six'], ['wicket', 'Wicket'], ['wide', 'Wide'], ['noball', 'No-ball']] as const;

/** Asks again on a timer, but only while the page is being looked at. */
function usePolled<T>(path: string, every: number, pick: (r: any) => T): [T | null, boolean] {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const load = () => { if (document.visibilityState === 'visible') api(path).then((r) => { setData(pick(r)); setFailed(false); }, () => setFailed(true)); };
    load();
    const t = setInterval(load, every);
    document.addEventListener('visibilitychange', load);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', load); };
  }, [path, every]);
  return [data, failed];
}

function AdminControls({ matchId, say }: { matchId: string; say: (t: string) => void }) {
  const [busy, setBusy] = useState(false);
  const bowl = async (event: string) => { setBusy(true); try { await api(`/matches/${matchId}/simulate`, { event }); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); } };
  return <div className="admin" role="group" aria-label="Admin: bowl a ball now"><span>Bowl now</span>{EVENTS.map(([id, name]) => <button key={id} className="soft" disabled={busy} onClick={() => void bowl(id)}>{name}</button>)}</div>;
}

export function App() {
  const route = useRoute();
  const isReal = route.match.startsWith('r-');
  const isSim = hasPages(route);
  const { state, retry } = useMatch(isSim ? route.match : null);
  const [matches] = usePolled<MatchInfo[]>('/matches', 8000, (r) => r.matches);
  const [real, realFailed] = usePolled<RealList>('/real', 60_000, (r) => r);
  const [session, setSession] = useState<Session | null>(savedSession);
  const [auth, setAuth] = useState(false);
  const [prefs, setPrefs] = useState(false);
  const [lang, setLangState] = useState<Lang>(() => { try { return localStorage.getItem('krikbuzz:lang') === 'hi' ? 'hi' : 'en'; } catch { return 'en'; } });
  const setLang = (l: Lang) => { setLangState(l); try { localStorage.setItem('krikbuzz:lang', l); } catch { /* private mode */ } };
  const [toast, setToast] = useState('');
  const toastTimer = useRef(0);
  const say = useCallback((t: string) => { setToast(t); clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(''), 4500); }, []);
  const askLogin = useCallback(() => setAuth(true), []);
  const change = (s: Session | null) => { saveSession(s); setSession(s); };

  // Looking back at a finished game of the demo match.
  const [old, setOld] = useState<{ key: string; data?: PastGame; error?: string } | null>(null);
  const oldKey = route.game ? `${route.match}.${route.game}` : null;
  useEffect(() => {
    if (!oldKey) return setOld(null);
    let on = true;
    setOld({ key: oldKey });
    api<PastGame>(`/matches/${route.match}/games/${route.game}`).then((data) => { if (on) setOld({ key: oldKey, data }); }, (e: ApiError) => { if (on) setOld({ key: oldKey, error: e.message }); });
    return () => { on = false; };
  }, [oldKey]);

  const past = !!oldKey && old?.key === oldKey ? old.data : undefined;
  const balls = oldKey ? past?.balls ?? [] : state.balls;
  // A real match brings its own scorecard, because not all of its balls may be stored.
  const realCards = oldKey ? undefined : state.match?.real?.cards;
  const cards = useMemo(() => realCards ?? scorecard(balls), [realCards, balls]);
  const last = balls.at(-1);
  const match = useMemo(() => {
    const m = state.match;
    if (!m) return null;
    if (past) return { ...m, game: past.result.game, toss: past.result.toss, result: past.result.result, status: 'completed' as const, nextOver: null };
    return { ...m, game: state.balls.at(-1)?.game ?? m.game };
  }, [state.match, state.balls, past]);

  // Things worth a word: a wicket as it falls, and coming back after a lost connection.
  const newest = state.balls.at(-1);
  const seen = useRef<{ match: string; seq: number } | null>(null);
  useEffect(() => {
    if (!newest) return;
    if (seen.current?.match === newest.matchId && newest.seq === seen.current.seq + 1 && newest.wicket) say(`Wicket! ${newest.wicket.player} is out.`);
    seen.current = { match: newest.matchId, seq: newest.seq };
  }, [newest, say]);
  useEffect(() => { if (state.caughtUp) say(`Back online. Caught up on ${state.caughtUp} missed ball${state.caughtUp === 1 ? '' : 's'}.`); }, [state.caughtUp, say]);
  useEffect(() => {
    const out = () => { change(null); say('Your session has expired. Log in again.'); };
    window.addEventListener('krikbuzz:logged-out', out);
    return () => window.removeEventListener('krikbuzz:logged-out', out);
  }, [say]);
  useEffect(() => { document.title = isSim && last ? `${last.score.runs}/${last.score.wickets} (${last.score.overs}) ${last.battingTeam} | Krikbuzz Live` : 'Krikbuzz Live'; }, [last, isSim]);
  useEffect(() => { window.scrollTo(0, 0); }, [route.match, route.page, route.game]);
  // On a phone the top bar shows the score once the page has scrolled past it.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => { const f = () => setScrolled(window.scrollY > 260); window.addEventListener('scroll', f, { passive: true }); return () => window.removeEventListener('scroll', f); }, []);

  // Screen readers hear the end of each over and results. Wickets come from the message above.
  const spoken = !last || oldKey ? '' : last.gameEnd ? last.result! : last.legal && last.ball === 6 ? `End of over ${last.over}. ${last.battingTeam} ${last.score.runs} for ${last.score.wickets}.` : '';
  const announced = useRef('');
  if (spoken) announced.current = spoken;

  const user = session?.user ?? null;
  const live = state.connection === 'live';
  const { phase, connection } = state;
  const ready = isSim && phase === 'ready' && match && (!oldKey || past);
  const data: AppData | null = ready ? { route, match, balls, cards, last, squads: state.squads, summaries: past ? past.summaries : state.summaries, state, past: !!past, live: live && !past, user, matches, real, lang, setLang, askLogin, say } : null;
  const View = PAGE[route.page];

  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to the match</a>
      <Header route={route} user={user} last={scrolled && isSim ? last : undefined} bell={!!data && match!.status !== 'completed'} onBell={() => setPrefs(true)} onLogin={askLogin}
        connection={!isSim || live || phase === 'loading' ? null : connection === 'offline' ? 'Offline' : connection === 'reconnecting' ? 'Reconnecting' : null}
        onLogout={() => { change(null); say(import.meta.env.VITE_DEMO ? 'You left the match.' : 'Logged out.'); }} />
      <main id="main" tabIndex={-1}>
        {route.match === 'home' && <HomePage real={real} failed={realFailed} />}
        {isReal && <RealPage id={route.match} />}
        {isSim && phase === 'error' && <div className="broken"><h1>The match didn't load</h1><p>The server can't be reached right now. It is being retried in the background.</p><button className="primary" onClick={retry}>Try again</button></div>}
        {isSim && phase === 'missing' && <div className="broken"><h1>That match has ended</h1><p>It is no longer listed. Go to the match that is always live, or look through the results.</p><a className="primary" href="#demo">Go to the live match</a><a className="soft" href="#demo-history">See results</a></div>}
        {oldKey && old?.error && <div className="broken"><h1>That match can't be opened</h1><p>{old.error}</p><a className="primary" href="#demo-history">See results</a></div>}
        {isSim && (phase === 'loading' || (phase === 'ready' && oldKey && !past && !old?.error)) && <div aria-busy="true" aria-label="Loading the match"><div className="card wait hero-wait" /><div className="tiles"><div className="card wait" /><div className="card wait" /><div className="card wait" /></div></div>}
        {data && <Ctx.Provider value={data}>
          {connection === 'offline' && <p className="notice" role="status">You are offline. This is the scorecard{state.savedAt ? ` saved at ${clock(state.savedAt)}` : ' as of your last ball'}. Missed balls load when you reconnect.</p>}
          {past && <p className="notice">You are looking at an earlier match. <a href={link(route, { game: null })}>Go to the live one</a></p>}
          {route.page !== 'live' && <Ribbon />}
          {match!.real && <RealNote />}
          {user?.role === 'admin' && match!.real && <RealAdmin />}
          {user?.role === 'admin' && !match!.real && match!.status === 'live' && <AdminControls matchId={match!.id} say={say} />}
          <div className="page" key={`${route.match}.${route.game}.${route.page}`}><View /></div>
          {prefs && <Preferences onClose={() => setPrefs(false)} />}
        </Ctx.Provider>}
        <Footer real={real?.matches ?? []} say={say} />
      </main>
      <p className="sr" aria-live="polite">{announced.current}</p>
      <div className={`toast${toast ? ' show' : ''}`} role="status">{toast}</div>
      <AuthDialog open={auth} onClose={() => setAuth(false)} onDone={(s) => { change(s); setAuth(false); say(`You're in, ${s.user.name}.`); }} />
    </>
  );
}
