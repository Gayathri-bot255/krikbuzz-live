/** Match analysis, worked out from stored balls. Pure, and shared by the website and the tests. */
import model from './win-model.json' with { type: 'json' };
import type { InningsCard } from './cricket.ts';
import { runRate } from './cricket.ts';
import type { Ball } from './types.ts';

/** `known` is false when some of the phase's balls are not stored, which can happen in real matches. */
export interface Phase { name: string; overs: string; runs: number; wickets: number; legalBalls: number; runRate: number; boundaries: number; dots: number; known: boolean }
export interface OverPoint { over: number; runs: number; wickets: number; total: number; rate: number; bowler: string; balls: number }
export interface Analysis {
  innings: 1 | 2;
  team: string;
  dots: number;
  dotShare: number;
  fours: number;
  sixes: number;
  boundaryRuns: number;
  runningRuns: number;
  extras: number;
  total: number;
  phases: Phase[];
  overs: OverPoint[];
  outcomes: { label: string; count: number }[];
  /** Every ball of the innings is stored. Always true for simulated matches. */
  complete: boolean;
  /** Legal balls bowled, stored or not. */
  bowled: number;
}

const phases = (overs: number) => (overs > 20 ? [['Powerplay', 1, 10], ['Middle', 11, 40], ['Death', 41, overs]] as const : [['Powerplay', 1, 6], ['Middle', 7, 15], ['Death', 16, 20]] as const);
/** A dot is a legal ball that adds nothing to the total. */
const isDot = (b: Ball) => b.legal && b.runs === 0;

/** Totals, fours and sixes come from the scorecard, so they hold even when some balls are not stored. */
export function analyse(balls: Ball[], card: InningsCard, overs = 20): Analysis {
  const list = balls.filter((b) => b.innings === card.innings);
  const count = (f: (b: Ball) => boolean) => list.filter(f).length;
  const fours = card.batting.reduce((n, b) => n + b.fours, 0);
  const sixes = card.batting.reduce((n, b) => n + b.sixes, 0);
  const dots = count(isDot);
  const boundaryRuns = fours * 4 + sixes * 6;
  const extras = card.extras.total;
  const stored = count((b) => b.legal);
  return {
    innings: card.innings, team: card.team, dots, dotShare: stored ? Math.round((dots * 100) / stored) : 0, complete: stored === card.legalBalls, bowled: card.legalBalls,
    fours, sixes, boundaryRuns, extras, runningRuns: card.runs - boundaryRuns - extras, total: card.runs,
    phases: phases(overs).map(([name, from, to]) => {
      const part = list.filter((b) => b.over >= from && b.over <= to);
      const runs = part.reduce((n, b) => n + b.runs, 0);
      const legalBalls = part.filter((b) => b.legal).length;
      return { known: legalBalls === Math.min(Math.max(card.legalBalls - (from - 1) * 6, 0), (to - from + 1) * 6), name, overs: `${from} to ${to}`, runs, wickets: part.filter((b) => b.wicket).length, legalBalls, runRate: runRate(runs, legalBalls),
        boundaries: part.filter((b) => b.batRuns >= 4).length, dots: part.filter(isDot).length };
    }),
    overs: card.overLines.flatMap((o) => {
      const bowled = list.filter((b) => b.over === o.over);
      if (!bowled.length) return [];
      const { runs, legalBalls } = bowled.at(-1)!.score;
      return { over: o.over, runs: o.runs, wickets: o.wickets, bowler: o.bowler, balls: bowled.filter((b) => b.legal).length, total: runs, rate: runRate(runs, legalBalls) };
    }),
    outcomes: [
      { label: 'Dot', count: dots }, { label: '1 run', count: count((b) => b.runs === 1 && !b.wicket) }, { label: '2 or 3', count: count((b) => b.runs === 2 || b.runs === 3) },
      { label: 'Four', count: fours }, { label: 'Six', count: sixes }, { label: 'Wicket', count: count((b) => !!b.wicket) },
    ],
  };
}

/** What the total will be if the side keeps scoring at its present rate. */
export const projected = (card: InningsCard, overs = 20) => (card.legalBalls >= 6 ? Math.round(card.runs + (card.runRate * (overs * 6 - card.legalBalls)) / 6) : null);

/** Runs still to come, from the fitted table, straight-lined between whole overs. */
function toCome(ballsLeft: number, down: number): { mean: number; variance: number } {
  if (ballsLeft <= 0 || down >= 10) return { mean: 0, variance: 0 };
  const at = (overs: number) => (overs <= 0 ? [0, 0] : [model.mean[overs - 1][down], model.sd[overs - 1][down] ** 2]);
  const low = Math.floor(ballsLeft / 6);
  const part = ballsLeft / 6 - low;
  const [a, b] = [at(low), at(Math.min(low + 1, 20))];
  return { mean: a[0] + (b[0] - a[0]) * part, variance: a[1] + (b[1] - a[1]) * part };
}

/** Chance that a normal value is above 0. */
function above(mean: number, variance: number): number {
  const z = mean / Math.sqrt(Math.max(variance, 1e-6) * 2);
  const t = 1 / (1 + 0.3275911 * Math.abs(z));
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/**
 * The batting side's chance of winning, 0 to 1. The table it uses was measured on this
 * simulator, so it holds for simulated matches only and is never shown for real ones.
 */
export function winChance(last: Ball): number {
  const { runs, wickets, legalBalls, target } = last.score;
  if (last.gameEnd) return last.result === 'Match tied' ? 0.5 : target !== null && runs >= target ? 1 : 0;
  const mine = toCome(last.inningsEnd ? 0 : 120 - legalBalls, wickets);
  const p = target !== null
    ? above(runs + mine.mean - (target - 0.5), mine.variance)
    : ((next) => above(runs + mine.mean - next.mean, mine.variance + next.variance))(toCome(120, 0));
  return Math.min(0.99, Math.max(0.01, p));
}

/** The last few overs in a sentence or two, for a fan who looked away. */
export function catchUp(balls: Ball[], overs = 3, limit = 20): string[] {
  const last = balls.at(-1);
  if (!last) return [];
  const part = balls.filter((b) => b.innings === last.innings && b.over > last.over - overs);
  const runs = part.reduce((n, b) => n + b.runs, 0);
  const out = part.filter((b) => b.wicket);
  const from = Math.max(last.over - overs + 1, 1);
  const lines = [`${from === last.over ? `In over ${from}` : `Since the start of over ${from}`}, ${last.battingTeam} have made ${runs} run${runs === 1 ? '' : 's'}${out.length ? ` and lost ${out.length} wicket${out.length === 1 ? '' : 's'}` : ' without losing a wicket'}.`];
  for (const b of out) lines.push(`${b.wicket!.player} went ${b.wicket!.kind} at ${b.label}, bowler ${b.bowler}.`);
  const big = part.filter((b) => b.batRuns >= 4);
  if (big.length) {
    const by = new Map<string, number>();
    big.forEach((b) => by.set(b.batter, (by.get(b.batter) ?? 0) + 1));
    lines.push(`Boundaries: ${[...by].map(([name, n]) => `${name} ${n}`).join(', ')}.`);
  }
  const { score } = last;
  lines.push(last.gameEnd ? `${last.result}.` : score.target && !last.inningsEnd
    ? `They are ${score.runs}/${score.wickets} and need ${score.target - score.runs} from ${limit * 6 - score.legalBalls} balls.` : `They are ${score.runs}/${score.wickets} after ${score.overs} overs.`);
  return lines;
}
