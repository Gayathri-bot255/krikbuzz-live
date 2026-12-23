# Cricbuzz Cricket API: which endpoint feeds what

Base address `https://cricbuzz-cricket.p.rapidapi.com`. Every request is a `GET` with four headers: `x-rapidapi-key`, `x-rapidapi-host`, `CB-Loc: IN` and `CB-TZ: +0530`. The last two were asked for in the project brief; the provider's own documentation does not mention them.

Field names below were read from real answers unless marked *not seen*.

## Used

| Feature | Endpoint | Parameters | Fields read | Refreshed | Kept for | Requests | Class |
|---|---|---|---|---|---|---|---|
| Live matches | `/matches/v1/live` | none | `typeMatches[].seriesMatches[].seriesAdWrapper.matches[]`: `matchInfo`, `matchScore` | When someone opens the scores: every 6 h if a match is on, else daily | until replaced | 1 | ESSENTIAL |
| Upcoming matches | `/matches/v1/upcoming` | none | same, *not seen*, assumed to match `live` | daily, on a visit | until replaced | 1 | ESSENTIAL |
| Results, History | `/matches/v1/recent` | none | same, *not seen*, assumed to match `live` | daily, on a visit | until replaced | 1 | ESSENTIAL |
| Score, feed, analytics, replay, chat facts, Ask | `/mcenter/v1/{id}/comm` | none | `comwrapper[].commentary`, `miniscore`, `matchheaders` | 5 to 30 min while watched | balls: for good | 1 a check | ESSENTIAL |
| Balls missed between checks | `/mcenter/v1/{id}/comm` | `iid` innings, `tms` time in ms | same, without `miniscore` | only to close a gap, up to 3 pages | for good | 0 to 3 a check | REQUIRED WHEN NEEDED |
| Scorecard, fall of wickets, top scorers | `/mcenter/v1/{id}/scard` | none | `scorecard[]`: `batsman`, `bowler`, `extras`, `fow`, `partnership` | on opening, then rarely; the live score keeps it current in between | in Postgres | 1 | ESSENTIAL |
| Squads, captains, keepers, roles | `/mcenter/v1/{id}/teams` | none | `team1/team2.players[].player[]` | once, and again if elevens were not out | 3 days | 1 | ESSENTIAL |
| Scorecard of The Hundred | `/mcenter/v1/{id}/hscard` | none | *not seen*, read like `scard` | on opening | in Postgres | 1 | REQUIRED WHEN NEEDED |

All of these are finished and tested against saved answers. `live`, `comm`, `scard` and `teams` were also read once for real.

## Not used, because the app already works it out

| Endpoint | Class | Instead |
|---|---|---|
| `/mcenter/v1/{id}` | OPTIONAL | Teams, venue and toss come with the list and `comm` |
| `/miniscorecard`, `/livescore`, `/leanback` | UNNECESSARY | `comm` carries the live score and the balls in one request |
| `/overs`, `/overs/details` | UNNECESSARY | Overs are added up from stored balls |
| `/oversGraph`, `/ballsGraph`, `/partnershipGraph` | UNNECESSARY | Drawn from stored balls and the scorecard |
| `/hlights` | UNNECESSARY | Wickets, fours and sixes are filters on stored balls |
| `/fcomm` | UNNECESSARY | `comm` with `tms` reaches every ball |
| `/team/{teamId}` | UNNECESSARY | `teams` has both sides |
| `/hcomm`, `/hminiscorecard` and the like | OPTIONAL | The Hundred gets a scorecard page. Its five-ball sets do not fit pages built on six-ball overs |

## Not used, because the site has no place for it

| Endpoints | Class | Note |
|---|---|---|
| `/img/v1/i1/c{id}/i.jpg` (player and team pictures) | OPTIONAL | **Each picture is a request.** One match has about 30 to 50, a quarter of the free month. The drawn portraits and crests stay |
| `/stats/v1/player/...` | OPTIONAL | Career numbers; several requests per player |
| `/stats/v1/rankings/...`, `/series/v1/...`, points tables | OPTIONAL | Worth adding on a paid plan |
| `/schedule/v1/...` | OPTIONAL | `upcoming` covers the page |
| `/teams/v1/...`, `/venues/v1/...`, `/news/v1/...`, fantasy, auction, `/quickAccess` | UNNECESSARY | |
