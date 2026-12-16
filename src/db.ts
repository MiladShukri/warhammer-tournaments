import pg from 'pg';

/** Anything that can run SQL: the database itself or an open transaction. */
export interface Queryable {
  /** Runs one statement with `$1`-style parameters and returns its rows. */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs one or more statements that take no parameters. */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  /** Runs `fn` in a transaction: committed if it returns, rolled back if it throws. */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/**
 * Every table lives in its own schema rather than `public`. Supabase serves
 * the `public` schema over its auto-generated web API, and these tables hold
 * players' email addresses, so they are kept out of it.
 */
export const SCHEMA = 'tournament';

/**
 * Schema changes, applied in order. Append new entries; never edit one that
 * has shipped, because the database records how many have run.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE ${SCHEMA}.events (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug text NOT NULL UNIQUE,
    name text NOT NULL,
    game_system text NOT NULL,
    points_limit integer,
    start_date text NOT NULL,
    end_date text,
    location text NOT NULL DEFAULT '',
    description text NOT NULL DEFAULT '',
    rounds_planned integer NOT NULL DEFAULT 3,
    capacity integer,
    bye_vp integer NOT NULL DEFAULT 0,
    pairing_mode text NOT NULL DEFAULT 'swiss' CHECK (pairing_mode IN ('swiss', 'random')),
    published boolean NOT NULL DEFAULT false,
    registration_open boolean NOT NULL DEFAULT false,
    lists_public boolean NOT NULL DEFAULT false,
    finished boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE ${SCHEMA}.players (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id integer NOT NULL REFERENCES ${SCHEMA}.events(id) ON DELETE CASCADE,
    name text NOT NULL,
    email text NOT NULL DEFAULT '',
    faction text NOT NULL DEFAULT '',
    club text NOT NULL DEFAULT '',
    army_list text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'registered'
      CHECK (status IN ('registered', 'waitlist', 'dropped')),
    checked_in boolean NOT NULL DEFAULT false,
    paid boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX players_event_name ON ${SCHEMA}.players (event_id, lower(name));

  CREATE TABLE ${SCHEMA}.rounds (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id integer NOT NULL REFERENCES ${SCHEMA}.events(id) ON DELETE CASCADE,
    number integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (event_id, number)
  );

  CREATE TABLE ${SCHEMA}.matches (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    round_id integer NOT NULL REFERENCES ${SCHEMA}.rounds(id) ON DELETE CASCADE,
    table_number integer,
    player1_id integer NOT NULL REFERENCES ${SCHEMA}.players(id),
    player2_id integer REFERENCES ${SCHEMA}.players(id),
    p1_vp integer,
    p2_vp integer
  );
  CREATE INDEX matches_round ON ${SCHEMA}.matches (round_id);
  CREATE INDEX matches_player1 ON ${SCHEMA}.matches (player1_id);
  CREATE INDEX matches_player2 ON ${SCHEMA}.matches (player2_id);

  -- Belt and braces: with row level security on and no policies, nothing but
  -- this app's own database login can read these tables.
  ALTER TABLE ${SCHEMA}.events ENABLE ROW LEVEL SECURITY;
  ALTER TABLE ${SCHEMA}.players ENABLE ROW LEVEL SECURITY;
  ALTER TABLE ${SCHEMA}.rounds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE ${SCHEMA}.matches ENABLE ROW LEVEL SECURITY;
  `,
  `
  -- Each player's private edit link. Only a hash is stored, so reading the
  -- database does not reveal anyone's link.
  ALTER TABLE ${SCHEMA}.players ADD COLUMN edit_token_hash text;
  CREATE UNIQUE INDEX players_edit_token ON ${SCHEMA}.players (edit_token_hash)
    WHERE edit_token_hash IS NOT NULL;
  `,
  `
  -- A live draw reveals a round one match at a time. This counts how many
  -- matches have been revealed so far; NULL means the whole round is public.
  ALTER TABLE ${SCHEMA}.rounds ADD COLUMN draw_revealed integer;
  `,
  `
  -- Unused. Kept so the step numbers match databases set up by earlier versions.
  SELECT 1;
  `,
  `
  -- Removes any table an earlier version of the site left in this schema.
  -- From here on the schema holds exactly the tables created above.
  DO $$
  DECLARE leftover text;
  BEGIN
    FOR leftover IN
      SELECT tablename FROM pg_tables
      WHERE schemaname = '${SCHEMA}'
        AND tablename NOT IN ('events', 'players', 'rounds', 'matches', 'schema_version')
    LOOP
      EXECUTE format('DROP TABLE ${SCHEMA}.%I', leftover);
    END LOOP;
  END $$;
  `,
];

/** Brings the schema up to date. Safe to run from several processes at once. */
export async function migrate(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    // One migrator at a time; the lock is released when the transaction ends.
    await tx.query('SELECT pg_advisory_xact_lock(7423001)');
    await tx.exec(`
      CREATE SCHEMA IF NOT EXISTS ${SCHEMA};
      CREATE TABLE IF NOT EXISTS ${SCHEMA}.schema_version (version integer NOT NULL);
      ALTER TABLE ${SCHEMA}.schema_version ENABLE ROW LEVEL SECURITY;
    `);
    const rows = await tx.query<{ version: number }>(`SELECT version FROM ${SCHEMA}.schema_version`);
    const current = rows[0]?.version ?? 0;
    if (rows.length === 0) await tx.query(`INSERT INTO ${SCHEMA}.schema_version (version) VALUES (0)`);
    for (let version = current; version < MIGRATIONS.length; version++) {
      await tx.exec(MIGRATIONS[version]);
    }
    if (current < MIGRATIONS.length) {
      await tx.query(`UPDATE ${SCHEMA}.schema_version SET version = $1`, [MIGRATIONS.length]);
    }
  });
}

/**
 * A database that is only opened the first time it is used. Lets a serverless
 * function finish loading before any connection is made.
 */
export function lazyDb(open: () => Promise<Db>): Db {
  let opened: Promise<Db> | undefined;
  const get = () => {
    opened ??= open().catch((error) => {
      opened = undefined; // Try again on the next request instead of failing forever.
      throw error;
    });
    return opened;
  };
  return {
    query: async (sql, params) => (await get()).query(sql, params),
    exec: async (sql) => (await get()).exec(sql),
    transaction: async (fn) => (await get()).transaction(fn),
    close: async () => {
      if (opened) await (await opened).close();
    },
  };
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505';
}

// --------------------------------------------------------------- Postgres

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Works out how to connect. The SSL settings are taken out of the URL and
 * passed separately, because the driver lets URL settings override ours and
 * its reading of `sslmode=require` rejects Supabase's certificate.
 *
 * Remote connections are always encrypted. The server's identity is checked
 * only when a CA certificate is supplied; without one this matches what
 * `sslmode=require` means to Postgres' own tools.
 */
export function postgresOptions(databaseUrl: string, caCert: string): pg.PoolConfig {
  const url = new URL(databaseUrl);
  const sslMode = url.searchParams.get('sslmode');
  for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'sslnegotiation', 'uselibpqcompat']) {
    url.searchParams.delete(key);
  }
  let ssl: pg.PoolConfig['ssl'];
  if (caCert) ssl = { ca: caCert, rejectUnauthorized: true };
  else if (sslMode === 'disable' || (LOCAL_HOSTS.has(url.hostname) && !sslMode)) ssl = false;
  else ssl = { rejectUnauthorized: false };

  return {
    connectionString: url.toString(),
    ssl,
    // Small on purpose: serverless instances each hold their own pool, and
    // Supabase's pooler shares a limited number of real connections.
    max: 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  };
}

/** Connects to Postgres (Supabase in production) and brings the schema up to date. */
export async function openPostgres(databaseUrl: string, caCert: string): Promise<Db> {
  const pool = new pg.Pool(postgresOptions(databaseUrl, caCert));
  // An idle connection dropping must not crash the process.
  pool.on('error', (error) => console.error('Database connection error:', error.message));

  const wrap = (runner: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> }): Queryable => ({
    query: async <T>(sql: string, params: unknown[] = []) => (await runner.query(sql, params)).rows as T[],
    exec: async (sql) => {
      await runner.query(sql);
    },
  });

  const db: Db = {
    ...wrap(pool),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(wrap(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
  try {
    await migrate(db);
  } catch (error) {
    await pool.end().catch(() => {});
    throw error;
  }
  return db;
}
