import { followWinner } from './celebrate.js';
import { dot, h, toast } from './common.js';
import { createPhone } from './phone.js';
import { live, request, takeToken } from '../web/player-transport.js';

const app = document.querySelector('#app');
const offline = document.querySelector('#offline');
const memory = {
  get token() { try { return localStorage.getItem('songster.token'); } catch { return this.fallback; } },
  set token(value) { this.fallback = value; try { value ? localStorage.setItem('songster.token', value) : localStorage.removeItem('songster.token'); } catch { /* private mode */ } },
  get name() { try { return localStorage.getItem('songster.name') ?? ''; } catch { return ''; } },
  set name(value) { try { localStorage.setItem('songster.name', value); } catch { /* private mode */ } },
};

let connection;
let state;

function readPersonalLink() {
  const token = takeToken();
  if (token) memory.token = token;
  return Boolean(token);
}

const send = (action, body = {}) => request(`/api/player/${action}`, { body, headers: { 'x-token': memory.token }, timeout: 40_000 });
const phone = createPhone({ send, redraw: render });

function render() {
  if (state && connection) app.replaceChildren(...phone.view(state));
}

function connect() {
  connection?.stop();
  connection = live({
    check: async () => { memory.name = (await request(`/api/session?token=${memory.token}`)).name; },
    streamUrl: () => `/api/stream?token=${memory.token}`,
    onState: (next) => { followWinner(state, next, next.me.id); state = next; render(); },
    onStatus: (ok) => { offline.hidden = ok; },
    onAlive: () => send('seen').catch(() => {}),
    onRejected: () => { memory.token = null; offline.hidden = true; showJoin(); },
  });
}

// ---- joining ----

async function showJoin() {
  const name = h('input', { maxlength: 16, placeholder: 'Your name', 'aria-label': 'Your name', autocomplete: 'off', enterkeyhint: 'go' });
  name.value = memory.name;
  const seats = h('div', { class: 'seats' });
  const enter = async (path, body) => {
    try {
      const joined = await request(path, { body });
      memory.token = joined.token;
      memory.name = joined.name;
      connect();
    } catch (error) {
      toast(error.status ? error.message : 'Cannot reach the game. Is Songster still open on the screen of the host?');
      if (error.status) loadSeats();
    }
  };
  async function loadSeats() {
    const { players } = await request('/api/seats').catch(() => ({ players: [] }));
    const away = players.filter((p) => !p.connected);
    seats.replaceChildren(...(away.length ? [
      h('h2', {}, 'Were you already playing?'),
      ...away.map((p) => h('button', { onclick: () => enter('/api/claim', { id: p.id }) }, dot(p), `Continue as ${p.name}`)),
    ] : []));
  }
  app.replaceChildren(h('div', { class: 'phone' },
    h('div', { class: 'brand' }, h('img', { src: 'icon.svg', alt: '' }), 'Songster'),
    h('form', { class: 'form', onsubmit: (event) => { event.preventDefault(); enter('/api/join', { name: name.value }); } },
      h('h1', {}, 'Join the game'), name, h('button', { class: 'primary big' }, 'Join')),
    seats));
  loadSeats();
}

window.addEventListener('hashchange', () => { if (readPersonalLink()) connect(); });
readPersonalLink();
if (memory.token) connect();
else showJoin();
