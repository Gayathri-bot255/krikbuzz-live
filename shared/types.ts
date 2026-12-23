import type { InningsCard } from './cricket.ts';

export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];
export const REACTIONS = ['fire', 'bat', 'wow'] as const;
export type Reaction = (typeof REACTIONS)[number];
export type Role = 'fan' | 'admin';
export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';
/** The last two happen in real matches only. `out` is a dismissal the score service did not name. */
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'run out' | 'stumped' | 'hit wicket' | 'out';

export interface User { id: string; email: string; name: string; role: Role }

/** Running totals after a delivery. `overs` counts legal balls only. */
export interface Score {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
}

export interface Ball {
  type: 'ball';
  matchId: string;
  /** Increases by exactly 1 per delivery of a match, forever, across every replayed game. */
  seq: number;
  /** The demo match loops: `game` counts how many times it has been played. */
  game: number;
  innings: 1 | 2;
  /** 1-based: the first over of an innings is over 1. Same numbering as predictions. */
  over: number;
  /** Position in the over. A wide or no-ball shares its number with the ball that replaces it. */
  ball: number;
  /** Conventional notation: over 13, ball 3 reads "12.3". */
  label: string;
  legal: boolean;
  battingTeam: string;
  bowlingTeam: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  runs: number;
  batRuns: number;
  extras: number;
  extraType: ExtraType | null;
  wicket: { kind: WicketKind; player: string; fielder: string | null } | null;
  freeHit: boolean;
  shot: string | null;
  region: string | null;
  length: string;
  score: Score;
  inningsEnd: boolean;
  gameEnd: boolean;
  result: string | null;
  commentary: string | null;
  /** `ai` = written by the LLM and verified; `data` = written by the rule-based fallback. */
  commentarySource: 'ai' | 'data' | null;
  at: string;
}

export interface OverRef { game: number; innings: 1 | 2; over: number }

export interface ChatMessage { id: string; userId: string; name: string; text: string; at: string }

export interface LeaderRow { rank: number; userId: string; name: string; points: number; exact: number; played: number }

export interface Prediction extends OverRef {
  bucket: Bucket;
  points: number | null;
  overRuns: number | null;
  void: boolean;
}

export interface InningsSummary {
  game: number; innings: 1 | 2; summary: string; highlights: string[]; source: 'ai' | 'data';
}

export interface Team { name: string; short: string; captain: string }

/** `Player`: a real player whose role the score service has not given. */
export type PlayerRole = 'Batter' | 'Wicketkeeper' | 'All-rounder' | 'Bowler' | 'Player';
export interface SquadPlayer {
  no: number;
  name: string;
  role: PlayerRole;
  captain: boolean;
  keeper: boolean;
  /** In the playing XI. Null until the toss, which is when captains name their teams. */
  playing: boolean | null;
}
export interface TeamSquad { team: string; short: string; players: SquadPlayer[] }

/** `winner` is a team name. */
export interface Toss { winner: string; decision: 'bat' | 'bowl' }
export interface InningsScore { team: string; runs: number; wickets: number; overs: string }

export interface MatchInfo {
  id: string;
  title: string;
  venue: string;
  format: string;
  status: 'live' | 'upcoming' | 'completed';
  /** Null for the demo match, which never stops. */
  startsAt: string | null;
  teams: [Team, Team];
  toss: Toss | null;
  /** When the toss is due, while `toss` is still null. */
  tossAt: string | null;
  /** Innings played so far in the current game. */
  scores: InningsScore[];
  result: string | null;
  lastSeq: number;
  game: number;
  /** seq of the first ball of the game in progress; fetch `balls?since=gameStartSeq-1` for its card. */
  gameStartSeq: number;
  nextOver: OverRef | null;
  latest: Ball | null;
  /** Set on real matches only. A match without it is simulated. */
  real?: RealInfo;
}

/** What only a real match has. Its balls come from the score service, late and in batches. */
export interface RealInfo {
  source: 'Cricbuzz';
  series: string;
  /** The service's own words, such as "New Zealand Women won by 5 wkts". */
  status: string;
  /** Overs each side may bat. */
  overs: number;
  ballsLeft: number | null;
  target: number | null;
  updatedAt: string | null;
  /** When the server means to ask again, while someone is watching. Null once the match is over. */
  nextAt: string | null;
  /** How old the newest ball already was when it reached this server. */
  delayMs: number | null;
  /** From the service's scorecard, kept up to date with its live score. */
  cards: InningsCard[];
  /** Legal balls stored against legal balls bowled, per innings. */
  coverage: { innings: 1 | 2; stored: number; bowled: number }[];
  /** Why nobody can predict this match. */
  predictionsClosed: string;
  /** Set when the newest attempt to refresh failed or was not allowed. */
  problem: string | null;
  /** A newer score from the second service, while the first one is behind. Shown beside the score, never mixed into it. */
  backup: { source: 'CricketData.org'; at: string; status: string; scores: RealMatch['scores'] } | null;
}

export type ServerMessage =
  | Ball
  | { type: 'hello'; matchId: string; lastSeq: number; oldestSeq: number; since: number }
  | { type: 'live'; seq: number; replayed: number }
  /** Real matches: the service changed a ball it had already sent. No `ball` means it was withdrawn. */
  | { type: 'correction'; seq: number; ball: Ball | null }
  | { type: 'commentary'; seq: number; text: string; source: 'ai' | 'data' }
  | { type: 'over_result'; game: number; innings: 1 | 2; over: number; runs: number; bucket: Bucket }
  | { type: 'leaderboard'; rows: LeaderRow[] }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'match'; match: MatchInfo }
  | { type: 'reaction'; kind: Reaction }
  | { type: 'summary'; summary: InningsSummary }
  | { type: 'presence'; fans: number };

/** One finished game: a fixture, or one run of the demo match. */
export interface GameResult {
  matchId: string;
  game: number;
  title: string;
  venue: string;
  endedAt: string;
  toss: Toss | null;
  scores: InningsScore[];
  result: string;
  /** Team name, or null for a tie. */
  winner: string | null;
  topScorer: { name: string; runs: number; balls: number };
  bestBowler: { name: string; wickets: number; runs: number };
  boundaries: number;
  /** Its balls are still kept, so its charts and scorecard can be opened. */
  stored: boolean;
}
/** A finished game with every ball, for looking back. */
export interface PastGame { result: GameResult; balls: Ball[]; summaries: InningsSummary[] }
export interface Standing { team: string; played: number; won: number; lost: number; tied: number }

/** Real cricket, from an outside score service. `c-` ids have a full match page; `r-` ids have a scorecard only. */
export interface RealMatch {
  id: string;
  source?: 'Cricbuzz' | 'CricketData.org';
  series?: string;
  name: string;
  format: string;
  venue: string;
  /** The service's own words, such as "India need 24 runs". */
  status: string;
  startsAt: string | null;
  state: 'live' | 'upcoming' | 'completed';
  teams: [{ name: string; short: string }, { name: string; short: string }];
  scores: { team: string; innings: number; runs: number; wickets: number; overs: string }[];
}
export interface RealList { configured: boolean; matches: RealMatch[]; updatedAt: string | null; error: string | null }
export interface RealBatter { name: string; runs: number; balls: number; fours: number; sixes: number; out: string }
export interface RealBowler { name: string; overs: string; maidens: number; runs: number; wickets: number; economy: number }
export interface RealSquad { team: string; players: { name: string; role: string }[] }
export interface RealDetail {
  match: RealMatch;
  toss: Toss | null;
  squads: RealSquad[];
  innings: { title: string; batting: RealBatter[]; bowling: RealBowler[] }[];
  updatedAt: string | null;
}
