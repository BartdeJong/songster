import { h, yearText } from './common.js';

const SHOWN_FOR = 9000;
const PARTY = ['#ffd35c', '#f6efdf', '#ff8a3d', '#ff9fb2', '#7fdc9f', '#8fb8ff'];
let finale;

/** Celebrates as soon as a game ends. `mine` is the player whose own screen this is, if any. */
export function followWinner(before, now, mine) {
  if (now.phase !== 'finished') {
    finale?.close();
    return;
  }
  // Opening the page again later is not a new victory.
  if (!before || before.phase === 'finished') return;
  const winners = now.players.filter((p) => now.winners.includes(p.id));
  if (winners.length) show(winners, now.song, mine);
}

function show(winners, song, mine) {
  finale?.close();
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const longest = Math.max(6, ...winners.map((p) => p.name.length));
  const title = winners.some((p) => p.id === mine) ? 'You won!' : winners.length > 1 ? 'We have winners!' : 'We have a winner!';
  const shownAt = Date.now(); // a double tap on "Lock it in" must not close this
  const el = h('dialog', { class: 'finale', 'aria-label': title, style: { '--color': winners[0].color, '--longest': longest, '--winners': winners.length }, onclose: () => el.remove(), onclick: () => { if (Date.now() - shownAt > 1000) leave(); } },
    h('div', { class: 'rays', 'aria-hidden': 'true' }), canvas,
    h('div', { class: 'winner' },
      h('div', { class: 'trophy', 'aria-hidden': 'true' }, '🏆'),
      h('p', { class: 'title' }, title),
      winners.map((p, i) => h('h1', { style: { '--color': p.color, '--delay': `${250 + i * 200}ms` } }, p.name)),
      song && h('p', { class: 'last' }, h('b', {}, yearText(song.year)), ` ${song.title}, ${song.artist}`)),
    h('button', {}, 'See the cards'));
  function leave() {
    el.classList.add('leaving');
    setTimeout(() => el.close(), 300);
  }
  finale = el;
  document.body.append(el);
  el.showModal();
  setTimeout(leave, SHOWN_FOR);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) confetti(canvas, [...winners.map((p) => p.color), ...PARTY]);
}

/** Two cannons from the bottom corners, then fireworks. Stops when the canvas leaves the page. */
function confetti(canvas, colors) {
  const context = canvas.getContext('2d');
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  let pieces = [];
  let width;
  let height;
  const measure = () => {
    if (width === canvas.clientWidth && height === canvas.clientHeight) return;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
  };
  measure();

  /** Angles are in radians, with up as -PI / 2. Speeds are in screen heights, so every screen looks the same. */
  function burst(count, x, y, angle, spread, speed) {
    for (let i = 0; i < count; i++) {
      const direction = angle + (Math.random() - 0.5) * spread;
      const force = height * speed * (0.35 + Math.random() * 0.75);
      pieces.push({
        x, y, vx: Math.cos(direction) * force, vy: Math.sin(direction) * force, color: pick(colors),
        size: 7 + Math.random() * 9, turn: Math.random() * 6, spin: (Math.random() - 0.5) * 0.3, flip: Math.random() * 6, round: Math.random() < 0.25,
      });
    }
  }
  const started = performance.now();
  let last = started;
  let nextBurst = started + 900;
  burst(110, 0, height, -Math.PI / 3, 0.7, 0.034);
  burst(110, width, height, -Math.PI * 2 / 3, 0.7, 0.034);

  function frame(now) {
    if (!canvas.isConnected) return;
    measure();
    const step = Math.max(0, Math.min((now - last) / 16.7, 3));
    last = now;
    if (now > nextBurst && now - started < SHOWN_FOR - 2500) {
      nextBurst = now + 650;
      burst(60, width * (0.1 + Math.random() * 0.8), height * (0.1 + Math.random() * 0.4), 0, Math.PI * 2, 0.013);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    for (const p of pieces) {
      p.vx *= 0.98 ** step;
      p.vy = Math.min(p.vy * 0.98 ** step + height * 0.0004 * step, height * 0.006); // paper falls slowly
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.turn += p.spin * step;
      p.flip += 0.15 * step;
      context.save();
      context.translate(p.x, p.y);
      context.rotate(p.turn);
      context.scale(1, Math.cos(p.flip));
      context.fillStyle = p.color;
      context.beginPath();
      if (p.round) context.arc(0, 0, p.size / 2, 0, Math.PI * 2);
      else context.rect(-p.size / 2, -p.size / 3, p.size, p.size / 1.5);
      context.fill();
      context.restore();
    }
    pieces = pieces.filter((p) => p.y < height + 20);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
