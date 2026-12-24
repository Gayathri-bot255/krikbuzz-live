# Krikbuzz Live

A live cricket match centre with AI. A simulated T20 with id `demo` never stops: a ball every 2.5 seconds, sent to every connected fan over WebSocket. Beside it a fixture list keeps other matches live, upcoming and finished, each with its toss, captains and 26-player squads. Every match has AI commentary, over predictions, a leaderboard, moderated fan chat and "Ask the match".

![Desktop](docs/desktop.png)

**Live link:** https://krikbuzz-live-zeta-two.vercel.app

## Test logins

| Role | Email | Password |
|---|---|---|
| Fan | `fan@krikbuzz.example` | `fan-17fc40339d45b80e38` |
| Admin | `admin@krikbuzz.example` | `admin-218b6c6dc519c601c3` |

The admin sees a "Bowl now" row under the scoreboard of a live match. These accounts are for reviewers only, so use passwords that you use nowhere else.

## Feature status

| | Feature | Status |
|---|---|---|
| M1 | Sign up, log in, fan and admin roles checked on the server | Done, tested |
| M2 | Every ball stored with a `seq`; score, overs and run rate | Done, tested |
| M3 | WebSocket fan-out within 1 second, replay after a reconnect | Done, tested with 50 clients on the live site |
| M4 | Over predictions, locking, scoring, live leaderboard | Done, tested |
| M5 | Fan chat, rate limit, AI moderation | Done, tested, and checked on the live site with real AI |
| M6 | AI commentary for every ball, Ask the match | Done, tested, and checked on the live site with real AI. By default the AI writes only while someone is watching; other balls get a rule-based line |
| M7 | Phone layout, loading, empty and error states, keyboard and screen reader | Done |
| G1 | Two instances with Redis pub/sub | Done, used by the live site. Postgres `LISTEN/NOTIFY` takes over if Redis fails; tested with two instances and a frozen Redis |
| G2 | AI innings summary with 3 highlights | Done, tested, and checked on the live site with real AI |
| Bonus | Offline scorecard (PWA) | Done, tested |
| Bonus | Wicket notifications, voice "Ask the match" | Built, still to be tested on real devices |
| Extra | Several matches, toss, captains, full squads | Done, tested |
| Extra | Analytics, player comparison, win probability, recap, results history and table | Done, tested |
| Extra | Earlier matches: full scorecard, analytics and Ask for each one kept | Done, tested |
| Extra | Reactions, ball replay, batter v bowler matchups, dark and light themes | Done, tested |
| Extra | Hindi commentary and answers | Commentary is rule-based and tested. Answers need an AI key; tested, and checked on the live site with real AI |
| Extra | Listen to commentary | Built, still to be tested on real devices |
| Extra | Real T20s and ODIs from Cricbuzz Cricket (RapidAPI): ball by ball, analytics, players, feed, replay, chat, Ask | Tested with saved answers, and with the real key on a finished match. Not yet run against a match in progress. The free plan updates about every 15 to 20 minutes, so it is not real time. Predictions are closed on real matches |
| Extra | Real live scores from CricketData.org | Done, tested, and checked with a real key on finished matches. Still to be checked during a match in progress. The site opens on these; the simulated match has its own menu item |

## Run it

You need Node 20.10 or newer. Nothing else: without a `DATABASE_URL` it uses an embedded Postgres stored in `./data`.

```bash
npm install
cp .env.example .env     # Windows: copy .env.example .env
npm run dev              # http://localhost:5173
```

In `.env`, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` to get an admin account, and one AI key (`GEMINI_API_KEY`, `GROQ_API_KEY` or `OPENROUTER_API_KEY`). With no key the app still works, but commentary, Q&A and moderation come from the rule-based fallback, not an LLM.

To run it as in production: `npm run build`, then `npm start`, then open http://localhost:8080. Installing as an app, offline mode and wicket alerts only work in this build.

## Stack

| Part | Choice |
|---|---|
| Client | React 19 + Vite, mobile first, installable PWA |
| API | Node + Express 5, TypeScript |
| Realtime | `ws` |
| Storage | Postgres |
| Scale-out | Redis pub/sub, with Postgres `LISTEN/NOTIFY` behind it on Vercel |
| Hosting | Vercel, with Neon Postgres and Redis Cloud |
| AI | Gemini, Groq or OpenRouter through one client, tried in order |

[ARCHITECTURE.md](ARCHITECTURE.md) has the diagram, data model and trade-offs. [docs/DESIGN_NOTES.md](docs/DESIGN_NOTES.md) covers reconnects, keeping the AI honest, and 100,000 fans.

## Real matches, ball by ball

Set `RAPIDAPI_KEY` in `.env` (Cricbuzz Cricket on RapidAPI), then run `npm run test:provider` to check it. Real T20s and ODIs then open in the same pages as the simulated match. [RAPIDAPI_INTEGRATION.md](RAPIDAPI_INTEGRATION.md) explains the free plan's limits, the budgets and what differs; [API_ENDPOINT_MAPPING.md](API_ENDPOINT_MAPPING.md) lists every endpoint used or skipped.

Cricbuzz is the main source: its match opens the full pages. CricketData.org fills in: matches Cricbuzz does not list, and a newer score while Cricbuzz is behind, out of requests or down. That score is shown beside the main one with its source and age, never mixed into it.

## Real live scores from CricketData.org

1. Sign up at https://cricketdata.org and copy your API key.
2. Put it in `.env` as `CRICKET_API_KEY=...`. On a host, set it as an environment variable. Never commit it.
3. Restart. The front page lists the real matches: live, upcoming, then the latest results. The simulated match is at `#demo`.

A match from this source shows the score, status, toss, scorecard and both squads, as far as the service has them. It has no predictions, chat or commentary, because those need every ball and the service does not promise a ball-by-ball feed. The `demo` match stays simulated, as the brief requires.

The key never leaves the server. Answers are stored and shared, so more fans do not mean more calls. On the free plan (100 calls a day) most calls are kept for the hours when a match is on: about every 4 minutes for a T20 and 8 for a one-day match, and up to 30 minutes apart when nothing is being played. It slows down if the day's calls run low. A paid plan refreshes up to once a minute.

## API

| Method and path | Who | Notes |
|---|---|---|
| `GET /api/health` | anyone | `{ "status": "ok" }` |
| `POST /api/auth/signup` | anyone | `{email,password,name}` gives `{token,user}`. Always creates a fan |
| `POST /api/auth/login` | anyone | `{email,password}` gives `{token,user}` |
| `GET /api/matches` | anyone | `{ "matches": [...] }`: live, upcoming and completed, each with `status`, `startsAt`, `toss`, `teams` (with captains), `scores`, `lastSeq` and `nextOver` |
| `GET /api/matches/:id` | anyone | `{ match, squads, summaries, fans }`. `squads` holds all 26 players |
| `GET /api/matches/:id/balls?since=<seq>` | anyone | `{ "balls": [...] }`, every ball after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | anyone | Missed balls first, then live. Each is `{"type":"ball","seq":n,...}` |
| `GET /api/matches/:id/games/:game` | anyone | One earlier game of a match: `{ balls, summaries, result }`. 404 once its balls are deleted |
| `GET /api/results?team=&before=` | anyone | `{ results, standings }`: finished simulated games, 20 at a time |
| `GET /api/real`, `GET /api/real/:id` | anyone | Real matches, and one match with toss, squads and scorecard |
| `POST /api/matches/:id/predictions` | logged in | `{innings,over,bucket}`; bucket is `0-5`, `6-10` or `11+`. 409 if locked or already made |
| `GET /api/matches/:id/leaderboard` | anyone | `{ "leaderboard": [...] }` |
| `POST /api/matches/:id/chat` | logged in | `{text}`. 422 if abusive, 429 after 5 messages in 10 seconds |
| `POST /api/matches/:id/ask` | anyone | `{question, game?, language?}` gives `{answer, answerable, ...}`. `game` asks about an earlier game; `language` is `en` or `hi` |
| `POST /api/matches/:id/reactions` | anyone | `{kind}`, sent to everyone watching and not stored. 429 after 20 in 10 seconds |
| `POST /api/matches/:id/simulate` | admin | `{event?, balls?}`. Bowls extra balls now. 401 without a token, 403 for a fan, 409 if the match is not live or is a real one |
| `GET /api/admin/provider` | admin | Requests used and left for Cricbuzz. Never the key |
| `POST /api/matches/:id/load-balls` | admin | Fetches the missing balls of a real match. Uses several requests |

Real matches from Cricbuzz have ids like `c-12345` and use the same `/api/matches/:id` paths and WebSocket. Predictions on them answer 409.

Also used by the website: `GET /api/auth/me`, `GET /api/matches/:id/chat`, `GET /api/matches/:id/predictions/me`, `GET /api/push/key`, `POST` and `DELETE /api/matches/:id/push`.

Overs are numbered from 1 everywhere: the over shown as 12.1 to 12.6 is over 13. Errors look like `{ "error": "...", "code": "..." }`.

## Browser-only demo

`npm run build:demo` writes a static page to `dist-demo` where the match runs inside the browser. It is for showing the design. It has no API or WebSocket, so it cannot be submitted as the live link.

## Tests

```bash
npm test                                        # unit, AI guardrail and contract tests
npm run test:live -- https://your-app.example   # 50 clients against a running site
npm run test:contract -- https://your-app.example  # every endpoint of the brief against a running site
npm run check:env                               # every setting and connection; prints no values
npm run test:provider                           # the RapidAPI key, with at most 6 requests
```

`test:contract` reads the reviewer logins from `.env`, signs up one throwaway fan, waits for a prediction to be scored, and sends one harmless chat message.

`npm test` needs no database or AI key. Set `TEST_DATABASE_URL` to run the contract tests on a real, empty Postgres.

## Deploy

One service serves the API, the WebSocket and the website, so there is one live link.

- **Vercel (the live link):** `vercel.json` sends `/api/*` and `/ws` to one function, `api/server.ts`.
  1. `npx vercel link`
  2. `npx vercel integration add neon --billing-plan free_v3 --meta region=sin1 --meta auth=false` creates the database and sets `DATABASE_URL`.
  3. `npx vercel integration add redis --billing-plan 26480 --meta Region=sin1` creates the free Redis and sets `REDIS_URL`. Without it, Postgres carries the messages between instances.
  4. `npm run vercel:env` copies the logins and keys from `.env`, and makes a new JWT secret, which logs everyone out.
  5. `npx vercel deploy --prod`

  A function cannot run while nobody is connected. The match runs live while anyone is watching, and the next visitor's first request bowls every ball that was missed, each with the time it was due (see ARCHITECTURE.md). A socket is closed after 5 minutes; the page reconnects and replays what it missed.

The options below keep one process running all the time instead.

- **Render:** push to GitHub, choose New > Blueprint and pick the repo. `render.yaml` sets up the service and database and asks for your admin login and AI key. It uses paid plans on purpose: a free service sleeps when idle, and a free database is deleted before 31 January.
- **Anywhere with Docker:** build the `Dockerfile` and set the variables in `.env.example`.
- **Two instances with Redis (G1):** `docker compose up --build`, then open http://localhost:8080.

[DEPLOYMENT.md](DEPLOYMENT.md) has the checklist, and [TEST_REPORT.md](TEST_REPORT.md) the latest results.

After deploying, run `npm run test:live` against the live link before you submit it.

## AI usage and cost

At a ball every 2.5 seconds the demo match alone bowls about 34,500 balls a day, more than free AI plans allow. Two settings control this:

- `COMMENTARY_INTERVAL_MS`: one AI call covers every ball in this window, across all matches. At 5000 that is about 720 calls an hour while someone is watching. The live site uses 15000, about 240 an hour, to make the free plans last; the AI's wording then follows a ball by up to 15 seconds or so.
- `COMMENTARY_MODE`: `watched` calls the AI only while a fan is connected. `always` calls it for every ball, day and night.

When a quota runs out, balls get a rule-based line and no "AI" tag until the provider recovers.

## AI usage log

How AI was used to build this project. Keep adding a line for each session.

| Date | Tool | What it was used for |
|---|---|---|
| 22 Dec 2026 | Claude (Anthropic) | Wrote the first full version from the problem statement: server, simulator, website, tests and docs |
| 22 Dec 2026 | Claude (Anthropic) | Added several matches, toss, captains, squads and these submission sections |
| 22 Dec 2026 | Claude (Anthropic) | Added real scores, analytics, player comparison, win probability, recap, listening and history |
| 23 Dec 2026 | Claude (Anthropic) | Rebuilt the website to match our dark and lime design, with a page per feature, drawn crests and portraits, reactions, replay, earlier matches and Hindi |
| 23 Dec 2026 | Claude Code (Anthropic) | Tested every page and the API, then fixed suggested questions that got no answer and the Log in button, with tests |
| 23 Dec 2026 | Claude Code (Anthropic) | Adapted the server to run on Vercel with Neon Postgres: catch-up for missed balls, Postgres messaging between instances, rate limits in Postgres, tests, docs and the deployment |
| 23 Dec 2026 | Claude Code (Anthropic) | Checked the live site with real AI and CricketData.org keys, then fixed discarded AI commentary, Hindi in Latin letters and the score allowance near midnight UTC |
| 23 Dec 2026 | Claude Code (Anthropic) | Made real scores the front page, fixed innings credited to the wrong team, saved calls for when real matches are on, and added a contract check for the live site |
| 23 Dec 2026 | Claude Code (Anthropic) | Added Redis pub/sub to the Vercel deployment with Postgres as the fallback, and tested it with two instances while Redis was frozen |
| 23 Dec 2026 | Claude Code (Anthropic) | Added real matches from Cricbuzz Cricket on RapidAPI to the existing pages, with request budgets, tests on saved answers, and the audit, endpoint, integration, deployment and test documents |
| 23 Dec 2026 | Claude Code (Anthropic) | Checked settings and secrets: password changes now end sessions, older deployments cannot restore old logins, Redis is kept apart per site, passwords stay out of logs, with tests and a settings check |
| 23 Dec 2026 | Claude Code (Anthropic) | Found that viewers could miss balls for a while when one instance lost its Redis connection; messages now go through Redis and Postgres together, with a test that fails on the old code |
| 24 Dec 2026 | Claude Code (Anthropic) | Repeated 50-viewer tests used up the free database's connections and stopped a site for a few minutes; an instance now closes its extra connection when nobody is watching on it |

AI inside the product: Gemini, Groq or OpenRouter write commentary and innings summaries, moderate chat, and choose which data lookup answers a question.
