# Project audit, 23 December 2026

State of every feature before and after the Cricbuzz integration. Nothing was removed.

| Feature | Before | Now |
|---|---|---|
| Sign-up, login, roles (M1) | Working | Unchanged |
| Demo match, `seq`, score (M2) | Working, simulated by design | Unchanged and labelled "Simulated" |
| WebSocket and replay (M3) | Working | Also carries real matches and corrections |
| Predictions and leaderboard (M4) | Working on simulated matches | Unchanged there. Closed on real matches, with the reason shown |
| Chat and moderation (M5) | Working | Each real match has its own room |
| AI commentary, Ask (M6) | Working | Also on real matches; an AI line naming a player or shot not in the data is refused |
| Phone layout, states (M7) | Working | Every page checked again at 360 px |
| Redis between instances (G1) | Working | Unchanged; real balls use the same bus |
| Innings summary (G2) | Working | Also on real matches |
| Scores page | Partial: totals only, from CricketData.org | Both sources in one list |
| Real match page | Partial: score, squads, scorecard | T20s and ODIs open in every page. Tests and The Hundred keep the scorecard page |
| Analytics, comparison, matchups, replay, catch me up | Working on simulated data only | Also on real matches, from the balls stored |
| Win probability | Working on simulated matches | Unchanged; not shown for real ones |
| History | Simulated results only | Added a "Real cricket" filter |
| Hindi, read aloud | Working | Also on real matches |
| Player photos | Drawn portraits | Unchanged. Real photos cost one request each |
| Offline scorecard | Working | Unchanged |
| Wicket alerts, voice questions | Unverified on real phones | Still unverified |

## Found and fixed

- The scoring pace chart drew a line from zero when the first overs were not stored.
- The contract check failed on a server that had just started, because it waited for a second game. The scoring itself was right.
- The AI name check could refuse correct lines on real matches (found and fixed before release).

## Still open

See "Not verified" in [TEST_REPORT.md](TEST_REPORT.md).
