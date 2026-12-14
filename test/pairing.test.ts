import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pairRound, type Pairing } from '../src/domain/pairing.ts';
import type { Game } from '../src/domain/standings.ts';

/** Repeatable random numbers so a failure can be reproduced. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const ids = (count: number) => Array.from({ length: count }, (_, i) => i + 1);
const key = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** Plays the round with made-up scores; the lower id wins unless scores tie. */
function play(pairings: Pairing[], rng: () => number): Game[] {
  return pairings.map(({ p1, p2 }) =>
    p2 === null
      ? { p1, p2, p1Vp: 0, p2Vp: null }
      : { p1, p2, p1Vp: Math.floor(rng() * 100), p2Vp: Math.floor(rng() * 100) },
  );
}

test('no players means no pairings', () => {
  assert.deepEqual(pairRound([], []), []);
});

test('everyone is paired exactly once in round one', () => {
  const pairings = pairRound(ids(16), [], seeded(1));
  assert.equal(pairings.length, 8);
  const seen = pairings.flatMap(({ p1, p2 }) => [p1, p2]);
  assert.deepEqual([...seen].sort((a, b) => a! - b!), ids(16));
});

test('round one is shuffled, not paired in sign-up order', () => {
  const a = JSON.stringify(pairRound(ids(16), [], seeded(1)));
  const b = JSON.stringify(pairRound(ids(16), [], seeded(2)));
  assert.notEqual(a, b);
});

test('an odd field gives exactly one bye, listed last', () => {
  const pairings = pairRound(ids(7), [], seeded(3));
  assert.equal(pairings.length, 4);
  assert.equal(pairings.filter((pairing) => pairing.p2 === null).length, 1);
  assert.equal(pairings.at(-1)!.p2, null);
});

test('later rounds pair players on the same record', () => {
  // 1 and 2 won round one; 3 and 4 lost, 4 with more victory points.
  const history: Game[] = [
    { p1: 1, p2: 3, p1Vp: 90, p2Vp: 10 },
    { p1: 2, p2: 4, p1Vp: 80, p2Vp: 20 },
  ];
  assert.deepEqual(pairRound(ids(4), history), [
    { p1: 1, p2: 2 },
    { p1: 4, p2: 3 },
  ]);
});

test('the bye goes to the lowest-ranked player who has not had one', () => {
  const history: Game[] = [
    { p1: 1, p2: 2, p1Vp: 90, p2Vp: 10 },
    { p1: 3, p2: null, p1Vp: 0, p2Vp: null },
  ];
  // Player 2 lost and is bottom; player 3 already had the bye.
  const bye = pairRound(ids(3), history).find((pairing) => pairing.p2 === null)!;
  assert.equal(bye.p1, 2);
});

for (const [players, rounds] of [[16, 5], [9, 5], [8, 3], [33, 6]] as const) {
  test(`${players} players over ${rounds} rounds: no rematches and no repeat byes`, () => {
    for (let seed = 1; seed <= 20; seed++) {
      const rng = seeded(seed);
      const history: Game[] = [];
      const met = new Set<string>();
      const byes = new Set<number>();
      for (let round = 1; round <= rounds; round++) {
        const pairings = pairRound(ids(players), history, rng);
        assert.equal(pairings.length, Math.ceil(players / 2));
        for (const { p1, p2 } of pairings) {
          if (p2 === null) {
            assert.ok(!byes.has(p1), `seed ${seed}: player ${p1} got a second bye in round ${round}`);
            byes.add(p1);
          } else {
            assert.ok(!met.has(key(p1, p2)), `seed ${seed}: ${p1} v ${p2} repeated in round ${round}`);
            met.add(key(p1, p2));
          }
        }
        history.push(...play(pairings, rng));
      }
    }
  });
}

test('a random draw ignores the standings but still avoids rematches and repeat byes', () => {
  let topTwoMet = 0;
  for (let seed = 1; seed <= 50; seed++) {
    const rng = seeded(seed);
    const history: Game[] = [];
    const met = new Set<string>();
    const byes = new Set<number>();
    for (let round = 1; round <= 3; round++) {
      const pairings = pairRound(ids(9), history, rng, 'random');
      for (const { p1, p2 } of pairings) {
        if (p2 === null) {
          assert.ok(!byes.has(p1), `seed ${seed}: repeat bye`);
          byes.add(p1);
        } else {
          assert.ok(!met.has(key(p1, p2)), `seed ${seed}: rematch`);
          met.add(key(p1, p2));
        }
      }
      history.push(...play(pairings, rng));
    }
    // Swiss would always put two unbeaten winners together in round two.
    const winners: Game[] = [
      { p1: 1, p2: 3, p1Vp: 90, p2Vp: 10 },
      { p1: 2, p2: 4, p1Vp: 80, p2Vp: 20 },
      { p1: 5, p2: 7, p1Vp: 70, p2Vp: 30 },
      { p1: 6, p2: 8, p1Vp: 60, p2Vp: 40 },
    ];
    const drawn = pairRound(ids(8), winners, seeded(seed), 'random');
    if (drawn.some(({ p1, p2 }) => key(p1, p2!) === '1-2')) topTwoMet += 1;
  }
  assert.ok(topTwoMet < 25, `top two met in ${topTwoMet} of 50 random draws`);
});

test('a full round robin is found even when only one pairing avoids rematches', () => {
  // After two rounds of four players exactly one fresh pairing is left.
  const history: Game[] = [
    { p1: 1, p2: 2, p1Vp: 60, p2Vp: 50 },
    { p1: 3, p2: 4, p1Vp: 60, p2Vp: 50 },
    { p1: 1, p2: 3, p1Vp: 60, p2Vp: 50 },
    { p1: 2, p2: 4, p1Vp: 60, p2Vp: 50 },
  ];
  const pairs = pairRound(ids(4), history).map(({ p1, p2 }) => key(p1, p2!)).sort();
  assert.deepEqual(pairs, ['1-4', '2-3']);
});

test('rematches are allowed only when they cannot be avoided', () => {
  const history: Game[] = [{ p1: 1, p2: 2, p1Vp: 60, p2Vp: 50 }];
  assert.deepEqual(pairRound([1, 2], history), [{ p1: 1, p2: 2 }]);
});

test('dropped players are left out but their past games still count', () => {
  const history: Game[] = [
    { p1: 1, p2: 2, p1Vp: 90, p2Vp: 10 },
    { p1: 3, p2: 4, p1Vp: 80, p2Vp: 20 },
  ];
  const pairings = pairRound([1, 2, 3], history);
  assert.ok(pairings.every(({ p1, p2 }) => p1 !== 4 && p2 !== 4));
  assert.equal(pairings.length, 2);
});
