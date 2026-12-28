import { isReported } from '../domain/standings.ts';
import { GAME_SYSTEMS } from '../games.ts';
import type { EventFlag, EventRow, MatchRow, PlayerInput, PlayerRow, PlayerStatus, RoundRow } from '../repo.ts';
import { deleteBlocker, lateArrivals, nextRoundBlocker, toGame, type EventState } from '../tournament.ts';
import { html, type HtmlValue, type SafeHtml } from './html.ts';
import { formatDateRange, inputField, selectField, textareaField } from './layout.ts';
import {
  eventBadge,
  eventSummaryLine,
  playerFields,
  standingsTable,
  type FormErrors,
} from './public.ts';

export function loginPage(error: string | null): SafeHtml {
  return html`<section class="narrow">
    <h1>Organiser login</h1>
    ${error ? html`<p class="flash flash--error" role="alert">${error}</p>` : ''}
    <form class="form" method="post" action="/admin/login">
      ${inputField('Password', 'password', '', {
        type: 'password',
        required: true,
        autocomplete: 'current-password',
      })}
      <p><button class="button button--primary" type="submit">Log in</button></p>
    </form>
  </section>`;
}

export function adminHomePage(events: EventRow[]): SafeHtml {
  return html`<div class="page-head">
      <h1>Your events</h1>
      <a class="button button--primary" href="/admin/events/new">New event</a>
    </div>
    ${events.length === 0
      ? html`<p class="empty">No events yet. Create your first one to get started.</p>`
      : html`<div class="table-scroll"><table>
          <thead><tr><th scope="col">Event</th><th scope="col">Date</th><th scope="col">Game</th><th scope="col">Status</th></tr></thead>
          <tbody>
            ${events.map(
              (event) => html`<tr>
                <th scope="row"><a href="/admin/events/${event.id}">${event.name}</a></th>
                <td>${formatDateRange(event.start_date, event.end_date)}</td>
                <td>${eventSummaryLine(event)}</td>
                <td>${eventBadge(event)}</td>
              </tr>`,
            )}
          </tbody>
        </table></div>`}`;
}

/** Raw form values, kept as strings so a rejected form can be shown again as typed. */
export type EventFormValues = Record<
  | 'name'
  | 'game_system'
  | 'points_limit'
  | 'start_date'
  | 'end_date'
  | 'location'
  | 'description'
  | 'rounds_planned'
  | 'capacity'
  | 'bye_vp'
  | 'pairing_mode',
  string
>;

export function eventFormPage(
  event: EventRow | null,
  values: EventFormValues,
  errors: FormErrors,
): SafeHtml {
  const action = event ? `/admin/events/${event.id}` : '/admin/events';
  return html`<section class="narrow">
    <p><a href="${event ? `/admin/events/${event.id}` : '/admin'}">← Back</a></p>
    <h1>${event ? 'Edit event details' : 'New event'}</h1>
    ${Object.keys(errors).length > 0
      ? html`<p class="flash flash--error" role="alert">Please fix the highlighted fields.</p>`
      : ''}
    <form class="form" method="post" action="${action}" novalidate>
      ${inputField('Event name', 'name', values.name, { required: true, maxlength: 120, error: errors.name })}
      ${selectField(
        'Game',
        'game_system',
        values.game_system,
        GAME_SYSTEMS.map((system) => ({ value: system.id, label: system.name })),
        { error: errors.game_system },
      )}
      <div class="field-row">
        ${inputField('Points limit', 'points_limit', values.points_limit, {
          type: 'number',
          min: 1,
          max: 100000,
          error: errors.points_limit,
        })}
        ${inputField('Rounds', 'rounds_planned', values.rounds_planned, {
          type: 'number',
          required: true,
          min: 1,
          max: 12,
          error: errors.rounds_planned,
        })}
      </div>
      ${selectField(
        'Pairings',
        'pairing_mode',
        values.pairing_mode,
        [
          { value: 'swiss', label: 'Swiss: random first round, then by record' },
          { value: 'random', label: 'Random draw every round' },
        ],
        {
          hint: 'Either way, nobody plays the same opponent twice unless it cannot be avoided.',
          error: errors.pairing_mode,
        },
      )}
      <div class="field-row">
        ${inputField('Start date', 'start_date', values.start_date, {
          type: 'date',
          required: true,
          error: errors.start_date,
        })}
        ${inputField('End date', 'end_date', values.end_date, {
          type: 'date',
          hint: 'Leave empty for a one-day event.',
          error: errors.end_date,
        })}
      </div>
      ${inputField('Location', 'location', values.location, { maxlength: 200, error: errors.location })}
      <div class="field-row">
        ${inputField('Player cap', 'capacity', values.capacity, {
          type: 'number',
          min: 2,
          max: 1000,
          hint: 'Sign-ups beyond this join a waiting list.',
          error: errors.capacity,
        })}
        ${inputField('Victory points for a bye', 'bye_vp', values.bye_vp, {
          type: 'number',
          required: true,
          min: 0,
          max: 999,
          hint: 'A bye always counts as a win.',
          error: errors.bye_vp,
        })}
      </div>
      ${textareaField('Description', 'description', values.description, {
        rows: 10,
        maxlength: 10000,
        hint: 'Schedule, missions, ticket price, what to bring. Leave a blank line between paragraphs.',
        error: errors.description,
      })}
      <p><button class="button button--primary" type="submit">${event ? 'Save changes' : 'Create event'}</button></p>
    </form>
  </section>`;
}

// ------------------------------------------------------- event dashboard

function flagRow(
  event: EventRow,
  flag: EventFlag,
  label: string,
  on: { state: string; action: string },
  off: { state: string; action: string },
): SafeHtml {
  const isOn = Boolean(event[flag]);
  return html`<div class="setting">
    <div>
      <span class="setting__label">${label}</span>
      <span class="setting__state">${isOn ? on.state : off.state}</span>
    </div>
    <form method="post" action="/admin/events/${event.id}/flags">
      <input type="hidden" name="flag" value="${flag}">
      <input type="hidden" name="value" value="${isOn ? '0' : '1'}">
      <button class="button button--small" type="submit">${isOn ? on.action : off.action}</button>
    </form>
  </div>`;
}

function resultInputs(state: EventState, match: MatchRow): SafeHtml {
  const p1 = state.playersById.get(match.player1_id);
  if (match.player2_id === null) {
    return html`<tr>
      <td class="num">—</td>
      <td>${p1?.name}</td>
      <td class="num">${match.p1_vp}</td>
      <td class="num"></td>
      <td><span class="muted">Bye</span></td>
    </tr>`;
  }
  const p2 = state.playersById.get(match.player2_id);
  return html`<tr>
    <td class="num">${match.table_number}</td>
    <td><label for="m${match.id}_p1">${p1?.name}</label></td>
    <td class="num"><input class="score-input" id="m${match.id}_p1" name="m${match.id}_p1" type="number" inputmode="numeric" min="0" max="999" value="${match.p1_vp ?? ''}"></td>
    <td class="num"><input class="score-input" id="m${match.id}_p2" name="m${match.id}_p2" type="number" inputmode="numeric" min="0" max="999" value="${match.p2_vp ?? ''}"></td>
    <td><label for="m${match.id}_p2">${p2?.name}</label></td>
  </tr>`;
}

/** Shown in the round being played when someone registered has no game in it. */
function lateArrivalsPanel(event: EventRow, round: RoundRow, late: PlayerRow[]): SafeHtml {
  const names = late.map((player) => player.name);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  const plural = late.length > 1;
  return html`<div class="late">
    <p><strong>${list}</strong> ${plural ? 'have' : 'has'} no game in round ${round.number}, having joined after it was paired.</p>
    ${round.draw_revealed !== null
      ? html`<p class="muted small">Finish the live draw first, then you can add ${plural ? 'them' : 'this player'} to the round.</p>`
      : html`<form class="actions" method="post" action="/admin/events/${event.id}/rounds/late">
          <button class="button button--primary" type="submit">Add ${plural ? 'them' : names[0]} to round ${round.number}</button>
          <span class="muted small">Late players are paired with each other at new tables. If one is left over they play whoever has the bye, or take the bye. Games already drawn are not changed.</span>
        </form>`}
  </div>`;
}

function roundsSection(state: EventState): SafeHtml {
  const { event, rounds, matches } = state;
  const blocker = nextRoundBlocker(state);
  const next = rounds.length + 1;
  const late = lateArrivals(state);

  return html`<section aria-labelledby="rounds-heading">
    <h2 id="rounds-heading">Rounds</h2>
    ${rounds.length === 0 ? html`<p class="muted">No rounds have been paired yet.</p>` : ''}
    ${rounds.map((round) => {
      const roundMatches = matches.filter((match) => match.round_number === round.number);
      const pending = roundMatches.filter((match) => !isReported(toGame(match))).length;
      const isLast = round.number === rounds.length;
      return html`<details class="round"${isLast ? html` open` : ''}>
        <summary>
          <span class="round__title">Round ${round.number}</span>
          <span class="badge${pending === 0 ? ' badge--ok' : ''}">${
            pending === 0 ? 'All results in' : `${pending} to report`
          }</span>
          ${round.draw_revealed !== null
            ? html`<span class="badge badge--live">Live draw: ${round.draw_revealed} of ${roundMatches.length} revealed</span>`
            : ''}
        </summary>
        ${round.draw_revealed !== null
          ? html`<p class="round__note">Players can only see the matches you have revealed so far. <a href="/admin/events/${event.id}/draw">Continue the live draw</a>, or enter a result to show them all.</p>`
          : ''}
        ${isLast && late.length > 0 ? lateArrivalsPanel(event, round, late) : ''}
        <form method="post" action="/admin/events/${event.id}/rounds/${round.number}/results">
          <div class="table-scroll"><table class="pairings">
            <thead><tr>
              <th scope="col" class="num">Table</th>
              <th scope="col">Player</th>
              <th scope="col" class="num">VP</th>
              <th scope="col" class="num">VP</th>
              <th scope="col">Player</th>
            </tr></thead>
            <tbody>${roundMatches.map((match) => resultInputs(state, match))}</tbody>
          </table></div>
          <p class="actions">
            <button class="button button--primary" type="submit">Save round ${round.number} results</button>
            <span class="muted small">Leave both scores empty for games still being played.</span>
          </p>
        </form>
        ${isLast
          ? html`<form method="post" action="/admin/events/${event.id}/rounds/${round.number}/delete"
                data-confirm="Delete round ${round.number} and all of its results? This cannot be undone.">
              <button class="button button--small button--danger" type="submit">Delete round ${round.number}</button>
            </form>`
          : ''}
      </details>`;
    })}
    ${blocker
      ? html`<p class="muted">${blocker}</p>`
      : html`<form class="actions" method="post" action="/admin/events/${event.id}/rounds">
          <button class="button button--primary" type="submit">Pair round ${next}</button>
          <a class="button" href="/admin/events/${event.id}/draw">Run a live draw instead</a>
          <span class="muted small">${event.pairing_mode === 'random' ? 'Random draw.' : next === 1 ? 'Random draw for the first round.' : 'Swiss pairing on the current standings.'}${next === 1 ? ' Public registration closes when round 1 is paired.' : ''}</span>
        </form>`}
  </section>`;
}

function playerAction(event: EventRow, player: PlayerRow, action: string, label: string, confirm?: string): SafeHtml {
  return html`<form method="post" action="/admin/events/${event.id}/players/${player.id}/action"${
    confirm ? html` data-confirm="${confirm}"` : ''
  }>
    <input type="hidden" name="action" value="${action}">
    <button class="link-button" type="submit">${label}</button>
  </form>`;
}

const STATUS_LABELS: Record<PlayerStatus, string> = {
  registered: 'Registered',
  waitlist: 'Waiting list',
  dropped: 'Dropped',
};

function playersSection(state: EventState, addValues: PlayerInput, addErrors: FormErrors): SafeHtml {
  const { event, players, matches } = state;
  const hasPlayed = new Set<number>();
  for (const match of matches) {
    hasPlayed.add(match.player1_id);
    if (match.player2_id !== null) hasPlayed.add(match.player2_id);
  }
  const count = (status: PlayerStatus) => players.filter((player) => player.status === status).length;
  const summary = [
    `${count('registered')} registered`,
    count('waitlist') > 0 && `${count('waitlist')} waiting`,
    count('dropped') > 0 && `${count('dropped')} dropped`,
    `${players.filter((player) => player.checked_in).length} checked in`,
  ]
    .filter(Boolean)
    .join(' · ');
  const addOpen = Object.keys(addErrors).length > 0;

  return html`<section aria-labelledby="players-heading">
    <div class="page-head">
      <h2 id="players-heading">Players</h2>
      ${players.length > 0 ? html`<a class="button button--small" href="/admin/events/${event.id}/players.csv">Download CSV</a>` : ''}
    </div>
    <p class="muted">${summary}</p>
    ${players.length > 0
      ? html`<div class="table-scroll"><table class="admin-players">
          <thead><tr>
            <th scope="col">Player</th>
            <th scope="col">Faction</th>
            <th scope="col">Status</th>
            <th scope="col">Checked in</th>
            <th scope="col">Paid</th>
            <th scope="col">Actions</th>
          </tr></thead>
          <tbody>
            ${players.map((player) => {
              const actions: HtmlValue[] = [
                html`<a href="/admin/events/${event.id}/players/${player.id}">Edit</a>`,
              ];
              if (player.status === 'registered') actions.push(playerAction(event, player, 'drop', 'Drop'));
              if (player.status === 'dropped') actions.push(playerAction(event, player, 'reinstate', 'Reinstate'));
              if (player.status === 'waitlist') actions.push(playerAction(event, player, 'reinstate', 'Give a place'));
              if (deleteBlocker(state, player.id) === null) {
                const unplayed = hasPlayed.has(player.id)
                  ? ` Their round ${state.rounds.length} game has not been played and will be removed too.`
                  : '';
                actions.push(
                  playerAction(event, player, 'delete', 'Delete', `Delete ${player.name} from this event?${unplayed}`),
                );
              }
              return html`<tr${player.status === 'dropped' ? html` class="is-dropped"` : ''}>
                <th scope="row">${player.name}${
                  player.email ? html`<span class="seat__faction">${player.email}</span>` : ''
                }</th>
                <td>${player.faction || '—'}</td>
                <td>${STATUS_LABELS[player.status]}</td>
                <td>${playerAction(event, player, player.checked_in ? 'undo_check_in' : 'check_in', player.checked_in ? '✓ Yes' : 'No')}</td>
                <td>${playerAction(event, player, player.paid ? 'unpaid' : 'paid', player.paid ? '✓ Yes' : 'No')}</td>
                <td><div class="row-actions">${actions}</div></td>
              </tr>`;
            })}
          </tbody>
        </table></div>
        <p class="muted small">Select a Checked in or Paid value to switch it.</p>`
      : ''}
    <details class="round"${addOpen ? html` open` : ''}>
      <summary><span class="round__title">Add a player</span></summary>
      <form class="form" method="post" action="/admin/events/${event.id}/players" novalidate>
        ${playerFields(event, addValues, addErrors, { emailHint: 'Only visible to you.' })}
        <p><button class="button button--primary" type="submit">Add player</button></p>
      </form>
    </details>
  </section>`;
}

export function eventAdminPage(state: EventState, addValues: PlayerInput, addErrors: FormErrors): SafeHtml {
  const { event } = state;
  return html`<p><a href="/admin">← All events</a></p>
    <div class="page-head">
      <div>
        <p class="eyebrow">${eventSummaryLine(event)} · ${formatDateRange(event.start_date, event.end_date)}</p>
        <h1>${event.name}</h1>
      </div>
      <div class="actions">
        <a class="button" href="/events/${event.slug}">View public page</a>
        <a class="button" href="/admin/events/${event.id}/edit">Edit details</a>
      </div>
    </div>

    <section class="panel settings" aria-label="Event status">
      ${flagRow(event, 'published', 'Visibility',
        { state: 'Published: anyone can see this event.', action: 'Unpublish' },
        { state: 'Draft: only you can see this event.', action: 'Publish' })}
      ${flagRow(event, 'registration_open', 'Registration',
        { state: 'Open: players can sign up.', action: 'Close registration' },
        { state: 'Closed: only you can add players.', action: 'Open registration' })}
      ${flagRow(event, 'lists_public', 'Army lists',
        { state: 'Public: everyone can read submitted lists.', action: 'Hide lists' },
        { state: 'Hidden: only you can read submitted lists.', action: 'Publish lists' })}
      ${flagRow(event, 'finished', 'Event',
        { state: 'Finished: standings are shown as final.', action: 'Reopen event' },
        { state: 'Running: rounds can still be paired.', action: 'Mark as finished' })}
    </section>

    ${roundsSection(state)}

    ${state.rounds.length > 0
      ? html`<section aria-labelledby="standings-heading">
          <h2 id="standings-heading">Standings</h2>
          ${standingsTable(state, state.standings)}
        </section>`
      : ''}

    ${playersSection(state, addValues, addErrors)}

    <section class="danger-zone" aria-labelledby="danger-heading">
      <h2 id="danger-heading">Delete event</h2>
      <p class="muted">Removes the event with all of its players, pairings and results.</p>
      <form method="post" action="/admin/events/${event.id}/delete"
        data-confirm="Delete ${event.name} and everything in it? This cannot be undone.">
        <button class="button button--danger" type="submit">Delete this event</button>
      </form>
    </section>`;
}

export function playerEditPage(
  event: EventRow,
  player: PlayerRow,
  values: PlayerInput & { status: string },
  errors: FormErrors,
  /** A link created just now. It cannot be shown again later. */
  newEditLink: string | null = null,
): SafeHtml {
  return html`<section class="narrow">
    <p><a href="/admin/events/${event.id}">← ${event.name}</a></p>
    <h1>Edit ${player.name}</h1>
    ${Object.keys(errors).length > 0
      ? html`<p class="flash flash--error" role="alert">Please fix the highlighted fields.</p>`
      : ''}
    <form class="form" method="post" action="/admin/events/${event.id}/players/${player.id}" novalidate>
      ${playerFields(event, values, errors, { emailHint: 'Only visible to you.' })}
      ${selectField(
        'Status',
        'status',
        values.status,
        (Object.keys(STATUS_LABELS) as PlayerStatus[]).map((status) => ({
          value: status,
          label: STATUS_LABELS[status],
        })),
        { hint: 'Dropped players keep their results but are left out of future rounds.', error: errors.status },
      )}
      <p><button class="button button--primary" type="submit">Save changes</button></p>
    </form>

    <h2 id="link-heading">Private edit link</h2>
    <p class="muted">Players get a private link when they register, which lets them update their own details and army list until the event's start day. If ${player.name} has lost theirs, or was added by you, create a new one and send it to them.</p>
    ${newEditLink
      ? html`<div class="panel keep-link">
          <p><strong>New link for ${player.name}.</strong> Copy it now: it will not be shown again. Any link they had before has stopped working.</p>
          <label class="visually-hidden" for="entry-link">Private link</label>
          <input id="entry-link" type="text" readonly value="${newEditLink}" data-select-on-focus>
          ${event.published ? '' : html`<p class="muted">This event is still a draft, so the link will only work once you publish it.</p>`}
        </div>`
      : ''}
    <form method="post" action="/admin/events/${event.id}/players/${player.id}/link"${
      player.edit_token_hash && !newEditLink
        ? html` data-confirm="Create a new link for ${player.name}? Their current link will stop working."`
        : ''
    }>
      <button class="button" type="submit">${newEditLink ? 'Create another link' : 'Create a new edit link'}</button>
    </form>
  </section>`;
}
