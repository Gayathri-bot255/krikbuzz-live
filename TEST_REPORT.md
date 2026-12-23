# Test report, 23 December 2026

Run on one Windows computer against the code on branch `cricbuzz-rapidapi`. "Stand-in" means a small local server that answers like the score service, in the shape of saved real answers. Tests never call RapidAPI.

| Check | Result |
|---|---|
| Type check, production build | Passed |
| Automated tests | 200 of 200 passed. In one earlier run a chat timing test failed while the computer was busy; it passed 3 of 3 alone and in every full run since |
| Real key, finished T20 (Sri Lanka v India) | Opened through the app with 5 requests: score, toss, squads, scorecard, last 15 balls. Totals add up to the final 169/5 |
| Faults that real data showed, now fixed | Requests 1.1 s apart were refused; no balls were found when the newest page was all interviews; the provider's text of a wicket got into our line |
| Postgres 17 in Docker | Contract tests 20 of 20. Upgrading a database without the new columns worked: old password refused, new one accepted |
| Real Redis Cloud, two instances | 50 of 50 messages arrived, slowest 98 ms |
| `npm audit`, packages used in production | 0 known problems |
| Settings check | Redis, Gemini, Groq, OpenRouter and CricketData.org answered, with the keys that are about to be replaced |
| Live site, 50 clients | 0 balls missed, at most 53 ms apart |
| Live site, contract of the brief | 25 of 25 passed |
| Live site, real cricket | 157 results and 13 upcoming matches listed; one finished T20 opened; prediction and simulation refused with 409 |
| Contract of the brief, local server | 25 of 25 passed. The first run gave 24: the check could not cope with a server that had just started. The check was corrected, not the scoring |
| 50 clients on `demo`, local | 8 balls to each, 0 missing, at most 6.2 ms apart |
| 50 clients on a stand-in real match | 16 balls to each, in order, no gaps or repeats, at most 260 ms apart, while the other checks ran |
| Every page at 360 px | 150 page views over `demo`, live T20 and ODI, upcoming and finished matches: no blank page, script error, sideways scroll or "undefined" |
| "Load every ball" as admin, in the browser | Worked |

In one earlier browser run a page frame was blank when it was read. The check had been reloading frames quickly; the 150 views above, with script errors recorded, did not show it again.

## What the Cricbuzz tests cover

Budgets by day and by 31 days, also with many requests at once; 204, 403, 429, 5xx and spacing; the key never in an address, error or answer; 60 fans sharing one set of requests; made-up ids costing nothing; order and running totals; delivery to sockets within a second; replay after reconnecting; corrected, withdrawn and late balls; no simulation or prediction on a real match; chat; Ask; finishing; Test matches; joining the two sources.

## Not verified

- **A real match while it is being played**, and so the real delay and the real number of requests per match. The figures in RAPIDAPI_INTEGRATION.md are calculated.
- The Hundred's answers, and some wording: byes, no-balls with runs, run-outs.
- AI commentary on a real match with a real AI provider. It was tested with stand-in replies; on the live demo match AI wrote 10 of 10 lines.
- Wicket alerts, voice questions and read aloud on real phones.
