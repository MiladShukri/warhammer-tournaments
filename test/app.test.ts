import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import type { Config } from '../src/config.ts';
import { postgresOptions, SCHEMA, type Db } from '../src/db.ts';
import { openDb } from '../src/local-db.ts';
import { localExtras } from '../src/local.ts';
import { getEventBySlug, listPlayers, setEventFlag } from '../src/repo.ts';
import { createApp } from '../src/site.ts';
import { loadEventState } from '../src/tournament.ts';
import { isFestive } from '../src/views/festive.ts';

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
  assetVersion: 'v123',
  festive: 'off',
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

const isoDate = (daysFromNow: number) => new Date(Date.now() + daysFromNow * 86_400_000).toISOString().slice(0, 10);

const EVENT = {
  name: 'Winter Muster',
  game_system: '40k',
  points_limit: '2000',
  rounds_planned: '3',
  start_date: isoDate(30),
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

test('the Christmas decorations go up for December and come down after Twelfth Night', () => {
  const on = (date: string) => isFestive('auto', new Date(`${date}T12:00:00Z`));
  assert.deepEqual(
    ['2026-11-30', '2026-12-01', '2026-12-25', '2026-12-31', '2027-01-06', '2027-01-07', '2027-07-01'].map(on),
    [false, true, true, true, true, false, false],
  );
  assert.equal(isFestive('on', new Date('2027-07-01T12:00:00Z')), true);
  assert.equal(isFestive('off', new Date('2026-12-25T12:00:00Z')), false);
});

test('decorations appear on every page when they are up, and nowhere when they are not', async () => {
  const plain = await (await get('/')).text();
  assert.doesNotMatch(plain, /festive/);

  const decorated = createApp(db, { ...config, festive: 'on' }, localExtras());
  for (const path of ['/', '/admin/login', '/no-such-page']) {
    const body = await (await decorated.request(`${ORIGIN}${path}`)).text();
    assert.match(body, /<body class="festive">/, path);
    assert.match(body, /class="festive-scene"/, path);
    assert.match(body, /class="fairy-lights"/, path);
    // The site's security policy forbids inline styles, so the drawings must not use any.
    assert.doesNotMatch(body, /\sstyle=/, path);
  }
  assert.match(await (await decorated.request(`${ORIGIN}/`)).text(), /Merry Christmas/);
});

test('static files are served from the public folder', async () => {
  const response = await get('/static/styles.css');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/css/);
});

test('the home page advertises the show match with its poster', async () => {
  const home = await (await get('/')).text();
  assert.match(home, /Show match/);
  assert.match(home, /Kieran <span class="show-match__vs">vs<\/span> Ryan/);
  assert.match(home, /src="\/static\/show-match\.webp"/);

  const poster = await get('/static/show-match.webp');
  assert.equal(poster.status, 200);
  assert.match(poster.headers.get('content-type') ?? '', /image\/webp/);
});

test('pages never pair with a stylesheet or script cached from an older release', async () => {
  // Each release gives the files a new address...
  const home = await (await get('/')).text();
  for (const file of ['styles.css', 'app.js', 'draw.js']) {
    assert.ok(home.includes(`/static/${file}?v=v123"`), file);
    // ...and the local server tells browsers to check before reusing a copy.
    const response = await get(`/static/${file}?v=v123`);
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get('cache-control'), 'no-cache', file);
  }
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
  const response = await post('/admin/events', { ...EVENT, name: '', end_date: '2000-01-01' }, session);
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
  for (const path of [response.headers.get('location')!, '/events/winter-muster/players']) {
    const body = await (await get(path)).text();
    assert.match(body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/, path);
    assert.doesNotMatch(body, /<script>alert/, path);
  }
  const roster = await (await get('/events/winter-muster/players')).text();
  assert.doesNotMatch(roster, /player@example\.com/, 'email stays private');
});

/** Registers a player and returns the path of their private entry page. */
async function register(fields: Partial<typeof ENTRY> = {}): Promise<string> {
  const response = await post('/events/winter-muster/register', { ...ENTRY, ...fields });
  assert.equal(response.status, 303);
  const location = response.headers.get('location')!;
  assert.match(location, /^\/events\/winter-muster\/entry\/[\w-]{20,}\?new=1$/);
  return location.replace('?new=1', '');
}

test('players can change their own entry with their private link', async () => {
  const session = await login();
  const id = await createEvent(session);
  await publish(session, id);
  const entry = await register({ army_list: 'First draft' });

  const welcome = await get(`${entry}?new=1`);
  assert.equal(welcome.status, 200);
  assert.equal(welcome.headers.get('cache-control'), 'no-store');
  const page = await welcome.text();
  assert.match(page, /You're in, Ada/);
  assert.match(page, new RegExp(`value="http://localhost${entry}"`), 'shows the link to keep');
  assert.match(page, /First draft/);

  const saved = await post(entry, { email: 'ada@example.com', faction: 'Orks', club: 'Dice Goblins', army_list: 'Final list', name: 'Someone Else' });
  assert.equal(saved.status, 303);
  assert.equal(saved.headers.get('location'), entry);
  const [player] = await listPlayers(db, id);
  assert.deepEqual(
    [player.name, player.email, player.faction, player.club, player.army_list],
    ['Ada', 'ada@example.com', 'Orks', 'Dice Goblins', 'Final list'],
    'everything but the name can be changed',
  );
  assert.equal(player.status, 'registered');

  assert.equal((await post(entry, { email: 'not-an-email', faction: '', club: '', army_list: '' })).status, 422);
  assert.equal((await listPlayers(db, id))[0].army_list, 'Final list');
});

test('a private link only opens its own entry', async () => {
  const session = await login();
  await publish(session, await createEvent(session));
  const other = await createEvent(session, { name: 'Other Event' });
  await publish(session, other);
  const entry = await register();
  const token = entry.split('/').pop()!;

  assert.equal((await get('/events/winter-muster/entry/not-a-real-token')).status, 404);
  assert.equal((await post('/events/winter-muster/entry/not-a-real-token', { army_list: 'x' })).status, 404);
  assert.equal((await get(`/events/other-event/entry/${token}`)).status, 404);
  const [player] = await listPlayers(db, (await event()).id);
  assert.notEqual(player.edit_token_hash, token, 'only a hash of the link is stored');
  assert.doesNotMatch(await (await get('/events/winter-muster/players')).text(), new RegExp(token));
});

test('entries lock on the start day, when play begins, and when a player is dropped', async () => {
  const session = await login();
  const change = { email: '', faction: '', club: '', army_list: 'Sneaky late change' };
  const list = async (id: number) => (await listPlayers(db, id)).find((player) => player.name === 'Ada')!.army_list;

  // Starts today: already locked.
  const today = await createEvent(session, { start_date: isoDate(0) });
  await publish(session, today);
  let entry = await register();
  assert.equal((await post(entry, change)).status, 409);
  assert.match(await (await get(entry)).text(), /Entries locked on the day the event started/);
  assert.equal(await list(today), '');
  await post(`/admin/events/${today}/delete`, {}, session);

  // Starts tomorrow: open until round one is paired.
  const soon = await createEvent(session, { start_date: isoDate(1) });
  await publish(session, soon);
  entry = await register();
  await register({ name: 'Bo' });
  assert.equal((await post(entry, { ...change, army_list: 'In time' })).status, 303);
  await post(`/admin/events/${soon}/rounds`, {}, session);
  assert.equal((await post(entry, change)).status, 409);
  assert.equal(await list(soon), 'In time');

  // The organiser is never locked out, even once play has begun.
  const paired = (await listPlayers(db, soon)).find((player) => player.name === 'Ada')!;
  const fixed = await post(`/admin/events/${soon}/players/${paired.id}`, { name: 'Ada', email: '', faction: '', club: '', army_list: 'Organiser fix', status: 'registered' }, session);
  assert.equal(fixed.status, 303);
  assert.equal(await list(soon), 'Organiser fix');
  await post(`/admin/events/${soon}/delete`, {}, session);

  // Dropped players cannot edit either.
  const later = await createEvent(session);
  await publish(session, later);
  entry = await register();
  const ada = (await listPlayers(db, later))[0];
  await post(`/admin/events/${later}/players/${ada.id}/action`, { action: 'drop' }, session);
  assert.equal((await post(entry, change)).status, 409);
});

test('the organiser can issue a new link, which replaces the old one', async () => {
  const session = await login();
  const id = await createEvent(session);
  await publish(session, id);
  const oldEntry = await register();
  const ada = (await listPlayers(db, id))[0];

  assert.equal((await post(`/admin/events/${id}/players/${ada.id}/link`, {})).status, 303, 'needs a login');
  const response = await post(`/admin/events/${id}/players/${ada.id}/link`, {}, session);
  assert.equal(response.status, 200);
  const newEntry = (await response.text()).match(/value="http:\/\/localhost(\/events\/winter-muster\/entry\/[\w-]+)"/)?.[1];
  assert.ok(newEntry, 'the new link is shown to the organiser');
  assert.notEqual(newEntry, oldEntry);

  assert.equal((await get(oldEntry)).status, 404, 'the old link stops working');
  assert.equal((await get(newEntry)).status, 200);

  // Players the organiser added by hand start with no link and can be given one.
  await post(`/admin/events/${id}/players`, { name: 'Bo', email: '', faction: '', club: '', army_list: '' }, session);
  const bo = (await listPlayers(db, id)).find((player) => player.name === 'Bo')!;
  assert.equal(bo.edit_token_hash, null);
  assert.equal((await post(`/admin/events/${id}/players/${bo.id}/link`, {}, session)).status, 200);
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

const addByHand = (session: string, id: number, name: string) =>
  post(`/admin/events/${id}/players`, { name, email: '', faction: '', club: '', army_list: '' }, session);

/** The latest round as "A v B" lines in table order, with a bye shown as "A bye". */
async function roundGames(): Promise<{ table: number | null; game: string; scores: (number | null)[] }[]> {
  const state = await loadEventState(db, await event());
  const name = (id: number) => state.playersById.get(id)!.name;
  return state.matches
    .filter((match) => match.round_number === state.rounds.length)
    .map((match) => ({
      table: match.table_number,
      game: match.player2_id === null ? `${name(match.player1_id)} bye` : [name(match.player1_id), name(match.player2_id)].sort().join(' v '),
      scores: [match.p1_vp, match.p2_vp],
    }));
}

test('two players who join after round one is paired get a game against each other', async () => {
  const session = await login();
  const id = await createEvent(session);
  await publish(session, id);
  for (const name of ['Ada', 'Bo', 'Cy', 'Di', 'Ed', 'Fay', 'Gus', 'Hal']) await addByHand(session, id, name);
  await post(`/admin/events/${id}/rounds`, {}, session);
  const before = await roundGames();
  assert.equal(before.length, 4);

  // One result is already in when the latecomers turn up.
  const first = (await loadEventState(db, await event())).matches[0];
  await post(`/admin/events/${id}/rounds/1/results`, { [`m${first.id}_p1`]: '60', [`m${first.id}_p2`]: '40' }, session);
  const drawn = await roundGames();

  // Nothing to do until someone new is added.
  let page = await (await get(`/admin/events/${id}`, session)).text();
  assert.doesNotMatch(page, /rounds\/late/);
  await post(`/admin/events/${id}/rounds/late`, {}, session);
  assert.equal((await roundGames()).length, 4);

  await addByHand(session, id, 'Ivy');
  await addByHand(session, id, 'Jon');
  page = await (await get(`/admin/events/${id}`, session)).text();
  assert.match(page, /<strong>Ivy and Jon<\/strong> have no game in round 1/);
  assert.match(page, /Add them to round 1/);

  assert.equal((await post(`/admin/events/${id}/rounds/late`, {}, session)).status, 303);
  const after = await roundGames();
  assert.deepEqual(after.slice(0, 4), drawn, 'the games already drawn, and the result entered, are untouched');
  assert.deepEqual(after[4], { table: 5, game: 'Ivy v Jon', scores: [null, null] });

  // Everyone can see the new table, and pressing again changes nothing.
  assert.match(await (await get('/events/winter-muster/pairings')).text(), /Ivy[\s\S]*Jon|Jon[\s\S]*Ivy/);
  page = await (await get(`/admin/events/${id}`, session)).text();
  assert.doesNotMatch(page, /rounds\/late/);
  await post(`/admin/events/${id}/rounds/late`, {}, session);
  assert.equal((await roundGames()).length, 5);

  // The round then finishes as normal and round two pairs all ten.
  const state = await loadEventState(db, await event());
  const scores: Record<string, string> = {};
  for (const match of state.matches) Object.assign(scores, { [`m${match.id}_p1`]: '60', [`m${match.id}_p2`]: '40' });
  await post(`/admin/events/${id}/rounds/1/results`, scores, session);
  await post(`/admin/events/${id}/rounds`, {}, session);
  const two = await roundGames();
  assert.equal(two.length, 5);
  assert.equal(two.every((game) => game.table !== null), true);
});

test('a single late player takes on whoever has the bye, or takes the bye', async () => {
  const session = await login();
  const id = await createEvent(session, { bye_vp: '50' });
  await publish(session, id);
  for (const name of ['Ada', 'Bo', 'Cy']) await addByHand(session, id, name);
  await post(`/admin/events/${id}/rounds`, {}, session);
  const [game, bye] = await roundGames();
  assert.match(bye.game, / bye$/);
  assert.deepEqual(bye.scores, [50, null]);
  const resting = bye.game.replace(' bye', '');

  // With a bye in the round, the late player gets a real game against that player.
  await addByHand(session, id, 'Zed');
  await post(`/admin/events/${id}/rounds/late`, {}, session);
  assert.deepEqual(await roundGames(), [
    game,
    { table: 2, game: [resting, 'Zed'].sort().join(' v '), scores: [null, null] },
  ]);

  // With no bye in the round, the next late player gets one.
  await addByHand(session, id, 'Yan');
  await post(`/admin/events/${id}/rounds/late`, {}, session);
  assert.deepEqual((await roundGames())[2], { table: null, game: 'Yan bye', scores: [50, null] });
});

test('late players wait until a live draw is over', async () => {
  const session = await login();
  const { id } = await eventWithPlayers(session, ['Ada', 'Bo', 'Cy', 'Di']);
  await draw(session, id, 'start');
  await draw(session, id, 'next');
  await addByHand(session, id, 'Ivy');
  await addByHand(session, id, 'Jon');

  assert.match(await (await get(`/admin/events/${id}`, session)).text(), /Finish the live draw first/);
  await post(`/admin/events/${id}/rounds/late`, {}, session);
  assert.equal((await roundGames()).length, 2);

  await draw(session, id, 'all');
  await post(`/admin/events/${id}/rounds/late`, {}, session);
  assert.deepEqual((await roundGames())[2], { table: 3, game: 'Ivy v Jon', scores: [null, null] });
});

test('only the organiser can add late players to a round', async () => {
  const session = await login();
  const id = await createEvent(session);
  await publish(session, id);
  for (const name of ['Ada', 'Bo']) await addByHand(session, id, name);
  await post(`/admin/events/${id}/rounds`, {}, session);
  await addByHand(session, id, 'Ivy');
  await addByHand(session, id, 'Jon');
  await post(`/admin/events/${id}/rounds/late`, {});
  assert.equal((await roundGames()).length, 1);
});

/** Presses Delete for a player and returns the organiser page that follows, message included. */
const removeByName = async (session: string, id: number, name: string): Promise<string> => {
  const player = (await listPlayers(db, id)).find((p) => p.name === name)!;
  const response = await post(`/admin/events/${id}/players/${player.id}/action`, { action: 'delete' }, session);
  const message = response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
  return (await get(`/admin/events/${id}`, `${session}; ${message}`)).text();
};

test('late players can be taken out again before their game is played', async () => {
  const session = await login();
  const id = await createEvent(session);
  await publish(session, id);
  for (const name of ['Ada', 'Bo', 'Cy', 'Di']) await addByHand(session, id, name);
  await post(`/admin/events/${id}/rounds`, {}, session);
  const drawn = await roundGames();
  await addByHand(session, id, 'Ivy');
  await addByHand(session, id, 'Jon');
  await post(`/admin/events/${id}/rounds/late`, {}, session);
  assert.equal((await roundGames()).length, 3);

  // Removing one takes their unplayed game with them and leaves the other without one.
  const page = await removeByName(session, id, 'Ivy');
  assert.deepEqual(await roundGames(), drawn);
  assert.deepEqual(await playerNames(id), ['Ada', 'Bo', 'Cy', 'Di', 'Jon']);
  assert.match(page, /Ivy was deleted\. Their unplayed round 1 game was removed, so Jon now has no game/);
  assert.match(page, /<strong>Jon<\/strong> has no game in round 1/);

  await removeByName(session, id, 'Jon');
  assert.deepEqual(await playerNames(id), ['Ada', 'Bo', 'Cy', 'Di']);
  assert.deepEqual(await roundGames(), drawn, 'the original games are exactly as they were');
  assert.doesNotMatch(await (await get(`/admin/events/${id}`, session)).text(), /rounds\/late/);

  // The event carries on as if they had never joined.
  const state = await loadEventState(db, await event());
  const scores: Record<string, string> = {};
  for (const match of state.matches) Object.assign(scores, { [`m${match.id}_p1`]: '60', [`m${match.id}_p2`]: '40' });
  await post(`/admin/events/${id}/rounds/1/results`, scores, session);
  await post(`/admin/events/${id}/rounds`, {}, session);
  assert.equal((await roundGames()).length, 2);
  assert.equal((await loadEventState(db, await event())).standings.length, 4);
});

test('a player with a result on the board cannot be deleted, only dropped', async () => {
  const session = await login();
  const id = await createEvent(session);
  await publish(session, id);
  for (const name of ['Ada', 'Bo']) await addByHand(session, id, name);
  await post(`/admin/events/${id}/rounds`, {}, session);
  const [match] = (await loadEventState(db, await event())).matches;
  await post(`/admin/events/${id}/rounds/1/results`, { [`m${match.id}_p1`]: '60', [`m${match.id}_p2`]: '40' }, session);

  let page = await (await get(`/admin/events/${id}`, session)).text();
  assert.doesNotMatch(page, /name="action" value="delete"/);
  assert.match(await removeByName(session, id, 'Ada'), /Ada has a round 1 result/);
  assert.deepEqual(await playerNames(id), ['Ada', 'Bo']);
  assert.equal((await roundGames()).length, 1);

  // Clearing the scores makes it an unplayed game again.
  await post(`/admin/events/${id}/rounds/1/results`, { [`m${match.id}_p1`]: '', [`m${match.id}_p2`]: '' }, session);
  page = await (await get(`/admin/events/${id}`, session)).text();
  assert.match(page, /name="action" value="delete"/);

  // Games from earlier rounds always stay.
  await post(`/admin/events/${id}/rounds/1/results`, { [`m${match.id}_p1`]: '60', [`m${match.id}_p2`]: '40' }, session);
  await post(`/admin/events/${id}/rounds`, {}, session);
  assert.equal((await loadEventState(db, await event())).rounds.length, 2);
  assert.match(await removeByName(session, id, 'Bo'), /Bo has played in an earlier round, so can only be dropped\./);
  assert.deepEqual(await playerNames(id), ['Ada', 'Bo']);
  assert.equal((await loadEventState(db, await event())).matches.length, 2);
});

test('players in a live draw cannot be deleted until it is over', async () => {
  const session = await login();
  const { id } = await eventWithPlayers(session, ['Ada', 'Bo', 'Cy', 'Di']);
  await draw(session, id, 'start');
  assert.match(await removeByName(session, id, 'Ada'), /Ada is in the live draw\. Finish the draw first\./);
  assert.equal((await playerNames(id)).length, 4);
  assert.equal((await roundGames()).length, 2);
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

// ---------------------------------------------------------------- live draw

interface DrawJson {
  round: number;
  status: string;
  total: number;
  matches: { table: number | null; p1: { name: string }; p2: { name: string } | null }[];
  pot: { name: string }[];
}

/** An event with these players registered, each with a private page. */
async function eventWithPlayers(session: string, names: string[]): Promise<{ id: number; entries: string[] }> {
  const id = await createEvent(session, { bye_vp: '50' });
  await publish(session, id);
  const entries: string[] = [];
  for (const name of names) entries.push(await register({ name }));
  return { id, entries };
}

const drawJson = async (): Promise<DrawJson> =>
  (await (await get('/events/winter-muster/draw.json')).json()) as DrawJson;

const draw = (session: string, id: number, action: string) =>
  post(`/admin/events/${id}/draw`, { action }, session);

test('a live draw keeps every match hidden until the organiser reveals it', async () => {
  const session = await login();
  const names = ['Ada', 'Bo', 'Cy', 'Di', 'Ed'];
  const { id, entries } = await eventWithPlayers(session, names);

  // Before the draw: everyone is in the pot.
  let view = await drawJson();
  assert.deepEqual([view.status, view.round, view.matches.length], ['waiting', 1, 0]);
  assert.deepEqual(view.pot.map((seat) => seat.name), names);
  assert.match(await (await get('/events/winter-muster/draw')).text(), /The draw has not started yet/);
  assert.match(await (await get(entries[0])).text(), /follow the round 1 draw live/);

  // Starting it draws the round for real, but shows nobody anything.
  assert.equal((await draw(session, id, 'start')).status, 303);
  const state = await loadEventState(db, await event());
  assert.equal(state.matches.length, 3, 'two games and a bye are stored');
  assert.equal((await event()).registration_open, false);

  view = await drawJson();
  assert.deepEqual([view.status, view.total, view.matches.length, view.pot.length], ['live', 3, 0, 5]);
  assert.deepEqual(view.pot.map((seat) => seat.name), names, 'the pot is in name order, not match order');
  const pairings = await (await get('/events/winter-muster/pairings')).text();
  assert.match(pairings, /draw is happening now/);
  assert.doesNotMatch(pairings, /class="seat/, 'no pairing is listed yet');
  const standings = await (await get('/events/winter-muster/standings')).text();
  assert.doesNotMatch(standings, /1–0–0/, 'the hidden bye has not scored its win');
  for (const entry of entries) {
    assert.match(await (await get(entry)).text(), /you have not been drawn yet/);
  }
  for (const player of state.players) {
    const body = await (await get(`/events/winter-muster/players/${player.id}`)).text();
    assert.doesNotMatch(body, /<h3>Games<\/h3>/, `${player.name}'s page gives nothing away`);
  }
  assert.match(await (await get('/events/winter-muster')).text(), /Watch the round 1 draw live/);

  // The organiser sees it all, and how far the reveal has got.
  assert.match(await (await get(`/admin/events/${id}`, session)).text(), /Live draw: 0 of 3 revealed/);

  // One match at a time. The script on the draw page asks for JSON.
  const first = await app.request(`${ORIGIN}/admin/events/${id}/draw`, {
    method: 'POST',
    headers: { origin: ORIGIN, cookie: session, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: 'action=next',
  });
  assert.equal(first.status, 200);
  const afterFirst = (await first.json()) as DrawJson;
  assert.deepEqual([afterFirst.matches.length, afterFirst.pot.length], [1, 3]);
  view = await drawJson();
  assert.deepEqual(view.matches, afterFirst.matches);
  assert.equal(view.matches[0].table, 1);

  const drawn = [view.matches[0].p1.name, view.matches[0].p2!.name];
  for (const [index, name] of names.entries()) {
    const body = await (await get(entries[index])).text();
    if (drawn.includes(name)) {
      const opponent = drawn.find((other) => other !== name)!;
      assert.match(body, new RegExp(`Round 1: you play ${opponent}`), name);
    } else {
      assert.match(body, /you have not been drawn yet/, name);
    }
  }

  // The bye comes last, and only then counts in the standings.
  await draw(session, id, 'next');
  assert.equal((await drawJson()).status, 'live');
  await draw(session, id, 'next');
  view = await drawJson();
  assert.deepEqual([view.status, view.matches.length, view.pot.length], ['done', 3, 0]);
  assert.equal(view.matches[2].p2, null);
  assert.equal(view.matches[2].table, null);
  const byePlayer = names.indexOf(view.matches[2].p1.name);
  assert.match(await (await get(entries[byePlayer])).text(), /Round 1: you have the bye/);
  assert.doesNotMatch(await (await get('/events/winter-muster/pairings')).text(), /draw is happening now/);
  assert.match(await (await get('/events/winter-muster/standings')).text(), /1–0–0/, 'the bye counts once revealed');

  // Pressing again once it is over changes nothing.
  await draw(session, id, 'next');
  assert.equal((await drawJson()).matches.length, 3);
});

test('a live draw can be revealed all at once, and entering a result ends it', async () => {
  const session = await login();
  const { id } = await eventWithPlayers(session, ['Ada', 'Bo', 'Cy', 'Di']);

  await draw(session, id, 'start');
  await draw(session, id, 'all');
  assert.deepEqual([(await drawJson()).status, (await drawJson()).matches.length], ['done', 2]);

  // Start again, reveal nothing, then score a game: the rest stops being hidden.
  await post(`/admin/events/${id}/rounds/1/delete`, {}, session);
  assert.equal((await drawJson()).status, 'waiting');
  await draw(session, id, 'start');
  assert.equal((await drawJson()).matches.length, 0);
  const [match] = (await loadEventState(db, await event())).matches;
  // Saving the form with nothing filled in is not a result.
  await post(`/admin/events/${id}/rounds/1/results`, {}, session);
  assert.equal((await drawJson()).status, 'live');
  await post(`/admin/events/${id}/rounds/1/results`, { [`m${match.id}_p1`]: '70', [`m${match.id}_p2`]: '30' }, session);
  assert.deepEqual([(await drawJson()).status, (await drawJson()).matches.length], ['done', 2]);
});

test('an ordinary pairing is public straight away', async () => {
  const session = await login();
  const { id } = await eventWithPlayers(session, ['Ada', 'Bo']);
  await post(`/admin/events/${id}/rounds`, {}, session);
  assert.deepEqual([(await drawJson()).status, (await drawJson()).matches.length], ['done', 1]);
  assert.match(await (await get('/events/winter-muster/pairings')).text(), /class="seat/);
});

test('only the organiser can run the draw, and drafts stay private', async () => {
  const session = await login();
  const id = await createEvent(session);
  assert.equal((await get('/events/winter-muster/draw')).status, 404);
  assert.equal((await get('/events/winter-muster/draw.json')).status, 404);
  await publish(session, id);
  assert.equal((await get('/events/winter-muster/draw')).status, 200);

  assert.equal((await get(`/admin/events/${id}/draw`)).headers.get('location'), '/admin/login');
  assert.equal((await draw('', id, 'start')).headers.get('location'), '/admin/login');
  assert.equal((await loadEventState(db, await event())).rounds.length, 0);

  // Too few players: the page says why instead of offering the button.
  const page = await (await get(`/admin/events/${id}/draw`, session)).text();
  assert.match(page, /At least two registered players/);
  assert.doesNotMatch(page, /Start the round 1 draw/);
  assert.equal((await draw(session, id, 'bogus')).status, 400);
});
