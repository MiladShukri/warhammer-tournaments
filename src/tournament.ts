import { newEditToken } from './auth.ts';
import type { Db, Queryable } from './db.ts';
import { pairRound } from './domain/pairing.ts';
import { computeStandings, isReported, type Game, type Standing } from './domain/standings.ts';
import {
  addPlayer,
  countPlayers,
  createRound,
  listMatches,
  listPlayers,
  listRounds,
  lockEvent,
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
  // Waitlisted players never took a seat, so they stay out of the table.
  const ranked = players.filter((player) => player.status !== 'waitlist').map((player) => player.id);
  return {
    event,
    players,
    playersById: new Map(players.map((player) => [player.id, player])),
    rounds,
    matches,
    standings: computeStandings(ranked, matches.map(toGame)),
  };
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
 */
export function startNextRound(db: Db, eventId: number, rng?: () => number): Promise<StartRoundResult> {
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

    await createRound(tx, event.id, number, pairings, event.bye_vp);
    if (number === 1) await setEventFlag(tx, event.id, 'registration_open', false);
    return { ok: true, round: number };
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
