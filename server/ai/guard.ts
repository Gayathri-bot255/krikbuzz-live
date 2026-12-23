/** Checks on LLM text before a fan sees it. Text that fails is thrown away, never repaired. */
import type { Ball } from '../../shared/types.ts';
import { ALL_PLAYERS } from '../teams.ts';

const WORDS: Record<string, number> = {
  zero: 0, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, century: 100, 'half-century': 50,
};

/** Every number in a text, as digits or as words. "one" is skipped: it is nearly always a pronoun. */
export function numbersIn(text: string): number[] {
  const out = [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  for (const w of text.toLowerCase().match(/half-century|[a-z]+/g) ?? []) {
    const n = WORDS[w] ?? WORDS[w.replace(/s$/, '')] ?? (w.endsWith('xes') ? WORDS[w.slice(0, -2)] : undefined);
    if (n !== undefined) out.push(n);
  }
  return out;
}

/** True only if every number in the text also appears somewhere in the facts it was written from. */
export function numbersAreGrounded(text: string, facts: unknown): boolean {
  const known = new Set<number>(numbersIn(JSON.stringify(facts)));
  return numbersIn(text).every((n) => known.has(n));
}

/** No player may be named unless the facts name them. */
export function namesAreGrounded(text: string, facts: unknown): boolean {
  const source = JSON.stringify(facts);
  return ALL_PLAYERS.every((name) => {
    if (source.includes(name)) return true;
    const last = name.split(' ')[1];
    return !new RegExp(`\\b${last}\\b`, 'i').test(text);
  });
}

/**
 * For real matches, whose players no list here knows: every capitalised word inside a sentence must come from the facts,
 * so the model cannot bring in a player it remembers from elsewhere.
 */
const OPENERS = new Set(`a an the that this there what and but with just another good great superb tidy tight smart big huge brilliant excellent nice nicely lovely neat clean quick easy simple steady solid safe calm careful patient
 single singles run runs one two three four six boundary maximum bang boom smashed hit crunched it he she they their only nothing still extra extras wide wides no leg bye byes oh yes out wicket gone goes caught bowled stumped strike breakthrough pressure on off in to from for at as after before
 dot free innings victory win won tied all another more taken takes finds adds keeps rotates moving time first last final end over overs score target chase needing needed excellent well`.split(/\s+/));
export function onlyKnownNames(text: string, facts: unknown): boolean {
  const known = new Set<string>([...(JSON.stringify(facts).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []), 'i', 'lbw', 'odi', 't20']);
  return [...text.matchAll(/\p{Lu}[\p{L}']*/gu)].every(({ 0: word, index }) => {
    const w = word.toLowerCase().replace(/'s?$/, '');
    return known.has(w) || (/(^|[.!?:]\s+)$/.test(text.slice(0, index)) && OPENERS.has(w));
  });
}
/** Details a real feed does not give. A line that has them was made up. */
const INVENTED = /\b(cover|covers|mid-?wicket|mid-?o[nf]f?|long-?o[nf]f?|point|slips?|gully|third man|fine leg|square|yorker|bouncer|full toss|full|short|good length|outswing\w*|inswing\w*|googly|spin\w*|drives?|drove|driven|pull(?:s|ed)?|cuts?|sweeps?|swept|flick(?:s|ed)?|hooks?|lofts?|lofted|edge[sd]?|glances?|defend(?:s|ed)?|pace|crowd)\b/i;

/** The facts of one ball: all that the commentary model is ever shown. */
export const ballFacts = (b: Ball) => ({
  over: b.label, batter: b.batter, bowler: b.bowler, ...(b.length ? { length: b.length, shot: b.shot, region: b.region } : {}),
  runs_off_bat: b.batRuns, extras: b.extras, extra_type: b.extraType, total_runs: b.runs, free_hit: b.freeHit,
  wicket: b.wicket, batting_team: b.battingTeam, score: `${b.score.runs}/${b.score.wickets}`, overs: b.score.overs,
  ...(b.score.target ? { target: b.score.target, runs_needed: Math.max(b.score.target - b.score.runs, 0) } : {}),
  ...(b.result ? { result: b.result } : {}),
});

export function commentaryIsGrounded(text: unknown, b: Ball): text is string {
  if (typeof text !== 'string' || text.length < 8 || text.length > 200 || /[\n<>{}]/.test(text)) return false;
  const facts = ballFacts(b);
  if (!numbersAreGrounded(text, facts) || !namesAreGrounded(text, facts)) return false;
  if (!b.length && (!onlyKnownNames(text, facts) || INVENTED.test(text))) return false;
  // The words must also describe the event that happened.
  if (!b.wicket && /\b(wicket|dismissed|departs|caught|stumped|castled|cleaned up|run out|gone for)\b/i.test(text)) return false;
  if (b.batRuns < 4 && b.runs < 4 && /\b(boundary|four|six|sixer|maximum)\b/i.test(text)) return false;
  if (b.batRuns === 4 && /\b(six|sixer|maximum)\b/i.test(text)) return false;
  if (b.batRuns === 6 && /\bfour\b/i.test(text)) return false;
  if (b.wicket && !/\b(out|wicket|dismissed|departs|caught|stumped|castled|bowled|lbw|gone|run out|goes|falls|strikes)\b/i.test(text)) return false;
  return true;
}
