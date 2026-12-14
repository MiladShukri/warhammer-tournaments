import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import type { Config } from '../src/config.ts';
import { postgresOptions, SCHEMA, type Db } from '../src/db.ts';
import { openDb } from '../src/local-db.ts';
import { localExtras } from '../src/local.ts';
import { getEventBySlug, listPlayers, setEventFlag } from '../src/repo.ts';
import { createApp } from '../src/site.ts';
import { loadEventState } from '../src/tournament.ts';

/**
 * Runs against an in-memory embedded Postgres by default. Set
 * TEST_DATABASE_URL to run the same tests against a real server
 * (its `tournament` schema is emptied before every test).
 */
const config: Config = {
  siteName: 'Test Muster',
  port: 0,
  databaseUrl: process.env.TEST_DATABASE_URL ?? '',
  databaseCaCert: '',
  localDataDir: '',
  adminPassword: 'correct horse battery',
  sessionSecret: 'test-secret',
  production: false,
  trustProxy: false,
};

const ORIGIN = 'http://localhost';
let db: Db;
let app: ReturnType<typeof createApp>;

before(async () => {
  db = await openDb(config);
});

beforeEach(async () => {
  await db.exec(`TRUNCATE ${SCHEMA}.events RESTART IDENTITY CASCADE`);
  // A fresh app each time so rate limits do not carry over between tests.
  app = createApp(db, config, localExtras());
});

after(async () => {
  await db.close();
});

function get(path: string, cookie = ''): Promise<Response> {
  return Promise.resolve(app.request(`${ORIGIN}${path}`, { headers: { cookie } }));
}

function post(path: string, fields: Record<string, string>, cookie = '', origin = ORIGIN): Promise<Response> {
  return Promise.resolve(
    app.request(`${ORIGIN}${path}`, {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    }),
  );
}

async function login(): Promise<string> {
  const response = await post('/admin/login', { password: config.adminPassword });
  assert.equal(response.status, 303);
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith('organiser='));
  assert.ok(cookie, 'login sets a session cookie');
  return cookie.split(';')[0];
}

const EVENT = {
  name: 'Winter Muster',
  game_system: '40k',
  points_limit: '2000',
  rounds_planned: '3',
  start_date: '2027-01-16',
  end_date: '',
  location: 'Town Hall',
  capacity: '',
  bye_vp: '0',
  pairing_mode: 'swiss',
  description: 'Three rounds.',
};

const ENTRY = { name: 'Ada', email: '', faction: '', club: '', army_list: '', website: '' };

async function createEvent(session: string, overrides: Record<string, string> = {}): Promise<number> {
  const response = await post('/admin/events', { ...EVENT, ...overrides }, session);
  assert.equal(response.status, 303);
  return Number(response.headers.get('location')!.split('/').pop());
}

async function publish(session: string, id: number, flags = ['published', 'registration_open']): Promise<void> {
  for (const flag of flags) {
    const response = await post(`/admin/events/${id}/flags`, { flag, value: '1' }, session);
    assert.equal(response.status, 303);
  }
}

const event = async () => (await getEventBySlug(db, 'winter-muster'))!;
const playerNames = async (id: number) => (await listPlayers(db, id)).map((player) => player.name);

test('the home page loads with security headers', async () => {
  const response = await get('/');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Test Muster/);
  assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  // Browsers only send a usable Origin header on form posts under this policy.
  assert.equal(response.headers.get('referrer-policy'), 'same-origin');
});

test('static files are served from the public folder', async () => {
  const response = await get('/static/styles.css');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/css/);
});

test('the organiser area needs a login', async () => {
  for (const path of ['/admin', '/admin/events/new', '/admin/events/1']) {
    const response = await get(path);
    assert.equal(response.status, 303, path);
    assert.equal(response.headers.get('location'), '/admin/login');
  }
  assert.equal((await post('/admin/events', EVENT)).status, 303);
  assert.equal(await event(), undefined);
});

test('a wrong password is rejected and repeated guesses are locked out', async () => {
  for (let attempt = 0; attempt < 10; attempt++) {
    assert.equal((await post('/admin/login', { password: 'nope' })).status, 401);
  }
  assert.equal((await post('/admin/login', { password: config.adminPassword })).status, 429);
});

test('a forged or expired session cookie does not grant access', async () => {
  assert.equal((await get('/admin', 'organiser=9999999999.forged')).status, 303);
});

test('posts from another site are blocked', async () => {
  for (const origin of ['https://evil.example', 'null']) {
    const response = await post('/admin/login', { password: config.adminPassword }, '', origin);
    assert.equal(response.status, 403, origin);
  }
});

test('draft events are hidden from the public until published', async () => {
  const session = await login();
  const id = await createEvent(session);
  assert.equal((await get('/events/winter-muster')).status, 404);
  assert.doesNotMatch(await (await get('/')).text(), /Winter Muster/);
  assert.equal((await get('/events/winter-muster', session)).status, 200);

  await publish(session, id, ['published']);
  assert.equal((await get('/events/winter-muster')).status, 200);
  assert.match(await (await get('/')).text(), /Winter Muster/);
});

test('events with the same name get different links', async () => {
  const session = await login();
  await createEvent(session);
  await createEvent(session);
  await createEvent(session);
  assert.ok(await getEventBySlug(db, 'winter-muster-2'));
  assert.ok(await getEventBySlug(db, 'winter-muster-3'));
});

test('an invalid event form is shown again with errors', async () => {
  const session = await login();
  const response = await post('/admin/events', { ...EVENT, name: '', end_date: '2027-01-01' }, session);
  assert.equal(response.status, 422);
  const body = await response.text();
  assert.match(body, /Give the event a name/);
  assert.match(body, /end date cannot be before/);
});

test('players can register, and input is escaped', async () => {
  const session = await login();
  await publish(session, await createEvent(session));

  const response = await post('/events/winter-muster/register', {
    ...ENTRY,
    name: '<script>alert(1)</script>',
    email: 'player@example.com',
    faction: 'Orks',
    army_list: 'Boyz',
  });
  assert.equal(response.status, 303);
  const roster = await (await get(response.headers.get('location')!)).text();
  assert.match(roster, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(roster, /<script>alert/);
  assert.doesNotMatch(roster, /player@example\.com/, 'email stays private');
});

test('registration rejects duplicates, bad input and closed events', async () => {
  const session = await login();
  const id = await createEvent(session);
  await publish(session, id);

  assert.equal((await post('/events/winter-muster/register', ENTRY)).status, 303);
  assert.equal((await post('/events/winter-muster/register', { ...ENTRY, name: 'ada' })).status, 422);
  assert.equal((await post('/events/winter-muster/register', { ...ENTRY, name: '' })).status, 422);
  assert.equal((await post('/events/winter-muster/register', { ...ENTRY, name: 'Bo', email: 'nope' })).status, 422);

  // A filled honeypot looks like success but stores nothing.
  assert.equal((await post('/events/winter-muster/register', { ...ENTRY, name: 'Bot', website: 'x' })).status, 303);

  await post(`/admin/events/${id}/flags`, { flag: 'registration_open', value: '0' }, session);
  await post('/events/winter-muster/register', { ...ENTRY, name: 'Late' });
  assert.deepEqual(await playerNames(id), ['Ada']);
});

test('sign-ups past the cap join the waiting list', async () => {
  const session = await login();
  const id = await createEvent(session, { capacity: '2' });
  await publish(session, id);
  for (const name of ['Ada', 'Bo', 'Cy']) {
    await post('/events/winter-muster/register', { ...ENTRY, name });
  }
  const statuses = Object.fromEntries((await listPlayers(db, id)).map((player) => [player.name, player.status]));
  assert.deepEqual(statuses, { Ada: 'registered', Bo: 'registered', Cy: 'waitlist' });
});

test('sign-ups arriving at the same moment cannot both take the last place', async () => {
  const session = await login();
  const id = await createEvent(session, { capacity: '2' });
  await publish(session, id);
  await post('/events/winter-muster/register', { ...ENTRY, name: 'Ada' });

  const responses = await Promise.all(
    ['Bo', 'Cy', 'Di', 'Ed'].map((name) => post('/events/winter-muster/register', { ...ENTRY, name })),
  );
  assert.deepEqual(responses.map((response) => response.status), [303, 303, 303, 303]);
  const players = await listPlayers(db, id);
  assert.equal(players.filter((player) => player.status === 'registered').length, 2);
  assert.equal(players.filter((player) => player.status === 'waitlist').length, 3);
});

test('the same name submitted twice at once is only stored once', async () => {
  const session = await login();
  const id = await createEvent(session);
  await publish(session, id);
  const responses = await Promise.all([
    post('/events/winter-muster/register', ENTRY),
    post('/events/winter-muster/register', ENTRY),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [303, 422]);
  assert.deepEqual(await playerNames(id), ['Ada']);
});

test('army lists stay hidden until the organiser publishes them', async () => {
  const session = await login();
  const id = await createEvent(session);
  await publish(session, id);
  await post('/events/winter-muster/register', { ...ENTRY, army_list: 'SECRET TECH' });
  const playerId = (await listPlayers(db, id))[0].id;
  const path = `/events/winter-muster/players/${playerId}`;

  assert.doesNotMatch(await (await get(path)).text(), /SECRET TECH/);
  assert.match(await (await get(path, session)).text(), /SECRET TECH/);
  await setEventFlag(db, id, 'lists_public', true);
  assert.match(await (await get(path)).text(), /SECRET TECH/);
});

test('a full event: pair rounds, enter results, read the standings', async () => {
  const session = await login();
  const id = await createEvent(session, { rounds_planned: '2' });
  await publish(session, id);
  for (const name of ['Ada', 'Bo', 'Cy', 'Di', 'Ed']) {
    const response = await post(`/admin/events/${id}/players`, { name, email: '', faction: 'Orks', club: '', army_list: '' }, session);
    assert.equal(response.status, 303);
  }

  // Round one.
  assert.equal((await post(`/admin/events/${id}/rounds`, {}, session)).status, 303);
  let state = await loadEventState(db, await event());
  assert.equal(state.rounds.length, 1);
  assert.equal(state.matches.length, 3);
  assert.equal(state.matches.filter((match) => match.player2_id === null).length, 1);
  assert.equal(state.matches.at(-1)!.player2_id, null, 'the bye is listed last');
  assert.equal((await event()).registration_open, false, 'registration closes when round one is paired');

  // Round two cannot start while results are missing.
  await post(`/admin/events/${id}/rounds`, {}, session);
  assert.equal((await loadEventState(db, await event())).rounds.length, 1);

  // A half-entered game is rejected; complete ones are saved.
  const games = state.matches.filter((match) => match.player2_id !== null);
  await post(`/admin/events/${id}/rounds/1/results`, {
    [`m${games[0].id}_p1`]: '80', [`m${games[0].id}_p2`]: '55',
    [`m${games[1].id}_p1`]: '70', [`m${games[1].id}_p2`]: '',
  }, session);
  state = await loadEventState(db, await event());
  assert.deepEqual([state.matches[0].p1_vp, state.matches[0].p2_vp], [80, 55]);
  assert.equal(state.matches[1].p1_vp, null);

  await post(`/admin/events/${id}/rounds/1/results`, {
    [`m${games[0].id}_p1`]: '80', [`m${games[0].id}_p2`]: '55',
    [`m${games[1].id}_p1`]: '70', [`m${games[1].id}_p2`]: '70',
  }, session);

  // Clearing both scores removes a result entered by mistake.
  await post(`/admin/events/${id}/rounds/1/results`, {
    [`m${games[0].id}_p1`]: '80', [`m${games[0].id}_p2`]: '55',
    [`m${games[1].id}_p1`]: '', [`m${games[1].id}_p2`]: '',
  }, session);
  assert.equal((await loadEventState(db, await event())).matches[1].p1_vp, null);
  await post(`/admin/events/${id}/rounds/1/results`, {
    [`m${games[0].id}_p1`]: '80', [`m${games[0].id}_p2`]: '55',
    [`m${games[1].id}_p1`]: '70', [`m${games[1].id}_p2`]: '70',
  }, session);

  // Round two, then no third round because only two were planned.
  await post(`/admin/events/${id}/rounds`, {}, session);
  await post(`/admin/events/${id}/rounds`, {}, session);
  state = await loadEventState(db, await event());
  assert.equal(state.rounds.length, 2);
  const firstByeId = state.matches.find((match) => match.round_number === 1 && match.player2_id === null)!.player1_id;
  const secondBye = state.matches.find((match) => match.round_number === 2 && match.player2_id === null)!;
  assert.notEqual(secondBye.player1_id, firstByeId, 'nobody gets two byes');

  const standings = await (await get('/events/winter-muster/standings')).text();
  assert.match(standings, /Round 2 is in progress/);
  const winner = state.playersById.get(games[0].player1_id)!.name;
  assert.match(standings, new RegExp(winner));

  // Only the latest round can be deleted.
  await post(`/admin/events/${id}/rounds/1/delete`, {}, session);
  assert.equal((await loadEventState(db, await event())).rounds.length, 2);
  await post(`/admin/events/${id}/rounds/2/delete`, {}, session);
  assert.equal((await loadEventState(db, await event())).rounds.length, 1);

  // Players who have played can be dropped but not deleted.
  const played = games[0].player1_id;
  await post(`/admin/events/${id}/players/${played}/action`, { action: 'delete' }, session);
  assert.ok((await listPlayers(db, id)).some((player) => player.id === played));
  await post(`/admin/events/${id}/players/${played}/action`, { action: 'drop' }, session);
  assert.equal((await listPlayers(db, id)).find((player) => player.id === played)!.status, 'dropped');

  // Check-in and payment can be switched on and off.
  await post(`/admin/events/${id}/players/${played}/action`, { action: 'check_in' }, session);
  await post(`/admin/events/${id}/players/${played}/action`, { action: 'paid' }, session);
  let row = (await listPlayers(db, id)).find((player) => player.id === played)!;
  assert.deepEqual([row.checked_in, row.paid], [true, true]);
  await post(`/admin/events/${id}/players/${played}/action`, { action: 'unpaid' }, session);
  row = (await listPlayers(db, id)).find((player) => player.id === played)!;
  assert.deepEqual([row.checked_in, row.paid], [true, false]);

  // The public and organiser pages all render.
  for (const path of ['', '/players', '/pairings', '/pairings?round=1', '/standings', `/players/${played}`]) {
    assert.equal((await get(`/events/winter-muster${path}`)).status, 200, path);
  }
  for (const path of ['/admin', `/admin/events/${id}`, `/admin/events/${id}/edit`, `/admin/events/${id}/players/${played}`]) {
    assert.equal((await get(path, session)).status, 200, path);
  }

  // Editing a player cannot take another player's name.
  const edit = { name: 'Bo', email: '', faction: '', club: '', army_list: '', status: 'registered' };
  const other = (await listPlayers(db, id)).find((player) => player.name === 'Cy')!;
  assert.equal((await post(`/admin/events/${id}/players/${other.id}`, edit, session)).status, 422);
  assert.equal((await post(`/admin/events/${id}/players/${other.id}`, { ...edit, name: 'Cyrus' }, session)).status, 303);
  assert.ok((await playerNames(id)).includes('Cyrus'));

  // The CSV export defuses spreadsheet formulas.
  await post(`/admin/events/${id}/players`, { name: '=SUM(A1)', email: '', faction: '', club: '', army_list: '' }, session);
  const csv = await (await get(`/admin/events/${id}/players.csv`, session)).text();
  assert.match(csv, /"'=SUM\(A1\)"/);

  // Deleting the event removes everything.
  assert.equal((await post(`/admin/events/${id}/delete`, {}, session)).status, 303);
  assert.equal(await event(), undefined);
  assert.equal((await listPlayers(db, id)).length, 0);
});

test('pressing the pair button twice at once creates one round, not two', async () => {
  const session = await login();
  const id = await createEvent(session);
  for (const name of ['Ada', 'Bo', 'Cy', 'Di']) {
    await post(`/admin/events/${id}/players`, { name, email: '', faction: '', club: '', army_list: '' }, session);
  }
  await Promise.all([
    post(`/admin/events/${id}/rounds`, {}, session),
    post(`/admin/events/${id}/rounds`, {}, session),
    post(`/admin/events/${id}/rounds`, {}, session),
  ]);
  const state = await loadEventState(db, await event());
  assert.equal(state.rounds.length, 1);
  assert.equal(state.matches.length, 2);
});

test('an event can be set to a random draw every round', async () => {
  const session = await login();
  const id = await createEvent(session, { pairing_mode: 'random' });
  assert.equal((await event()).pairing_mode, 'random');
  await publish(session, id, ['published']);
  assert.match(await (await get('/events/winter-muster')).text(), /random draw each round/);
  assert.equal((await post('/admin/events', { ...EVENT, pairing_mode: 'knockout' }, session)).status, 422);
});

test('unknown pages return a 404 page', async () => {
  const response = await get('/nope');
  assert.equal(response.status, 404);
  assert.match(await response.text(), /Page not found/);
  assert.equal((await get('/events/winter-muster/players/99999999999999999999')).status, 404);
});

test('database connections are encrypted unless the server is on this machine', () => {
  const supabase = 'postgres://postgres.abc:pw@aws-0-eu-west-2.pooler.supabase.com:6543/postgres';

  // The URL's own sslmode is removed so it cannot override the settings below.
  const fromIntegration = postgresOptions(`${supabase}?sslmode=require&supa=base-pooler.x`, '');
  assert.deepEqual(fromIntegration.ssl, { rejectUnauthorized: false });
  assert.doesNotMatch(fromIntegration.connectionString!, /sslmode/);
  assert.match(fromIntegration.connectionString!, /supa=base-pooler\.x/);

  assert.deepEqual(postgresOptions(supabase, '').ssl, { rejectUnauthorized: false });
  assert.deepEqual(postgresOptions(supabase, 'PEM').ssl, { ca: 'PEM', rejectUnauthorized: true });
  assert.equal(postgresOptions('postgres://u:p@localhost:5432/db', '').ssl, false);
  assert.equal(postgresOptions('postgres://u:p@db.example.com/db?sslmode=disable', '').ssl, false);
});
