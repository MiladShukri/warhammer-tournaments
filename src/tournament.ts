import { newEditToken } from './auth.ts';
import type { Db, Queryable } from './db.ts';
import { pairRound } from './domain/pairing.ts';
import { computeStandings, isReported, type Game, type Standing } from './domain/standings.ts';
import {
  addMatches,
  addPlayer,
  countPlayers,
  createRound,
  deleteMatches,
  deletePlayer,
  fillBye,
  listMatches,
  listPlayers,
  listRounds,
  lockEvent,
  setDrawRevealed,
  setEventFlag,
  type EventRow,
  type MatchRow,
  type PlayerInput,
  type PlayerRow,
  type RoundRow,
} from './repo.ts';

/** Everything the event pages need, loaded in one go. */
export interface EventState {
  event: EventRow;
  players: PlayerRow[];
  playersById: Map<number, PlayerRow>;
  rounds: RoundRow[];
  matches: MatchRow[];
  standings: Standing[];
}

export function toGame(match: MatchRow): Game {
  return { p1: match.player1_id, p2: match.player2_id, p1Vp: match.p1_vp, p2Vp: match.p2_vp };
}

export async function loadEventState(q: Queryable, event: EventRow): Promise<EventState> {
  // One after another on purpose: inside a transaction there is a single connection.
  const players = await listPlayers(q, event.id);
  const rounds = await listRounds(q, event.id);
  const matches = await listMatches(q, event.id);
  return {
    event,
    players,
    playersById: new Map(players.map((player) => [player.id, player])),
    rounds,
    matches,
    standings: standingsFor(players, matches),
  };
}

function standingsFor(players: PlayerRow[], matches: MatchRow[]): Standing[] {
  // Waitlisted players never took a seat, so they stay out of the table.
  const ranked = players.filter((player) => player.status !== 'waitlist').map((player) => player.id);
  return computeStandings(ranked, matches.map(toGame));
}

// -------------------------------------------------------------- live draw

/** How many of a round's matches the public may see. */
function revealedCount(round: RoundRow, roundMatches: MatchRow[]): number {
  return round.draw_revealed === null ? roundMatches.length : Math.min(round.draw_revealed, roundMatches.length);
}

/**
 * The event as the public may see it: matches a live draw has not revealed
 * yet are left out, and the standings ignore them (a hidden bye is already
 * scored, so it would otherwise give itself away).
 */
export function drawnOnly(state: EventState): EventState {
  if (state.rounds.every((round) => round.draw_revealed === null)) return state;
  const matches = state.rounds.flatMap((round) => {
    const roundMatches = state.matches.filter((match) => match.round_id === round.id);
    return roundMatches.slice(0, revealedCount(round, roundMatches));
  });
  return { ...state, matches, standings: standingsFor(state.players, matches) };
}

export interface DrawSeat {
  id: number;
  name: string;
  faction: string;
}

export interface DrawMatch {
  /** Null for the bye. */
  table: number | null;
  p1: DrawSeat;
  /** Null when `p1` has the bye. */
  p2: DrawSeat | null;
}

/** What the draw pages show. Safe to send to anyone: undrawn matches are not in it. */
export interface DrawView {
  round: number;
  /** `waiting`: not drawn yet. `live`: being revealed. `done`: all revealed. */
  status: 'waiting' | 'live' | 'done';
  /** Matches in the round, including any bye. An estimate while waiting. */
  total: number;
  /** Revealed matches, in the order they were revealed. */
  matches: DrawMatch[];
  /** Players still to be drawn, by name so the order gives nothing away. */
  pot: DrawSeat[];
  /** True once the event is over, so pages can stop checking for news. */
  finished: boolean;
}

/**
 * @param upcoming show the round that is about to be drawn, when there is one,
 *   instead of the last one drawn (the organiser's view before pressing start)
 */
export function drawView(state: EventState, upcoming: boolean): DrawView {
  const { event, players, playersById, rounds } = state;
  const seat = (player: PlayerRow): DrawSeat => ({ id: player.id, name: player.name, faction: player.faction });
  const seatOf = (id: number): DrawSeat =>
    seat(playersById.get(id) ?? ({ id, name: 'Unknown player', faction: '' } as PlayerRow));
  const byName = (a: DrawSeat, b: DrawSeat) => a.name.localeCompare(b.name) || a.id - b.id;

  const last = rounds.at(-1);
  const live = last !== undefined && last.draw_revealed !== null;
  if (!last || (!live && upcoming && nextRoundBlocker(state) === null)) {
    const pot = players.filter((player) => player.status === 'registered').map(seat).sort(byName);
    return {
      round: rounds.length + 1,
      status: 'waiting',
      total: Math.ceil(pot.length / 2),
      matches: [],
      pot,
      finished: event.finished,
    };
  }

  const roundMatches = state.matches.filter((match) => match.round_id === last.id);
  const revealed = revealedCount(last, roundMatches);
  const pot = roundMatches
    .slice(revealed)
    .flatMap((match) => (match.player2_id === null ? [match.player1_id] : [match.player1_id, match.player2_id]))
    .map(seatOf)
    .sort(byName);
  return {
    round: last.number,
    status: revealed < roundMatches.length ? 'live' : 'done',
    total: roundMatches.length,
    matches: roundMatches.slice(0, revealed).map((match) => ({
      table: match.table_number,
      p1: seatOf(match.player1_id),
      p2: match.player2_id === null ? null : seatOf(match.player2_id),
    })),
    pot,
    finished: event.finished,
  };
}

/**
 * Reveals the next match of the live draw in progress, or every remaining
 * match with `all`. Does nothing when no draw is in progress.
 */
export function advanceDraw(db: Db, eventId: number, all: boolean): Promise<void> {
  return db.transaction(async (tx) => {
    // Locked so two quick presses reveal two matches, not the same one twice.
    const event = await lockEvent(tx, eventId);
    if (!event) return;
    const round = (await listRounds(tx, eventId)).at(-1);
    if (!round || round.draw_revealed === null) return;
    const total = (await listMatches(tx, eventId)).filter((match) => match.round_id === round.id).length;
    const revealed = all ? total : round.draw_revealed + 1;
    await setDrawRevealed(tx, round.id, revealed >= total ? null : revealed);
  });
}

/** Why the next round cannot be paired yet, or null when it can. */
export function nextRoundBlocker(state: EventState): string | null {
  const { event, players, rounds, matches } = state;
  if (event.finished) return 'This event is marked as finished.';
  if (rounds.length >= event.rounds_planned) {
    return `All ${event.rounds_planned} planned rounds have been paired. Increase the number of rounds to add another.`;
  }
  const pending = matches.filter((match) => !isReported(toGame(match))).length;
  if (pending > 0) {
    return `Round ${rounds.length} still has ${pending} ${pending === 1 ? 'result' : 'results'} to enter.`;
  }
  const active = players.filter((player) => player.status === 'registered').length;
  if (active < 2) return 'At least two registered players are needed to pair a round.';
  return null;
}

/**
 * Why a player can no longer change their own entry, or null while they can.
 * Entries lock when the event's start day arrives (by UTC date), when the
 * first round is paired, or when the player is dropped, whichever is first.
 *
 * @param today today's date as YYYY-MM-DD
 */
export function entryLockReason(
  event: EventRow,
  roundCount: number,
  player: PlayerRow,
  today: string,
): string | null {
  if (player.status === 'dropped') return 'You have been dropped from this event, so your entry can no longer be changed.';
  if (event.finished) return 'This event has finished, so entries can no longer be changed.';
  if (roundCount > 0) return 'The event is under way, so entries can no longer be changed.';
  if (today >= event.start_date) return 'Entries locked on the day the event started.';
  return null;
}

export type StartRoundResult = { ok: true; round: number } | { ok: false; error: string };

/**
 * Pairs and stores the next round. Public registration is closed when the
 * first round starts; the organiser can still add late players by hand.
 *
 * The event is locked while this runs, so pressing the button twice (or two
 * organisers pressing it at once) cannot create the same round twice.
 *
 * @param liveDraw keep the pairings hidden from the public until they are
 *   revealed one at a time with `advanceDraw`
 */
export function startNextRound(
  db: Db,
  eventId: number,
  rng?: () => number,
  liveDraw = false,
): Promise<StartRoundResult> {
  return db.transaction(async (tx): Promise<StartRoundResult> => {
    const event = await lockEvent(tx, eventId);
    if (!event) return { ok: false, error: 'This event no longer exists.' };
    const state = await loadEventState(tx, event);
    const blocker = nextRoundBlocker(state);
    if (blocker) return { ok: false, error: blocker };

    const number = state.rounds.length + 1;
    const active = state.players
      .filter((player) => player.status === 'registered')
      .map((player) => player.id);
    const pairings = pairRound(active, state.matches.map(toGame), rng, event.pairing_mode);

    await createRound(tx, event.id, number, pairings, event.bye_vp, liveDraw);
    if (number === 1) await setEventFlag(tx, event.id, 'registration_open', false);
    return { ok: true, round: number };
  });
}

/**
 * Registered players with no game in the round being played: people the
 * organiser added (or brought back) after it was paired.
 */
export function lateArrivals(state: EventState): PlayerRow[] {
  const round = state.rounds.at(-1);
  if (!round || state.event.finished) return [];
  const seated = new Set<number>();
  for (const match of state.matches) {
    if (match.round_id !== round.id) continue;
    seated.add(match.player1_id);
    if (match.player2_id !== null) seated.add(match.player2_id);
  }
  return state.players.filter((player) => player.status === 'registered' && !seated.has(player.id));
}

export type SeatLateResult = { ok: true; round: number; games: string[] } | { ok: false; error: string };

/**
 * Gives late arrivals a game in the round being played, without touching the
 * games already drawn. They are paired with each other at new tables. If one
 * is left over they play whoever has the bye, or take the bye if nobody has.
 */
export function seatLateArrivals(db: Db, eventId: number, rng?: () => number): Promise<SeatLateResult> {
  return db.transaction(async (tx): Promise<SeatLateResult> => {
    const event = await lockEvent(tx, eventId);
    if (!event) return { ok: false, error: 'This event no longer exists.' };
    const state = await loadEventState(tx, event);
    const round = state.rounds.at(-1);
    if (event.finished) return { ok: false, error: 'This event is marked as finished.' };
    if (!round) return { ok: false, error: 'No round has been paired yet.' };
    if (round.draw_revealed !== null) {
      return { ok: false, error: 'Finish the live draw first, then add the late players.' };
    }
    const late = lateArrivals(state);
    if (late.length === 0) return { ok: false, error: `Everyone already has a game in round ${round.number}.` };

    const name = (id: number) => state.playersById.get(id)?.name ?? 'Unknown';
    const roundMatches = state.matches.filter((match) => match.round_id === round.id);
    const table = Math.max(0, ...roundMatches.map((match) => match.table_number ?? 0)) + 1;
    const games: string[] = [];

    const pairings = pairRound(late.map((player) => player.id), state.matches.map(toGame), rng, event.pairing_mode);
    const leftOver = pairings.find((pairing) => pairing.p2 === null);
    const waiting = roundMatches.find((match) => match.player2_id === null);
    const toAdd = pairings.filter((pairing) => pairing.p2 !== null);
    for (const pairing of toAdd) games.push(`${name(pairing.p1)} v ${name(pairing.p2!)} at table ${table + games.length}`);

    if (leftOver && waiting) {
      // Two people without an opponent make a game.
      const at = table + toAdd.length;
      await fillBye(tx, waiting.id, leftOver.p1, at);
      games.push(`${name(waiting.player1_id)} v ${name(leftOver.p1)} at table ${at}`);
    } else if (leftOver) {
      toAdd.push(leftOver);
      games.push(`${name(leftOver.p1)} has the bye`);
    }
    await addMatches(tx, round.id, toAdd, event.bye_vp, table);
    return { ok: true, round: round.number, games };
  });
}

/**
 * Why a player cannot be deleted outright, or null when they can. Someone
 * with a result on the board has to be dropped instead, so the people they
 * played keep their scores. A game that has not been played yet, in the
 * round under way, does not count: it is removed along with the player.
 */
export function deleteBlocker(state: EventState, playerId: number): string | null {
  const round = state.rounds.at(-1);
  for (const match of gamesOf(state, playerId)) {
    const bye = match.player2_id === null;
    if (!round || match.round_id !== round.id) return 'has played in an earlier round, so can only be dropped';
    if (!bye && isReported(toGame(match))) {
      return `has a round ${round.number} result. Clear the scores for that game first, or drop the player instead`;
    }
    if (round.draw_revealed !== null) return 'is in the live draw. Finish the draw first';
  }
  return null;
}

function gamesOf(state: EventState, playerId: number): MatchRow[] {
  return state.matches.filter((match) => match.player1_id === playerId || match.player2_id === playerId);
}

export type RemovePlayerResult = { ok: true; message: string } | { ok: false; error: string };

/**
 * Deletes a player, along with any game of theirs that has not been played
 * yet. Their opponent in such a game is left without one for the round, and
 * shows up as a late arrival so the organiser can give them a new game.
 */
export function removePlayer(db: Db, eventId: number, playerId: number): Promise<RemovePlayerResult> {
  return db.transaction(async (tx): Promise<RemovePlayerResult> => {
    const event = await lockEvent(tx, eventId);
    if (!event) return { ok: false, error: 'This event no longer exists.' };
    const state = await loadEventState(tx, event);
    const player = state.playersById.get(playerId);
    if (!player) return { ok: false, error: 'That player has already been deleted.' };
    const blocker = deleteBlocker(state, playerId);
    if (blocker) return { ok: false, error: `${player.name} ${blocker}.` };

    const games = gamesOf(state, playerId);
    await deleteMatches(tx, games.map((match) => match.id));
    if (!(await deletePlayer(tx, playerId))) return { ok: false, error: `${player.name} could not be deleted.` };

    const round = state.rounds.at(-1);
    const opponents = games
      .map((match) => (match.player1_id === playerId ? match.player2_id : match.player1_id))
      .filter((id): id is number => id !== null)
      .map((id) => state.playersById.get(id)?.name ?? 'Their opponent');
    let message = `${player.name} was deleted.`;
    if (round && opponents.length > 0) {
      message += ` Their unplayed round ${round.number} game was removed, so ${opponents.join(' and ')} now ${
        opponents.length > 1 ? 'have' : 'has'
      } no game in that round.`;
    }
    return { ok: true, message };
  });
}

export type RegisterResult =
  | { ok: true; player: PlayerRow; editToken: string }
  | { ok: false; reason: 'closed' };

/**
 * Public sign-up. Takes a place if one is free, otherwise joins the waiting
 * list. The event is locked while this runs so two people signing up at the
 * same moment cannot both take the last place.
 *
 * Returns the token for the player's private edit link, which is the only
 * time it is available: just its hash is stored.
 */
export function registerPlayer(db: Db, eventId: number, input: PlayerInput): Promise<RegisterResult> {
  return db.transaction(async (tx): Promise<RegisterResult> => {
    const event = await lockEvent(tx, eventId);
    if (!event || !event.registration_open) return { ok: false, reason: 'closed' };
    const full = event.capacity !== null && (await countPlayers(tx, event.id, 'registered')) >= event.capacity;
    const { token, hash } = newEditToken();
    const player = await addPlayer(tx, event.id, input, full ? 'waitlist' : 'registered', hash);
    return { ok: true, player, editToken: token };
  });
}
