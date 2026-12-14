import { computeStandings, type Game } from './standings.ts';

/** `p2` is null when `p1` receives the bye. */
export interface Pairing {
  p1: number;
  p2: number | null;
}

interface Seat {
  id: number;
  opponents: Set<number>;
  hadBye: boolean;
}

/** Upper bound on search steps before we stop insisting on no rematches. */
const SEARCH_BUDGET = 200_000;

/**
 * Swiss pairing for the next round.
 *
 * The first round is random. After that players are ordered by the current
 * standings and each is paired with the nearest-ranked opponent they have not
 * already played. With an odd field the bye goes to the lowest-ranked player
 * who has not had one. Rematches and repeat byes only happen when there is no
 * way to avoid them.
 *
 * @param activeIds players to pair (dropped players left out)
 * @param history every game from earlier rounds
 * @param rng returns a number in [0, 1); injectable so tests are repeatable
 * @returns pairings in table order, with any bye last
 */
export function pairRound(
  activeIds: number[],
  history: Game[],
  rng: () => number = Math.random,
): Pairing[] {
  if (activeIds.length === 0) return [];

  const active = new Set(activeIds);
  const everyone = new Set(activeIds);
  for (const game of history) {
    everyone.add(game.p1);
    if (game.p2 !== null) everyone.add(game.p2);
  }

  let ordered: Seat[];
  if (history.length === 0) {
    ordered = shuffle(activeIds, rng).map((id) => ({ id, opponents: new Set(), hadBye: false }));
  } else {
    ordered = computeStandings([...everyone], history)
      .filter((row) => active.has(row.playerId))
      .map((row) => ({ id: row.playerId, opponents: new Set(row.opponents), hadBye: row.hadBye }));
  }

  // Bye candidates, most deserving first: bottom of the standings upward,
  // players who have already had a bye only after everyone else.
  const byeOrder: (Seat | null)[] =
    ordered.length % 2 === 1
      ? [...ordered].reverse().sort((a, b) => Number(a.hadBye) - Number(b.hadBye))
      : [null];

  const budget = { steps: SEARCH_BUDGET };
  for (const allowRematches of [false, true]) {
    for (const bye of byeOrder) {
      const pool = bye ? ordered.filter((seat) => seat !== bye) : ordered;
      const pairs = match(pool, allowRematches, budget);
      if (pairs) {
        const result: Pairing[] = pairs.map(([a, b]) => ({ p1: a.id, p2: b.id }));
        if (bye) result.push({ p1: bye.id, p2: null });
        return result;
      }
    }
  }
  // Unreachable: with rematches allowed the first attempt always succeeds.
  throw new Error('Could not pair the round');
}

function match(
  pool: Seat[],
  allowRematches: boolean,
  budget: { steps: number },
): [Seat, Seat][] | null {
  if (pool.length === 0) return [];
  const [top, ...rest] = pool;
  const fresh = rest.filter((seat) => !top.opponents.has(seat.id));
  const candidates = allowRematches
    ? [...fresh, ...rest.filter((seat) => top.opponents.has(seat.id))]
    : fresh;

  for (const opponent of candidates) {
    if (!allowRematches && budget.steps-- <= 0) return null;
    const remaining = match(
      rest.filter((seat) => seat !== opponent),
      allowRematches,
      budget,
    );
    if (remaining) return [[top, opponent], ...remaining];
  }
  return null;
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
