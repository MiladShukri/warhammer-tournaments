/**
 * Fills the database with a demo event so there is something to look at:
 * `npm run seed`. Safe to run more than once; it skips if the demo exists.
 */
import { loadConfig } from './config.ts';
import { openDb } from './local-db.ts';
import { gameSystem } from './games.ts';
import { addPlayer, createEvent, getEventBySlug, setEventFlag, setMatchResults } from './repo.ts';
import { loadEventState, startNextRound } from './tournament.ts';

const NAMES = [
  'Aldric Venn', 'Brisa Okoro', 'Caspian Holt', 'Dagny Arnesen', 'Emre Tasdemir', 'Freya Lindqvist',
  'Gideon Marsh', 'Hana Kobayashi', 'Idris Bello', 'Jocasta Reyes', 'Kaito Mori', 'Liesel Brandt',
  'Marek Dvorak', 'Niamh Gallagher', 'Osei Mensah', 'Petra Novak',
];
const CLUBS = ['Dice Goblins', 'Northgate Wargamers', 'The Last Turn', ''];

/** Small deterministic generator so the demo looks the same every time. */
function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const config = loadConfig();
if (config.production) {
  throw new Error('Refusing to add demo data: NODE_ENV is "production".');
}
console.log(`Adding demo data to ${config.databaseUrl ? 'the Postgres database in DATABASE_URL' : `the local database in ${config.localDataDir}`}.`);
const db = await openDb(config);
const rng = mulberry32(40000);

if (await getEventBySlug(db, 'winter-muster-gt')) {
  console.log('Demo data is already there. Nothing to do.');
} else {
  const inAMonth = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const todayIso = new Date().toISOString().slice(0, 10);

  const upcoming = await createEvent(db, {
    name: 'Realmgate Rumble',
    game_system: 'aos',
    points_limit: 2000,
    start_date: inAMonth,
    end_date: null,
    location: 'Northgate Community Hall',
    description:
      'A relaxed one-day Age of Sigmar event for 12 players.\n\nDoors open at 9:00, first round at 9:30. Three rounds, lunch included.\n\nBring your army, two copies of your list, dice and a tape measure.',
    rounds_planned: 3,
    capacity: 12,
    bye_vp: 0,
    pairing_mode: 'swiss',
  });
  await setEventFlag(db, upcoming.id, 'published', true);
  await setEventFlag(db, upcoming.id, 'registration_open', true);
  const aosFactions = gameSystem('aos')!.factions;
  for (const name of NAMES.slice(0, 5)) {
    await addPlayer(db, upcoming.id, {
      name,
      email: '',
      faction: aosFactions[Math.floor(rng() * aosFactions.length)],
      club: CLUBS[Math.floor(rng() * CLUBS.length)],
      army_list: '',
    }, 'registered');
  }

  const running = await createEvent(db, {
    name: 'Winter Muster GT',
    game_system: '40k',
    points_limit: 2000,
    start_date: todayIso,
    end_date: null,
    location: 'The Last Turn Gaming Cafe',
    description:
      'Sixteen players, four rounds of Warhammer 40,000 at 2,000 points.\n\nSwiss pairings, with ties broken on total victory points.',
    rounds_planned: 4,
    capacity: 16,
    bye_vp: 0,
    pairing_mode: 'swiss',
  });
  await setEventFlag(db, running.id, 'published', true);
  await setEventFlag(db, running.id, 'lists_public', true);
  const factions = gameSystem('40k')!.factions;
  for (const name of NAMES) {
    const faction = factions[Math.floor(rng() * factions.length)];
    await addPlayer(db, running.id, {
      name,
      email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`,
      faction,
      club: CLUBS[Math.floor(rng() * CLUBS.length)],
      army_list: `${faction} (2,000 points)\n\nCHARACTERS\n  Warlord\n\nBATTLELINE\n  Two units\n\nOTHER\n  The rest of the army`,
    }, 'registered');
  }

  // Play two full rounds and leave the third half reported.
  for (let round = 1; round <= 3; round++) {
    const result = await startNextRound(db, running.id, rng);
    if (!result.ok) throw new Error(result.error);
    const games = (await loadEventState(db, running)).matches.filter(
      (match) => match.round_number === round && match.player2_id !== null,
    );
    await setMatchResults(
      db,
      games
        .filter((_, index) => !(round === 3 && index % 2 === 1))
        .map((match) => ({
          matchId: match.id,
          p1Vp: 40 + Math.floor(rng() * 56),
          p2Vp: 40 + Math.floor(rng() * 56),
        })),
    );
  }
  console.log('Added two demo events: Winter Muster GT and Realmgate Rumble.');
}
await db.close();
