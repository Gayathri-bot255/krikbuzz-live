# Real matches from Cricbuzz Cricket (RapidAPI)

## Switch it on

1. In `.env`, set `RAPIDAPI_KEY=` to the key shown on your RapidAPI app. Do not commit it or paste it in a chat.
2. `npm run test:provider` checks it. It uses at most 6 requests.
3. For the live site, run `npm run vercel:env`, then deploy.

Without a key the source is off. CricketData.org scores and the simulated matches carry on as before.

| Variable | Default | Meaning |
|---|---|---|
| `RAPIDAPI_KEY` | empty | Secret. Used by the server only |
| `RAPIDAPI_HOST` | `cricbuzz-cricket.p.rapidapi.com` | |
| `CRICKET_API_BASE_URL` | `https://cricbuzz-cricket.p.rapidapi.com` | |
| `CRICKET_LOCATION`, `CRICKET_TIMEZONE` | `IN`, `+0530` | Sent as `CB-Loc` and `CB-TZ` |
| `CRICBUZZ_DAILY_BUDGET` | 30 | Requests per UTC day |
| `CRICBUZZ_MONTHLY_BUDGET` | 190 | Requests in any 31 days |
| `CRICBUZZ_FASTEST_POLL_MS` | 300000 | Never check a match more often than this |
| `CRICBUZZ_REQUEST_GAP_MS` | 2000 | Wait after one answer before the next request. They go one at a time; the free plan allows 1 a second, and refused requests 1.1 seconds apart |

## What the free plan can and cannot do

The Basic plan gives **200 requests a month**, then stops. That is not enough for live cricket in real time.

| | Free plan, default budgets (estimates) |
|---|---|
| Per minute | 0 most of the time. A check is 1 to 4 requests |
| Per hour of a watched match | 3 to 8 |
| One watched T20 | about 20, never over the day's 30 |
| A day with visitors but no match watched | about 3 |
| Any 31 days | 190 at most |

So: about 3 to 5 watched T20s a month if the site is visited daily, with a new score every 15 to 20 minutes. When the budget is gone, fans see the last score with its age. **It cannot run up a charge for requests**: the server stops at 190 and the provider at 200. (Data over 10 GB a month is charged, but 200 answers come nowhere near it.)

To follow a match closely, about one check a minute, a T20 needs roughly 250 requests. The provider's Pro plan (25,000 a month, $9.99 when checked on 23 December 2026) covers that. Then raise the two budgets and lower `CRICBUZZ_FASTEST_POLL_MS` to 60000. Buying it is your decision; nothing in this project does so.

Usage is shown to an admin on any real match, at `GET /api/admin/provider`, and on the RapidAPI dashboard.

## How a request is spent

- Browsers never talk to RapidAPI. Any number of fans share one stored answer.
- Every request is counted in Postgres under a lock before it leaves, so the budget holds across all server instances.
- Lists may use half of a day's budget, opening a match three quarters, and a match in progress all of it.
- A match is checked only while someone has it open. The wait is worked out from the time the match still needs and the requests left.
- The reviewers' admin login is public, so "Load every ball" may use only half of a day's budget.
- A timeout or 5xx is tried once more after a pause, and both tries count. A 429 while requests are left is tried once more; after that, or after 403 or repeated failures, all requests rest. 204 means "nothing there" and is not an error.

## From the service to the fan

`comm` answer → check and convert (`read.ts`) → work out each ball's score → store under a lock on the match row → bus → every WebSocket in that match's room.

- **Identity.** A ball is known by innings plus the service's time stamp (`source_id`, unique). Over and ball number are not enough: a wide and the next ball share them.
- **Order.** Each new ball takes the next `seq`. Reconnecting with `since` replays as in any other match.
- **Corrections.** A changed or withdrawn ball is updated under its own `seq` and sent as a `correction` message.
- **Older balls.** If balls are found that belong before stored ones, the match is numbered again from the next free `seq` and open pages reload it.
- **Gaps.** Up to three older pages are read to close a gap. If balls are still missing the page says how many are stored; totals and scorecard are still right. An admin can press "Load every ball", which shows its cost first.

**Two different delays.** Once the server stores a ball, fans have it in under a second. How long the service takes to report it, and how long until the next check, is separate: minutes on the free plan. The page shows when the score was read and when it will be checked next.

## What is different on a real match

| | Why |
|---|---|
| Predictions are closed (409 `predictions_closed`) | Scores arrive minutes late, so an over could be under way, or over, before it could be locked |
| No win probability | The model was measured on the simulator |
| The admin cannot bowl (409 `real_match`) | Real data is never made up |
| Commentary is our own, not the provider's text | Lines are built from the facts of the ball. An AI line carries the "AI" tag; a template line does not |
| Tests and The Hundred have a scorecard page only | The other pages are built on innings of 20 or 50 six-ball overs |
| Drawn portraits and crests | Each picture would cost a request |

## Terms of use

Not confirmed. The terms of this listing and of CricketData.org could not be found by searching. This is a third-party service, not an official Cricbuzz product. Before relying on it, read the Terms on the RapidAPI listing, above all about showing, storing and publicly displaying scores. `tests/fixtures/cricbuzz.ts` holds a few short real answers and would become public with the code.

## Not yet known

Checked with the real key on 23 December 2026: the key, `recent` (157 matches) and `upcoming` (13), all read, and one finished T20 opened through the whole app, with score, toss, squads, scorecard and its last 15 balls. Every running total added up to the final score. Not seen: a match in progress, The Hundred, and the exact wording for byes, no-balls with runs and run-outs. If a ball's wording is not recognised, it is stored with a default (no runs, or one for byes) and the server logs `wording not known`. The match total and scorecard are not affected, because they come from the service, but that ball and the totals beside earlier balls could be wrong until the wording is added to `read.ts`. Run `npm run test:provider` during a live match to check.
