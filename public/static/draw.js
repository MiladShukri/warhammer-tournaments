// The live draw. The page works without this script (it shows whatever has
// been revealed when it loads); this adds the reveal animation, keeps the
// players' page up to date, and tells a player who they are facing.
(() => {
  const root = document.querySelector('[data-draw]');
  if (!root) return;

  const isAdmin = root.hasAttribute('data-admin');
  const pollUrl = root.dataset.poll;
  const find = (name) => root.querySelector(`[data-${name}]`);
  const duel = find('duel');
  const sides = [...root.querySelectorAll('[data-duel-side]')];
  const calmMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  let state = JSON.parse(root.dataset.state);
  let shown = state.matches.length; // matches already on the page
  let busy = false;
  let queued = null;

  // The bowl only appears while there is something in it to draw.
  const canvas = find('bowl');
  const bowl = canvas && state.pot.length > 0 ? createBowl(canvas, calmMotion) : null;

  // ------------------------------------------------------ who is watching

  const meKey = `draw-me:${root.dataset.event}`;
  const picker = find('draw-me');
  let me = null;

  const remember = (id) => {
    me = id;
    try {
      if (id) localStorage.setItem(meKey, String(id));
      else localStorage.removeItem(meKey);
    } catch {
      // Private browsing: the choice simply lasts until the page is closed.
    }
  };

  if (picker) {
    const valid = (value) => [...picker.options].some((option) => option.value && option.value === value);
    let saved = null;
    try {
      saved = localStorage.getItem(meKey);
    } catch {
      saved = null;
    }
    const asked = new URLSearchParams(location.search).get('me');
    const start = valid(asked) ? asked : valid(saved) ? saved : '';
    picker.value = start;
    remember(start ? Number(start) : null);
    picker.addEventListener('change', () => {
      remember(picker.value ? Number(picker.value) : null);
      markMine(false);
    });
  }

  const includesMe = (match) => me !== null && (match.p1.id === me || match.p2?.id === me);

  /** Highlights the watcher's name and says who they are facing, once drawn. */
  function markMine(celebrate) {
    bowl?.watch(me);
    for (const chip of root.querySelectorAll('.chip')) {
      chip.classList.toggle('is-me', Number(chip.dataset.player) === me);
    }
    for (const card of root.querySelectorAll('.draw-match')) {
      card.classList.toggle('is-me', me !== null && card.dataset.players.split(' ').includes(String(me)));
    }
    const banner = find('draw-mine');
    if (!banner) return;
    const mine = state.matches.slice(0, shown).find(includesMe);
    if (!mine) {
      banner.hidden = true;
      return;
    }
    const wasHidden = banner.hidden;
    if (mine.p2 === null) {
      banner.textContent = `You have the bye in round ${state.round}: no game, and it counts as a win.`;
    } else {
      const foe = mine.p1.id === me ? mine.p2 : mine.p1;
      banner.textContent = `Your round ${state.round} match: you play ${foe.name}${
        foe.faction ? ` (${foe.faction})` : ''
      } on table ${mine.table}.`;
    }
    banner.hidden = false;
    if (celebrate && wasHidden) {
      banner.classList.add('is-new');
      navigator.vibrate?.([200, 100, 200]);
      banner.scrollIntoView({ block: 'center', behavior: calmMotion ? 'auto' : 'smooth' });
    }
  }

  // ------------------------------------------------------------ rendering

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function seat(player) {
    const node = el('span', 'draw-match__seat');
    node.append(el('strong', '', player.name), el('span', 'muted', player.faction));
    return node;
  }

  function addCard(match) {
    const card = el('li', `draw-match is-new${match.p2 ? '' : ' draw-match--bye'}`);
    card.dataset.players = match.p2 ? `${match.p1.id} ${match.p2.id}` : String(match.p1.id);
    if (match.p2 === null) {
      card.append(el('span', 'draw-match__table', 'Bye'), seat(match.p1), el('span', 'draw-match__vs muted', 'sits this round out'));
    } else {
      card.append(
        el('span', 'draw-match__table', `Table ${match.table}`),
        seat(match.p1),
        el('span', 'draw-match__vs', 'vs'),
        seat(match.p2),
      );
    }
    find('draw-matches').append(card);
    find('draw-matches-empty').hidden = true;
  }

  function renderPot(pot) {
    const list = find('draw-pot');
    list.replaceChildren(
      ...pot.map((player) => {
        const chip = el('li', 'chip', player.name);
        chip.dataset.player = player.id;
        return chip;
      }),
    );
    find('draw-pot-empty').hidden = pot.length > 0;
  }

  function statusLine(view, drawn) {
    if (view.status === 'waiting') {
      return isAdmin
        ? `${view.pot.length} ${view.pot.length === 1 ? 'player' : 'players'} in the pot.`
        : 'The draw has not started yet. Keep this page open: it updates by itself.';
    }
    if (drawn >= view.total) return 'The draw is complete. Good luck, everyone.';
    return `${drawn} of ${view.total} drawn.`;
  }

  function renderChrome(view) {
    find('draw-status').textContent = statusLine(view, shown);
    const controls = find('draw-controls');
    if (controls) {
      controls.hidden = view.status !== 'live';
      find('draw-next').textContent = view.pot.length === 1 ? 'Reveal the bye' : `Draw table ${view.matches.length + 1}`;
      find('draw-finished').hidden = view.status !== 'done';
    }
  }

  function setSide(side, name, faction) {
    side.querySelector('.duel__name').textContent = name;
    side.querySelector('.duel__faction').textContent = faction;
  }

  function lock(side, name, faction) {
    side.classList.remove('is-empty', 'is-rolling');
    setSide(side, name, faction);
    side.classList.add('is-locked');
  }

  /** Plays one match being drawn: the bowl tumbles and gives up two balls. */
  async function reveal(match, fast) {
    duel.classList.remove('is-set', 'is-mine');
    find('duel-table').textContent = match.table === null ? 'Bye' : `Table ${match.table}`;
    const bye = ['Bye', 'A free win this round'];
    if (fast || calmMotion) {
      for (const side of sides) side.classList.remove('is-empty', 'is-rolling', 'is-locked');
      setSide(sides[0], match.p1.name, match.p1.faction);
      setSide(sides[1], ...(match.p2 ? [match.p2.name, match.p2.faction] : bye));
      bowl?.remove([match.p1.id, match.p2?.id]);
    } else {
      for (const side of sides) {
        side.classList.remove('is-locked');
        side.classList.add('is-empty', 'is-rolling');
        setSide(side, '?', '');
      }
      duel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      bowl?.mix(true);
      await wait(1600);
      await bowl?.pick(match.p1);
      await wait(350);
      lock(sides[0], match.p1.name, match.p1.faction);
      bowl?.release('left');
      if (match.p2) {
        await wait(1200);
        await bowl?.pick(match.p2);
        await wait(350);
        lock(sides[1], match.p2.name, match.p2.faction);
        bowl?.release('right');
      } else {
        await wait(600);
        lock(sides[1], ...bye);
      }
      bowl?.mix(false);
    }
    duel.classList.add('is-set');
    duel.classList.toggle('is-mine', includesMe(match));
    if (!fast && !calmMotion) await wait(900);
  }

  /** Brings the page up to date with what the server says, animating anything new. */
  async function apply(next) {
    if (busy) {
      queued = next;
      return;
    }
    busy = true;
    root.classList.add('is-busy');
    try {
      // A different round, or matches taken back (the round was redrawn): start afresh.
      if (next.round !== state.round || next.matches.length < shown) {
        location.reload();
        return;
      }
      const fresh = next.matches.slice(shown);
      state = { ...next, pot: state.pot };
      for (const match of fresh) {
        await reveal(match, fresh.length > 2);
        shown += 1;
        addCard(match);
        for (const id of [match.p1.id, match.p2?.id]) {
          root.querySelector(`.chip[data-player="${id}"]`)?.remove();
        }
        find('draw-status').textContent = statusLine(next, shown);
        markMine(true);
      }
      state = next;
      renderPot(next.pot);
      bowl?.sync(next.pot);
      if (next.status === 'done') bowl?.putAway();
      renderChrome(next);
      markMine(false);
    } finally {
      busy = false;
      root.classList.remove('is-busy');
      if (queued) {
        const waiting = queued;
        queued = null;
        apply(waiting);
      }
    }
  }

  bowl?.sync(state.pot);
  markMine(false);

  // ------------------------------------------- the organiser's big button

  const controls = find('draw-controls');
  if (controls) {
    controls.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      const action = event.submitter?.value ?? 'next';
      for (const button of controls.querySelectorAll('button')) button.disabled = true;
      try {
        // Not `controls.action`: the buttons are named "action" and would shadow it.
        const response = await fetch(controls.getAttribute('action'), {
          method: 'POST',
          headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ action }),
        });
        if (!response.ok) throw new Error(`Unexpected response ${response.status}`);
        await apply(await response.json());
      } catch {
        // Lost connection or signed out: the page as the server sees it is the truth.
        location.reload();
        return;
      }
      for (const button of controls.querySelectorAll('button')) button.disabled = false;
    });
  }

  // --------------------------------------------- keeping players up to date

  if (pollUrl) {
    let timer = null;
    const pause = () => (state.status === 'live' ? 2000 : state.status === 'waiting' ? 4000 : 20000);
    const schedule = () => {
      clearTimeout(timer);
      // Once the event is over there is nothing more to wait for.
      if (!state.finished) timer = setTimeout(check, pause());
    };
    const check = async () => {
      if (!document.hidden) {
        try {
          const response = await fetch(pollUrl, { headers: { accept: 'application/json' }, cache: 'no-store' });
          if (response.ok) await apply(await response.json());
        } catch {
          // Offline for a moment: try again on the next tick.
        }
      }
      schedule();
    };
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) check();
    });
    schedule();
  }

  // ---------------------------------------------------------------- the bowl

  /**
   * A glass bowl of balls, one per player still to be drawn, with just enough
   * physics to tumble. Drawn on a canvas in a fixed 400 by 440 space that is
   * scaled to whatever size the page gives it.
   *
   * @param calm true for visitors who asked for reduced motion: no tumbling
   */
  function createBowl(canvas, calm) {
    const ctx = canvas.getContext('2d');
    const W = 400;
    const H = 440;
    const CX = 200;
    const CY = 252;
    const R = 150;
    const SPOT = { x: 200, y: 52, r: 44 }; // where a drawn ball is shown off
    const STEP = 1 / 120;

    const balls = new Map(); // still in the bowl, by player id
    const flights = []; // balls on their way out
    const sparks = []; // a little burst when a ball is shown off
    let held = null; // the ball being shown off
    let watching = null; // the id of the player looking at this page, if they said
    const festive = document.body.classList.contains('festive'); // balls become baubles
    let radius = 30;
    let mixing = false;
    let running = false;
    let awakeUntil = 0;
    let last = 0;
    let spare = 0;

    canvas.hidden = false;

    const initials = (name) =>
      name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((word) => Array.from(word)[0].toUpperCase())
        .join('') || '?';

    const radiusFor = (count) => Math.max(10, Math.min(30, Math.sqrt((0.34 * R * R) / Math.max(count, 1))));

    function makeBall(player) {
      const angle = Math.random() * Math.PI * 2;
      const reach = Math.random() * (R - radius) * 0.8;
      return {
        id: player.id,
        label: initials(player.name),
        hue: (player.id * 137.508) % 360,
        x: CX + Math.cos(angle) * reach,
        y: CY - R * 0.15 + Math.sin(angle) * reach * 0.6,
        vx: (Math.random() - 0.5) * 300,
        vy: 0,
        spin: (Math.random() - 0.5) * 2,
      };
    }

    // ------------------------------------------------------------- physics

    function keepInside(ball) {
      const dx = ball.x - CX;
      const dy = ball.y - CY;
      const distance = Math.hypot(dx, dy);
      const limit = R - radius;
      if (distance <= limit || distance === 0) return;
      const nx = dx / distance;
      const ny = dy / distance;
      ball.x = CX + nx * limit;
      ball.y = CY + ny * limit;
      const outward = ball.vx * nx + ball.vy * ny;
      if (outward > 0) {
        ball.vx -= 1.55 * outward * nx;
        ball.vy -= 1.55 * outward * ny;
      }
    }

    function step() {
      const list = [...balls.values()];
      for (const ball of list) {
        ball.vy += 1500 * STEP;
        if (mixing) {
          // Air blown in from below, a slow swirl, and a bit of chaos.
          const dx = ball.x - CX;
          const dy = ball.y - CY;
          const depth = (dy + R) / (2 * R);
          ball.vy -= 6200 * depth * depth * STEP;
          ball.vx += (-dy * 8 + (Math.random() - 0.5) * 6000) * STEP;
          ball.vy += (dx * 8 + (Math.random() - 0.5) * 6000) * STEP;
        }
        const drag = mixing ? 0.996 : 0.985;
        ball.vx *= drag;
        ball.vy *= drag;
        ball.x += ball.vx * STEP;
        ball.y += ball.vy * STEP;
        ball.spin += (ball.vx / radius) * STEP;
      }
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < list.length; i++) {
          for (let j = i + 1; j < list.length; j++) {
            const a = list[i];
            const b = list[j];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const distance = Math.hypot(dx, dy);
            if (distance >= radius * 2 || distance === 0) continue;
            const nx = dx / distance;
            const ny = dy / distance;
            const overlap = (radius * 2 - distance) / 2;
            a.x -= nx * overlap;
            a.y -= ny * overlap;
            b.x += nx * overlap;
            b.y += ny * overlap;
            const closing = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
            if (closing < 0) {
              const push = -0.8 * closing;
              a.vx -= push * nx;
              a.vy -= push * ny;
              b.vx += push * nx;
              b.vy += push * ny;
            }
          }
        }
        for (const ball of list) keepInside(ball);
      }
    }

    // ------------------------------------------------------------- drawing

    function drawBall(x, y, r, ball, alpha) {
      ctx.save();
      ctx.globalAlpha = alpha;
      const shade = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
      shade.addColorStop(0, `hsl(${ball.hue} 75% 70%)`);
      shade.addColorStop(0.55, `hsl(${ball.hue} 68% 46%)`);
      shade.addColorStop(1, `hsl(${ball.hue} 72% 22%)`);
      ctx.fillStyle = shade;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.translate(x, y);
      ctx.rotate(ball.spin);
      ctx.fillStyle = '#f3ead9';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1a1408';
      ctx.font = `700 ${r * (ball.label.length > 1 ? 0.62 : 0.8)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ball.label, 0, r * 0.04);
      if (festive) {
        // A bauble's cap and hanging loop, tumbling with the ball.
        ctx.fillStyle = '#e7c257';
        ctx.fillRect(-r * 0.24, -r * 1.1, r * 0.48, r * 0.22);
        ctx.strokeStyle = '#e7c257';
        ctx.lineWidth = Math.max(1, r * 0.08);
        ctx.beginPath();
        ctx.arc(0, -r * 1.2, r * 0.13, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = alpha * 0.35;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.ellipse(x - r * 0.38, y - r * 0.5, r * 0.3, r * 0.16, -0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    /** Marks the watcher's own ball. */
    function ring(x, y, r) {
      ctx.strokeStyle = '#f6dd8b';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    function burst(now) {
      for (let i = 0; i < 26; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 120 + Math.random() * 260;
        sparks.push({
          x: SPOT.x + Math.cos(angle) * SPOT.r,
          y: SPOT.y + Math.sin(angle) * SPOT.r,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 60,
          size: 1.5 + Math.random() * 2.5,
          life: 0.5 + Math.random() * 0.5,
          colour: Math.random() < 0.3 ? '#fff' : '#e7c257',
          start: now,
        });
      }
    }

    function brass(x0, x1) {
      const metal = ctx.createLinearGradient(x0, 0, x1, 0);
      metal.addColorStop(0, '#6f5416');
      metal.addColorStop(0.45, '#e7c257');
      metal.addColorStop(0.6, '#f6dd8b');
      metal.addColorStop(1, '#7a5c18');
      return metal;
    }

    function draw(now) {
      const scale = canvas.width / W;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // Stand.
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.ellipse(CX, H - 8, 96, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = brass(CX - 80, CX + 80);
      ctx.beginPath();
      ctx.moveTo(CX - 44, CY + R - 6);
      ctx.lineTo(CX + 44, CY + R - 6);
      ctx.lineTo(CX + 78, H - 10);
      ctx.lineTo(CX - 78, H - 10);
      ctx.closePath();
      ctx.fill();

      // Glass, behind the balls.
      const glass = ctx.createRadialGradient(CX, CY, R * 0.2, CX, CY, R);
      glass.addColorStop(0, 'rgba(236, 227, 212, 0.03)');
      glass.addColorStop(1, 'rgba(236, 227, 212, 0.13)');
      ctx.fillStyle = glass;
      ctx.beginPath();
      ctx.arc(CX, CY, R + 4, 0, Math.PI * 2);
      ctx.fill();

      if (festive) {
        // Snow settled in the bottom of the bowl.
        ctx.save();
        ctx.beginPath();
        ctx.arc(CX, CY, R, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = 'rgba(240, 244, 248, 0.85)';
        ctx.beginPath();
        ctx.ellipse(CX, CY + R * 1.02, R * 0.95, R * 0.3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      for (const ball of balls.values()) {
        drawBall(ball.x, ball.y, radius, ball, 1);
        if (ball.id === watching) ring(ball.x, ball.y, radius + 3);
      }

      // Glass, in front: brass rim open at the top, and a highlight.
      const gap = 0.3;
      ctx.strokeStyle = brass(CX - R, CX + R);
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(CX, CY, R + 4, -Math.PI / 2 + gap, Math.PI * 1.5 - gap);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.arc(CX, CY, R - 18, Math.PI * 1.08, Math.PI * 1.38);
      ctx.stroke();

      // Balls that have left the bowl.
      for (let i = flights.length - 1; i >= 0; i--) {
        const flight = flights[i];
        const t = Math.min((now - flight.start) / flight.ms, 1);
        const eased = 1 - (1 - t) ** 3;
        const at = (key) => flight.from[key] + (flight.to[key] - flight.from[key]) * eased;
        if (flight.to.alpha === 0 && t >= 1) flights.splice(i, 1);
        else drawBall(at('x'), at('y'), at('r'), flight.ball, at('alpha'));
        if (t >= 1 && flight.to.alpha !== 0) {
          flights.splice(i, 1);
          held = flight.ball;
          burst(now);
        }
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const spark = sparks[i];
        const age = (now - spark.start) / 1000;
        if (age > spark.life) {
          sparks.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = 1 - age / spark.life;
        ctx.fillStyle = spark.colour;
        ctx.beginPath();
        ctx.arc(spark.x + spark.vx * age, spark.y + spark.vy * age + 500 * age * age, spark.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (held) {
        // Kept inside the canvas, or the glow would show a straight edge.
        const glow = ctx.createRadialGradient(SPOT.x, SPOT.y, SPOT.r * 0.85, SPOT.x, SPOT.y, SPOT.r * 1.18);
        glow.addColorStop(0, 'rgba(231, 194, 87, 0.55)');
        glow.addColorStop(1, 'rgba(231, 194, 87, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(SPOT.x, SPOT.y, SPOT.r * 1.18, 0, Math.PI * 2);
        ctx.fill();
        drawBall(SPOT.x, SPOT.y, SPOT.r, held, 1);
        if (held.id === watching) ring(SPOT.x, SPOT.y, SPOT.r + 4);
      }
    }

    // ---------------------------------------------------------------- loop

    function frame(now) {
      spare += Math.min((now - last) / 1000, 0.05);
      last = now;
      while (spare >= STEP) {
        step();
        spare -= STEP;
      }
      draw(now);
      if (mixing || flights.length > 0 || sparks.length > 0 || now < awakeUntil) requestAnimationFrame(frame);
      else running = false;
    }

    /** Runs the animation for a while; it stops by itself once things settle. */
    function wake(ms = 3500) {
      if (calm) {
        for (let i = 0; i < 600; i++) step();
        draw(performance.now());
        return;
      }
      awakeUntil = Math.max(awakeUntil, performance.now() + ms);
      if (running) return;
      running = true;
      last = performance.now();
      requestAnimationFrame(frame);
    }

    // The stylesheet decides how big the bowl appears; this only matches the
    // drawing's sharpness to it. The cap matters: if the stylesheet is missing,
    // the canvas appears at its own pixel size, and sizing it from that would
    // grow it without end.
    canvas.style.maxWidth = '24rem'; // the stylesheet says the same; this holds without it
    canvas.style.height = 'auto';
    let fitted = 0;
    function fit() {
      const width = Math.min(canvas.clientWidth || W, 480);
      const density = Math.min(window.devicePixelRatio || 1, 2);
      const pixels = Math.round(width * density);
      if (pixels === fitted) return;
      fitted = pixels;
      canvas.width = pixels;
      canvas.height = Math.round((pixels * H) / W);
      draw(performance.now());
    }
    new ResizeObserver(fit).observe(canvas);

    // A tap gives the bowl a shake, for anyone waiting impatiently.
    canvas.addEventListener('pointerdown', () => {
      if (calm) return;
      for (const ball of balls.values()) {
        ball.vx += (Math.random() - 0.5) * 1400;
        ball.vy -= 500 + Math.random() * 900;
      }
      wake();
    });

    return {
      /** Rings the ball of the player looking at the page. */
      watch(id) {
        if (watching === id) return;
        watching = id;
        if (!running) draw(performance.now());
      },
      /** Hides the bowl once there is nothing left in it. */
      putAway() {
        held = null;
        canvas.hidden = true;
      },
      /** Makes the bowl hold exactly these players. */
      sync(pot) {
        const wanted = new Set(pot.map((player) => player.id));
        for (const id of balls.keys()) if (!wanted.has(id)) balls.delete(id);
        radius = Math.min(radius, radiusFor(pot.length));
        for (const player of pot) if (!balls.has(player.id)) balls.set(player.id, makeBall(player));
        wake();
      },
      /** Takes balls out without any show. */
      remove(ids) {
        for (const id of ids) balls.delete(id);
        wake(500);
      },
      mix(on) {
        mixing = on && !calm;
        wake();
      },
      /** Lifts a player's ball out of the bowl and shows it off. Resolves once it is up. */
      pick(player) {
        const ball = balls.get(player.id) ?? { ...makeBall(player), x: CX, y: CY };
        balls.delete(player.id);
        if (calm) {
          held = ball;
          draw(performance.now());
          return Promise.resolve();
        }
        ball.spin = 0;
        flights.push({
          ball,
          from: { x: ball.x, y: ball.y, r: radius, alpha: 1 },
          to: { x: SPOT.x, y: SPOT.y, r: SPOT.r, alpha: 1 },
          start: performance.now(),
          ms: 750,
        });
        wake();
        return wait(750);
      },
      /** Sends the ball being shown off away towards its side of the table. */
      release(side) {
        const ball = held;
        held = null;
        // A flight still in progress (the page was in the background) is dropped too.
        flights.length = 0;
        if (!ball || calm) {
          draw(performance.now());
          return;
        }
        flights.push({
          ball,
          from: { x: SPOT.x, y: SPOT.y, r: SPOT.r, alpha: 1 },
          to: { x: side === 'left' ? 40 : W - 40, y: H * 0.55, r: 14, alpha: 0 },
          start: performance.now(),
          ms: 500,
        });
        wake();
      },
    };
  }
})();
