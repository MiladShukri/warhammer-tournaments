/** Runs the site as a normal Node server: `npm run dev` or `npm start`. */
import { serve } from '@hono/node-server';
import { loadConfig } from './config.ts';
import { openDb } from './local-db.ts';
import { localExtras } from './local.ts';
import { createApp } from './site.ts';

const config = loadConfig();
const db = await openDb(config);
const app = createApp(db, config, localExtras());

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  const database = config.databaseUrl ? 'Postgres' : `local database in ${config.localDataDir}`;
  console.log(`${config.siteName} is running at http://localhost:${info.port} (${database})`);
});

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    server.close(async () => {
      await db.close().catch(() => {});
      process.exit(0);
    });
  });
}
