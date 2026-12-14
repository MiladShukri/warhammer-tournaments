/**
 * The database used for development and tests: Postgres running inside this
 * process, so `npm run dev` and `npm test` need no database server.
 *
 * Kept apart from `db.ts` so the Vercel bundle, which only ever talks to
 * Supabase, never pulls this sizeable package in.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { Config } from './config.ts';
import { migrate, openPostgres, type Db, type Queryable } from './db.ts';

/** Postgres when a URL is configured, otherwise the embedded database on disk. */
export function openDb(config: Pick<Config, 'databaseUrl' | 'databaseCaCert' | 'localDataDir'>): Promise<Db> {
  return config.databaseUrl
    ? openPostgres(config.databaseUrl, config.databaseCaCert)
    : openEmbedded(config.localDataDir || undefined);
}

/**
 * Postgres running inside this process (PGlite), with the schema brought up
 * to date. Pass no folder for a throwaway in-memory database.
 */
export async function openEmbedded(dataDir?: string): Promise<Db> {
  const release = dataDir ? lockDataDir(dataDir) : () => {};
  let lite: PGlite;
  try {
    lite = await PGlite.create(dataDir);
  } catch (error) {
    release();
    throw error;
  }

  const wrap = (runner: Pick<typeof lite, 'query' | 'exec'>): Queryable => ({
    query: async <T>(sql: string, params: unknown[] = []) => (await runner.query(sql, params)).rows as T[],
    exec: async (sql) => {
      await runner.exec(sql);
    },
  });

  const db: Db = {
    ...wrap(lite),
    transaction: (fn) => lite.transaction((tx) => fn(wrap(tx))) as Promise<never>,
    async close() {
      await lite.close();
      release();
    },
  };
  try {
    await migrate(db);
  } catch (error) {
    await db.close().catch(() => {});
    throw error;
  }
  return db;
}

/**
 * The embedded database can only be open in one process. Opening it twice
 * (say, the seed script while the dev server runs) would corrupt it, so a
 * lock file records who has it.
 */
function lockDataDir(dataDir: string): () => void {
  const lockFile = `${resolve(dataDir)}.lock`;
  mkdirSync(dirname(lockFile), { recursive: true });
  if (existsSync(lockFile)) {
    const pid = Number(readFileSync(lockFile, 'utf8'));
    if (pid !== process.pid && isRunning(pid)) {
      throw new Error(
        `The local database is in use by another process (pid ${pid}). Stop the running server first, then try again.`,
      );
    }
  }
  writeFileSync(lockFile, String(process.pid));
  const release = () => rmSync(lockFile, { force: true });
  process.once('exit', release);
  return release;
}

function isRunning(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
