# Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React match centre] --- SW[Service worker<br/>offline shell, wicket alerts]
  end
  subgraph App["App instance (1 or more)"]
    API[REST API] --> Store
    Sim[Ball simulator] --> Store
    Sim -->|after commit| Bus
    Hub[WebSocket hub] -->|replay by seq| Store
    Bus --> Hub
    Bus --> Com[Commentary worker]
    Feed[Real match feed<br/>check, convert, store] --> Store
    Feed -->|after commit| Bus
    Hub -.->|which matches are watched| Feed
  end
  UI -->|HTTP| API
  Hub -->|balls, chat, leaderboard| UI
  Store --> PG[(Postgres)]
  Bus <-->|LISTEN/NOTIFY, fallback on Vercel| PG
  Bus <-->|pub/sub| Redis[(Redis)]
  Feed -->|counted requests| Rapid[Cricbuzz on RapidAPI]
  API --> CD[CricketData.org]
  Com --> LLM[Gemini / Groq / OpenRouter]
  API -->|route question, moderate| LLM
```

## Data model

```mermaid
erDiagram
  teams ||--o{ players : has
  teams ||--o{ matches : "home, away, toss winner"
  matches ||--o{ match_squads : names
  players ||--o{ match_squads : "picked in"
  matches ||--o{ balls : has
  matches ||--o{ predictions : has
  matches ||--o{ chat_messages : has
  matches ||--o{ innings_summaries : has
  matches ||--o{ wicket_alerts : has
  users ||--o{ predictions : makes
  users ||--o{ chat_messages : writes
  users ||--o{ wicket_alerts : wants
```

| Table | Key | Notes |
|---|---|---|
| `users` | `id`, unique `email` | scrypt password hash, `role` is `fan` or `admin`. `token_version` goes up when a password changes, which ends that account's sessions |
| `teams`, `players` | `short`; `(team, squad_no)` | 8 teams of 13 |
| `matches` | `id` | `status`, `starts_at`, `toss_winner`, `toss_decision`, `last_seq`, simulator state and lease. `source` is `sim` or `cricbuzz`; for a real match `state` holds its score, scorecard and next check |
| `match_squads` | `(match_id, team, squad_no)` | All 26 players of a match: `playing`, `captain`, `keeper` |
| `balls` | `(match_id, seq)` | One row per delivery, with the running score after it. `source_id` (unique per match) is the service's identity for a real ball |
| `predictions` | `(match_id, game, innings, over_no, user_id)` | The key is what makes a second prediction impossible |
| `chat_messages`, `innings_summaries`, `wicket_alerts` | | Per match |
| `game_results` | `(match_id, game)` | One row per finished game, kept after its balls are deleted |
| `external_cache` | `key` | Last answers from the real-score service, shared by all instances |
| `settings` | `key` | Includes the request count for Cricbuzz, changed only under a row lock |

## Several matches

`demo` is always live and loops for ever. Beside it runs a fixture list: a new match starts every 20 minutes and lasts about 21, so at least one other match is live, four are upcoming and the last four results stay listed.

A match goes `upcoming`, then `live`, then `completed`. The toss is held 30 minutes before the start. It decides who bats first, and the playing elevens become visible with it. Until then the API gives the toss time (`tossAt`), and `playing` is `null` for every player. `keepFixtures` in `server/store.ts` does all of this under one row lock, so any number of instances can call it and each step happens once.

Everything a fan sees is kept per match: `seq`, sockets, chat, predictions, leaderboard and alerts.

## Real scores

There are two sources, joined into one list by `combine`: each match appears once, with the newer score.

**Cricbuzz Cricket** (`server/cricbuzz/`) gives every ball, so its T20s and ODIs are ordinary rows in `matches` and `balls`, with ids that start `c-`. They use the same hub, `seq`, replay, chat, analytics and Ask as a simulated match. The simulator skips them because of `source`. [RAPIDAPI_INTEGRATION.md](RAPIDAPI_INTEGRATION.md) covers budgets, corrections and gaps.

**CricketData.org** (`server/real.ts`) gives totals and scorecards only. Its matches are kept apart from simulated ones, under `/api/real` and with ids that start `r-`, because without every ball there is no `seq`, so no replay, prediction lock or grounded commentary.

Its free plan allows 100 calls a day, so nothing is fetched unless someone is looking, one instance refreshes for all, and the wait between refreshes is worked out from the calls left and the time the matches in progress still need (`refreshEvery`). With nothing on, calls are saved for later. If the service fails, fans see the last scores with their age.

## Win probability

`shared/win-model.json` holds the average and spread of runs still to come for every number of overs left and wickets down. It was measured by playing this simulator, so it is shown for simulated matches only. A test checks it: across 600 games, sides given about 30% win about 30% of the time.

## Code map

| Path | Holds |
|---|---|
| `shared/cricket.ts` | Scorecard, overs, run rate, buckets, points. Used by server and browser, so they cannot disagree |
| `server/engine.ts` | The simulator's rules of cricket. A pure function, no clock or database |
| `server/teams.ts` | The 8 teams, their squads and the order of fixtures |
| `server/simulator.ts` | One loop per live match, the fixture list, and the admin's extra balls |
| `server/store.ts` | All SQL, including the bowl and predict transactions |
| `server/hub.ts` | WebSocket fan-out and replay |
| `server/cricbuzz/client.ts` | The only code that calls RapidAPI: budgets, spacing, retries, rests |
| `server/cricbuzz/read.ts` | Turns the service's answers into this app's types. Pure functions |
| `server/cricbuzz/feed.ts` | When to check a match, storing its balls, corrections, gaps |
| `server/real.ts` | CricketData.org scores: calls, daily allowance, stored answers |
| `shared/analytics.ts` | Charts data, projection, win probability, recap |
| `server/bus.ts` | Local delivery, plus Redis pub/sub between instances, with Postgres `LISTEN/NOTIFY` as the fallback on Vercel |
| `api/server.ts`, `server/serverless.ts` | The same server as one Vercel Function |
| `server/ai/` | LLM client, commentary, Q&A, moderation, summaries, and `guard.ts` which checks them |
| `shared/hindi.ts` | Rule-based Hindi line for a ball |
| `web/src/pages.tsx`, `router.ts` | One page per feature, addressed by the part of the link after `#` |
| `web/src/art/` | Team crests, player portraits and the stadium, all drawn for this project |
| `web/src/useMatch.ts` | The client's connection, reconnect and offline logic |

## How one ball travels

1. `Store.bowl` opens a transaction and locks the match row.
2. It takes `last_seq + 1`, inserts the ball, saves the new state and, if the over ended, scores its predictions. All of it commits, or none of it does.
3. Only then is the ball published. The hub turns it into JSON once and writes it to every socket.
4. Commentary, leaderboard, push alerts and summaries run after that. A slow LLM can delay a line of commentary but never a score.

## Assumptions

Where the brief left room, this is how it was read.

- **`over` counts from 1.** The over shown as 12.1 to 12.6 is over 13.
- **"The next one" (3 points)** means a bucket beside the right one. `0-5` and `11+` are both beside `6-10`, but not beside each other.
- **Runs in an over** include extras, as on a scoreboard.
- **Within 1 second** is measured from when a ball is sent to when each client has it.
- **The chat limit counts blocked messages too,** so abuse cannot be retried without end.
- **Commentary for every ball** means every ball gets a line. AI writes it while someone is watching; a line that fails the checks, or a ball nobody was watching, gets one built from the data.
- **Real matches** are an addition. They are listed at `/api/real`, not `/api/matches`, so the brief's list stays as it was. One with ball-by-ball data can be opened at `/api/matches/:id`.

## Decisions and trade-offs

**Redis and Postgres together.** On Vercel every instance listens to both. A message goes through both, and an instance drops the second copy by its id. Fan counts, sent every 5 seconds, use Postgres only when Redis is down. Sending through Redis alone was not enough: an instance that had lost only its own Redis connection heard nothing, and the sender could not know. If Redis fails or takes over 400 ms, it is left alone for 10 seconds and Postgres carries on. With two instances and a frozen Redis, balls crossed in 415 ms at worst, inside the one second allowed, and none were lost. The cost is a second connection per instance, closed as soon as nobody is watching there, because the free database allows 112. Redis holds no data that matters, so its free plan having no backups is fine.

**Real matches are checked only while watched, on a budget.** The free plan has 200 requests a month, so a check a minute is impossible. The wait between checks comes from the requests left and the time the match still needs, and the page shows how old the score is. The cost is a score up to 15 to 20 minutes late, and a match nobody opened has gaps in its balls until an admin loads them.

**No predictions on real matches.** The lock has to come before the over's first ball. With a score that is minutes old the server cannot know that, so it refuses rather than let a fan predict an over already bowled.

**`seq` never resets.** The demo match loops, but `seq` keeps climbing and each ball carries a `game` number. A fan who was away while one game ended and the next began still replays correctly.

**Old games are deleted.** The match never ends, so storage would grow for ever and `since=0` would return an ever larger reply. The last 6 finished games (over an hour of play) are kept. The WebSocket's `hello` message reports `oldestSeq`. Change it with `DEMO_RETAIN_GAMES`. Finished fixtures are kept for three days.

**Predictions lock by row lock, not by clock.** Bowling and predicting both lock the match row. A prediction is either stored before the over's first ball or refused after it. "One per fan per over" is the table's primary key, so ten requests at once still store one.

**Any over not yet started can be predicted through the API.** The website offers only the next one.

**One bowler, many instances.** Every instance runs the simulator loop, but only the holder of a short lease on the match row may bowl. If it dies, the lease ends just after its next ball was due and another instance continues from the stored state.

**On Vercel, missed balls are bowled on arrival.** A function is stopped when nobody is connected, so no loop can run all day. The lease on the match row also says when the last ball was bowled. The first request after a quiet spell calls `Store.catchUp`, which works out how many balls were due, plays them through the same engine in one transaction, stamps each with its due time, scores any predictions in between, and saves results. Two instances waking together cannot both do it, because the row is locked. The cost: balls nobody saw did not exist until someone looked, AI commentary is not written for them, wicket alerts are not sent while nobody is connected, and after more than about an hour only the last 1,500 balls are played.

**Earlier games are read, not replayed.** `GET /api/matches/:id/games/:game` returns a finished game's stored balls, and the same scorecard and analytics code draws them. It works for the games kept by `DEMO_RETAIN_GAMES`; older ones keep only their result.

**Reactions are not stored.** They go through the bus to every fan and are gone, so a burst of them never touches Postgres.

**Logins follow the settings.** On the first start of a release the admin and fan accounts take the passwords in the environment, and an account no longer named there is locked. `CREDENTIALS_SET_AT` records when the logins were set, so an older deployment that wakes up cannot put old ones back.

**One Redis can serve more than one copy.** Channel names include a hash of the database's address. The live site and a computer running the app can use the same Redis without sending each other balls.

**Roles come from the database on every request.** Sign-up ignores any `role` it is sent. The admin exists only through the server's environment.
