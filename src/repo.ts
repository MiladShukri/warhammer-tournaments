import { SCHEMA, type Db, type Queryable } from './db.ts';
import type { Pairing, PairingMode } from './domain/pairing.ts';

export interface EventRow {
  id: number;
  slug: string;
  name: string;
  game_system: string;
  points_limit: number | null;
  /** ISO date, YYYY-MM-DD. */
  start_date: string;
  end_date: string | null;
  location: string;
  description: string;
  rounds_planned: number;
  capacity: number | null;
  bye_vp: number;
  pairing_mode: PairingMode;
  published: boolean;
  registration_open: boolean;
  lists_public: boolean;
  finished: boolean;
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
  checked_in: boolean;
  paid: boolean;
  /** Hash of the player's private edit link token, if they have one. */
  edit_token_hash: string | null;
}

export interface RoundRow {
  id: number;
  event_id: number;
  number: number;
  /**
   * During a live draw, how many of the round's matches (in table order,
   * bye last) have been revealed. Null once the whole round is public.
   */
  draw_revealed: number | null;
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

const EVENTS = `${SCHEMA}.events`;
const PLAYERS = `${SCHEMA}.players`;
const ROUNDS = `${SCHEMA}.rounds`;
const MATCHES = `${SCHEMA}.matches`;

// ---------------------------------------------------------------- events

export function listEvents(q: Queryable, opts: { includeDrafts: boolean }): Promise<EventRow[]> {
  const where = opts.includeDrafts ? '' : 'WHERE published';
  return q.query<EventRow>(`SELECT * FROM ${EVENTS} ${where} ORDER BY start_date DESC, id DESC`);
}

export async function getEventBySlug(q: Queryable, slug: string): Promise<EventRow | undefined> {
  return (await q.query<EventRow>(`SELECT * FROM ${EVENTS} WHERE slug = $1`, [slug]))[0];
}

export async function getEvent(q: Queryable, id: number): Promise<EventRow | undefined> {
  if (!Number.isSafeInteger(id)) return undefined;
  return (await q.query<EventRow>(`SELECT * FROM ${EVENTS} WHERE id = $1`, [id]))[0];
}

/** Same lookup, but holds the event's row so concurrent changes wait their turn. */
export async function lockEvent(tx: Queryable, id: number): Promise<EventRow | undefined> {
  return (await tx.query<EventRow>(`SELECT * FROM ${EVENTS} WHERE id = $1 FOR UPDATE`, [id]))[0];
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

async function uniqueSlug(q: Queryable, name: string): Promise<string> {
  const base = slugify(name);
  const taken = new Set(
    (await q.query<{ slug: string }>(`SELECT slug FROM ${EVENTS} WHERE slug = $1 OR slug LIKE $2`, [
      base,
      `${base}-%`,
    ])).map((row) => row.slug),
  );
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

function eventValues(input: EventInput): unknown[] {
  return [
    input.name,
    input.game_system,
    input.points_limit,
    input.start_date,
    input.end_date,
    input.location,
    input.description,
    input.rounds_planned,
    input.capacity,
    input.bye_vp,
    input.pairing_mode,
  ];
}

export async function createEvent(q: Queryable, input: EventInput): Promise<EventRow> {
  const rows = await q.query<EventRow>(
    `INSERT INTO ${EVENTS}
       (name, game_system, points_limit, start_date, end_date, location, description,
        rounds_planned, capacity, bye_vp, pairing_mode, slug)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING *`,
    [...eventValues(input), await uniqueSlug(q, input.name)],
  );
  return rows[0];
}

/** The slug is kept when an event is renamed so shared links keep working. */
export async function updateEvent(q: Queryable, id: number, input: EventInput): Promise<void> {
  await q.query(
    `UPDATE ${EVENTS} SET
       name = $1, game_system = $2, points_limit = $3, start_date = $4, end_date = $5,
       location = $6, description = $7, rounds_planned = $8, capacity = $9, bye_vp = $10,
       pairing_mode = $11
     WHERE id = $12`,
    [...eventValues(input), id],
  );
}

export async function setEventFlag(q: Queryable, id: number, flag: EventFlag, value: boolean): Promise<void> {
  if (!EVENT_FLAGS.includes(flag)) throw new Error(`Unknown event flag: ${flag}`);
  await q.query(`UPDATE ${EVENTS} SET ${flag} = $1 WHERE id = $2`, [value, id]);
}

export async function deleteEvent(db: Db, id: number): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.query(
      `DELETE FROM ${MATCHES} WHERE round_id IN (SELECT id FROM ${ROUNDS} WHERE event_id = $1)`,
      [id],
    );
    await tx.query(`DELETE FROM ${EVENTS} WHERE id = $1`, [id]);
  });
}

// --------------------------------------------------------------- players

export function listPlayers(q: Queryable, eventId: number): Promise<PlayerRow[]> {
  return q.query<PlayerRow>(`SELECT * FROM ${PLAYERS} WHERE event_id = $1 ORDER BY lower(name), id`, [
    eventId,
  ]);
}

export async function getPlayer(q: Queryable, id: number): Promise<PlayerRow | undefined> {
  if (!Number.isSafeInteger(id)) return undefined;
  return (await q.query<PlayerRow>(`SELECT * FROM ${PLAYERS} WHERE id = $1`, [id]))[0];
}

export async function countPlayers(q: Queryable, eventId: number, status: PlayerStatus): Promise<number> {
  const rows = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ${PLAYERS} WHERE event_id = $1 AND status = $2`,
    [eventId, status],
  );
  return rows[0].n;
}

export async function playerNameTaken(q: Queryable, eventId: number, name: string, exceptId = 0): Promise<boolean> {
  const rows = await q.query(
    `SELECT 1 FROM ${PLAYERS} WHERE event_id = $1 AND lower(name) = lower($2) AND id <> $3`,
    [eventId, name, exceptId],
  );
  return rows.length > 0;
}

/**
 * Adds a player. Throws a unique-violation error (see `isUniqueViolation`)
 * if the event already has someone with that name.
 */
export async function addPlayer(
  q: Queryable,
  eventId: number,
  input: PlayerInput,
  status: PlayerStatus,
  editTokenHash: string | null = null,
): Promise<PlayerRow> {
  const rows = await q.query<PlayerRow>(
    `INSERT INTO ${PLAYERS} (event_id, name, email, faction, club, army_list, status, edit_token_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [eventId, input.name, input.email, input.faction, input.club, input.army_list, status, editTokenHash],
  );
  return rows[0];
}

export async function getPlayerByEditToken(q: Queryable, tokenHash: string): Promise<PlayerRow | undefined> {
  return (await q.query<PlayerRow>(`SELECT * FROM ${PLAYERS} WHERE edit_token_hash = $1`, [tokenHash]))[0];
}

/** Replaces the player's edit link. Any link issued before stops working. */
export async function setPlayerEditToken(q: Queryable, id: number, tokenHash: string): Promise<void> {
  await q.query(`UPDATE ${PLAYERS} SET edit_token_hash = $1 WHERE id = $2`, [tokenHash, id]);
}

/** What players may change about their own entry. Not their name or status. */
export async function updatePlayerEntry(
  q: Queryable,
  id: number,
  entry: Omit<PlayerInput, 'name'>,
): Promise<void> {
  await q.query(
    `UPDATE ${PLAYERS} SET email = $1, faction = $2, club = $3, army_list = $4 WHERE id = $5`,
    [entry.email, entry.faction, entry.club, entry.army_list, id],
  );
}

export async function updatePlayer(
  q: Queryable,
  id: number,
  input: PlayerInput & { status: PlayerStatus },
): Promise<void> {
  await q.query(
    `UPDATE ${PLAYERS} SET name = $1, email = $2, faction = $3, club = $4, army_list = $5, status = $6
     WHERE id = $7`,
    [input.name, input.email, input.faction, input.club, input.army_list, input.status, id],
  );
}

export async function setPlayerStatus(q: Queryable, id: number, status: PlayerStatus): Promise<void> {
  await q.query(`UPDATE ${PLAYERS} SET status = $1 WHERE id = $2`, [status, id]);
}

export async function setPlayerToggle(
  q: Queryable,
  id: number,
  field: 'checked_in' | 'paid',
  value: boolean,
): Promise<void> {
  if (field !== 'checked_in' && field !== 'paid') throw new Error(`Unknown field: ${field}`);
  await q.query(`UPDATE ${PLAYERS} SET ${field} = $1 WHERE id = $2`, [value, id]);
}

export async function playerHasMatches(q: Queryable, id: number): Promise<boolean> {
  const rows = await q.query(
    `SELECT 1 FROM ${MATCHES} WHERE player1_id = $1 OR player2_id = $1 LIMIT 1`,
    [id],
  );
  return rows.length > 0;
}

/** Deletes a player who has not been paired yet. Returns false if they have. */
export async function deletePlayer(q: Queryable, id: number): Promise<boolean> {
  const rows = await q.query(
    `DELETE FROM ${PLAYERS} p
     WHERE p.id = $1
       AND NOT EXISTS (SELECT 1 FROM ${MATCHES} m WHERE m.player1_id = p.id OR m.player2_id = p.id)
     RETURNING p.id`,
    [id],
  );
  return rows.length > 0;
}

// ------------------------------------------------------ rounds and matches

export function listRounds(q: Queryable, eventId: number): Promise<RoundRow[]> {
  return q.query<RoundRow>(`SELECT * FROM ${ROUNDS} WHERE event_id = $1 ORDER BY number`, [eventId]);
}

/** Every match of the event, in round then table order with byes last. */
export function listMatches(q: Queryable, eventId: number): Promise<MatchRow[]> {
  return q.query<MatchRow>(
    `SELECT m.*, r.number AS round_number
     FROM ${MATCHES} m JOIN ${ROUNDS} r ON r.id = m.round_id
     WHERE r.event_id = $1
     ORDER BY r.number, m.table_number NULLS LAST, m.id`,
    [eventId],
  );
}

/**
 * Stores a round. Byes are scored straight away as a win worth `byeVp`.
 * With `liveDraw` the pairings start hidden, to be revealed one at a time.
 */
export async function createRound(
  tx: Queryable,
  eventId: number,
  number: number,
  pairings: Pairing[],
  byeVp: number,
  liveDraw = false,
): Promise<void> {
  const [round] = await tx.query<{ id: number }>(
    `INSERT INTO ${ROUNDS} (event_id, number, draw_revealed) VALUES ($1, $2, $3) RETURNING id`,
    [eventId, number, liveDraw && pairings.length > 0 ? 0 : null],
  );
  await addMatches(tx, round.id, pairings, byeVp, 1);
}

/**
 * Adds games to a round, numbering their tables from `firstTable`. Byes are
 * scored straight away as a win worth `byeVp` and have no table.
 */
export async function addMatches(
  tx: Queryable,
  roundId: number,
  pairings: Pairing[],
  byeVp: number,
  firstTable: number,
): Promise<void> {
  if (pairings.length === 0) return;

  // One statement for the lot keeps it to a single trip to the database.
  const values: string[] = [];
  const params: unknown[] = [roundId];
  let table = firstTable;
  for (const pairing of pairings) {
    const bye = pairing.p2 === null;
    params.push(bye ? null : table++, pairing.p1, pairing.p2, bye ? byeVp : null);
    const n = params.length;
    values.push(`($1, $${n - 3}::int, $${n - 2}::int, $${n - 1}::int, $${n}::int)`);
  }
  await tx.query(
    `INSERT INTO ${MATCHES} (round_id, table_number, player1_id, player2_id, p1_vp)
     VALUES ${values.join(', ')}`,
    params,
  );
}

/** Removes games from a round. */
export async function deleteMatches(q: Queryable, matchIds: number[]): Promise<void> {
  if (matchIds.length === 0) return;
  await q.query(`DELETE FROM ${MATCHES} WHERE id = ANY($1::int[])`, [matchIds]);
}

/** Turns a bye into a real game against `opponentId`, clearing the bye's automatic score. */
export async function fillBye(q: Queryable, matchId: number, opponentId: number, table: number): Promise<void> {
  await q.query(
    `UPDATE ${MATCHES} SET player2_id = $2, table_number = $3, p1_vp = NULL, p2_vp = NULL
     WHERE id = $1 AND player2_id IS NULL`,
    [matchId, opponentId, table],
  );
}

/** Sets how many matches of a live draw are revealed; null reveals the whole round. */
export async function setDrawRevealed(q: Queryable, roundId: number, revealed: number | null): Promise<void> {
  await q.query(`UPDATE ${ROUNDS} SET draw_revealed = $1 WHERE id = $2`, [revealed, roundId]);
}

export async function deleteRound(q: Queryable, roundId: number): Promise<void> {
  await q.query(`DELETE FROM ${ROUNDS} WHERE id = $1`, [roundId]);
}

export interface MatchResult {
  matchId: number;
  /** Both null clears a result that was entered by mistake. */
  p1Vp: number | null;
  p2Vp: number | null;
}

/** Saves several results in one statement. */
export async function setMatchResults(q: Queryable, results: MatchResult[]): Promise<void> {
  if (results.length === 0) return;
  const values: string[] = [];
  const params: unknown[] = [];
  for (const result of results) {
    params.push(result.matchId, result.p1Vp, result.p2Vp);
    const n = params.length;
    values.push(`($${n - 2}::int, $${n - 1}::int, $${n}::int)`);
  }
  await q.query(
    `UPDATE ${MATCHES} m SET p1_vp = v.p1_vp, p2_vp = v.p2_vp
     FROM (VALUES ${values.join(', ')}) AS v (id, p1_vp, p2_vp)
     WHERE m.id = v.id`,
    params,
  );
}
