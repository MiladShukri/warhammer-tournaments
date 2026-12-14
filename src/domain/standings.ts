/** One pairing and, once reported, its score. `p2` is null for a bye. */
export interface Game {
  p1: number;
  p2: number | null;
  p1Vp: number | null;
  p2Vp: number | null;
}

export interface Standing {
  playerId: number;
  /** 1-based position; players level on every tiebreaker share a rank. */
  rank: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  /** 3 for a win, 1 for a draw, 0 for a loss. */
  matchPoints: number;
  vpFor: number;
  vpAgainst: number;
  vpDiff: number;
  /** Strength of schedule: the match points of every opponent faced, summed. */
  sos: number;
  hadBye: boolean;
  /** Everyone this player has been paired against, reported or not. */
  opponents: number[];
}

export const WIN_POINTS = 3;
export const DRAW_POINTS = 1;

export function isReported(game: Game): boolean {
  return game.p1Vp !== null && (game.p2 === null || game.p2Vp !== null);
}

/**
 * Ranks players on match points, then total victory points, then strength of
 * schedule, then victory point difference. Byes count as wins. Games without
 * a score are ignored for the numbers but still listed under `opponents`.
 */
export function computeStandings(playerIds: number[], games: Game[]): Standing[] {
  const table = new Map<number, Standing>();
  for (const id of playerIds) {
    table.set(id, {
      playerId: id,
      rank: 0,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      matchPoints: 0,
      vpFor: 0,
      vpAgainst: 0,
      vpDiff: 0,
      sos: 0,
      hadBye: false,
      opponents: [],
    });
  }

  const record = (row: Standing | undefined, vpFor: number, vpAgainst: number) => {
    if (!row) return;
    row.played += 1;
    row.vpFor += vpFor;
    row.vpAgainst += vpAgainst;
    if (vpFor > vpAgainst) row.wins += 1;
    else if (vpFor === vpAgainst) row.draws += 1;
    else row.losses += 1;
  };

  for (const game of games) {
    const a = table.get(game.p1);
    if (game.p2 === null) {
      if (a && game.p1Vp !== null) {
        a.hadBye = true;
        a.played += 1;
        a.wins += 1;
        a.vpFor += game.p1Vp;
      }
      continue;
    }
    const b = table.get(game.p2);
    a?.opponents.push(game.p2);
    b?.opponents.push(game.p1);
    if (game.p1Vp === null || game.p2Vp === null) continue;
    record(a, game.p1Vp, game.p2Vp);
    record(b, game.p2Vp, game.p1Vp);
  }

  for (const row of table.values()) {
    row.matchPoints = row.wins * WIN_POINTS + row.draws * DRAW_POINTS;
    row.vpDiff = row.vpFor - row.vpAgainst;
  }
  for (const row of table.values()) {
    row.sos = row.opponents.reduce((sum, id) => sum + (table.get(id)?.matchPoints ?? 0), 0);
  }

  const rows = [...table.values()].sort((a, b) => compareStandings(a, b) || a.playerId - b.playerId);
  rows.forEach((row, index) => {
    const previous = rows[index - 1];
    row.rank = previous && compareStandings(previous, row) === 0 ? previous.rank : index + 1;
  });
  return rows;
}

/** Negative when `a` ranks above `b`, zero when they are level. */
export function compareStandings(a: Standing, b: Standing): number {
  return (
    b.matchPoints - a.matchPoints ||
    b.vpFor - a.vpFor ||
    b.sos - a.sos ||
    b.vpDiff - a.vpDiff
  );
}
