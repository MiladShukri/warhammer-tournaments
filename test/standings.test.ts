import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeStandings, type Game } from '../src/domain/standings.ts';

const game = (p1: number, p2: number | null, p1Vp: number | null, p2Vp: number | null = null): Game => ({
  p1,
  p2,
  p1Vp,
  p2Vp,
});

test('wins, draws and losses turn into match points', () => {
  const rows = computeStandings([1, 2, 3, 4], [game(1, 2, 80, 60), game(3, 4, 70, 70)]);
  const byId = new Map(rows.map((row) => [row.playerId, row]));
  assert.deepEqual(
    [byId.get(1)!.wins, byId.get(1)!.matchPoints, byId.get(1)!.vpDiff],
    [1, 3, 20],
  );
  assert.deepEqual([byId.get(2)!.losses, byId.get(2)!.matchPoints], [1, 0]);
  assert.deepEqual([byId.get(3)!.draws, byId.get(3)!.matchPoints], [1, 1]);
  assert.deepEqual(rows.map((row) => row.playerId), [1, 3, 4, 2]);
});

test('a bye counts as a win worth the bye score and adds no opponent', () => {
  const [top] = computeStandings([1, 2, 3], [game(1, null, 50), game(2, 3, 60, 60)]);
  assert.equal(top.playerId, 1);
  assert.equal(top.wins, 1);
  assert.equal(top.vpFor, 50);
  assert.equal(top.hadBye, true);
  assert.deepEqual(top.opponents, []);
});

test('games without a score are ignored but still count as opponents', () => {
  const rows = computeStandings([1, 2], [game(1, 2, null, null)]);
  assert.equal(rows[0].played, 0);
  assert.deepEqual(rows[0].opponents, [2]);
  assert.deepEqual(rows[1].opponents, [1]);
});

test('total victory points break ties on match points', () => {
  const rows = computeStandings([1, 2, 3, 4], [game(1, 2, 70, 10), game(3, 4, 90, 80)]);
  assert.deepEqual(rows.map((row) => row.playerId), [3, 1, 4, 2]);
});

test('strength of schedule breaks ties after victory points', () => {
  // Players 1 and 3 both finish 1-1 on 100 VP, but 1 lost to the unbeaten 2.
  const rows = computeStandings(
    [1, 2, 3, 4, 5, 6],
    [
      game(1, 2, 40, 60), game(3, 4, 40, 60), game(5, 6, 50, 50),
      game(1, 5, 60, 20), game(3, 6, 60, 20), game(2, 4, 70, 30),
    ],
  );
  const one = rows.find((row) => row.playerId === 1)!;
  const three = rows.find((row) => row.playerId === 3)!;
  assert.equal(one.matchPoints, three.matchPoints);
  assert.equal(one.vpFor, three.vpFor);
  assert.ok(one.sos > three.sos);
  assert.ok(one.rank < three.rank);
});

test('players level on every tiebreaker share a rank', () => {
  const rows = computeStandings([1, 2, 3, 4], [game(1, 2, 80, 60), game(3, 4, 80, 60)]);
  assert.deepEqual(rows.map((row) => row.rank), [1, 1, 3, 3]);
});
