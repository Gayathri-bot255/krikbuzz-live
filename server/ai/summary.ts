/** Innings summary with exactly 3 highlights, written when an innings ends. */
import { scorecard, type InningsCard } from '../../shared/cricket.ts';
import type { Ball, InningsSummary } from '../../shared/types.ts';
import { namesAreGrounded, numbersAreGrounded, onlyKnownNames } from './guard.ts';
import { llmJson } from './llm.ts';

/** Real matches pass their own scorecard, because not every ball may be stored. */
export interface RealFacts { cards: InningsCard[]; result: string | null }

export function summaryFacts(balls: Ball[], innings: 1 | 2, real?: RealFacts) {
  const c = (real?.cards ?? scorecard(balls)).find((x) => x.innings === innings)!;
  const by = <T>(l: T[], f: (x: T) => number) => [...l].sort((a, b) => f(b) - f(a));
  return {
    team: c.team, against: c.bowlingTeam, total: `${c.runs}/${c.wickets}`, overs: c.overs, run_rate: c.runRate, target: c.target,
    result: real ? real.result : balls.findLast((b) => b.result)?.result ?? null,
    top_batters: by(c.batting, (b) => b.runs).slice(0, 3).map(({ name, runs, balls, fours, sixes }) => ({ name, runs, balls, fours, sixes })),
    top_bowlers: by(c.bowling, (b) => b.wickets * 100 - b.runs).slice(0, 2).map(({ name, wickets, runs, overs }) => ({ name, figures: `${wickets}/${runs}`, overs })),
    // The biggest over is known only if every over is.
    biggest_over: !real || c.overLines.length === Math.ceil(c.legalBalls / 6) ? by(c.overLines, (o) => o.runs)[0] : undefined,
    ...(real ? { fours: c.batting.reduce((n, b) => n + b.fours, 0), sixes: c.batting.reduce((n, b) => n + b.sixes, 0) } : {}),
  };
}

export function summaryFromData(balls: Ball[], innings: 1 | 2, real?: RealFacts): Omit<InningsSummary, 'game' | 'innings'> {
  const f = summaryFacts(balls, innings, real);
  const [bat] = f.top_batters;
  const [bowl] = f.top_bowlers;
  return {
    summary: `${f.team} finished on ${f.total} in ${f.overs} overs against ${f.against}, scoring at ${f.run_rate} an over.${f.result ? ` ${f.result}.` : ''}`,
    highlights: [
      `${bat.name} led the batting with ${bat.runs} off ${bat.balls} (${bat.fours}x4, ${bat.sixes}x6).`,
      `${bowl.name} was the pick of the bowlers with ${bowl.figures} from ${bowl.overs} overs.`,
      f.biggest_over ? `Over ${f.biggest_over.over} was the biggest, with ${f.biggest_over.runs} runs off ${f.biggest_over.bowler}.` : `${f.team} hit ${f.fours} fours and ${f.sixes} sixes.`,
    ],
    source: 'data',
  };
}

const SYSTEM = `Write a short summary of one cricket innings from the JSON facts, for fans who missed it.
Use only those facts. Do not calculate, estimate or add any number. Name only players in the facts.
Reply with JSON only: {"summary":"<2 sentences>","highlights":["<under 18 words>","<under 18 words>","<under 18 words>"]}`;

export async function summarise(balls: Ball[], innings: 1 | 2, real?: RealFacts): Promise<InningsSummary> {
  const facts = summaryFacts(balls, innings, real);
  const game = real ? 1 : balls[0].game;
  const out = await llmJson<{ summary?: string; highlights?: string[] }>(SYSTEM, JSON.stringify(facts), { timeoutMs: 10_000, maxTokens: 700 });
  const ok = typeof out?.summary === 'string' && Array.isArray(out.highlights) && out.highlights.length === 3
    && [out.summary, ...out.highlights].every((t) => typeof t === 'string' && t.length < 400 && numbersAreGrounded(t, facts) && namesAreGrounded(t, facts) && (!real || onlyKnownNames(t, facts)));
  return ok ? { game, innings, summary: out!.summary!, highlights: out!.highlights!, source: 'ai' } : { game, innings, ...summaryFromData(balls, innings, real) };
}
