import type { EventRow } from '../repo.ts';
import type { DrawMatch, DrawSeat, DrawView } from '../tournament.ts';
import { html, type SafeHtml } from './html.ts';

/** The line under the heading. `public/static/draw.js` writes the same words. */
function statusLine(view: DrawView, admin: boolean): string {
  if (view.status === 'waiting') {
    return admin
      ? `${view.pot.length} ${view.pot.length === 1 ? 'player' : 'players'} in the pot.`
      : 'The draw has not started yet. Keep this page open: it updates by itself.';
  }
  if (view.status === 'done') return 'The draw is complete. Good luck, everyone.';
  return `${view.matches.length} of ${view.total} drawn.`;
}

function chip(seat: DrawSeat): SafeHtml {
  return html`<li class="chip" data-player="${seat.id}">${seat.name}</li>`;
}

function matchCard(match: DrawMatch): SafeHtml {
  if (match.p2 === null) {
    return html`<li class="draw-match draw-match--bye" data-players="${match.p1.id}">
      <span class="draw-match__table">Bye</span>
      <span class="draw-match__seat"><strong>${match.p1.name}</strong><span class="muted">${match.p1.faction}</span></span>
      <span class="draw-match__vs muted">sits this round out</span>
    </li>`;
  }
  return html`<li class="draw-match" data-players="${match.p1.id} ${match.p2.id}">
    <span class="draw-match__table">Table ${match.table}</span>
    <span class="draw-match__seat"><strong>${match.p1.name}</strong><span class="muted">${match.p1.faction}</span></span>
    <span class="draw-match__vs">vs</span>
    <span class="draw-match__seat"><strong>${match.p2.name}</strong><span class="muted">${match.p2.faction}</span></span>
  </li>`;
}

function duelSide(seat: DrawSeat | 'bye' | null): SafeHtml {
  if (seat === null) {
    return html`<div class="duel__side is-empty" data-duel-side><span class="duel__name">?</span><span class="duel__faction"></span></div>`;
  }
  if (seat === 'bye') {
    return html`<div class="duel__side" data-duel-side><span class="duel__name">Bye</span><span class="duel__faction">A free win this round</span></div>`;
  }
  return html`<div class="duel__side" data-duel-side><span class="duel__name">${seat.name}</span><span class="duel__faction">${seat.faction}</span></div>`;
}

/** What the big button will reveal next. `public/static/draw.js` writes the same words. */
function nextLabel(view: DrawView): string {
  return view.pot.length === 1 ? 'Reveal the bye' : `Draw table ${view.matches.length + 1}`;
}

export interface DrawPageOptions {
  /** Set on the organiser's page: adds the controls. */
  admin?: {
    /** Why the draw cannot start, when it cannot. */
    blocker: string | null;
    /** Address of the public draw page, to hand out to players. */
    shareLink: string;
  };
  /** Everyone a visitor could be, for the "find my match" picker on the public page. */
  everyone?: DrawSeat[];
}

/**
 * The live draw, for the organiser (with controls) or for players following
 * along. Works as a plain page; `public/static/draw.js` adds the bowl the
 * names are drawn from and, on the public page, keeps it up to date.
 */
export function drawPage(event: EventRow, view: DrawView, opts: DrawPageOptions): SafeHtml {
  const { admin, everyone = [] } = opts;
  const latest = view.matches.at(-1);
  const live = view.status === 'live';

  const controls = !admin
    ? ''
    : html`<div class="draw__controls">
        ${view.status !== 'waiting'
          ? ''
          : admin.blocker
            ? html`<p class="muted">${admin.blocker}</p>`
            : html`<form method="post" action="/admin/events/${event.id}/draw">
                <input type="hidden" name="action" value="start">
                <button class="button button--primary button--big" type="submit">Start the round ${view.round} draw</button>
                <p class="muted small">This draws round ${view.round} for real and locks it in${
                  view.round === 1 ? ', and closes public registration' : ''
                }. Players see nothing until you reveal each match.</p>
              </form>`}
        <form method="post" action="/admin/events/${event.id}/draw" data-draw-controls${live ? '' : html` hidden`}>
          <button class="button button--primary button--big" type="submit" name="action" value="next" data-draw-next>${nextLabel(view)}</button>
          <button class="button" type="submit" name="action" value="all">Reveal all the rest</button>
        </form>
        <p data-draw-finished${view.status === 'done' ? '' : html` hidden`}>
          <a class="button button--primary" href="/admin/events/${event.id}#rounds-heading">Go to the event page to enter results</a>
        </p>
      </div>`;

  return html`<p>${
      admin
        ? html`<a href="/admin/events/${event.id}">← Manage ${event.name}</a>`
        : html`<a href="/events/${event.slug}">← ${event.name}</a>`
    }</p>
    <section class="draw" data-draw data-state="${JSON.stringify(view)}" data-event="${event.id}"${
      admin ? html` data-admin` : html` data-poll="/events/${event.slug}/draw.json"`
    }>
      <header class="draw__head">
        <p class="eyebrow">${event.name}</p>
        <h1>Round ${view.round} draw</h1>
        <p class="draw__status" role="status" data-draw-status>${statusLine(view, Boolean(admin))}</p>
      </header>

      ${admin
        ? ''
        : html`<div class="draw__who">
              <label for="draw-me">Find my match:</label>
              <select id="draw-me" data-draw-me>
                <option value="">I am just watching</option>
                ${everyone.map((seat) => html`<option value="${seat.id}">${seat.name}</option>`)}
              </select>
            </div>
            <p class="draw__mine" role="status" data-draw-mine hidden></p>
            <noscript><p class="muted">Reload this page to see new matches as they are drawn.</p></noscript>`}

      <div class="duel${latest ? ' is-set' : ''}" data-duel>
        <p class="duel__table" data-duel-table>${
          latest ? (latest.table === null ? 'Bye' : `Table ${latest.table}`) : `Table ${view.matches.length + 1}`
        }</p>
        <canvas class="bowl" width="400" height="440" data-bowl hidden aria-hidden="true"></canvas>
        <div class="duel__sides">
          ${duelSide(latest ? latest.p1 : null)}
          <div class="duel__vs" aria-hidden="true">VS</div>
          ${duelSide(latest ? (latest.p2 ?? 'bye') : null)}
        </div>
      </div>

      ${controls}

      <div class="draw__columns">
        <section aria-labelledby="pot-heading">
          <h2 id="pot-heading">Still in the pot</h2>
          <ul class="pot" data-draw-pot>${view.pot.map(chip)}</ul>
          <p class="muted" data-draw-pot-empty${view.pot.length === 0 ? '' : html` hidden`}>Everyone has been drawn.</p>
        </section>
        <section aria-labelledby="matches-heading">
          <h2 id="matches-heading">Round ${view.round} matches</h2>
          <ol class="draw-matches" data-draw-matches>${view.matches.map(matchCard)}</ol>
          <p class="muted" data-draw-matches-empty${view.matches.length === 0 ? '' : html` hidden`}>Nothing drawn yet.</p>
        </section>
      </div>

      ${admin
        ? html`<section class="panel draw__share" aria-labelledby="share-heading">
            <h2 id="share-heading">Let the players follow along</h2>
            <p>Send players this link, or put it up on a big screen. It shows each match the moment you reveal it, and tells each player who they are facing once they pick their name.</p>
            <label class="visually-hidden" for="draw-link">Public draw page</label>
            <input id="draw-link" type="text" readonly value="${admin.shareLink}" data-select-on-focus>
          </section>`
        : ''}
    </section>`;
}
