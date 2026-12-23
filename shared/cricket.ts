/**
 * Pure cricket arithmetic, shared by the server and the browser so both always
 * agree on the scorecard. Everything here is derived from stored balls.
 */
import { BUCKETS, type Ball, type Bucket, type OverRef } from './types.ts';

export const OVERS_PER_INNINGS = 20;

/** 27 legal balls -> "4.3". Wides and no-balls never reach this count. */
export const oversText = (legalBalls: number) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

const round2 = (n: number) => Math.round(n * 100) / 100;

export const runRate = (runs: number, legalBalls: number) => (legalBalls ? round2((runs * 6) / legalBalls) : 0);

export function bucketFor(runs: number): Bucket {
  return runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+';
}

/** 10 for the right bucket, 3 for the one next to it, otherwise 0. */
export function pointsFor(guess: Bucket, actual: Bucket): number {
  const gap = Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(actual));
  return gap === 0 ? 10 : gap === 1 ? 3 : 0;
}

/** The over fans can predict once this ball has been bowled. Null when none is left in the game. */
export function nextOverAfter(b: Pick<Ball, 'game' | 'innings' | 'over' | 'inningsEnd' | 'gameEnd'>): OverRef | null {
  if (b.gameEnd) return { game: b.game + 1, innings: 1, over: 1 };
  if (b.inningsEnd) return { game: b.game, innings: 2, over: 1 };
  if (b.over < OVERS_PER_INNINGS) return { game: b.game, innings: b.innings, over: b.over + 1 };
  return b.innings === 1 ? { game: b.game, innings: 2, over: 1 } : null;
}

export interface BatterLine { name: string; runs: number; balls: number; fours: number; sixes: number; strikeRate: number; out: string | null }
export interface BowlerLine { name: string; legalBalls: number; overs: string; maidens: number; runs: number; wickets: number; economy: number }
export interface OverLine { over: number; runs: number; wickets: number; bowler: string }
export interface InningsCard {
  innings: 1 | 2;
  team: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  extras: { wide: number; noball: number; bye: number; legbye: number; total: number };
  batting: BatterLine[];
  bowling: BowlerLine[];
  fallOfWickets: { wicket: number; runs: number; player: string; overs: string }[];
  overLines: OverLine[];
  partnership: { runs: number; balls: number };
}

function dismissalText(b: Ball): string {
  const w = b.wicket!;
  switch (w.kind) {
    case 'bowled': return `b ${b.bowler}`;
    case 'lbw': return `lbw b ${b.bowler}`;
    case 'caught': return w.fielder === b.bowler ? `c & b ${b.bowler}` : `c ${w.fielder} b ${b.bowler}`;
    case 'stumped': return `st ${w.fielder} b ${b.bowler}`;
    case 'run out': return w.fielder ? `run out (${w.fielder})` : 'run out';
    case 'hit wicket': return `hit wicket b ${b.bowler}`;
    case 'out': return 'out';
  }
}

/** Build the full card for ONE game from its balls, in seq order. */
export function scorecard(balls: Ball[]): InningsCard[] {
  const cards: InningsCard[] = [];
  for (const innings of [1, 2] as const) {
    const list = balls.filter((b) => b.innings === innings);
    if (!list.length) continue;
    const batting = new Map<string, BatterLine>();
    const bowling = new Map<string, BowlerLine & { byOver: Map<number, { runs: number; legal: number }> }>();
    const overs = new Map<number, OverLine>();
    const card: InningsCard = {
      innings, team: list[0].battingTeam, bowlingTeam: list[0].bowlingTeam, runs: 0, wickets: 0, legalBalls: 0,
      overs: '0.0', runRate: 0, target: list[0].score.target,
      extras: { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 },
      batting: [], bowling: [], fallOfWickets: [], overLines: [], partnership: { runs: 0, balls: 0 },
    };
    const batter = (name: string) => {
      if (!batting.has(name)) batting.set(name, { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, out: null });
      return batting.get(name)!;
    };
    for (const b of list) {
      const bat = batter(b.batter);
      if (b.nonStriker) batter(b.nonStriker); // real feeds name only the batter on strike
      card.runs += b.runs;
      if (b.legal) card.legalBalls++;
      if (b.extraType) { card.extras[b.extraType] += b.extras; card.extras.total += b.extras; }

      bat.runs += b.batRuns;
      if (b.extraType !== 'wide') bat.balls++; // a wide is not a ball faced
      if (b.batRuns === 4) bat.fours++;
      if (b.batRuns === 6) bat.sixes++;

      if (!bowling.has(b.bowler)) {
        bowling.set(b.bowler, { name: b.bowler, legalBalls: 0, overs: '0.0', maidens: 0, runs: 0, wickets: 0, economy: 0, byOver: new Map() });
      }
      const bowl = bowling.get(b.bowler)!;
      // Byes and leg byes are not charged to the bowler.
      const charged = b.extraType === 'bye' || b.extraType === 'legbye' ? 0 : b.runs;
      const spell = bowl.byOver.get(b.over) ?? { runs: 0, legal: 0 };
      spell.runs += charged;
      if (b.legal) { spell.legal++; bowl.legalBalls++; }
      bowl.byOver.set(b.over, spell);
      bowl.runs += charged;

      const over = overs.get(b.over) ?? { over: b.over, runs: 0, wickets: 0, bowler: b.bowler };
      over.runs += b.runs;
      card.partnership.runs += b.runs;
      if (b.legal) card.partnership.balls++;
      if (b.wicket) {
        card.wickets++;
        over.wickets++;
        batter(b.wicket.player).out = dismissalText(b);
        if (b.wicket.kind !== 'run out') bowl.wickets++;
        card.fallOfWickets.push({ wicket: card.wickets, runs: card.runs, player: b.wicket.player, overs: oversText(card.legalBalls) });
        card.partnership = { runs: 0, balls: 0 };
      }
      overs.set(b.over, over);
    }
    card.overs = oversText(card.legalBalls);
    card.runRate = runRate(card.runs, card.legalBalls);
    card.batting = [...batting.values()].map((l) => ({ ...l, strikeRate: l.balls ? round2((l.runs * 100) / l.balls) : 0 }));
    card.bowling = [...bowling.values()].map(({ byOver, ...l }) => ({
      ...l,
      overs: oversText(l.legalBalls),
      maidens: [...byOver.values()].filter((o) => o.legal === 6 && o.runs === 0).length,
      economy: runRate(l.runs, l.legalBalls),
    }));
    card.overLines = [...overs.values()];
    cards.push(card);
  }
  return cards;
}

/** Short mark for a ball: "4", "W", "1wd", "•". */
export function ballMark(b: Ball): string {
  if (b.wicket) return 'W';
  if (b.extraType === 'wide') return b.runs > 1 ? `${b.runs}wd` : 'wd';
  if (b.extraType === 'noball') return b.batRuns ? `${b.batRuns}nb` : 'nb';
  if (b.extraType === 'bye') return `${b.runs}b`;
  if (b.extraType === 'legbye') return `${b.runs}lb`;
  return b.runs === 0 ? '•' : String(b.runs);
}
