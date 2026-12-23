import { ArrowRight, History as Past, Mic, Sparkles, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { GameResult } from '../../shared/types.ts';
import { ApiError, api } from './api.ts';
import { matchName, useApp, type Lang } from './ctx.ts';
import { Card, More } from './parts.tsx';
import { link } from './router.ts';
import { IDEAS } from '../../shared/ideas.ts';

interface Turn { id: number; q: string; a?: string; from?: string; failed?: boolean }
const EARLIER = ['Who scored the most runs in the previous match?', 'Top scorer two matches ago?'];
const Recognition = !import.meta.env.VITE_DEMO && ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition);

export function AskPanel() {
  const { match, live, route, past } = useApp();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [lang, setLang] = useState<Lang>('en');
  const [aloud, setAloud] = useState(false);
  const [game, setGame] = useState<number | null>(route.game);
  const [earlier, setEarlier] = useState<GameResult[]>([]);
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState('');
  const mic = useRef<any>(null);
  const nextId = useRef(1);
  const busy = turns.some((t) => !t.a);
  const ready = live || past;
  useEffect(() => { if (match.id === 'demo') api<{ results: GameResult[] }>(`/results?team=${encodeURIComponent(match.teams[0].name)}`).then((r) => setEarlier(r.results.filter((x) => x.stored)), () => {}); }, [match.id, match.game]);
  useEffect(() => () => { mic.current?.abort(); window.speechSynthesis?.cancel(); }, []);

  async function ask(q: string, spoken = false) {
    q = q.trim();
    if (!q || busy) return;
    const id = nextId.current++;
    setText(''); setNote('');
    setTurns((t) => [{ id, q }, ...t].slice(0, 10));
    let done: Partial<Turn>;
    let said: Lang = 'en';
    try {
      const r = await api(`/matches/${match.id}/ask`, { question: q, language: lang, ...(game ? { game } : {}) });
      said = r.language ?? 'en';
      done = { a: r.answer, from: !r.answerable ? undefined : r.game ? `From the stored balls of match ${r.game}` : r.asOf ? `From the match data, ${r.asOf} overs into the innings` : 'From the match data' };
      if (lang === 'hi' && said === 'en' && r.answerable) setNote('Hindi answers need the AI service, which did not reply, so this one is in English.');
    } catch (e) { done = { a: (e as ApiError).message, failed: true }; }
    setTurns((t) => t.map((x) => (x.id === id ? { ...x, ...done } : x)));
    if ((spoken || aloud) && window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(done.a!.replace(/(\d+)\/(\d+)/g, '$1 for $2'));
      u.lang = said === 'hi' ? 'hi-IN' : 'en-IN';
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    }
  }
  function listen() {
    if (!Recognition) return setNote(import.meta.env.VITE_DEMO ? 'Voice questions work on the deployed app, not in this demo.' : 'Voice questions need Chrome, Edge or Safari.');
    if (listening) return mic.current?.stop();
    const r = new Recognition();
    mic.current = r;
    r.lang = lang === 'hi' ? 'hi-IN' : 'en-IN'; r.interimResults = true;
    r.onresult = (e: any) => { const res = e.results[e.results.length - 1]; setText(res[0].transcript); if (res.isFinal) void ask(res[0].transcript, true); };
    r.onerror = (e: any) => setNote(e.error === 'not-allowed' ? 'The microphone is blocked. Allow it in your browser settings, or type your question.' : e.error === 'no-speech' ? 'Nothing was heard. Press the microphone and try again.' : e.error === 'aborted' ? '' : 'Voice did not work this time. Type your question instead.');
    r.onend = () => setListening(false);
    setNote(''); setListening(true); r.start();
  }
  return (
    <Card icon={Sparkles} title="Ask the match" className="ask" action={<label><span className="sr">Answer language</span><select value={lang} onChange={(e) => setLang(e.target.value as Lang)}><option value="en">English</option><option value="hi">हिन्दी</option></select></label>}>
      <div className="where"><label><Past aria-hidden />Search in <select value={game ?? ''} onChange={(e) => setGame(e.target.value ? Number(e.target.value) : null)}>
        {!past && <option value="">{match.status === 'live' ? 'Live, ' : ''}{matchName(match)}</option>}{earlier.map((r) => <option key={r.game} value={r.game}>{matchName({ id: 'demo', game: r.game })}</option>)}</select></label>
        <More href={link(route, { game: null, page: 'history' })}>All matches</More></div>
      <p className="hint">Ask about a player, an over{match.real ? ', the toss or the squads. Answers come from the balls and scorecard stored for this real match.' : match.id === 'demo' ? ' or an earlier match. A match named in your question takes priority.' : ', the toss or the squads.'}</p>
      <form onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
        <label className="sr" htmlFor="ask-text">Your question</label>
        <input id="ask-text" value={text} maxLength={300} autoComplete="off" enterKeyHint="send" placeholder={listening ? 'Listening' : 'Ask a match question'} onChange={(e) => setText(e.target.value)} />
        <button type="button" className={`icon${listening ? ' on' : ''}`} aria-label={listening ? 'Stop listening' : 'Ask by voice'} aria-pressed={listening} onClick={listen}>{listening ? <Square aria-hidden /> : <Mic aria-hidden />}</button>
        <button className="primary square" aria-label="Ask" disabled={busy || !ready || !text.trim()}><ArrowRight aria-hidden /></button>
      </form>
      <p className="error note" role="alert">{note}</p>
      <label className="tick"><input type="checkbox" checked={aloud} onChange={(e) => setAloud(e.target.checked)} />Read answers aloud</label>
      {turns.length > 0 && <ol className="answers" aria-live="polite">{turns.map((t) => <li key={t.id}><b>{t.q}</b>{t.a ? <p className={t.failed ? 'error' : ''}>{t.a}</p> : <p className="hint">Checking the match data</p>}{t.from && <small>{t.from}</small>}</li>)}</ol>}
      <ul className="ideas">{[...(match.id === 'demo' && earlier.length > 1 ? EARLIER : []), ...IDEAS].map((q) => <li key={q}><button className="soft" disabled={!ready || busy} onClick={() => void ask(q)}>{q}</button></li>)}</ul>
    </Card>
  );
}
