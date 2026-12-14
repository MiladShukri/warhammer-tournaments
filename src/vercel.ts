/**
 * Entry point on Vercel. `npm run build` bundles this file into `index.mjs`,
 * which Vercel picks up as the Hono app and runs as a serverless function.
 * Static files come straight from the `public` folder via Vercel's CDN.
 */
import { Hono } from 'hono';
import { loadConfig } from './config.ts';
import { lazyDb, openPostgres } from './db.ts';
import { createApp } from './site.ts';

function build(): Hono {
  try {
    const config = loadConfig();
    // The database is opened on the first request, not while the function loads.
    const db = lazyDb(() => openPostgres(config.databaseUrl, config.databaseCaCert));
    return createApp(db, config) as unknown as Hono;
  } catch (error) {
    // Usually a missing environment variable. Say so plainly instead of crashing.
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    const app = new Hono();
    app.all('*', (c) => c.text(`This site is not set up yet. ${message}`, 500));
    return app;
  }
}

export default build();
