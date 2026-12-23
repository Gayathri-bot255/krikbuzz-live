# Deployment

The live site runs on Vercel with free Neon Postgres and free Redis Cloud. First-time setup is in the README under "Deploy". The Cricbuzz integration has been live since 23 December 2026.

## Replace the exposed secrets first

1. Make new keys at Gemini, Groq, OpenRouter, CricketData.org and RapidAPI, put them in `.env`, and delete the old keys at each service. A key is only safe once the old one is deleted.
2. In Redis Cloud, change the database password. Put the new address in `.env` and check that `REDIS_URL` in Vercel has it too.
3. `npm run env:rotate` writes a new JWT secret and new admin and fan passwords to `.env`.
4. `npm run check:env` must report nothing to replace. It prints no values. `npm run vercel:env` refuses to run while an exposed value is left; `npm run vercel:env -- --only RAPIDAPI_KEY` sends one setting by itself.
5. Put the new reviewer logins in the README, or give them only in the submission form. They are the only secrets meant to be shared.

On the first start after the release the two accounts take the new passwords, and their sessions end. `vercel:env` also makes a new JWT secret for the live site, which logs everyone out.

After the release, delete the older deployments in Vercel. They still hold the old settings, and code from before this version would put the old passwords back if one were opened. They are behind Vercel's login, so only your team could do that.

## Release it

1. Run `npm run test:provider`.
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

To return to the older version (which also brings back its old logins and keys), promote the previous deployment in Vercel and straight after run `UPDATE matches SET status = 'completed' WHERE source = 'cricbuzz'` in the Neon SQL editor. The older version does not know about real matches and would try to simulate one left `live`.

## Until 31 January

- Submit before 27 December, 11:59 PM IST.
- Requests used are counted over any 31 days, so heavy use early leaves less for January.
- When requests run out, real matches show their last score and the simulated match carries on.
