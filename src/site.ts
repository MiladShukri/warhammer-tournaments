import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import {
  endSession,
  hashEditToken,
  hasSession,
  newEditToken,
  passwordMatches,
  RateLimiter,
  startSession,
} from './auth.ts';
import type { Config } from './config.ts';
import { isUniqueViolation, type Db } from './db.ts';
import { GAME_SYSTEMS, gameSystem } from './games.ts';
import {
  addPlayer,
  createEvent,
  deleteEvent,
  deletePlayer,
  deleteRound,
  EVENT_FLAGS,
  getEvent,
  getEventBySlug,
  getPlayer,
  getPlayerByEditToken,
  listEvents,
  listPlayers,
  playerHasMatches,
  playerNameTaken,
  setEventFlag,
  setDrawRevealed,
  setMatchResults,
  setPlayerEditToken,
  setPlayerStatus,
  setPlayerToggle,
  updateEvent,
  updatePlayer,
  updatePlayerEntry,
  type EventFlag,
  type EventInput,
  type EventRow,
  type MatchResult,
  type PlayerInput,
  type PlayerStatus,
} from './repo.ts';
import {
  advanceDraw,
  drawnOnly,
  drawView,
  entryLockReason,
  loadEventState,
  nextRoundBlocker,
  registerPlayer,
  seatLateArrivals,
  startNextRound,
} from './tournament.ts';
import { drawPage } from './views/draw.ts';
import { isFestive } from './views/festive.ts';
import {
  adminHomePage,
  eventAdminPage,
  eventFormPage,
  loginPage,
  playerEditPage,
  type EventFormValues,
} from './views/admin.ts';
import type { HtmlValue } from './views/html.ts';
import { layout, today } from './views/layout.ts';
import {
  EMPTY_PLAYER,
  entryPage,
  errorPage,
  eventOverviewPage,
  homePage,
  notFoundPage,
  pairingsPage,
  playerPage,
  playersPage,
  registerPage,
  standingsPage,
  type FormErrors,
} from './views/public.ts';

type Env = { Variables: { isAdmin: boolean } };
type Ctx = Context<Env>;
type Form = Record<string, string>;

const FLASH_COOKIE = 'flash';
const MAX_SCORE = 999;
const NAME_TAKEN = 'A player with this name is already in the event.';

/** Things only a long-running Node server can provide; a serverless host has its own. */
export interface HostExtras {
  /** Serves `/static/*`. On Vercel the CDN serves the `public` folder instead. */
  staticFiles?: MiddlewareHandler;
  /** The address of the connecting socket, for rate limiting when not behind a proxy. */
  clientAddress?: (c: Context) => string | undefined;
}

export function createApp(db: Db, config: Config, extras: HostExtras = {}): Hono<Env> {
  const app = new Hono<Env>();
  const loginLimiter = new RateLimiter(10, 15 * 60 * 1000);
  const registrationLimiter = new RateLimiter(20, 60 * 60 * 1000);

  // ------------------------------------------------------------ helpers

  const page = (c: Ctx, title: string, body: HtmlValue, status: ContentfulStatusCode = 200) => {
    const raw = getCookie(c, FLASH_COOKIE);
    let flash: { kind: 'ok' | 'error'; text: string } | undefined;
    if (raw) {
      deleteCookie(c, FLASH_COOKIE, { path: '/' });
      const kind = raw.startsWith('error:') ? 'error' : 'ok';
      flash = { kind, text: raw.slice(raw.indexOf(':') + 1) };
    }
    const ctx = {
      siteName: config.siteName,
      assetVersion: config.assetVersion,
      festive: festiveNow(),
      isAdmin: c.get('isAdmin'),
      flash,
    };
    return c.html(layout(ctx, title, body).value, status);
  };

  const festiveNow = () => isFestive(config.festive, new Date());

  const flash = (c: Ctx, kind: 'ok' | 'error', text: string) => {
    setCookie(c, FLASH_COOKIE, `${kind}:${text}`, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: config.production,
      path: '/',
      maxAge: 60,
    });
  };

  const notFound = (c: Ctx) => page(c, 'Page not found', notFoundPage(), 404);

  /** Best-effort client address for rate limiting. */
  const clientKey = (c: Ctx): string => {
    if (config.trustProxy) {
      const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
      if (forwarded) return forwarded;
    }
    try {
      return extras.clientAddress?.(c) ?? 'unknown';
    } catch {
      return 'unknown';
    }
  };

  /** Published events for everyone; drafts only for the organiser. */
  const visibleEvent = async (c: Ctx): Promise<EventRow | undefined> => {
    const event = await getEventBySlug(db, c.req.param('slug') ?? '');
    return event && (event.published || c.get('isAdmin')) ? event : undefined;
  };

  const adminEvent = (c: Ctx): Promise<EventRow | undefined> => getEvent(db, Number(c.req.param('id')));

  /** The event as the public pages show it: nothing a live draw has yet to reveal. */
  const publicState = async (event: EventRow) => drawnOnly(await loadEventState(db, event));

  /** This site's address as visitors see it, for building links to hand out. */
  const siteOrigin = (c: Ctx): string => {
    const url = new URL(c.req.url);
    const forwarded = config.trustProxy ? c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() : undefined;
    const protocol = forwarded === 'https' || forwarded === 'http' ? forwarded : url.protocol.replace(':', '');
    return `${protocol}://${c.req.header('host') ?? url.host}`;
  };

  const entryLink = (c: Ctx, event: EventRow, token: string): string =>
    `${siteOrigin(c)}/events/${event.slug}/entry/${token}`;

  // --------------------------------------------------------- middleware

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      // Not `no-referrer`: that makes browsers send `Origin: null` on form
      // posts, which the same-site check below would then reject.
      referrerPolicy: 'same-origin',
    }),
  );

  if (extras.staticFiles) app.use('/static/*', extras.staticFiles);

  app.get('/healthz', (c) => c.text('ok'));

  // Forms may only be submitted from this site's own pages.
  app.use(async (c, next) => {
    if (c.req.method === 'GET' || c.req.method === 'HEAD') return next();
    const source = c.req.header('origin') ?? c.req.header('referer');
    const host = c.req.header('host') ?? new URL(c.req.url).host;
    let sameSite = false;
    try {
      sameSite = Boolean(source) && new URL(source!).host === host;
    } catch {
      sameSite = false;
    }
    if (!sameSite) return c.text('Cross-site request blocked.', 403);
    return next();
  });

  app.use(async (c, next) => {
    c.set('isAdmin', await hasSession(c, config));
    return next();
  });

  app.use('/admin/*', async (c, next) => {
    if (c.get('isAdmin') || c.req.path === '/admin/login') return next();
    return c.redirect('/admin/login', 303);
  });
  app.use('/admin', async (c, next) => {
    if (c.get('isAdmin')) return next();
    return c.redirect('/admin/login', 303);
  });

  app.notFound((c) => notFound(c as Ctx));
  app.onError((error, c) => {
    console.error(error);
    return page(c as Ctx, 'Something went wrong', errorPage(), 500);
  });

  // ------------------------------------------------------- public pages

  app.get('/', async (c) =>
    page(c, config.siteName, homePage(config.siteName, await listEvents(db, { includeDrafts: false }), festiveNow())),
  );

  app.get('/events/:slug', async (c) => {
    const event = await visibleEvent(c);
    if (!event) return notFound(c);
    return page(c, event.name, eventOverviewPage(await publicState(event), c.get('isAdmin')));
  });

  app.get('/events/:slug/players', async (c) => {
    const event = await visibleEvent(c);
    if (!event) return notFound(c);
    return page(c, `Players · ${event.name}`, playersPage(await publicState(event), c.get('isAdmin')));
  });

  app.get('/events/:slug/players/:playerId{[0-9]+}', async (c) => {
    const event = await visibleEvent(c);
    if (!event) return notFound(c);
    const state = await publicState(event);
    const player = state.playersById.get(Number(c.req.param('playerId')));
    if (!player) return notFound(c);
    return page(c, `${player.name} · ${event.name}`, playerPage(state, player, c.get('isAdmin')));
  });

  app.get('/events/:slug/pairings', async (c) => {
    const event = await visibleEvent(c);
    if (!event) return notFound(c);
    const state = await publicState(event);
    const asked = Number(c.req.query('round'));
    const round = state.rounds.some((r) => r.number === asked) ? asked : state.rounds.length;
    return page(c, `Pairings · ${event.name}`, pairingsPage(state, round, c.get('isAdmin')));
  });

  app.get('/events/:slug/standings', async (c) => {
    const event = await visibleEvent(c);
    if (!event) return notFound(c);
    return page(c, `Standings · ${event.name}`, standingsPage(await publicState(event), c.get('isAdmin')));
  });

  // The live draw, for players following along. The page asks for the JSON
  // every few seconds, so neither may ever include a match not yet revealed.
  app.get('/events/:slug/draw', async (c) => {
    const event = await visibleEvent(c);
    if (!event) return notFound(c);
    const state = await loadEventState(db, event);
    const everyone = state.players
      .filter((player) => player.status === 'registered')
      .map((player) => ({ id: player.id, name: player.name, faction: player.faction }));
    c.header('Cache-Control', 'no-store');
    return page(c, `Draw · ${event.name}`, drawPage(event, drawView(state, false), { everyone }));
  });

  app.get('/events/:slug/draw.json', async (c) => {
    const event = await visibleEvent(c);
    if (!event) return c.json({ error: 'Not found' }, 404);
    c.header('Cache-Control', 'no-store');
    return c.json(drawView(await loadEventState(db, event), false));
  });

  app.get('/events/:slug/register', async (c) => {
    const event = await visibleEvent(c);
    if (!event) return notFound(c);
    if (!event.registration_open) {
      flash(c, 'error', 'Registration for this event is closed.');
      return c.redirect(`/events/${event.slug}`, 303);
    }
    return page(
      c,
      `Register · ${event.name}`,
      registerPage(await loadEventState(db, event), EMPTY_PLAYER, {}, c.get('isAdmin')),
    );
  });

  app.post('/events/:slug/register', async (c) => {
    const event = await visibleEvent(c);
    if (!event) return notFound(c);
    const closed = () => {
      flash(c, 'error', 'Registration for this event is closed.');
      return c.redirect(`/events/${event.slug}`, 303);
    };
    if (!event.registration_open) return closed();
    const form = await readForm(c);
    // Bots fill every field, including the hidden one. Pretend it worked.
    if (form.website) return c.redirect(`/events/${event.slug}/players`, 303);

    const { input, errors } = validatePlayer(form);
    const duplicate = 'Someone with this name is already registered. Add an initial or nickname to tell you apart.';
    if (!errors.name && (await playerNameTaken(db, event.id, input.name))) errors.name = duplicate;
    const key = clientKey(c);
    if (Object.keys(errors).length === 0 && registrationLimiter.blocked(key)) {
      errors.form = 'Too many sign-ups from this connection. Please try again later.';
    }
    const showErrors = async () =>
      page(
        c,
        `Register · ${event.name}`,
        registerPage(await loadEventState(db, event), input, errors, c.get('isAdmin')),
        errors.form ? 429 : 422,
      );
    if (Object.keys(errors).length > 0) return showErrors();

    let result;
    try {
      result = await registerPlayer(db, event.id, input);
    } catch (error) {
      // Two people submitting the same name at the same moment.
      if (!isUniqueViolation(error)) throw error;
      errors.name = duplicate;
      return showErrors();
    }
    if (!result.ok) return closed();
    registrationLimiter.record(key);
    return c.redirect(`/events/${event.slug}/entry/${result.editToken}?new=1`, 303);
  });

  // ------------------------------------------- a player's own entry page

  const ownEntry = async (c: Ctx) => {
    const event = await visibleEvent(c);
    const token = c.req.param('token') ?? '';
    if (!event || !token) return undefined;
    const player = await getPlayerByEditToken(db, hashEditToken(token));
    if (!player || player.event_id !== event.id) return undefined;
    // The address is a secret: keep it out of caches and search engines.
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex');
    const state = await publicState(event);
    const lock = entryLockReason(event, state.rounds.length, player, today());
    return { event, player, state, lock, link: entryLink(c, event, token) };
  };

  app.get('/events/:slug/entry/:token', async (c) => {
    const found = await ownEntry(c);
    if (!found) return notFound(c);
    const { event, player, state, lock, link } = found;
    const justRegistered = c.req.query('new') === '1';
    return page(c, `Your entry · ${event.name}`, entryPage(state, player, player, {}, { link, justRegistered, lock }, c.get('isAdmin')));
  });

  app.post('/events/:slug/entry/:token', async (c) => {
    const found = await ownEntry(c);
    if (!found) return notFound(c);
    const { event, player, state, lock, link } = found;
    const title = `Your entry · ${event.name}`;
    const opts = { link, justRegistered: false, lock };
    if (lock) return page(c, title, entryPage(state, player, player, {}, opts, c.get('isAdmin')), 409);

    // The name is not theirs to change, so it is taken from the record, not the form.
    const { input, errors } = validatePlayer({ ...(await readForm(c)), name: player.name });
    if (Object.keys(errors).length > 0) {
      return page(c, title, entryPage(state, player, input, errors, opts, c.get('isAdmin')), 422);
    }
    await updatePlayerEntry(db, player.id, input);
    flash(c, 'ok', 'Your changes are saved.');
    return c.redirect(new URL(link).pathname, 303);
  });

  // ---------------------------------------------------- organiser login

  app.get('/admin/login', (c) => {
    if (c.get('isAdmin')) return c.redirect('/admin', 303);
    return page(c, 'Organiser login', loginPage(null));
  });

  app.post('/admin/login', async (c) => {
    const key = clientKey(c);
    if (loginLimiter.blocked(key)) {
      return page(c, 'Organiser login', loginPage('Too many attempts. Wait 15 minutes and try again.'), 429);
    }
    const form = await readForm(c, { trim: false });
    if (!passwordMatches(form.password ?? '', config.adminPassword)) {
      loginLimiter.record(key);
      return page(c, 'Organiser login', loginPage('That password is not right.'), 401);
    }
    loginLimiter.clear(key);
    await startSession(c, config);
    return c.redirect('/admin', 303);
  });

  app.post('/admin/logout', (c) => {
    endSession(c);
    return c.redirect('/', 303);
  });

  // --------------------------------------------------- organiser: events

  app.get('/admin', async (c) =>
    page(c, 'Your events', adminHomePage(await listEvents(db, { includeDrafts: true }))),
  );

  app.get('/admin/events/new', (c) => {
    const system = GAME_SYSTEMS[0];
    const values: EventFormValues = {
      name: '',
      game_system: system.id,
      points_limit: String(system.defaultPoints),
      start_date: '',
      end_date: '',
      location: '',
      description: '',
      rounds_planned: '3',
      capacity: '',
      bye_vp: '0',
      pairing_mode: 'swiss',
    };
    return page(c, 'New event', eventFormPage(null, values, {}));
  });

  app.post('/admin/events', async (c) => {
    const { input, values, errors } = validateEvent(await readForm(c));
    if (!input) return page(c, 'New event', eventFormPage(null, values, errors), 422);
    const event = await createEvent(db, input);
    flash(c, 'ok', 'Event created as a draft. Publish it when you are ready.');
    return c.redirect(`/admin/events/${event.id}`, 303);
  });

  app.get('/admin/events/:id{[0-9]+}', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    return page(c, `Manage · ${event.name}`, eventAdminPage(await loadEventState(db, event), EMPTY_PLAYER, {}));
  });

  app.get('/admin/events/:id{[0-9]+}/edit', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    const values: EventFormValues = {
      name: event.name,
      game_system: event.game_system,
      points_limit: event.points_limit === null ? '' : String(event.points_limit),
      start_date: event.start_date,
      end_date: event.end_date ?? '',
      location: event.location,
      description: event.description,
      rounds_planned: String(event.rounds_planned),
      capacity: event.capacity === null ? '' : String(event.capacity),
      bye_vp: String(event.bye_vp),
      pairing_mode: event.pairing_mode,
    };
    return page(c, `Edit · ${event.name}`, eventFormPage(event, values, {}));
  });

  app.post('/admin/events/:id{[0-9]+}', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    const { input, values, errors } = validateEvent(await readForm(c));
    if (!input) return page(c, `Edit · ${event.name}`, eventFormPage(event, values, errors), 422);
    await updateEvent(db, event.id, input);
    flash(c, 'ok', 'Event details saved.');
    return c.redirect(`/admin/events/${event.id}`, 303);
  });

  app.post('/admin/events/:id{[0-9]+}/flags', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    const form = await readForm(c);
    const flag = form.flag as EventFlag;
    if (!EVENT_FLAGS.includes(flag)) return c.text('Unknown setting.', 400);
    const value = form.value === '1';
    await setEventFlag(db, event.id, flag, value);
    if (flag === 'finished' && value) await setEventFlag(db, event.id, 'registration_open', false);
    return c.redirect(`/admin/events/${event.id}`, 303);
  });

  app.post('/admin/events/:id{[0-9]+}/delete', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    await deleteEvent(db, event.id);
    flash(c, 'ok', `${event.name} was deleted.`);
    return c.redirect('/admin', 303);
  });

  // --------------------------------------------------- organiser: rounds

  app.post('/admin/events/:id{[0-9]+}/rounds', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    const result = await startNextRound(db, event.id);
    if (result.ok) flash(c, 'ok', `Round ${result.round} is paired.`);
    else flash(c, 'error', result.error);
    return c.redirect(`/admin/events/${event.id}#rounds-heading`, 303);
  });

  app.get('/admin/events/:id{[0-9]+}/draw', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    const state = await loadEventState(db, event);
    return page(
      c,
      `Draw · ${event.name}`,
      drawPage(event, drawView(state, true), {
        admin: { blocker: nextRoundBlocker(state), shareLink: `${siteOrigin(c)}/events/${event.slug}/draw` },
      }),
    );
  });

  // `start` draws the next round with every match hidden; `next` and `all`
  // reveal them. The draw page's script asks for JSON so it can animate the
  // reveal; without the script the page simply reloads.
  app.post('/admin/events/:id{[0-9]+}/draw', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    const { action } = await readForm(c);
    const wantsJson = (c.req.header('accept') ?? '').includes('application/json');
    let error: string | null = null;
    if (action === 'start') {
      const result = await startNextRound(db, event.id, undefined, true);
      if (!result.ok) error = result.error;
    } else if (action === 'next' || action === 'all') {
      await advanceDraw(db, event.id, action === 'all');
    } else {
      return c.text('Unknown action.', 400);
    }
    if (wantsJson) {
      if (error) return c.json({ error }, 409);
      return c.json(drawView(await loadEventState(db, event), true));
    }
    if (error) flash(c, 'error', error);
    return c.redirect(`/admin/events/${event.id}/draw`, 303);
  });

  app.post('/admin/events/:id{[0-9]+}/rounds/:number{[0-9]+}/results', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    const number = Number(c.req.param('number'));
    const state = await loadEventState(db, event);
    const matches = state.matches.filter((match) => match.round_number === number && match.player2_id !== null);
    if (matches.length === 0) return notFound(c);
    const round = state.rounds.find((r) => r.number === number);

    const form = await readForm(c);
    const results: MatchResult[] = [];
    let saved = 0;
    let rejected = 0;
    for (const match of matches) {
      const a = form[`m${match.id}_p1`] ?? '';
      const b = form[`m${match.id}_p2`] ?? '';
      if (a === '' && b === '') {
        if (match.p1_vp !== null || match.p2_vp !== null) {
          results.push({ matchId: match.id, p1Vp: null, p2Vp: null });
        }
        continue;
      }
      const p1 = parseInteger(a, 0, MAX_SCORE);
      const p2 = parseInteger(b, 0, MAX_SCORE);
      if (p1 === null || p2 === null) {
        rejected += 1;
        continue;
      }
      results.push({ matchId: match.id, p1Vp: p1, p2Vp: p2 });
      saved += 1;
    }
    await setMatchResults(db, results);
    // Once games are being scored the draw is over, so stop hiding the rest of it.
    if (saved > 0 && round && round.draw_revealed !== null) await setDrawRevealed(db, round.id, null);

    if (rejected > 0) {
      flash(
        c,
        'error',
        `${rejected} ${rejected === 1 ? 'game was' : 'games were'} not saved. Each game needs a whole number from 0 to ${MAX_SCORE} for both players.`,
      );
    } else {
      flash(c, 'ok', `Round ${number} results saved (${saved} of ${matches.length} games reported).`);
    }
    return c.redirect(`/admin/events/${event.id}#rounds-heading`, 303);
  });

  app.post('/admin/events/:id{[0-9]+}/rounds/late', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    const result = await seatLateArrivals(db, event.id);
    if (result.ok) flash(c, 'ok', `Added to round ${result.round}: ${result.games.join('; ')}.`);
    else flash(c, 'error', result.error);
    return c.redirect(`/admin/events/${event.id}#rounds-heading`, 303);
  });

  app.post('/admin/events/:id{[0-9]+}/rounds/:number{[0-9]+}/delete', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    const { rounds } = await loadEventState(db, event);
    const last = rounds.at(-1);
    if (!last || last.number !== Number(c.req.param('number'))) {
      flash(c, 'error', 'Only the most recent round can be deleted.');
    } else {
      await deleteRound(db, last.id);
      flash(c, 'ok', `Round ${last.number} was deleted.`);
    }
    return c.redirect(`/admin/events/${event.id}#rounds-heading`, 303);
  });

  // -------------------------------------------------- organiser: players

  app.post('/admin/events/:id{[0-9]+}/players', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    const { input, errors } = validatePlayer(await readForm(c));
    if (!errors.name && (await playerNameTaken(db, event.id, input.name))) errors.name = NAME_TAKEN;
    if (Object.keys(errors).length === 0) {
      try {
        await addPlayer(db, event.id, input, 'registered');
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        errors.name = NAME_TAKEN;
      }
    }
    if (Object.keys(errors).length > 0) {
      return page(c, `Manage · ${event.name}`, eventAdminPage(await loadEventState(db, event), input, errors), 422);
    }
    flash(c, 'ok', `${input.name} was added.`);
    return c.redirect(`/admin/events/${event.id}#players-heading`, 303);
  });

  app.get('/admin/events/:id{[0-9]+}/players.csv', async (c) => {
    const event = await adminEvent(c);
    if (!event) return notFound(c);
    const rows = [
      ['Name', 'Email', 'Faction', 'Club', 'Status', 'Checked in', 'Paid'],
      ...(await listPlayers(db, event.id)).map((player) => [
        player.name,
        player.email,
        player.faction,
        player.club,
        player.status,
        player.checked_in ? 'yes' : 'no',
        player.paid ? 'yes' : 'no',
      ]),
    ];
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="${event.slug}-players.csv"`);
    return c.body(rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n');
  });

  const adminPlayer = async (c: Ctx) => {
    const event = await adminEvent(c);
    const player = await getPlayer(db, Number(c.req.param('playerId')));
    return event && player && player.event_id === event.id ? { event, player } : undefined;
  };

  app.get('/admin/events/:id{[0-9]+}/players/:playerId{[0-9]+}', async (c) => {
    const found = await adminPlayer(c);
    if (!found) return notFound(c);
    return page(c, `Edit ${found.player.name}`, playerEditPage(found.event, found.player, found.player, {}));
  });

  app.post('/admin/events/:id{[0-9]+}/players/:playerId{[0-9]+}', async (c) => {
    const found = await adminPlayer(c);
    if (!found) return notFound(c);
    const { event, player } = found;
    const form = await readForm(c);
    const { input, errors } = validatePlayer(form);
    const duplicate = 'Another player in this event already has this name.';
    if (!errors.name && (await playerNameTaken(db, event.id, input.name, player.id))) errors.name = duplicate;
    const status = form.status as PlayerStatus;
    if (!['registered', 'waitlist', 'dropped'].includes(status)) errors.status = 'Choose a status.';
    else if (status === 'waitlist' && (await playerHasMatches(db, player.id))) {
      errors.status = 'This player has already played, so they cannot go back on the waiting list. Drop them instead.';
    }
    if (Object.keys(errors).length === 0) {
      try {
        await updatePlayer(db, player.id, { ...input, status });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        errors.name = duplicate;
      }
    }
    if (Object.keys(errors).length > 0) {
      return page(c, `Edit ${player.name}`, playerEditPage(event, player, { ...input, status: form.status ?? '' }, errors), 422);
    }
    flash(c, 'ok', `${input.name} was updated.`);
    return c.redirect(`/admin/events/${event.id}#players-heading`, 303);
  });

  app.post('/admin/events/:id{[0-9]+}/players/:playerId{[0-9]+}/link', async (c) => {
    const found = await adminPlayer(c);
    if (!found) return notFound(c);
    const { event, player } = found;
    const { token, hash } = newEditToken();
    await setPlayerEditToken(db, player.id, hash);
    c.header('Cache-Control', 'no-store');
    return page(
      c,
      `Edit ${player.name}`,
      playerEditPage(event, { ...player, edit_token_hash: hash }, player, {}, entryLink(c, event, token)),
    );
  });

  app.post('/admin/events/:id{[0-9]+}/players/:playerId{[0-9]+}/action', async (c) => {
    const found = await adminPlayer(c);
    if (!found) return notFound(c);
    const { event, player } = found;
    const { action } = await readForm(c);
    switch (action) {
      case 'check_in':
        await setPlayerToggle(db, player.id, 'checked_in', true);
        break;
      case 'undo_check_in':
        await setPlayerToggle(db, player.id, 'checked_in', false);
        break;
      case 'paid':
        await setPlayerToggle(db, player.id, 'paid', true);
        break;
      case 'unpaid':
        await setPlayerToggle(db, player.id, 'paid', false);
        break;
      case 'drop':
        await setPlayerStatus(db, player.id, 'dropped');
        flash(c, 'ok', `${player.name} was dropped and will be left out of future rounds.`);
        break;
      case 'reinstate':
        await setPlayerStatus(db, player.id, 'registered');
        flash(c, 'ok', `${player.name} is registered.`);
        break;
      case 'delete':
        if (await deletePlayer(db, player.id)) flash(c, 'ok', `${player.name} was deleted.`);
        else flash(c, 'error', `${player.name} has already been paired, so they can only be dropped.`);
        break;
      default:
        return c.text('Unknown action.', 400);
    }
    return c.redirect(`/admin/events/${event.id}#players-heading`, 303);
  });

  return app;
}

// ---------------------------------------------------------- form parsing

async function readForm(c: Ctx, opts: { trim: boolean } = { trim: true }): Promise<Form> {
  const body = await c.req.parseBody();
  const form: Form = {};
  for (const [key, value] of Object.entries(body)) {
    if (typeof value !== 'string') continue;
    const text = value.replace(/\r\n?/g, '\n');
    form[key] = opts.trim ? text.trim() : text;
  }
  return form;
}

/** A whole number within range, or null for anything else. */
function parseInteger(raw: string, min: number, max: number): number | null {
  if (!/^\d{1,9}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= min && value <= max ? value : null;
}

function isIsoDate(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const date = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === raw;
}

function validateEvent(form: Form): { input: EventInput | null; values: EventFormValues; errors: FormErrors } {
  const values: EventFormValues = {
    name: form.name ?? '',
    game_system: form.game_system ?? '',
    points_limit: form.points_limit ?? '',
    start_date: form.start_date ?? '',
    end_date: form.end_date ?? '',
    location: form.location ?? '',
    description: form.description ?? '',
    rounds_planned: form.rounds_planned ?? '',
    capacity: form.capacity ?? '',
    bye_vp: form.bye_vp ?? '',
    pairing_mode: form.pairing_mode ?? '',
  };
  const errors: FormErrors = {};

  if (!values.name) errors.name = 'Give the event a name.';
  else if (values.name.length > 120) errors.name = 'Keep the name under 120 characters.';

  if (!gameSystem(values.game_system)) errors.game_system = 'Choose a game.';

  const points = values.points_limit === '' ? null : parseInteger(values.points_limit, 1, 100000);
  if (values.points_limit !== '' && points === null) errors.points_limit = 'Enter a whole number of points, or leave it empty.';

  const rounds = parseInteger(values.rounds_planned, 1, 12);
  if (rounds === null) errors.rounds_planned = 'Enter a number of rounds from 1 to 12.';

  if (!isIsoDate(values.start_date)) errors.start_date = 'Choose a start date.';
  if (values.end_date !== '' && !isIsoDate(values.end_date)) errors.end_date = 'Choose a valid end date, or leave it empty.';
  else if (values.end_date !== '' && !errors.start_date && values.end_date < values.start_date) {
    errors.end_date = 'The end date cannot be before the start date.';
  }

  if (values.location.length > 200) errors.location = 'Keep the location under 200 characters.';
  if (values.description.length > 10000) errors.description = 'Keep the description under 10,000 characters.';

  const capacity = values.capacity === '' ? null : parseInteger(values.capacity, 2, 1000);
  if (values.capacity !== '' && capacity === null) errors.capacity = 'Enter a cap from 2 to 1,000, or leave it empty.';

  const byeVp = parseInteger(values.bye_vp, 0, MAX_SCORE);
  if (byeVp === null) errors.bye_vp = `Enter a number from 0 to ${MAX_SCORE}.`;

  const pairingMode = values.pairing_mode;
  if (pairingMode !== 'swiss' && pairingMode !== 'random') errors.pairing_mode = 'Choose how rounds are paired.';

  if (Object.keys(errors).length > 0 || (pairingMode !== 'swiss' && pairingMode !== 'random')) {
    return { input: null, values, errors };
  }
  return {
    input: {
      name: values.name,
      game_system: values.game_system,
      points_limit: points,
      start_date: values.start_date,
      end_date: values.end_date && values.end_date !== values.start_date ? values.end_date : null,
      location: values.location,
      description: values.description,
      rounds_planned: rounds!,
      capacity,
      bye_vp: byeVp!,
      pairing_mode: pairingMode,
    },
    values,
    errors,
  };
}

function validatePlayer(form: Form): { input: PlayerInput; errors: FormErrors } {
  const input: PlayerInput = {
    name: (form.name ?? '').replace(/\s+/g, ' '),
    email: form.email ?? '',
    faction: form.faction ?? '',
    club: form.club ?? '',
    army_list: form.army_list ?? '',
  };
  const errors: FormErrors = {};
  if (!input.name) errors.name = 'Enter your name.';
  else if (input.name.length > 80) errors.name = 'Keep the name under 80 characters.';
  if (input.email && (input.email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email))) {
    errors.email = 'Enter a valid email address, or leave it empty.';
  }
  if (input.faction.length > 80) errors.faction = 'Keep the faction under 80 characters.';
  if (input.club.length > 80) errors.club = 'Keep the club name under 80 characters.';
  if (input.army_list.length > 20000) errors.army_list = 'That list is too long. Keep it under 20,000 characters.';
  return { input, errors };
}

/** Quotes a CSV cell and defuses values a spreadsheet would run as a formula. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
