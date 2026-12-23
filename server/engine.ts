/**
 * The ball simulator: a pure function from (state, random) to (ball, next state).
 * No clock, no database, so every rule of cricket in here can be unit tested.
 */
import { OVERS_PER_INNINGS, oversText, runRate } from '../shared/cricket.ts';
import type { Ball, ExtraType, OverRef, WicketKind } from '../shared/types.ts';
import type { Squad } from './teams.ts';

export type Sides = readonly [Squad, Squad];
export interface TossResult { winner: 0 | 1; decision: 'bat' | 'bowl' }

export interface SimState {
  game: number;
  innings: 1 | 2;
  /** Which of the match's two sides is batting now. */
  batting: 0 | 1;
  runs: number;
  wickets: number;
  legalBalls: number;
  striker: number;
  nonStriker: number;
  nextBatter: number;
  bowler: number | null;
  lastBowler: number | null;
  bowlerOvers: Record<number, number>;
  /** Deliveries of any kind bowled in the current over. More than 0 means the over is locked. */
  overBalls: number;
  overRuns: number;
  target: number | null;
  freeHit: boolean;
}

const freshInnings = (game: number, innings: 1 | 2, batting: 0 | 1, target: number | null): SimState => ({
  game, innings, batting, target, runs: 0, wickets: 0, legalBalls: 0, striker: 0, nonStriker: 1, nextBatter: 2,
  bowler: null, lastBowler: null, bowlerOvers: {}, overBalls: 0, overRuns: 0, freeHit: false,
});

export const tossUp = (rng: () => number = Math.random): TossResult => ({ winner: rng() < 0.5 ? 0 : 1, decision: rng() < 0.5 ? 'bat' : 'bowl' });

/** The toss decides who bats first. */
export function newGame(game: number, toss: TossResult = { winner: 0, decision: 'bat' }): SimState {
  const batting = toss.decision === 'bat' ? toss.winner : toss.winner === 0 ? 1 : 0;
  return freshInnings(game, 1, batting, null);
}

export const currentOver = (s: SimState) => Math.floor(s.legalBalls / 6) + 1;

/** An over can be predicted until its first delivery, legal or not, is bowled. */
export function isOverOpen(s: SimState, ref: Omit<OverRef, 'game'>): boolean {
  if (ref.innings !== s.innings) return ref.innings > s.innings;
  return ref.over > (s.overBalls > 0 ? currentOver(s) : currentOver(s) - 1);
}

export const FORCEABLE = ['auto', 'dot', 'single', 'four', 'six', 'wicket', 'wide', 'noball'] as const;
export type Forced = (typeof FORCEABLE)[number];

type Outcome = 'dot' | 'single' | 'two' | 'three' | 'four' | 'six' | 'wicket' | 'wide' | 'noball' | 'bye' | 'legbye';

function pick<T>(rng: () => number, items: readonly T[]): T { return items[Math.floor(rng() * items.length)]; }

function weighted<T extends string>(rng: () => number, weights: Record<T, number>): T {
  const entries = Object.entries(weights) as [T, number][];
  let roll = rng() * entries.reduce((sum, [, w]) => sum + w, 0);
  for (const [k, w] of entries) if ((roll -= w) < 0) return k;
  return entries[entries.length - 1][0];
}

function chooseOutcome(s: SimState, bat: number, rng: () => number): Outcome {
  const over = currentOver(s);
  const push = over <= 6 ? 1.15 : over > 15 ? 1.4 : 0.95;
  return weighted<Outcome>(rng, {
    dot: 34 / bat, single: 36, two: 7, three: 0.6,
    four: 10.5 * bat * push, six: 4.6 * bat * push,
    wicket: (4.6 / Math.max(bat, 0.55)) * (over > 15 ? 1.3 : 1),
    wide: 3.2, noball: 0.6, bye: 0.5, legbye: 1.3,
  });
}

function chooseBowler(s: SimState, squad: Squad, rng: () => number): number {
  const done = (i: number) => s.bowlerOvers[i] ?? 0;
  const free = squad.players.map((_, i) => i).filter((i) => squad.players[i].bowl > 0 && i !== s.lastBowler && done(i) < 4);
  // Using whoever has bowled least first means the attack can never run out of legal options.
  const least = Math.min(...free.map(done));
  return pick(rng, free.filter((i) => done(i) === least));
}

const SHOTS: Record<string, readonly [string, string][]> = {
  dot: [['defends', 'pitch'], ['is beaten', 'pitch'], ['pushes', 'cover'], ['drives', 'mid-off'], ['works', 'midwicket']],
  run: [['works', 'midwicket'], ['drives', 'long-off'], ['cuts', 'point'], ['nudges', 'square leg'], ['guides', 'third'], ['drives', 'cover'], ['clips', 'fine leg'], ['pushes', 'long-on']],
  four: [['drives', 'cover'], ['cuts', 'point'], ['pulls', 'square leg'], ['flicks', 'midwicket'], ['glances', 'fine leg'], ['drives', 'long-off'], ['ramps', 'third']],
  six: [['lofts', 'long-on'], ['lofts', 'long-off'], ['pulls', 'midwicket'], ['slog-sweeps', 'midwicket'], ['hooks', 'square leg'], ['drives', 'cover']],
  caught: [['mistimes', 'long-on'], ['edges', 'third'], ['skies', 'midwicket'], ['chips', 'cover'], ['pulls', 'square leg']],
};

export interface Step {
  ball: Omit<Ball, 'seq' | 'matchId' | 'at'>;
  state: SimState;
  /** Set when this ball finished an over, or the innings ended part-way through one. */
  overDone: { game: number; innings: 1 | 2; over: number; runs: number } | null;
  /** Set when this ball ended the game: the toss for the next one, already reflected in `state`. */
  nextToss: TossResult | null;
}

export function nextBall(prev: SimState, sides: Sides, rng: () => number = Math.random, forced: Forced = 'auto'): Step {
  const s: SimState = structuredClone(prev);
  const batSide = sides[s.batting];
  const bowlSide = sides[s.batting === 0 ? 1 : 0];
  if (s.bowler === null) s.bowler = chooseBowler(s, bowlSide, rng);

  const over = currentOver(s);
  const ballNo = (s.legalBalls % 6) + 1;
  const batter = batSide.players[s.striker];
  const nonStriker = batSide.players[s.nonStriker];
  const bowler = bowlSide.players[s.bowler];
  const freeHit = s.freeHit;
  const outcome: Outcome = forced === 'auto' ? chooseOutcome(s, batter.bat, rng) : forced;

  let batRuns = 0;
  let extras = 0;
  let extraType: ExtraType | null = null;
  let wicket: Ball['wicket'] = null;
  let shotKind = 'dot';

  switch (outcome) {
    case 'dot': break;
    case 'single': batRuns = 1; shotKind = 'run'; break;
    case 'two': batRuns = 2; shotKind = 'run'; break;
    case 'three': batRuns = 3; shotKind = 'run'; break;
    case 'four': batRuns = 4; shotKind = 'four'; break;
    case 'six': batRuns = 6; shotKind = 'six'; break;
    case 'wide': extraType = 'wide'; extras = 1; break;
    case 'noball':
      extraType = 'noball'; extras = 1;
      batRuns = pick(rng, [0, 0, 1, 1, 4, 6]);
      shotKind = batRuns === 0 ? 'dot' : batRuns === 1 ? 'run' : batRuns === 4 ? 'four' : 'six';
      break;
    case 'bye': extraType = 'bye'; extras = pick(rng, [1, 1, 2, 4]); break;
    case 'legbye': extraType = 'legbye'; extras = pick(rng, [1, 1, 1, 2]); break;
    case 'wicket': {
      // A batter can only be run out off a free hit.
      const kind: WicketKind = freeHit ? 'run out' : weighted<Exclude<WicketKind, 'hit wicket' | 'out'>>(rng, { caught: 58, bowled: 20, lbw: 11, 'run out': 7, stumped: 4 });
      const keeper = bowlSide.players[1].name;
      const fielder = kind === 'stumped' ? keeper : kind === 'bowled' || kind === 'lbw' ? null : pick(rng, bowlSide.players).name;
      wicket = { kind, player: batter.name, fielder };
      shotKind = kind === 'caught' ? 'caught' : kind === 'run out' ? 'run' : 'none';
    }
  }

  const legal = extraType !== 'wide' && extraType !== 'noball';
  const [shot, region] = extraType === 'wide' || extraType === 'bye' || extraType === 'legbye' || shotKind === 'none'
    ? [null, null] : pick(rng, SHOTS[shotKind]);
  const length = pick(rng, extraType === 'wide' ? ['wide of off stump', 'down the leg side'] as const
    : wicket?.kind === 'lbw' ? ['full', 'good length'] as const
    : ['full', 'good length', 'short of a length', 'short', 'yorker length'] as const);

  const runs = batRuns + extras;
  s.runs += runs;
  s.overRuns += runs;
  s.overBalls++;
  if (legal) s.legalBalls++;
  if (extraType === 'noball') s.freeHit = true;
  else if (legal) s.freeHit = false; // a wide on a free hit leaves the free hit standing

  if (wicket) {
    s.wickets++;
    s.striker = s.nextBatter++;
  } else {
    // Batters cross on odd completed runs; the single penalty for a wide or no-ball is not run.
    const ran = extraType === 'wide' ? 0 : extraType === 'noball' ? batRuns : runs;
    if (ran % 2 === 1) [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
  }

  const overComplete = legal && s.legalBalls % 6 === 0;
  const chased = s.target !== null && s.runs >= s.target;
  const inningsEnd = s.wickets === 10 || s.legalBalls === OVERS_PER_INNINGS * 6 || chased;
  const gameEnd = inningsEnd && s.innings === 2;

  let result: string | null = null;
  if (gameEnd) {
    if (chased) {
      const left = 10 - s.wickets;
      result = `${batSide.name} won by ${left} wicket${left === 1 ? '' : 's'}`;
    } else {
      const margin = s.target! - 1 - s.runs;
      result = margin === 0 ? 'Match tied' : `${bowlSide.name} won by ${margin} run${margin === 1 ? '' : 's'}`;
    }
  }

  const ball: Step['ball'] = {
    type: 'ball', game: s.game, innings: s.innings, over, ball: ballNo, label: `${over - 1}.${ballNo}`, legal,
    battingTeam: batSide.name, bowlingTeam: bowlSide.name,
    batter: batter.name, nonStriker: nonStriker.name, bowler: bowler.name,
    runs, batRuns, extras, extraType, wicket, freeHit, shot, region, length,
    score: { runs: s.runs, wickets: s.wickets, legalBalls: s.legalBalls, overs: oversText(s.legalBalls), runRate: runRate(s.runs, s.legalBalls), target: s.target },
    inningsEnd, gameEnd, result, commentary: null, commentarySource: null,
  };
  const overDone = overComplete || inningsEnd ? { game: s.game, innings: s.innings, over, runs: s.overRuns } : null;

  if (gameEnd) {
    const nextToss = tossUp(rng);
    return { ball, overDone, nextToss, state: newGame(s.game + 1, nextToss) };
  }
  if (inningsEnd) return { ball, overDone, nextToss: null, state: freshInnings(s.game, 2, s.batting === 0 ? 1 : 0, s.runs + 1) };
  if (overComplete) {
    s.bowlerOvers[s.bowler] = (s.bowlerOvers[s.bowler] ?? 0) + 1;
    s.lastBowler = s.bowler;
    s.bowler = null;
    s.overBalls = 0;
    s.overRuns = 0;
    [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
  }
  return { ball, overDone, nextToss: null, state: s };
}
