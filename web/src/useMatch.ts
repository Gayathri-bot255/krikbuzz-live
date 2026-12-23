import { useEffect, useReducer, useRef } from 'react';
import type { Ball, ChatMessage, InningsSummary, LeaderRow, MatchInfo, Reaction, ServerMessage, TeamSquad } from '../../shared/types.ts';
import { ApiError, api } from './api.ts';

export type Connection = 'connecting' | 'live' | 'reconnecting' | 'offline';
export interface MatchState {
  /** `missing`: the match is no longer listed, for example from an old link. */
  phase: 'loading' | 'error' | 'missing' | 'ready';
  connection: Connection;
  match: MatchInfo | null;
  /** Every ball of the game being played, in seq order. */
  balls: Ball[];
  squads: TeamSquad[];
  summaries: InningsSummary[];
  leaderboard: LeaderRow[] | null;
  chat: ChatMessage[] | null;
  fans: number;
  overResult: Extract<ServerMessage, { type: 'over_result' }> | null;
  /** How many balls the last reconnect brought back. */
  caughtUp: number;
  savedAt: string | null;
  /** The latest reactions, newest last, for the floating emoji. */
  reactions: { id: number; kind: Reaction }[];
}
let reactionId = 0;
const initial: MatchState = { phase: 'loading', connection: 'connecting', match: null, balls: [], squads: [], summaries: [], leaderboard: null, chat: null, fans: 0, overResult: null, caughtUp: 0, savedAt: null, reactions: [] };

type Action =
  | { do: 'reset' }
  | { do: 'missing' }
  | { do: 'loaded'; match: MatchInfo; squads: TeamSquad[]; balls: Ball[]; summaries: InningsSummary[]; fans: number }
  | { do: 'snapshot'; match: MatchInfo; squads?: TeamSquad[]; balls: Ball[]; summaries: InningsSummary[]; savedAt: string }
  | { do: 'extras'; squads?: TeamSquad[]; chat?: ChatMessage[]; leaderboard?: LeaderRow[] }
  | { do: 'failed' }
  | { do: 'connection'; to: Connection }
  | { do: 'caughtUp'; n: number }
  | { do: 'fill'; balls: Ball[] }
  | { do: 'message'; m: ServerMessage };

function reduce(s: MatchState, a: Action): MatchState {
  switch (a.do) {
    case 'reset': return initial;
    case 'missing': return { ...initial, phase: 'missing' };
    case 'loaded': return { ...s, phase: 'ready', match: a.match, squads: a.squads, balls: a.balls, summaries: a.summaries, fans: a.fans, savedAt: null };
    case 'snapshot': return { ...s, phase: 'ready', connection: 'offline', match: a.match, squads: a.squads ?? [], balls: a.balls, summaries: a.summaries, savedAt: a.savedAt };
    case 'extras': return { ...s, squads: a.squads ?? s.squads, chat: a.chat ?? s.chat, leaderboard: a.leaderboard ?? s.leaderboard };
    case 'failed': return { ...s, phase: s.match ? s.phase : 'error' };
    case 'connection': return { ...s, connection: a.to, savedAt: a.to === 'live' ? null : s.savedAt };
    case 'caughtUp': return { ...s, caughtUp: a.n };
    case 'fill': {
      const by = new Map(a.balls.map((b) => [b.seq, b]));
      return { ...s, balls: s.balls.map((b) => (b.commentary ? b : by.get(b.seq) ?? b)) };
    }
    case 'message': {
      const m = a.m;
      switch (m.type) {
        case 'ball': {
          const last = s.balls.at(-1);
          if (last && m.seq <= last.seq) return s;
          return { ...s, balls: last && m.game === last.game ? [...s.balls, m] : [m] };
        }
        case 'commentary': return { ...s, balls: s.balls.map((b) => (b.seq === m.seq ? { ...b, commentary: m.text, commentarySource: m.source } : b)) };
        case 'leaderboard': return { ...s, leaderboard: m.rows };
        case 'chat': return { ...s, chat: [...(s.chat ?? []).filter((c) => c.id !== m.message.id), m.message].slice(-100) };
        case 'summary': return { ...s, summaries: [m.summary, ...s.summaries.filter((x) => x.game !== m.summary.game || x.innings !== m.summary.innings)].slice(0, 2) };
        case 'match': return { ...s, match: m.match };
        // Real matches: the score service changed or withdrew a ball.
        case 'correction': return { ...s, balls: m.ball ? s.balls.map((b) => (b.seq === m.seq ? m.ball! : b)) : s.balls.filter((b) => b.seq !== m.seq) };
        case 'over_result': return { ...s, overResult: m };
        case 'reaction': return { ...s, reactions: [...s.reactions.slice(-11), { id: ++reactionId, kind: m.kind }] };
        case 'presence': return { ...s, fans: m.fans };
        default: return s;
      }
    }
  }
}

const SNAPSHOT = 'krikbuzz:scorecard';
/** Balls come every few seconds and the fan count every 5, so this much silence means the socket is dead even if the browser has not noticed. */
const SILENCE_MS = 12_000;

export function useMatch(matchId: string | null) {
  const [state, dispatch] = useReducer(reduce, initial);
  const latest = useRef(state);
  latest.current = state;
  const restart = useRef<() => void>(() => {});

  useEffect(() => {
    // A new match starts from nothing: no ball, chat or seq may carry over from the last one.
    dispatch({ do: 'reset' });
    latest.current = initial;
    if (!matchId) return; // a page that is not a simulated match
    let ws: WebSocket | null = null;
    let stopped = false;
    let attempt = 0;
    let everLive = false;
    let timer = 0;
    let heard = Date.now();
    const lastSeq = () => latest.current.balls.at(-1)?.seq ?? latest.current.match?.lastSeq ?? 0;

    async function load() {
      const { match, squads, summaries, fans } = await api(`/matches/${matchId}`);
      const { balls } = await api(`/matches/${matchId}/balls?since=${match.gameStartSeq - 1}`);
      if (stopped) return;
      dispatch({ do: 'loaded', match, squads, balls, summaries, fans });
      latest.current = { ...latest.current, match, balls, savedAt: null };
      api(`/matches/${matchId}/chat`).then((r) => dispatch({ do: 'extras', chat: r.messages }), () => {});
      api(`/matches/${matchId}/leaderboard`).then((r) => dispatch({ do: 'extras', leaderboard: r.leaderboard }), () => {});
    }

    async function start() {
      clearTimeout(timer);
      if (stopped) return;
      try {
        // Offline start: show the saved card, then keep trying for fresh data.
        if (!latest.current.match || latest.current.savedAt) await load();
        connect();
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiError && e.status === 404) return dispatch({ do: 'missing' });
        if (!latest.current.match) {
          try {
            const saved = JSON.parse(localStorage.getItem(SNAPSHOT) ?? 'null');
            if (saved?.match?.id === matchId) dispatch({ do: 'snapshot', ...saved });
            else dispatch({ do: 'failed' });
          } catch { dispatch({ do: 'failed' }); }
        }
        retry();
      }
    }

    function retry() {
      if (stopped) return;
      if (latest.current.match) dispatch({ do: 'connection', to: navigator.onLine ? 'reconnecting' : 'offline' });
      clearTimeout(timer);
      // Back off, with jitter so a whole stadium does not reconnect in the same instant.
      timer = window.setTimeout(start, Math.min(8000, 500 * 2 ** attempt++) * (0.5 + Math.random() / 2));
    }

    function connect() {
      const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?matchId=${matchId}&since=${lastSeq()}`);
      ws = socket;
      heard = Date.now();
      socket.onmessage = (e) => {
        if (ws !== socket) return;
        heard = Date.now();
        const m = JSON.parse(e.data) as ServerMessage;
        if (m.type === 'hello') {
          if (m.lastSeq < lastSeq()) void load(); // the server's data was reset
        } else if (m.type === 'live') {
          attempt = 0;
          dispatch({ do: 'connection', to: 'live' });
          if (everLive && m.replayed) dispatch({ do: 'caughtUp', n: m.replayed });
          everLive = true;
          // Commentary lines written while we were away.
          const bare = latest.current.balls.find((b) => !b.commentary);
          if (bare) api(`/matches/${matchId}/balls?since=${bare.seq - 1}`).then((r) => dispatch({ do: 'fill', balls: r.balls }), () => {});
          api(`/matches/${matchId}/chat`).then((r) => dispatch({ do: 'extras', chat: r.messages }), () => {});
        } else {
          // The toss also names the playing elevens.
          if (m.type === 'match' && m.match.toss && !latest.current.match?.toss) api(`/matches/${matchId}`).then((r) => dispatch({ do: 'extras', squads: r.squads }), () => {});
          // A real match whose balls were numbered again, because older ones were added.
          if (m.type === 'match' && m.match.real && m.match.gameStartSeq !== latest.current.match?.gameStartSeq) return void load().catch(() => {});
          dispatch({ do: 'message', m });
        }
      };
      socket.onclose = () => { if (ws === socket) { ws = null; retry(); } };
    }

    const reconnectNow = () => { attempt = 0; const old = ws; ws = null; old?.close(); void start(); };
    restart.current = reconnectNow;
    const wake = () => { if (document.visibilityState === 'visible' && (!ws || Date.now() - heard > SILENCE_MS)) reconnectNow(); };
    const offline = () => { const old = ws; ws = null; old?.close(); retry(); };
    const watchdog = setInterval(() => { if (ws && Date.now() - heard > SILENCE_MS) { const old = ws; ws = null; old.close(); retry(); } }, 3000);
    const save = () => {
      const { match, squads, balls, summaries, connection } = latest.current;
      if (!match || !balls.length || connection !== 'live') return;
      try { localStorage.setItem(SNAPSHOT, JSON.stringify({ match, squads, balls, summaries, savedAt: new Date().toISOString() })); } catch { /* storage full or blocked */ }
    };
    const saver = setInterval(save, 5000);
    window.addEventListener('online', reconnectNow);
    window.addEventListener('offline', offline);
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', wake);
    void start();
    return () => {
      stopped = true;
      clearTimeout(timer); clearInterval(watchdog); clearInterval(saver);
      window.removeEventListener('online', reconnectNow); window.removeEventListener('offline', offline);
      window.removeEventListener('pagehide', save); document.removeEventListener('visibilitychange', wake);
      const old = ws; ws = null; old?.close();
    };
  }, [matchId]);

  return { state, retry: () => restart.current() };
}
