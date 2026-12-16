import { html, type SafeHtml } from './html.ts';

/**
 * Christmas decorations, shown from 1 December to 6 January (or always or
 * never, see `Config.festive`). The figures are original drawings made for
 * this site.
 */

export type FestiveMode = 'auto' | 'on' | 'off';

/** Whether the decorations are up on the given day (by UTC date). */
export function isFestive(mode: FestiveMode, now: Date): boolean {
  if (mode !== 'auto') return mode === 'on';
  const month = now.getUTCMonth();
  return month === 11 || (month === 0 && now.getUTCDate() <= 6);
}

const RED = '#c62f2f';
const RED_DARK = '#8f1f22';
const FUR = '#f6efe2';
const GOLD = '#e7c257';

/** A Santa hat about 60 wide, drawn with its brim at the bottom left. */
function santaHat(x: number, y: number, scale = 1): SafeHtml {
  return html`<g transform="translate(${x} ${y}) scale(${scale})">
    <path d="M7 33C10 13 25 1 41 5c10 3 15 10 17 19l-7 2c-2-6-5-9-9-10 4 6 7 12 8 17z" fill="${RED}"/>
    <path d="M41 5c10 3 15 10 17 19l-7 2c-2-6-5-9-9-10z" fill="${RED_DARK}"/>
    <rect x="2" y="29" width="54" height="12" rx="6" fill="${FUR}"/>
    <circle cx="55" cy="27" r="6.5" fill="${FUR}"/>
  </g>`;
}

function present(x: number, y: number, box: string, ribbon: string): SafeHtml {
  return html`<g transform="translate(${x} ${y})">
    <rect width="24" height="19" rx="2" fill="${box}"/>
    <path d="M12 0v19M0 9h24" stroke="${ribbon}" stroke-width="3.5"/>
    <path d="M12 0C6-8 0-3 12 0c12-3 6-8 0 0z" fill="${ribbon}"/>
  </g>`;
}

/** A small green goblin in a Santa hat, carrying a present. */
export function grot(variant: 'present' | 'cane' = 'present'): SafeHtml {
  return html`<svg class="festive-figure festive-figure--grot" viewBox="0 0 124 132" aria-hidden="true">
    <path d="M54 104v17M70 104v17" stroke="#5d8f33" stroke-width="7" stroke-linecap="round"/>
    <ellipse cx="50" cy="125" rx="11" ry="5" fill="#3f6a22"/>
    <ellipse cx="75" cy="125" rx="11" ry="5" fill="#3f6a22"/>
    <path d="M48 84 32 99M76 84l17-8" stroke="#6ea03c" stroke-width="7" stroke-linecap="round"/>
    <path d="M47 76h30l6 30H41z" fill="#6b4630"/>
    <path d="M43 96h38" stroke="#3a2418" stroke-width="4"/>
    <path d="M40 50 5 30l31 37z" fill="#6ea03c"/>
    <path d="M84 50l35-20-31 37z" fill="#6ea03c"/>
    <path d="M37 53 17 41l18 21zM87 53l20-12-18 21z" fill="#4f7a2b"/>
    <ellipse cx="62" cy="58" rx="27" ry="23" fill="#7ab342"/>
    <ellipse cx="51" cy="54" rx="5.5" ry="6.5" fill="#ffe066"/>
    <ellipse cx="73" cy="54" rx="5.5" ry="6.5" fill="#ffe066"/>
    <circle cx="52.5" cy="55.5" r="2.3" fill="#1a1408"/>
    <circle cx="74.5" cy="55.5" r="2.3" fill="#1a1408"/>
    <path d="M44 46l12 3M80 46l-12 3" stroke="#3f6a22" stroke-width="3" stroke-linecap="round"/>
    <path d="M60 56c1 7 7 12 15 12-7 3-15 2-19-2z" fill="#5d8f33"/>
    <path d="M46 70q16 15 32 0-16 5-32 0z" fill="#2b1a12"/>
    <path d="M50 72.500l2.500 5 2.500-4zM68 73.500l2.500 4 2.500-5z" fill="${FUR}"/>
    ${santaHat(31, 4, 1.05)}
    ${variant === 'present'
      ? present(88, 60, RED, GOLD)
      : html`<path d="M95 78V46c0-9 13-9 13 0" fill="none" stroke="${FUR}" stroke-width="6" stroke-linecap="round"/>
          <path d="M95 78V46c0-9 13-9 13 0" fill="none" stroke="${RED}" stroke-width="6" stroke-dasharray="5 8"/>`}
  </svg>`;
}

interface Armour {
  main: string;
  light: string;
  dark: string;
  trim: string;
  lens: string;
}

const ARMOURS: Record<'red' | 'green' | 'blue', Armour> = {
  red: { main: '#b3262b', light: '#cf3b3f', dark: '#7d171b', trim: FUR, lens: '#9dffb0' },
  green: { main: '#2f6b45', light: '#3f8558', dark: '#1e4a2f', trim: GOLD, lens: '#ff8a80' },
  blue: { main: '#2c4f8f', light: '#3c66b0', dark: '#1b3463', trim: GOLD, lens: '#ff8a80' },
};

/** A stocky armoured trooper in a Santa hat, carrying a candy cane or a present. */
export function marine(colour: 'red' | 'green' | 'blue', variant: 'cane' | 'present' = 'cane'): SafeHtml {
  const a = ARMOURS[colour];
  return html`<svg class="festive-figure festive-figure--marine" viewBox="0 0 140 164" aria-hidden="true">
    <rect x="42" y="30" width="56" height="40" rx="8" fill="#3b3f46"/>
    <circle cx="44" cy="34" r="9" fill="#4a4f58"/>
    <circle cx="96" cy="34" r="9" fill="#4a4f58"/>
    <rect x="48" y="104" width="19" height="40" rx="6" fill="${a.main}"/>
    <rect x="73" y="104" width="19" height="40" rx="6" fill="${a.main}"/>
    <circle cx="57.500" cy="121" r="7.500" fill="${a.light}"/>
    <circle cx="82.500" cy="121" r="7.500" fill="${a.light}"/>
    <rect x="41" y="139" width="28" height="17" rx="7" fill="${a.dark}"/>
    <rect x="71" y="139" width="28" height="17" rx="7" fill="${a.dark}"/>
    <rect x="19" y="74" width="21" height="40" rx="9" fill="${a.main}"/>
    <rect x="100" y="74" width="21" height="40" rx="9" fill="${a.main}"/>
    <circle cx="29.500" cy="117" r="10.500" fill="${a.dark}"/>
    <circle cx="110.500" cy="117" r="10.500" fill="${a.dark}"/>
    <rect x="44" y="56" width="52" height="52" rx="12" fill="${a.main}"/>
    <rect x="56" y="84" width="28" height="14" rx="3" fill="#3b3f46"/>
    <path d="M56 89h28M56 93.500h28" stroke="#565c66" stroke-width="1.500"/>
    <rect x="44" y="98" width="52" height="9" rx="3" fill="#2a2d33"/>
    <rect x="63.500" y="96" width="13" height="13" rx="2" fill="${GOLD}"/>
    <path d="M70 66l2.400 5 5.400.700-4 3.800 1 5.400-4.800-2.600-4.800 2.600 1-5.400-4-3.800 5.400-.700z" fill="${GOLD}"/>
    <circle cx="30" cy="64" r="23" fill="${a.light}"/>
    <circle cx="110" cy="64" r="23" fill="${a.light}"/>
    <circle cx="30" cy="64" r="21" fill="none" stroke="${a.trim}" stroke-width="4"/>
    <circle cx="110" cy="64" r="21" fill="none" stroke="${a.trim}" stroke-width="4"/>
    <path d="M50 55c0-22 8-32 20-32s20 10 20 32l-4 10c-10 5-22 5-32 0z" fill="${a.light}"/>
    <path d="M54 44l13 4-1 5.500-12-3.500zM86 44l-13 4 1 5.500 12-3.500z" fill="${a.lens}"/>
    <path d="M62 55h16l3 12c-7 3-15 3-22 0z" fill="#2a2d33"/>
    <path d="M66 57v9M70 57v10M74 57v9" stroke="#565c66" stroke-width="2"/>
    ${santaHat(43, 0, 1)}
    ${variant === 'cane'
      ? html`<path d="M111 120V66c0-10 14-10 14 0" fill="none" stroke="${FUR}" stroke-width="6.500" stroke-linecap="round"/>
          <path d="M111 120V66c0-10 14-10 14 0" fill="none" stroke="${RED}" stroke-width="6.500" stroke-dasharray="6 9"/>`
      : present(99, 96, colour === 'red' ? '#2f6b45' : RED, GOLD)}
  </svg>`;
}

function tree(): SafeHtml {
  const baubles: [number, number, string][] = [
    [50, 46, RED], [38, 70, GOLD], [62, 74, '#5aa9e6'], [30, 98, RED], [52, 100, GOLD], [72, 102, RED], [44, 122, '#5aa9e6'], [66, 124, GOLD],
  ];
  return html`<svg class="festive-figure festive-figure--tree" viewBox="0 0 100 160" aria-hidden="true">
    <rect x="43" y="132" width="14" height="22" fill="#5a3d2b"/>
    <path d="M50 14 26 58h14L16 96h16L8 136h84L68 96h16L60 58h14z" fill="#2f6b45"/>
    <path d="M50 14 38 36c8 4 16 4 24 0zM30 76c12 6 28 6 40 0l-6-12H36zM22 116c18 7 38 7 56 0l-8-14H30z" fill="#3f8558"/>
    <path d="M50 2l3.500 7.500 8 1-6 5.500 1.500 8-7-4-7 4 1.500-8-6-5.500 8-1z" fill="${GOLD}"/>
    ${baubles.map(([x, y, colour]) => html`<circle cx="${x}" cy="${y}" r="4.500" fill="${colour}"/>`)}
  </svg>`;
}

/** The snowy scene across the bottom of every page. */
export function festiveScene(): SafeHtml {
  return html`<div class="festive-scene" aria-hidden="true">
    <div class="wrap festive-scene__cast">
      ${marine('red', 'present')}
      ${grot('cane')}
      ${tree()}
      ${grot('present')}
      ${marine('green', 'cane')}
    </div>
  </div>`;
}

/** A pair for the top of the home page. */
export function festiveDuo(): SafeHtml {
  return html`<div class="festive-duo" aria-hidden="true">${grot('present')}${marine('blue', 'cane')}</div>`;
}

/** Fairy lights strung under the header. */
export function fairyLights(): SafeHtml {
  const colours = [RED, GOLD, '#4caf6a', '#5aa9e6'];
  // One bulb every 40 units; the wire dips at every other one.
  const points = Array.from({ length: 31 }, (_, i) => ({ x: i * 40, y: i % 2 === 0 ? 5 : 11 }));
  const wire = points
    .map((point, i) => (i === 0 ? `M${point.x} ${point.y}` : `Q${point.x - 20} ${point.y + (i % 2 === 0 ? 4 : 1)} ${point.x} ${point.y}`))
    .join(' ');
  return html`<svg class="fairy-lights" viewBox="0 0 1200 30" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
    <path d="${wire}" fill="none" stroke="#4a4f58" stroke-width="1.500"/>
    ${points.map(
      (point, i) => html`<g class="bulb bulb--${i % 4}">
        <rect x="${point.x - 2.5}" y="${point.y}" width="5" height="4" rx="1" fill="#4a4f58"/>
        <ellipse cx="${point.x}" cy="${point.y + 9}" rx="4.500" ry="6" fill="${colours[i % 4]}"/>
      </g>`,
    )}
  </svg>`;
}

/** A Santa hat for the shield in the header, in the shield's own 32 by 32 space. */
export function brandHat(): SafeHtml {
  return html`<g transform="translate(3 -3) scale(0.42)">
    <path d="M7 33C10 13 25 1 41 5c10 3 15 10 17 19l-7 2c-2-6-5-9-9-10 4 6 7 12 8 17z" fill="${RED}"/>
    <rect x="2" y="29" width="54" height="12" rx="6" fill="${FUR}"/>
    <circle cx="55" cy="27" r="6.500" fill="${FUR}"/>
  </g>`;
}
