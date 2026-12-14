import type { Db } from './db.ts';
import type { Pairing, PairingMode } from './domain/pairing.ts';

export interface EventRow {
  id: number;
  slug: string;
  name: string;
  game_system: string;
  points_limit: number | null;
  start_date: string;
  end_date: string | null;
  location: string;
  description: string;
  rounds_planned: number;
  capacity: number | null;
  bye_vp: number;
  pairing_mode: PairingMode;
  published: number;
  registration_open: number;
  lists_public: number;
  finished: number;
  created_at: string;
}

export type PlayerStatus = 'registered' | 'waitlist' | 'dropped';

export interface PlayerRow {
  id: number;
  event_id: number;
  name: string;
  email: string;
  faction: string;
  club: string;
  army_list: string;
  status: PlayerStatus;
  checked_in: number;
  paid: number;
  created_at: string;
}

export interface RoundRow {
  id: number;
  event_id: number;
  number: number;
  created_at: string;
}

export interface MatchRow {
  id: number;
  round_id: number;
  round_number: number;
  table_number: number | null;
  player1_id: number;
  player2_id: number | null;
  p1_vp: number | null;
  p2_vp: number | null;
}

export interface EventInput {
  name: string;
  game_system: string;
  points_limit: number | null;
  start_date: string;
  end_date: string | null;
  location: string;
  description: string;
  rounds_planned: number;
  capacity: number | null;
  bye_vp: number;
  pairing_mode: PairingMode;
}

export interface PlayerInput {
  name: string;
  email: string;
  faction: string;
  club: string;
  army_list: string;
}

export const EVENT_FLAGS = ['published', 'registration_open', 'lists_public', 'finished'] as const;
export type EventFlag = (typeof EVENT_FLAGS)[number];

// ---------------------------------------------------------------- events

export function listEvents(db: Db, opts: { includeDrafts: boolean }): EventRow[] {
  const where = opts.includeDrafts ? '' : 'WHERE published = 1';
  return db
    .prepare(`SELECT * FROM events ${where} ORDER BY start_date DESC, id DESC`)
    .all() as EventRow[];
}

export function getEventBySlug(db: Db, slug: string): EventRow | undefined {
  return db.prepare('SELECT * FROM events WHERE slug = ?').get(slug) as EventRow | undefined;
}

export function getEvent(db: Db, id: number): EventRow | undefined {
  return db.prepare('SELECT * FROM events WHERE id = ?').get(id) as EventRow | undefined;
}

export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || 'event';
}

function uniqueSlug(db: Db, name: string): string {
  const base = slugify(name);
  const taken = db.prepare('SELECT 1 FROM events WHERE slug = ?');
  let slug = base;
  for (let n = 2; taken.get(slug); n++) slug = `${base}-${n}`;
  return slug;
}

export function createEvent(db: Db, input: EventInput): EventRow {
  const result = db
    .prepare(
      `INSERT INTO events
         (slug, name, game_system, points_limit, start_date, end_date, location,
          description, rounds_planned, capacity, bye_vp, pairing_mode)
       VALUES
         (@slug, @name, @game_system, @points_limit, @start_date, @end_date, @location,
          @description, @rounds_planned, @capacity, @bye_vp, @pairing_mode)`,
    )
    .run({ ...input, slug: uniqueSlug(db, input.name) });
  return getEvent(db, Number(result.lastInsertRowid))!;
}

/** The slug is kept when an event is renamed so shared links keep working. */
export function updateEvent(db: Db, id: number, input: EventInput): void {
  db.prepare(
    `UPDATE events SET
       name = @name, game_system = @game_system, points_limit = @points_limit,
       start_date = @start_date, end_date = @end_date, location = @location,
       description = @description, rounds_planned = @rounds_planned,
       capacity = @capacity, bye_vp = @bye_vp, pairing_mode = @pairing_mode
     WHERE id = @id`,
  ).run({ ...input, id });
}

export function setEventFlag(db: Db, id: number, flag: EventFlag, value: boolean): void {
  if (!EVENT_FLAGS.includes(flag)) throw new Error(`Unknown event flag: ${flag}`);
  db.prepare(`UPDATE events SET ${flag} = ? WHERE id = ?`).run(value ? 1 : 0, id);
}

export function deleteEvent(db: Db, id: number): void {
  db.transaction(() => {
    db.prepare(
      'DELETE FROM matches WHERE round_id IN (SELECT id FROM rounds WHERE event_id = ?)',
    ).run(id);
    db.prepare('DELETE FROM events WHERE id = ?').run(id);
  })();
}

// --------------------------------------------------------------- players

export function listPlayers(db: Db, eventId: number): PlayerRow[] {
  return db
    .prepare('SELECT * FROM players WHERE event_id = ? ORDER BY name COLLATE NOCASE, id')
    .all(eventId) as PlayerRow[];
}

export function getPlayer(db: Db, id: number): PlayerRow | undefined {
  return db.prepare('SELECT * FROM players WHERE id = ?').get(id) as PlayerRow | undefined;
}

export function countPlayers(db: Db, eventId: number, status: PlayerStatus): number {
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM players WHERE event_id = ? AND status = ?')
    .get(eventId, status) as { n: number };
  return row.n;
}

export function playerNameTaken(db: Db, eventId: number, name: string, exceptId = 0): boolean {
  return Boolean(
    db
      .prepare(
        'SELECT 1 FROM players WHERE event_id = ? AND name = ? COLLATE NOCASE AND id != ?',
      )
      .get(eventId, name, exceptId),
  );
}

export function addPlayer(
  db: Db,
  eventId: number,
  input: PlayerInput,
  status: PlayerStatus,
): PlayerRow {
  const result = db
    .prepare(
      `INSERT INTO players (event_id, name, email, faction, club, army_list, status)
       VALUES (@event_id, @name, @email, @faction, @club, @army_list, @status)`,
    )
    .run({ ...input, event_id: eventId, status });
  return getPlayer(db, Number(result.lastInsertRowid))!;
}

export function updatePlayer(db: Db, id: number, input: PlayerInput & { status: PlayerStatus }): void {
  db.prepare(
    `UPDATE players SET name = @name, email = @email, faction = @faction, club = @club,
       army_list = @army_list, status = @status
     WHERE id = @id`,
  ).run({ ...input, id });
}

export function setPlayerStatus(db: Db, id: number, status: PlayerStatus): void {
  db.prepare('UPDATE players SET status = ? WHERE id = ?').run(status, id);
}

export function setPlayerToggle(
  db: Db,
  id: number,
  field: 'checked_in' | 'paid',
  value: boolean,
): void {
  if (field !== 'checked_in' && field !== 'paid') throw new Error(`Unknown field: ${field}`);
  db.prepare(`UPDATE players SET ${field} = ? WHERE id = ?`).run(value ? 1 : 0, id);
}

export function playerHasMatches(db: Db, id: number): boolean {
  return Boolean(
    db.prepare('SELECT 1 FROM matches WHERE player1_id = ? OR player2_id = ?').get(id, id),
  );
}

export function deletePlayer(db: Db, id: number): void {
  db.prepare('DELETE FROM players WHERE id = ?').run(id);
}

// ------------------------------------------------------ rounds and matches

export function listRounds(db: Db, eventId: number): RoundRow[] {
  return db
    .prepare('SELECT * FROM rounds WHERE event_id = ? ORDER BY number')
    .all(eventId) as RoundRow[];
}

/** Every match of the event, in round then table order with byes last. */
export function listMatches(db: Db, eventId: number): MatchRow[] {
  return db
    .prepare(
      `SELECT m.*, r.number AS round_number
       FROM matches m JOIN rounds r ON r.id = m.round_id
       WHERE r.event_id = ?
       ORDER BY r.number, m.table_number IS NULL, m.table_number, m.id`,
    )
    .all(eventId) as MatchRow[];
}

export function getMatch(db: Db, id: number): (MatchRow & { event_id: number }) | undefined {
  return db
    .prepare(
      `SELECT m.*, r.number AS round_number, r.event_id AS event_id
       FROM matches m JOIN rounds r ON r.id = m.round_id
       WHERE m.id = ?`,
    )
    .get(id) as (MatchRow & { event_id: number }) | undefined;
}

/** Stores a round. Byes are scored straight away as a win worth `byeVp`. */
export function createRound(
  db: Db,
  eventId: number,
  number: number,
  pairings: Pairing[],
  byeVp: number,
): void {
  db.transaction(() => {
    const round = db
      .prepare('INSERT INTO rounds (event_id, number) VALUES (?, ?)')
      .run(eventId, number);
    const insert = db.prepare(
      `INSERT INTO matches (round_id, table_number, player1_id, player2_id, p1_vp)
       VALUES (?, ?, ?, ?, ?)`,
    );
    let table = 1;
    for (const pairing of pairings) {
      if (pairing.p2 === null) insert.run(round.lastInsertRowid, null, pairing.p1, null, byeVp);
      else insert.run(round.lastInsertRowid, table++, pairing.p1, pairing.p2, null);
    }
  })();
}

export function deleteRound(db: Db, roundId: number): void {
  db.prepare('DELETE FROM rounds WHERE id = ?').run(roundId);
}

/** Pass nulls to clear a result that was entered by mistake. */
export function setMatchResult(db: Db, matchId: number, p1Vp: number | null, p2Vp: number | null): void {
  db.prepare('UPDATE matches SET p1_vp = ?, p2_vp = ? WHERE id = ?').run(p1Vp, p2Vp, matchId);
}
