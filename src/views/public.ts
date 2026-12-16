import { isReported, type Standing } from '../domain/standings.ts';
import { gameSystem, gameSystemName } from '../games.ts';
import type { EventRow, MatchRow, PlayerInput, PlayerRow } from '../repo.ts';
import { toGame, type EventState } from '../tournament.ts';
import { festiveDuo } from './festive.ts';
import { html, type HtmlValue, type SafeHtml } from './html.ts';
import {
  formatDateRange,
  formatNumber,
  inputField,
  paragraphs,
  textareaField,
  today,
} from './layout.ts';

export type FormErrors = Record<string, string>;

// ------------------------------------------------------------- home page

export function eventBadge(event: EventRow): SafeHtml {
  const now = today();
  const end = event.end_date ?? event.start_date;
  if (!event.published) return html`<span class="badge badge--muted">Draft</span>`;
  if (event.finished) return html`<span class="badge badge--muted">Finished</span>`;
  if (event.registration_open) return html`<span class="badge badge--ok">Registration open</span>`;
  if (event.start_date <= now && now <= end) return html`<span class="badge badge--live">In progress</span>`;
  if (event.start_date > now) return html`<span class="badge">Upcoming</span>`;
  return html`<span class="badge badge--muted">Ended</span>`;
}

export function eventSummaryLine(event: EventRow): string {
  const parts = [gameSystemName(event.game_system)];
  if (event.points_limit) parts.push(`${formatNumber(event.points_limit)} pts`);
  return parts.join(' · ');
}

function eventCard(event: EventRow, href: string): SafeHtml {
  return html`<li class="card">
    <p class="eyebrow">${eventSummaryLine(event)}</p>
    <h3 class="card__title"><a href="${href}">${event.name}</a></h3>
    <p class="card__meta">${formatDateRange(event.start_date, event.end_date)}${
      event.location ? html` · ${event.location}` : ''
    }</p>
    ${eventBadge(event)}
  </li>`;
}

/** The poster for the headline game, shown on the home page. */
function showMatch(): SafeHtml {
  return html`<section class="show-match" aria-labelledby="show-match-heading">
      <img class="show-match__photo" src="/static/show-match.webp" width="1534" height="1025"
        alt="Kieran and Ryan as boxers in a floodlit ring, one swinging a punch as the other leans back out of reach.">
      <div class="show-match__text">
        <p class="show-match__label">Show match</p>
        <h2 id="show-match-heading" class="show-match__title">Kieran <span class="show-match__vs">vs</span> Ryan</h2>
        <p class="show-match__line">The main event. No gloves, just dice.</p>
      </div>
    </section>`;
}

export function homePage(siteName: string, events: EventRow[], festive = false): SafeHtml {
  const now = today();
  const isPast = (event: EventRow) =>
    Boolean(event.finished) || (event.end_date ?? event.start_date) < now;
  const current = events.filter((event) => !isPast(event)).reverse();
  const past = events.filter(isPast);

  return html`<section class="hero">
      <div>
        <h1>${siteName}</h1>
        <p class="lead">Sign up for events, check your pairings and follow the standings round by round.</p>
        ${festive ? html`<p class="festive-greeting">Merry Christmas, and may your dice be kind.</p>` : ''}
      </div>
      ${festive ? festiveDuo() : ''}
    </section>
    ${showMatch()}
    <section aria-labelledby="current-heading">
      <h2 id="current-heading">Upcoming events</h2>
      ${current.length > 0
        ? html`<ul class="cards">${current.map((event) => eventCard(event, `/events/${event.slug}`))}</ul>`
        : html`<p class="empty">No events are scheduled right now. Check back soon.</p>`}
    </section>
    ${past.length > 0
      ? html`<section aria-labelledby="past-heading">
          <h2 id="past-heading">Past events</h2>
          <ul class="cards">${past.map((event) => eventCard(event, `/events/${event.slug}`))}</ul>
        </section>`
      : ''}`;
}

// ----------------------------------------------------------- event pages

export type EventTab = 'overview' | 'players' | 'pairings' | 'standings';

function eventFrame(
  state: EventState,
  active: EventTab | null,
  isAdmin: boolean,
  body: HtmlValue,
): SafeHtml {
  const { event } = state;
  const base = `/events/${event.slug}`;
  const entrants = state.players.filter((player) => player.status !== 'waitlist').length;
  const tabs: { id: EventTab; label: string; href: string }[] = [
    { id: 'overview', label: 'Overview', href: base },
    { id: 'players', label: `Players (${entrants})`, href: `${base}/players` },
    { id: 'pairings', label: 'Pairings', href: `${base}/pairings` },
    { id: 'standings', label: 'Standings', href: `${base}/standings` },
  ];
  return html`<header class="event-head">
      <p class="eyebrow">${eventSummaryLine(event)}</p>
      <h1>${event.name}</h1>
      <p class="event-head__meta">
        ${formatDateRange(event.start_date, event.end_date)}${event.location ? html` · ${event.location}` : ''}
      </p>
      <p class="event-head__status">
        ${eventBadge(event)}
        ${isAdmin ? html`<a class="button button--small" href="/admin/events/${event.id}">Manage event</a>` : ''}
      </p>
    </header>
    <nav class="tabs" aria-label="Event sections">
      ${tabs.map(
        (tab) =>
          html`<a href="${tab.href}"${tab.id === active ? html` aria-current="page"` : ''}>${tab.label}</a>`,
      )}
    </nav>
    ${body}`;
}

function placesLine(state: EventState): string {
  const { event, players } = state;
  const taken = players.filter((player) => player.status === 'registered').length;
  if (!event.capacity) return `${taken} registered`;
  const waiting = players.filter((player) => player.status === 'waitlist').length;
  const base = `${Math.min(taken, event.capacity)} of ${event.capacity} places taken`;
  return waiting > 0 ? `${base}, ${waiting} on the waiting list` : base;
}

export function eventOverviewPage(state: EventState, isAdmin: boolean): SafeHtml {
  const { event } = state;
  const full =
    event.capacity !== null &&
    state.players.filter((player) => player.status === 'registered').length >= event.capacity;

  let cta: SafeHtml;
  if (event.registration_open) {
    cta = html`<p><a class="button button--primary" href="/events/${event.slug}/register">${
        full ? 'Join the waiting list' : 'Register for this event'
      }</a></p>
      ${full ? html`<p class="muted">All places are taken. New sign-ups join the waiting list.</p>` : ''}`;
  } else if (event.finished) {
    cta = html`<p><a class="button" href="/events/${event.slug}/standings">See the final standings</a></p>`;
  } else if (state.rounds.at(-1)?.draw_revealed != null) {
    cta = html`<p><a class="button button--primary" href="/events/${event.slug}/draw">Watch the round ${state.rounds.length} draw live</a></p>`;
  } else if (state.rounds.length > 0) {
    cta = html`<p><a class="button button--primary" href="/events/${event.slug}/pairings">See round ${state.rounds.length} pairings</a></p>`;
  } else {
    cta = html`<p class="muted">Registration is closed.</p>`;
  }

  return eventFrame(
    state,
    'overview',
    isAdmin,
    html`<div class="split">
      <section class="prose" aria-label="About this event">
        ${event.description
          ? paragraphs(event.description)
          : html`<p class="muted">Details for this event will be posted soon.</p>`}
      </section>
      <aside class="panel" aria-label="Event details">
        <dl class="facts">
          <div><dt>Date</dt><dd>${formatDateRange(event.start_date, event.end_date)}</dd></div>
          ${event.location ? html`<div><dt>Location</dt><dd>${event.location}</dd></div>` : ''}
          <div><dt>Game</dt><dd>${gameSystemName(event.game_system)}</dd></div>
          ${event.points_limit
            ? html`<div><dt>Army size</dt><dd>${formatNumber(event.points_limit)} points</dd></div>`
            : ''}
          <div><dt>Rounds</dt><dd>${event.rounds_planned}, ${event.pairing_mode === 'random' ? 'random draw each round' : 'Swiss pairings'}</dd></div>
          <div><dt>Players</dt><dd>${placesLine(state)}</dd></div>
        </dl>
        ${cta}
      </aside>
    </div>`,
  );
}

function playerLink(event: EventRow, player: PlayerRow | undefined): HtmlValue {
  if (!player) return 'Unknown player';
  return html`<a href="/events/${event.slug}/players/${player.id}">${player.name}</a>`;
}

export function playersPage(state: EventState, isAdmin: boolean): SafeHtml {
  const { event, players } = state;
  const entrants = players.filter((player) => player.status !== 'waitlist');
  const waiting = players
    .filter((player) => player.status === 'waitlist')
    .sort((a, b) => a.id - b.id);

  return eventFrame(
    state,
    'players',
    isAdmin,
    html`${entrants.length === 0
      ? html`<p class="empty">Nobody has registered yet.${
          event.registration_open
            ? html` <a href="/events/${event.slug}/register">Be the first.</a>`
            : ''
        }</p>`
      : html`<div class="table-scroll"><table>
          <thead><tr><th scope="col">Player</th><th scope="col">Faction</th><th scope="col">Club</th></tr></thead>
          <tbody>
            ${entrants.map(
              (player) => html`<tr${player.status === 'dropped' ? html` class="is-dropped"` : ''}>
                <th scope="row">${playerLink(event, player)}${
                  player.status === 'dropped' ? html` <span class="badge badge--muted">Dropped</span>` : ''
                }</th>
                <td>${player.faction || '—'}</td>
                <td>${player.club || '—'}</td>
              </tr>`,
            )}
          </tbody>
        </table></div>`}
    ${waiting.length > 0
      ? html`<h2>Waiting list</h2>
          <ol class="plain-list">${waiting.map((player) => html`<li>${player.name}${player.faction ? html` <span class="muted">· ${player.faction}</span>` : ''}</li>`)}</ol>`
      : ''}`,
  );
}

function resultWord(vpFor: number, vpAgainst: number): SafeHtml {
  if (vpFor > vpAgainst) return html`<span class="result result--win">Win</span>`;
  if (vpFor < vpAgainst) return html`<span class="result result--loss">Loss</span>`;
  return html`<span class="result result--draw">Draw</span>`;
}

export function playerPage(
  state: EventState,
  player: PlayerRow,
  isAdmin: boolean,
): SafeHtml {
  const { event } = state;
  const standing = state.standings.find((row) => row.playerId === player.id);
  const games = state.matches.filter(
    (match) => match.player1_id === player.id || match.player2_id === player.id,
  );
  const showList = Boolean(event.lists_public) || isAdmin;

  return eventFrame(
    state,
    null,
    isAdmin,
    html`<p><a href="/events/${event.slug}/players">← All players</a></p>
    <h2>${player.name}</h2>
    <p class="muted">${[player.faction, player.club].filter(Boolean).join(' · ') || 'No faction given'}${
      player.status === 'dropped' ? ' · Dropped' : ''
    }${player.status === 'waitlist' ? ' · On the waiting list' : ''}</p>
    ${standing && standing.played > 0
      ? html`<p>Currently <strong>${ordinal(standing.rank)}</strong> with a record of
          <strong>${standing.wins}–${standing.draws}–${standing.losses}</strong> (W–D–L) and
          ${standing.vpFor} victory points.</p>`
      : ''}
    ${games.length > 0
      ? html`<h3>Games</h3>
          <div class="table-scroll"><table>
            <thead><tr><th scope="col">Round</th><th scope="col">Opponent</th><th scope="col">Result</th><th scope="col" class="num">Score</th></tr></thead>
            <tbody>
              ${games.map((match) => {
                const first = match.player1_id === player.id;
                const opponentId = first ? match.player2_id : match.player1_id;
                const mine = first ? match.p1_vp : match.p2_vp;
                const theirs = first ? match.p2_vp : match.p1_vp;
                if (opponentId === null) {
                  return html`<tr><td>${match.round_number}</td><td>Bye</td><td>${resultWord(1, 0)}</td><td class="num">${mine ?? 0}</td></tr>`;
                }
                const reported = isReported(toGame(match));
                return html`<tr>
                  <td>${match.round_number}</td>
                  <td>${playerLink(event, state.playersById.get(opponentId))}</td>
                  <td>${reported ? resultWord(mine!, theirs!) : html`<span class="muted">To play</span>`}</td>
                  <td class="num">${reported ? `${mine}–${theirs}` : '—'}</td>
                </tr>`;
              })}
            </tbody>
          </table></div>`
      : ''}
    <h3>Army list</h3>
    ${!player.army_list
      ? html`<p class="muted">No list submitted yet.</p>`
      : showList
        ? html`${!event.lists_public ? html`<p class="muted">Only you can see this. Lists are hidden from the public for this event.</p>` : ''}
            <pre class="army-list">${player.army_list}</pre>`
        : html`<p class="muted">Lists are hidden until the organiser publishes them.</p>`}`,
  );
}

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

function roundNav(event: EventRow, rounds: number[], current: number): SafeHtml {
  return html`<nav class="pills" aria-label="Rounds">
    ${rounds.map(
      (number) =>
        html`<a href="/events/${event.slug}/pairings?round=${number}"${
          number === current ? html` aria-current="page"` : ''
        }>Round ${number}</a>`,
    )}
  </nav>`;
}

function seat(event: EventRow, player: PlayerRow | undefined, won: boolean): SafeHtml {
  return html`<span class="seat${won ? ' seat--won' : ''}">${playerLink(event, player)}${
    player?.faction ? html`<span class="seat__faction">${player.faction}</span>` : ''
  }</span>`;
}

export function pairingsPage(state: EventState, roundNumber: number, isAdmin: boolean): SafeHtml {
  const { event, rounds } = state;
  if (rounds.length === 0) {
    return eventFrame(
      state,
      'pairings',
      isAdmin,
      html`<p class="empty">Pairings will appear here once the first round is drawn. If the organiser is running a live draw, you can <a href="/events/${event.slug}/draw">follow it here</a>.</p>`,
    );
  }
  const matches = state.matches.filter((match) => match.round_number === roundNumber);
  const drawing = rounds.find((round) => round.number === roundNumber)?.draw_revealed != null;
  return eventFrame(
    state,
    'pairings',
    isAdmin,
    html`${roundNav(event, rounds.map((round) => round.number), roundNumber)}
    ${drawing
      ? html`<p class="flash" role="status">The round ${roundNumber} draw is happening now, so only the matches drawn so far are listed. <a href="/events/${event.slug}/draw">Watch the draw live</a>.</p>`
      : ''}
    <div class="table-scroll"><table class="pairings">
      <caption class="visually-hidden">Round ${roundNumber} pairings</caption>
      <thead><tr>
        <th scope="col" class="num">Table</th>
        <th scope="col">Player</th>
        <th scope="col" class="num">VP</th>
        <th scope="col" class="num">VP</th>
        <th scope="col">Player</th>
      </tr></thead>
      <tbody>
        ${matches.map((match) => pairingRow(state, match))}
      </tbody>
    </table></div>`,
  );
}

function pairingRow(state: EventState, match: MatchRow): SafeHtml {
  const { event, playersById } = state;
  const p1 = playersById.get(match.player1_id);
  if (match.player2_id === null) {
    return html`<tr>
      <td class="num">—</td>
      <td>${seat(event, p1, false)}</td>
      <td class="num">${match.p1_vp ?? ''}</td>
      <td class="num"></td>
      <td><span class="muted">Bye</span></td>
    </tr>`;
  }
  const p2 = playersById.get(match.player2_id);
  const reported = isReported(toGame(match));
  const a = match.p1_vp ?? 0;
  const b = match.p2_vp ?? 0;
  return html`<tr>
    <td class="num">${match.table_number}</td>
    <td>${seat(event, p1, reported && a > b)}</td>
    <td class="num score">${reported ? a : '–'}</td>
    <td class="num score">${reported ? b : '–'}</td>
    <td>${seat(event, p2, reported && b > a)}</td>
  </tr>`;
}

export function standingsTable(state: EventState, rows: Standing[]): SafeHtml {
  const { event, playersById } = state;
  return html`<div class="table-scroll"><table class="standings">
    <thead><tr>
      <th scope="col" class="num">#</th>
      <th scope="col">Player</th>
      <th scope="col" class="col-faction">Faction</th>
      <th scope="col" class="num"><abbr title="Wins, draws, losses">W–D–L</abbr></th>
      <th scope="col" class="num"><abbr title="Match points: 3 for a win, 1 for a draw">Pts</abbr></th>
      <th scope="col" class="num"><abbr title="Total victory points scored">VP</abbr></th>
      <th scope="col" class="num"><abbr title="Strength of schedule: opponents' match points">SoS</abbr></th>
      <th scope="col" class="num"><abbr title="Victory points scored minus conceded">Diff</abbr></th>
    </tr></thead>
    <tbody>
      ${rows.map((row) => {
        const player = playersById.get(row.playerId);
        const dropped = player?.status === 'dropped';
        return html`<tr${dropped ? html` class="is-dropped"` : ''}>
          <td class="num">${row.rank}</td>
          <th scope="row">${playerLink(event, player)}${dropped ? html` <span class="badge badge--muted">Dropped</span>` : ''}</th>
          <td class="col-faction">${player?.faction || '—'}</td>
          <td class="num">${row.wins}–${row.draws}–${row.losses}</td>
          <td class="num strong">${row.matchPoints}</td>
          <td class="num">${row.vpFor}</td>
          <td class="num">${row.sos}</td>
          <td class="num">${row.vpDiff > 0 ? `+${row.vpDiff}` : row.vpDiff}</td>
        </tr>`;
      })}
    </tbody>
  </table></div>`;
}

export function standingsPage(state: EventState, isAdmin: boolean): SafeHtml {
  const { event, rounds, matches, standings } = state;
  if (rounds.length === 0) {
    return eventFrame(
      state,
      'standings',
      isAdmin,
      html`<p class="empty">Standings will appear here once games have been played.</p>`,
    );
  }
  const pending = matches.filter((match) => !isReported(toGame(match))).length;
  const status = event.finished
    ? 'Final standings.'
    : pending > 0
      ? `Round ${rounds.length} is in progress: ${pending} ${pending === 1 ? 'game' : 'games'} still to report.`
      : `After round ${rounds.length} of ${event.rounds_planned}.`;
  return eventFrame(
    state,
    'standings',
    isAdmin,
    html`<p class="muted">${status}</p>
    ${standingsTable(state, standings)}
    <p class="muted small">Ranked on match points, then total victory points, then strength of schedule, then victory point difference.</p>`,
  );
}

// ---------------------------------------------------------- registration

export const EMPTY_PLAYER: PlayerInput = { name: '', email: '', faction: '', club: '', army_list: '' };

/** The fields shared by public registration, a player's own entry and the organiser's forms. */
export function playerFields(
  event: EventRow,
  values: PlayerInput,
  errors: FormErrors,
  opts: { emailHint: string; listHint?: string; withName?: boolean },
): SafeHtml {
  const factions = gameSystem(event.game_system)?.factions ?? [];
  return html`${opts.withName === false
      ? ''
      : inputField('Name', 'name', values.name, {
          required: true,
          maxlength: 80,
          autocomplete: 'name',
          error: errors.name,
        })}
    ${inputField('Email', 'email', values.email, {
      type: 'email',
      maxlength: 200,
      autocomplete: 'email',
      hint: opts.emailHint,
      error: errors.email,
    })}
    ${inputField('Faction', 'faction', values.faction, {
      maxlength: 80,
      list: factions.length > 0 ? 'faction-options' : undefined,
      error: errors.faction,
    })}
    ${factions.length > 0
      ? html`<datalist id="faction-options">${factions.map((name) => html`<option value="${name}"></option>`)}</datalist>`
      : ''}
    ${inputField('Club or team', 'club', values.club, { maxlength: 80, error: errors.club })}
    ${textareaField('Army list', 'army_list', values.army_list, {
      rows: 12,
      mono: true,
      maxlength: 20000,
      hint: opts.listHint ?? 'Paste the text export from your list builder.',
      error: errors.army_list,
    })}`;
}

export function registerPage(
  state: EventState,
  values: PlayerInput,
  errors: FormErrors,
  isAdmin: boolean,
): SafeHtml {
  const { event } = state;
  const full =
    event.capacity !== null &&
    state.players.filter((player) => player.status === 'registered').length >= event.capacity;
  return eventFrame(
    state,
    null,
    isAdmin,
    html`<h2>${full ? 'Join the waiting list' : 'Register'}</h2>
    ${full ? html`<p class="muted">All ${event.capacity} places are taken. Sign up below to join the waiting list.</p>` : ''}
    ${errors.form ? html`<p class="flash flash--error" role="alert">${errors.form}</p>` : ''}
    <form class="form" method="post" action="/events/${event.slug}/register" novalidate>
      ${playerFields(event, values, errors, {
        emailHint: 'Only the organiser sees this. Used to contact you about the event.',
        listHint: `Paste the text export from your list builder. You can add or change it later with the private link you get after registering, until entries lock on ${formatDateRange(event.start_date, null)}.`,
      })}
      <div class="hp" aria-hidden="true">
        <label for="website">Leave this field empty</label>
        <input id="website" name="website" type="text" tabindex="-1" autocomplete="off">
      </div>
      <p><button class="button button--primary" type="submit">${full ? 'Join the waiting list' : 'Register'}</button></p>
    </form>`,
  );
}

/**
 * A player's own entry, reached through their private link. Shown straight
 * after registering and whenever they come back to change their list.
 */
/** On a player's private page: who they play this round, or where to watch the draw. */
function yourMatch(state: EventState, player: PlayerRow): HtmlValue {
  const { event, rounds, playersById } = state;
  if (player.status !== 'registered' || event.finished) return '';
  const drawLink = `/events/${event.slug}/draw?me=${player.id}`;
  const round = rounds.at(-1);
  if (!round) {
    return html`<p class="muted">On the day, you can <a href="${drawLink}">follow the round 1 draw live</a> and see who you are facing the moment you are drawn.</p>`;
  }
  const match = state.matches.find(
    (m) => m.round_id === round.id && (m.player1_id === player.id || m.player2_id === player.id),
  );
  if (!match) {
    return round.draw_revealed === null
      ? ''
      : html`<div class="panel your-match">
          <h2>Round ${round.number}</h2>
          <p>The draw is happening now and you have not been drawn yet. <a href="${drawLink}">Watch it live</a>.</p>
        </div>`;
  }
  if (match.player2_id === null) {
    return html`<div class="panel your-match">
      <h2>Round ${round.number}: you have the bye</h2>
      <p>No game for you this round. It counts as a win.</p>
    </div>`;
  }
  const opponent = playersById.get(match.player1_id === player.id ? match.player2_id : match.player1_id);
  return html`<div class="panel your-match">
    <h2>Round ${round.number}: you play ${opponent?.name ?? 'an unknown player'}</h2>
    <p>Table ${match.table_number}${opponent?.faction ? html` · they are bringing ${opponent.faction}` : ''}. <a href="/events/${event.slug}/pairings">See all pairings</a>.</p>
  </div>`;
}

export function entryPage(
  state: EventState,
  player: PlayerRow,
  values: PlayerInput,
  errors: FormErrors,
  opts: { link: string; justRegistered: boolean; lock: string | null },
  isAdmin: boolean,
): SafeHtml {
  const { event } = state;
  const deadline = formatDateRange(event.start_date, null);
  const welcome = !opts.justRegistered
    ? ''
    : player.status === 'waitlist'
      ? html`<p class="flash flash--ok" role="status">Thanks, ${player.name}. The event is full, so you are on the waiting list. The organiser will be in touch if a place opens up.</p>`
      : html`<p class="flash flash--ok" role="status">You're in, ${player.name}. See you at the tables.</p>`;

  return eventFrame(
    state,
    null,
    isAdmin,
    html`${welcome}
    ${yourMatch(state, player)}
    <h2>Your entry</h2>
    <div class="panel keep-link">
      <p><strong>Keep this link.</strong> It is your private way back to this page${
        opts.lock ? '' : html`, where you can update your details and army list until entries lock on ${deadline}`
      }. Anyone who has it can change your entry, so do not share it.</p>
      <label class="visually-hidden" for="entry-link">Your private link</label>
      <input id="entry-link" type="text" readonly value="${opts.link}" data-select-on-focus>
    </div>
    ${opts.lock
      ? html`<p class="flash" role="status">${opts.lock} Contact the organiser if something needs fixing.</p>
          <dl class="facts">
            <div><dt>Name</dt><dd>${player.name}</dd></div>
            <div><dt>Faction</dt><dd>${player.faction || '—'}</dd></div>
            <div><dt>Club or team</dt><dd>${player.club || '—'}</dd></div>
          </dl>
          <h3>Army list</h3>
          ${player.army_list
            ? html`<pre class="army-list">${player.army_list}</pre>`
            : html`<p class="muted">No list submitted.</p>`}`
      : html`${Object.keys(errors).length > 0
            ? html`<p class="flash flash--error" role="alert">Please fix the highlighted fields.</p>`
            : ''}
          <form class="form" method="post" action="" novalidate>
            <div class="field">
              <span class="field__label">Name</span>
              <span>${player.name} <span class="muted small">(ask the organiser to change this)</span></span>
            </div>
            ${playerFields(event, values, errors, {
              withName: false,
              emailHint: 'Only the organiser sees this. Used to contact you about the event.',
              listHint: `Paste the text export from your list builder. You can change it until entries lock on ${deadline}.`,
            })}
            <p><button class="button button--primary" type="submit">Save changes</button></p>
          </form>`}`,
  );
}

export function notFoundPage(): SafeHtml {
  return html`<section class="hero">
    <h1>Page not found</h1>
    <p class="lead">That page does not exist, or the event has not been published yet.</p>
    <p><a class="button" href="/">Back to events</a></p>
  </section>`;
}

export function errorPage(): SafeHtml {
  return html`<section class="hero">
    <h1>Something went wrong</h1>
    <p class="lead">The page could not be loaded. Please try again in a moment.</p>
    <p><a class="button" href="/">Back to events</a></p>
  </section>`;
}
