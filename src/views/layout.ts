import { brandHat, fairyLights, festiveScene } from './festive.ts';
import { html, type HtmlValue, type SafeHtml } from './html.ts';

export interface PageContext {
  siteName: string;
  /** Appended to the addresses of the stylesheet and scripts; see `Config.assetVersion`. */
  assetVersion: string;
  /** Whether the Christmas decorations are up. */
  festive: boolean;
  isAdmin: boolean;
  /** One-off message shown at the top of the page after a redirect. */
  flash?: { kind: 'ok' | 'error'; text: string };
}

export function layout(ctx: PageContext, title: string, body: HtmlValue): SafeHtml {
  const fullTitle = title === ctx.siteName ? title : `${title} · ${ctx.siteName}`;
  return html`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${fullTitle}</title>
  <link rel="icon" href="/static/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/static/styles.css?v=${ctx.assetVersion}">
  <script src="/static/app.js?v=${ctx.assetVersion}" defer></script>
  <script src="/static/draw.js?v=${ctx.assetVersion}" defer></script>
</head>
<body${ctx.festive ? html` class="festive"` : ''}>
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="site-header">
    <div class="wrap site-header__inner">
      <a class="brand" href="/">
        <svg class="brand__mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2 28 7v9c0 7-5 12-12 14C9 28 4 23 4 16V7z" fill="none" stroke="currentColor" stroke-width="2"/><path d="m10 11 12 12M22 11 10 23" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>${ctx.festive ? brandHat() : ''}</svg>
        <span>${ctx.siteName}</span>
      </a>
      <nav class="site-nav" aria-label="Main">
        <a href="/">Events</a>
        ${ctx.isAdmin
          ? html`<a href="/admin">Organiser</a>
              <form method="post" action="/admin/logout"><button class="link-button" type="submit">Log out</button></form>`
          : ''}
      </nav>
    </div>
  </header>
  ${ctx.festive ? fairyLights() : ''}
  <main id="main" class="wrap">
    ${ctx.flash
      ? html`<p class="flash flash--${ctx.flash.kind}" role="status">${ctx.flash.text}</p>`
      : ''}
    ${body}
  </main>
  ${ctx.festive ? festiveScene() : ''}
  <footer class="site-footer">
    <div class="wrap">
      <p>An unofficial, fan-run site. Not affiliated with or endorsed by Games Workshop. Warhammer and all associated names are trademarks of Games Workshop Limited.</p>
      ${ctx.isAdmin ? '' : html`<p><a href="/admin/login">Organiser login</a></p>`}
    </div>
  </footer>
</body>
</html>`;
}

// ------------------------------------------------------------ formatting

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', timeZone: 'UTC' });
const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const FULL = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

function parseDate(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

/** "14 March 2027", "14–15 March 2027" or "31 March – 1 April 2027". */
export function formatDateRange(start: string, end: string | null): string {
  if (!end || end === start) return FULL.format(parseDate(start));
  const a = parseDate(start);
  const b = parseDate(end);
  if (a.getUTCFullYear() !== b.getUTCFullYear()) return `${FULL.format(a)} – ${FULL.format(b)}`;
  if (a.getUTCMonth() !== b.getUTCMonth()) return `${DAY_MONTH.format(a)} – ${FULL.format(b)}`;
  return `${DAY.format(a)}–${FULL.format(b)}`;
}

export function formatNumber(value: number): string {
  return value.toLocaleString('en-GB');
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Plain text to paragraphs; single newlines become line breaks. */
export function paragraphs(text: string): SafeHtml[] {
  return text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n');
      return html`<p>${lines.map((line, i) => (i === 0 ? line : html`<br>${line}`))}</p>`;
    });
}

// ----------------------------------------------------------------- forms

export interface FieldOptions {
  type?: 'text' | 'email' | 'number' | 'date' | 'password';
  required?: boolean;
  hint?: string;
  error?: string;
  min?: number;
  max?: number;
  maxlength?: number;
  list?: string;
  autocomplete?: string;
  placeholder?: string;
}

function describedBy(name: string, opts: { hint?: string; error?: string }): SafeHtml | '' {
  const ids = [opts.hint && `${name}-hint`, opts.error && `${name}-error`].filter(Boolean).join(' ');
  return ids ? html` aria-describedby="${ids}"` : '';
}

function fieldNotes(name: string, opts: { hint?: string; error?: string }): SafeHtml {
  return html`${opts.hint ? html`<p class="field__hint" id="${name}-hint">${opts.hint}</p>` : ''}
    ${opts.error ? html`<p class="field__error" id="${name}-error">${opts.error}</p>` : ''}`;
}

function fieldLabel(name: string, label: string, required?: boolean): SafeHtml {
  return html`<label for="${name}">${label}${required ? '' : html` <span class="optional">(optional)</span>`}</label>`;
}

export function inputField(
  label: string,
  name: string,
  value: string | number | null | undefined,
  opts: FieldOptions = {},
): SafeHtml {
  return html`<div class="field${opts.error ? ' field--invalid' : ''}">
    ${fieldLabel(name, label, opts.required)}
    <input id="${name}" name="${name}" type="${opts.type ?? 'text'}" value="${value ?? ''}"${
      opts.required ? html` required` : ''
    }${opts.min !== undefined ? html` min="${opts.min}"` : ''}${
      opts.max !== undefined ? html` max="${opts.max}"` : ''
    }${opts.maxlength !== undefined ? html` maxlength="${opts.maxlength}"` : ''}${
      opts.list ? html` list="${opts.list}"` : ''
    }${opts.autocomplete ? html` autocomplete="${opts.autocomplete}"` : ''}${
      opts.placeholder ? html` placeholder="${opts.placeholder}"` : ''
    }${opts.error ? html` aria-invalid="true"` : ''}${describedBy(name, opts)}>
    ${fieldNotes(name, opts)}
  </div>`;
}

export function textareaField(
  label: string,
  name: string,
  value: string,
  opts: { rows?: number; hint?: string; error?: string; maxlength?: number; required?: boolean; mono?: boolean } = {},
): SafeHtml {
  return html`<div class="field${opts.error ? ' field--invalid' : ''}">
    ${fieldLabel(name, label, opts.required)}
    <textarea id="${name}" name="${name}" rows="${opts.rows ?? 6}"${
      opts.mono ? html` class="mono"` : ''
    }${opts.maxlength !== undefined ? html` maxlength="${opts.maxlength}"` : ''}${
      opts.required ? html` required` : ''
    }${opts.error ? html` aria-invalid="true"` : ''}${describedBy(name, opts)}>${value}</textarea>
    ${fieldNotes(name, opts)}
  </div>`;
}

export function selectField(
  label: string,
  name: string,
  value: string,
  options: { value: string; label: string }[],
  opts: { hint?: string; error?: string } = {},
): SafeHtml {
  return html`<div class="field${opts.error ? ' field--invalid' : ''}">
    ${fieldLabel(name, label, true)}
    <select id="${name}" name="${name}"${describedBy(name, opts)}>
      ${options.map(
        (option) =>
          html`<option value="${option.value}"${option.value === value ? html` selected` : ''}>${option.label}</option>`,
      )}
    </select>
    ${fieldNotes(name, opts)}
  </div>`;
}
