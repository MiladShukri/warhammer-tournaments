import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

/**
 * Schema changes, applied in order. Append new entries; never edit one that
 * has shipped, because `PRAGMA user_version` records how many have run.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    game_system TEXT NOT NULL,
    points_limit INTEGER,
    start_date TEXT NOT NULL,
    end_date TEXT,
    location TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    rounds_planned INTEGER NOT NULL DEFAULT 3,
    capacity INTEGER,
    bye_vp INTEGER NOT NULL DEFAULT 0,
    published INTEGER NOT NULL DEFAULT 0,
    registration_open INTEGER NOT NULL DEFAULT 0,
    lists_public INTEGER NOT NULL DEFAULT 0,
    finished INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE players (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    faction TEXT NOT NULL DEFAULT '',
    club TEXT NOT NULL DEFAULT '',
    army_list TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'registered'
      CHECK (status IN ('registered', 'waitlist', 'dropped')),
    checked_in INTEGER NOT NULL DEFAULT 0,
    paid INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX players_event ON players(event_id);

  CREATE TABLE rounds (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (event_id, number)
  );

  CREATE TABLE matches (
    id INTEGER PRIMARY KEY,
    round_id INTEGER NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    table_number INTEGER,
    player1_id INTEGER NOT NULL REFERENCES players(id),
    player2_id INTEGER REFERENCES players(id),
    p1_vp INTEGER,
    p2_vp INTEGER
  );
  CREATE INDEX matches_round ON matches(round_id);
  `,
  `
  ALTER TABLE events ADD COLUMN pairing_mode TEXT NOT NULL DEFAULT 'swiss'
    CHECK (pairing_mode IN ('swiss', 'random'));
  `,
];

/** Opens (creating if needed) the database and brings its schema up to date. */
export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let version = current; version < MIGRATIONS.length; version++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[version]);
      db.pragma(`user_version = ${version + 1}`);
    })();
  }
}
