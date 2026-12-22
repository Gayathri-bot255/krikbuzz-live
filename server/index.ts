import { createApp } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';

const db = await openDb();
const app = await createApp(db);
app.server.listen(config.port, () => {
  console.log(`Krikbuzz Live on http://localhost:${config.port}`);
  console.log(`[db] ${config.databaseUrl ? 'Postgres' : `embedded Postgres in ${config.dataDir}/pg`}  [redis] ${config.redisUrl ? 'on' : 'off (single instance)'}`);
  if (!config.admin.email) console.log('[admin] set ADMIN_EMAIL and ADMIN_PASSWORD to create the admin account');
});

let closing = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    setTimeout(() => process.exit(0), 5000).unref();
    await app.close();
    await db.close();
    process.exit(0);
  });
}
