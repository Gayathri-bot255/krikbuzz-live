/**
 * One line per ball. The ball itself has already reached every fan by the time
 * this runs, so a slow or dead LLM can delay a line but never a score.
 */
import type { Ball } from '../../shared/types.ts';
import type { Bus } from '../bus.ts';
import type { Store } from '../store.ts';
import { config } from '../config.ts';
import { ballFacts, commentaryIsGrounded } from './guard.ts';
import { llmAvailable, llmJson } from './llm.ts';

const last = (name: string) => name.split(' ').slice(1).join(' ') || name;

/** For real balls. The service gives no shot, direction or length, so none is mentioned. */
function realLine(b: Ball): string {
  const s = `${b.score.runs}/${b.score.wickets}`;
  if (b.wicket) {
    const { kind, player, fielder } = b.wicket;
    const how = { bowled: `bowled by ${b.bowler}`, caught: fielder === b.bowler ? `caught and bowled by ${b.bowler}` : `caught by ${fielder}, bowler ${b.bowler}`, lbw: `lbw to ${b.bowler}`,
      'run out': fielder ? `run out by ${fielder}` : 'run out', stumped: `stumped by ${fielder}, bowler ${b.bowler}`, 'hit wicket': `hit wicket, bowler ${b.bowler}`, out: `out, bowler ${b.bowler}` }[kind];
    return `Out! ${player} is ${how}. ${b.battingTeam} ${s}.`;
  }
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  if (b.extraType === 'wide') return b.extras > 1 ? `${b.extras} wides from ${b.bowler}.` : `Wide from ${b.bowler}.`;
  if (b.extraType === 'noball') return `No-ball from ${b.bowler}${b.batRuns ? `, and ${b.batter} takes ${b.batRuns} off it` : ''}.`;
  if (b.extraType) return `${plural(b.extras, b.extraType === 'bye' ? 'bye' : 'leg bye')} to ${b.battingTeam}.`;
  if (b.batRuns === 6) return `Six! ${b.batter} hits ${b.bowler} over the rope. ${s}.`;
  if (b.batRuns === 4) return `Four! ${b.batter} finds the boundary off ${b.bowler}. ${s}.`;
  return b.batRuns ? `${b.bowler} to ${b.batter}, ${plural(b.batRuns, 'run')}.` : `${b.bowler} to ${b.batter}, no run.`;
}

/** Rule-based line, used when the LLM is off, too slow, or wrote something the guard rejected. */
export function dataLine(b: Ball): string {
  if (!b.length) return realLine(b);
  const v = (options: string[]) => options[b.seq % options.length];
  const bat = last(b.batter);
  const bowl = last(b.bowler);
  const free = b.freeHit ? 'Free hit. ' : '';
  const to = b.region && b.region !== 'pitch' ? ` to ${b.region}` : '';
  if (b.wicket) {
    const f = b.wicket.fielder ? last(b.wicket.fielder) : '';
    const how = {
      bowled: v([`through the gate and into the stumps`, `${bat} misses, ${bowl} hits`]),
      caught: `${bat} ${b.shot} it${to} and ${f === bowl ? 'the bowler' : f} holds on`,
      lbw: `trapped in front by a ${b.length} ball`,
      'run out': `${f} beats ${bat} with the throw`,
      stumped: `${f} whips the bails off with ${bat} out of the crease`,
      'hit wicket': `${bat} hits the stumps`,
      out: `${bat} has to go`,
    }[b.wicket.kind];
    return `${free}Out! ${bat} goes ${b.wicket.kind}: ${how}. ${b.score.runs}/${b.score.wickets}.`;
  }
  if (b.extraType === 'wide') return `${free}Wide from ${bowl}, ${b.length}.`;
  if (b.extraType === 'noball') return `No-ball from ${bowl}${b.batRuns ? `, and ${bat} takes ${b.batRuns} off it` : ''}. Free hit next.`;
  if (b.extraType === 'bye') return `${free}Past ${bat} and past the keeper: ${b.runs} bye${b.runs > 1 ? 's' : ''}.`;
  if (b.extraType === 'legbye') return `${free}Off the pads of ${bat}, ${b.runs} leg bye${b.runs > 1 ? 's' : ''}.`;
  if (b.batRuns === 6) return free + v([`Six! ${bat} ${b.shot} ${bowl} over ${b.region}.`, `${bat} ${b.shot} it high${to}, and it clears the rope for six.`]);
  if (b.batRuns === 4) return free + v([`Four! ${bat} ${b.shot} it${to}.`, `${bowl} goes ${b.length}, ${bat} ${b.shot} it${to} for four.`]);
  if (b.batRuns === 0) {
    if (b.shot === 'is beaten') return `${free}Beaten! ${bowl} gets a ${b.length} ball past ${bat}.`;
    return free + v([`${bowl} to ${bat}, ${b.length}, no run.`, `${bat} ${b.shot} it${to}. No run.`, `Dot ball. ${b.length[0].toUpperCase()}${b.length.slice(1)} from ${bowl}.`]);
  }
  const runs = b.batRuns === 1 ? 'a single' : `${b.batRuns} runs`;
  return free + v([`${bat} ${b.shot} it${to} for ${runs}.`, `${b.length[0].toUpperCase()}${b.length.slice(1)} from ${bowl}; ${bat} ${b.shot} it${to}, ${runs}.`]);
}

const SYSTEM = `You are a sharp, warm cricket commentator for an Indian audience. For each ball in the JSON array write ONE line, 8 to 22 words.
Use only facts in that ball's object. Never mention career records, crowd size, speed, weather, history, or any number that is not in the object.
Name only the players in the object. If the object has no shot, region or length, do not describe any. Vary your openings. No hashtags or emoji.
Give each line the id of its ball in the "id" field, and never inside the text.
Reply with JSON only: {"lines":[{"id":<id>,"text":"<line>"}]}`;

/** Lines by place in the batch, from 1. Some models leave the ids out; their order is trusted only if there is exactly one line per ball. */
export function linesById(out: unknown, count: number): Map<number, unknown> {
  const lines: any[] = Array.isArray((out as any)?.lines) ? (out as any).lines : [];
  const unnumbered = lines.length === count && lines.every((l) => l?.id === undefined);
  return new Map(lines.map((l, i) => [unnumbered ? i + 1 : Number(l?.id), l?.text]));
}

export class Commentator {
  private pending: { ball: Ball; since: number }[] = [];
  private busy = false;
  private timer: NodeJS.Timeout;
  private store: Store;
  private bus: Bus;
  private fans: (matchId: string) => number;

  constructor(store: Store, bus: Bus, fans: (matchId: string) => number) {
    this.store = store;
    this.bus = bus;
    this.fans = fans;
    this.timer = setInterval(() => void this.flush(), config.commentaryIntervalMs);
  }

  add(ball: Ball) {
    const useLlm = llmAvailable() && (config.commentaryMode === 'always' || this.fans(ball.matchId) > 0);
    if (useLlm && this.pending.length < 24) this.pending.push({ ball, since: Date.now() });
    else this.publish(ball, dataLine(ball), 'data');
  }

  /** Several balls share one LLM call, which keeps an always-live match inside provider rate limits. */
  async flush() {
    if (this.busy || !this.pending.length) return;
    this.busy = true;
    const batch = this.pending.splice(0, 12).map((x) => x.ball);
    try {
      const out = await llmJson(SYSTEM, JSON.stringify(batch.map((b, i) => ({ id: i + 1, ...ballFacts(b) }))), { timeoutMs: 6000, maxTokens: 1500 });
      const lines = linesById(out, batch.length);
      for (const [i, b] of batch.entries()) {
        const text = lines.get(i + 1); // numbered by place in the batch: seq repeats across matches
        if (commentaryIsGrounded(text, b)) this.publish(b, text, 'ai');
        else this.publish(b, dataLine(b), 'data');
      }
    } finally { this.busy = false; }
  }

  private publish(b: Ball, text: string, source: 'ai' | 'data') {
    this.store.setCommentary(b.matchId, b.seq, text, source)
      .then(() => this.bus.publish(b.matchId, { type: 'commentary', seq: b.seq, text, source }))
      .catch((e) => console.error('[commentary]', (e as Error).message));
  }

  close() { clearInterval(this.timer); }
}
