/** The whole server as one Vercel Function. vercel.json sends /api/* and /ws here; the website is served from the CDN. */
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';

const app = await createApp(await openDb());
export default app.server;
