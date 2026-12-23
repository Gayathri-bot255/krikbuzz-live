import { MapPin, Share2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { projected } from '../../shared/analytics.ts';
import { runRate } from '../../shared/cricket.ts';
import type { Reaction } from '../../shared/types.ts';
import { ApiError, api } from './api.ts';
import { Crest } from './art/crests.tsx';
import stadium from './art/stadium.webp';
import { city, matchName, oversOf, useApp } from './ctx.ts';
import { clock, startsIn, tossText, useNow } from './format.ts';
import { BallDisc, BatIcon, describe } from './parts.tsx';

const EMOJI: Record<Reaction, [string, string]> = { fire: ['🔥', 'On fire'], bat: ['🏏', 'Great shot'], wow: ['😱', 'Unbelievable'] };

function Reactions() {
  const { match, state, live, say } = useApp();
  const send = (kind: Reaction) => { api(`/matches/${match.id}/reactions`, { kind }).catch((e: ApiError) => say(e.message)); };
  return (
    <div className="reactions" role="group" aria-label="React">
      {(Object.keys(EMOJI) as Reaction[]).map((k) => <button key={k} disabled={!live} aria-label={EMOJI[k][1]} onClick={() => send(k)}>{EMOJI[k][0]}</button>)}
      <div className="floats" aria-hidden="true">{state.reactions.map((r) => <i key={r.id} style={{ left: `${(r.id * 37) % 90}%` }}>{EMOJI[r.kind][0]}</i>)}</div>
    </div>
  );
}

export function Hero() {
  const { match, cards, balls, last, past, say } = useApp();
  const now = useNow();
  const card = cards.at(-1);
  // Only a score that has just changed gets the small bump.
  const runs = card?.runs ?? 0;
  const before = useRef(runs);
  const [bump, setBump] = useState(false);
  useEffect(() => { if (runs !== before.current) { before.current = runs; setBump(true); const t = setTimeout(() => setBump(false), 450); return () => clearTimeout(t); } }, [runs]);

  const upcoming = match.status === 'upcoming';
  const need = card?.target ? Math.max(card.target - card.runs, 0) : 0;
  const all = oversOf(match) * 6;
  const left = match.real?.ballsLeft ?? (card ? all - card.legalBalls : all);
  const freeHit = !!last && !last.inningsEnd && (last.extraType === 'noball' || (last.freeHit && !last.legal));
  const situation = match.real ? match.real.status || (upcoming && match.startsAt ? startsIn(match.startsAt, now) : 'Waiting for the score') : upcoming ? `${startsIn(match.startsAt!, now)}. ${match.toss ? `${tossText(match.toss)}.` : `Toss at ${clock(match.tossAt!)}.`}`
    : !last ? 'The first ball is about to be bowled'
    : last.gameEnd ? last.result!
    : last.inningsEnd ? `${last.bowlingTeam} need ${last.score.runs + 1} to win`
    : card!.target ? `${city(last.battingTeam)} need ${need} run${need === 1 ? '' : 's'} from ${left} ball${left === 1 ? '' : 's'}`
    : match.toss ? tossText(match.toss) : 'First innings';

  async function share() {
    const data = { title: match.title, text: last ? `${last.battingTeam} ${last.score.runs}/${last.score.wickets} (${last.score.overs})` : match.title, url: location.href };
    try {
      if (navigator.share && !import.meta.env.VITE_DEMO) await navigator.share(data);
      else { await navigator.clipboard.writeText(`${data.text} ${data.url}`); say('Link copied.'); }
    } catch (e) { if ((e as Error).name !== 'AbortError') say('Copy the address from your browser to share this match.'); }
  }

  return (
    <section className="hero" aria-label="Score">
      <div className="scene" style={{ backgroundImage: `url(${stadium})` }}>
        <p className="meta"><span className={`chip ${past ? 'done' : match.status}`}>{past || match.status === 'completed' ? 'Result' : upcoming ? 'Upcoming' : 'Live'}</span><span>{match.format}</span><span>{matchName(match)}</span><span className="venue"><MapPin aria-hidden />{match.venue}</span></p>
        <button className="share" aria-label="Share this match" onClick={share}><Share2 aria-hidden /></button>
        <div className="face-off">
          {match.teams.map((t, i) => {
            const c = cards.find((x) => x.team === t.name);
            const on = c === card && !!c;
            return (
              <div key={t.short} className={`team ${i ? 'right' : 'left'}`}>
                <Crest short={t.short} size={104} />
                <div><h2>{t.name}</h2>{c ? <p className={on && bump ? 'bump' : ''}><strong>{c.runs}/{c.wickets}</strong> <span>({c.overs})</span></p> : <p className="yet">{upcoming && match.startsAt ? clock(match.startsAt) : 'Yet to bat'}</p>}</div>
              </div>
            );
          })}
          <span className="vs" aria-hidden="true">VS</span>
        </div>
        <p className="situation"><BatIcon className="ico" />{freeHit && <b className="free">Free hit</b>}{situation}</p>
      </div>
      {card && last && (
        <div className="strip">
          <dl>
            <div><dt>CRR</dt><dd>{card.runRate.toFixed(2)}</dd></div>
            {card.target ? <>{!last.gameEnd && <div><dt>RRR</dt><dd>{runRate(need, left).toFixed(2)}</dd></div>}<div><dt>Target</dt><dd>{card.target}</dd></div></> : projected(card, oversOf(match)) !== null && !last.inningsEnd && <div><dt>Projected</dt><dd>{projected(card, oversOf(match))}</dd></div>}
          </dl>
          <div className="recent-balls"><span>Last 6 balls</span><ol>{balls.filter((b) => b.innings === last.innings).slice(-6).map((b) => <li key={b.seq} aria-label={describe(b)}><BallDisc ball={b} /></li>)}</ol></div>
          {!past && match.status === 'live' && <Reactions />}
        </div>
      )}
    </section>
  );
}
