/** One line of Hindi for a ball, written from the ball's own data. Names stay in Latin letters. */
import type { Ball } from './types.ts';

const OUT = { bowled: 'क्लीन बोल्ड', caught: 'कैच आउट', lbw: 'एलबीडब्ल्यू आउट', 'run out': 'रन आउट', stumped: 'स्टंप आउट', 'hit wicket': 'हिट विकेट', out: 'आउट' };

export function hindiLine(b: Ball): string {
  const pick = (o: string[]) => o[b.seq % o.length];
  if (b.wicket) return `आउट! ${b.wicket.player} ${OUT[b.wicket.kind]}। स्कोर ${b.score.runs}/${b.score.wickets}।`;
  if (b.extraType === 'wide') return `${b.bowler} की वाइड गेंद। एक अतिरिक्त रन।`;
  if (b.extraType === 'noball') return `${b.bowler} की नो बॉल${b.batRuns ? `, और ${b.batter} ने ${b.batRuns} रन भी लिए` : ''}। अगली गेंद फ्री हिट।`;
  if (b.extraType === 'bye') return `बाई के ${b.runs} रन।`;
  if (b.extraType === 'legbye') return `लेग बाई के ${b.runs} रन।`;
  if (b.batRuns === 6) return pick([`छक्का! ${b.batter} ने गेंद सीमा रेखा के पार भेजी।`, `${b.batter} का शानदार छक्का!`]);
  if (b.batRuns === 4) return pick([`चौका! ${b.batter} ने गैप ढूंढ लिया।`, `${b.batter} के बल्ले से चौका।`]);
  if (b.batRuns === 0) return pick([`कोई रन नहीं। ${b.bowler} की अच्छी गेंद।`, `${b.batter} के लिए डॉट बॉल।`]);
  return b.batRuns === 1 ? pick([`${b.batter} ने एक रन लिया।`, `${b.batter} के खाते में एक और रन।`]) : `${b.batter} ने ${b.batRuns} रन लिए।`;
}
