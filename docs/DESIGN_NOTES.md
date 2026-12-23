# Design notes

The three questions this design had to answer, and where the answers are in the code.

## How does a reconnecting fan get the balls they missed?

Every ball has a `seq` that goes up by one. The browser remembers the last one it received and reconnects with `/ws?matchId=demo&since=<that seq>`.

The server adds the socket to the room but marks it `replaying`, so live balls are held back. It sends everything after that `seq` from Postgres, page by page, until it has caught up with the newest ball it knows of, then marks the socket live. A ball bowled during the replay is picked up by the next read. After that a ball is sent only if its `seq` is exactly one more than the last one sent. Lower means a duplicate and is skipped. Higher means a gap, which triggers a replay.

The browser also notices dead connections: 12 seconds of silence means reconnect, because a ball is due every 2.5.

**Code:** `catchUp` and `fanOut` in `server/hub.ts`; the test "replays missed balls in order" in `tests/contract.test.ts`. **Try it:** set the browser to Offline in dev tools for 10 seconds, then back. The site says how many balls it caught up on.

## How do you stop the AI from inventing stats?

**Ask the match:** the LLM never writes the answer. It only picks lookups from a fixed list, such as `top_scorer` or `chase`. Our code runs them on stored balls and writes the sentence. An unknown lookup, or a player who is not in the match, is refused.

**Commentary and summaries:** the LLM does write these, so they are checked. It is shown only that ball's data. `guard.ts` rejects the line if it contains any number not in the data (as digits or words), names a player who is not involved, or describes the wrong event. A rejected line is replaced by one built from the data.

**Hindi:** commentary in Hindi is built by rules from the ball, with no LLM. Answers are translated by the LLM, and the translation is dropped for the English one if any number or player name changed.

**The limit:** the guard checks numbers, names and event types. It cannot catch every false adjective, such as "a slower ball" when no speed was given.

**Code:** `server/ai/guard.ts`, `server/ai/ask.ts`, and `tests/ai.test.ts`, where a fake LLM lies on purpose.

## What breaks first at 100,000 fans?

1. **Chat fan-out, first.** Each message goes to everyone. At 50 messages a second that is 5 million sends a second. Balls are only 100,000 sends every 2.5 seconds. Fix: split chat into rooms of about a thousand and batch messages every 250 ms.
2. **Then a reconnect storm.** If an instance dies, its fans all return and each replay reads Postgres. Reconnects are already spread out with random delays. Fix: keep the last few hundred balls in memory as ready-made JSON, so Postgres is read only for long absences.
3. **Then sockets per process.** Node fan-out runs on one core. Fix: more instances, which already works through Redis pub/sub, with Postgres `LISTEN/NOTIFY` as the fallback on Vercel. How many fans one instance holds has to be measured; this was tested with 50.
4. **Then the leaderboard query,** which adds up every prediction. It is sent at most once a second, but each run gets slower. Fix: a Redis sorted set updated when an over is scored.

What does not break is bowling: one short transaction per live match every few seconds, whatever the crowd.
