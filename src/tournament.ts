import type { Db } from './db.ts';
import { pairRound } from './domain/pairing.ts';
import { computeStandings, isReported, type Game, type Standing } from './domain/standings.ts';
import {
  createRound,
  listMatches,
  listPlayers,
  listRounds,
  setEventFlag,
  type EventRow,
  type MatchRow,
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

export function loadEventState(db: Db, event: EventRow): EventState {
  const players = listPlayers(db, event.id);
  const rounds = listRounds(db, event.id);
  const matches = listMatches(db, event.id);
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

export type StartRoundResult = { ok: true; round: number } | { ok: false; error: string };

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
 * Pairs and stores the next round. Public registration is closed when the
 * first round starts; the organiser can still add late players by hand.
 */
export function startNextRound(db: Db, state: EventState, rng?: () => number): StartRoundResult {
  const blocker = nextRoundBlocker(state);
  if (blocker) return { ok: false, error: blocker };

  const number = state.rounds.length + 1;
  const active = state.players
    .filter((player) => player.status === 'registered')
    .map((player) => player.id);
  const pairings = pairRound(active, state.matches.map(toGame), rng, state.event.pairing_mode);

  db.transaction(() => {
    createRound(db, state.event.id, number, pairings, state.event.bye_vp);
    if (number === 1) setEventFlag(db, state.event.id, 'registration_open', false);
  })();
  return { ok: true, round: number };
}
