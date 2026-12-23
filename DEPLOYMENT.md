# Deployment

The live site runs on Vercel with free Neon Postgres and free Redis Cloud. First-time setup is in the README under "Deploy". **The Cricbuzz integration is not deployed yet.**

## Release it

1. Set `RAPIDAPI_KEY` in `.env`, then run `npm run test:provider`.
2. `npm test` and `npm run build`
3. `npm run vercel:env` copies the settings to Vercel without printing them.
4. `npx vercel deploy --prod`
5. `npm run test:contract -- <link>` and `npm run test:live -- <link>`
6. Open a real match, log in as admin and check the request count.

The database gains two columns and an index by itself at start. Existing data stays.

## Does Vercel fit?

| Need | How it is met |
|---|---|
| WebSockets | Supported by the function, closed after 5 minutes; the page reconnects and replays |
| No worker that runs all day | Real matches are checked while someone watches, or on the next visit. That also saves requests |
| Several instances | Budget, checks and `seq` are guarded by row locks in Postgres |

A real match nobody has open is not followed. A server that is always on (Render or Docker, in the README) would not change this, since checks depend on someone watching.

**Budgets are kept per database.** Your computer and the live site do not see each other's count, so do not follow matches on both with the same key. The provider's own limit still stops both at 200.

## Go back

To switch off only this source, remove `RAPIDAPI_KEY` and deploy again. This is the safe way back.

To return to the older version, promote the previous deployment in Vercel and straight after run `UPDATE matches SET status = 'completed' WHERE source = 'cricbuzz'` in the Neon SQL editor. The older version does not know about real matches and would try to simulate one left `live`.

## Until 31 January

- Submit before 27 December, 11:59 PM IST.
- Requests used are counted over any 31 days, so heavy use early leaves less for January.
- When requests run out, real matches show their last score and the simulated match carries on.
