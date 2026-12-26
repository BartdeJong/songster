/** Creates an element. Text is always inserted as text, never as HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'style') for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export class HttpError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

let toastTimer;
export function toast(message) {
  let el = document.querySelector('.toast');
  if (!el) document.body.append(el = h('div', { class: 'toast', role: 'status' }));
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 6000);
}

export function dialog(title, ...content) {
  const el = h('dialog', { onclose: () => el.remove(), onclick: (event) => { if (event.target === el) el.close(); } },
    h('h2', {}, title), ...content, h('div', { class: 'list' }, h('button', { onclick: () => el.close() }, 'Close')));
  document.body.append(el);
  el.showModal();
  return el;
}

/**
 * Keeps one live connection to the game. It recovers by itself from a locked
 * screen, lost Wi-Fi and a restarted game. How to connect is up to open(), see transport.js.
 */
export function keepLive({ check, open, onState, onStatus, onRejected, onAlive }) {
  let source;
  let retryTimer;
  let lastSign = 0;
  let attempt = 0;
  let run = 0;
  let stopped = false;

  function close() {
    clearTimeout(retryTimer);
    source?.close();
    source = null;
  }

  function retry() {
    close();
    if (stopped) return;
    onStatus(false);
    retryTimer = setTimeout(connect, Math.min(500 * 2 ** attempt++, 4000));
  }

  async function connect() {
    close();
    if (stopped) return;
    const mine = ++run;
    lastSign = Date.now();
    try {
      await check(); // tells "not welcome" (401) apart from "not reachable"
    } catch (error) {
      if (mine !== run || stopped) return;
      if (error.status === 401) {
        stopped = true;
        onRejected(error);
      } else {
        retry();
      }
      return;
    }
    if (mine !== run || stopped) return;
    const current = (handle) => (value) => {
      if (mine !== run || stopped) return;
      lastSign = Date.now();
      handle?.(value);
    };
    source = open({
      alive: current(),
      message: current((text) => {
        attempt = 0;
        onStatus(true);
        onState(JSON.parse(text));
      }),
      ping: current(() => onAlive?.()),
      gone: current(connect),
      error: current(retry),
    });
  }

  // iOS freezes the page while the phone is locked and may not notice the connection died.
  const wake = () => {
    if (document.visibilityState === 'visible' && !stopped) {
      attempt = 0;
      connect();
    }
  };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('pageshow', (event) => { if (event.persisted) wake(); });
  window.addEventListener('online', wake);
  const watchdog = setInterval(() => { if (source && Date.now() - lastSign > 20_000) retry(); }, 3000);

  connect();
  return {
    stop() {
      stopped = true;
      close();
      clearInterval(watchdog);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    },
  };
}

export const songCard = (song, extra = '') => h('div', { class: `card ${extra}`, style: { '--era': `var(--era-${Math.floor(song.year / 10) % 10})` } },
  h('div', { class: 'year' }, String(song.year)),
  h('div', { class: 'what' }, h('b', {}, song.title), h('span', {}, song.artist)));

/** Describes a spot on a timeline: 0 is before the first card. */
export function spotLabel(timeline, gap) {
  const before = timeline[gap - 1]?.year;
  const after = timeline[gap]?.year;
  return !before ? `Before ${after}` : !after ? `After ${before}` : `Between ${before} and ${after}`;
}

export const coin = (amount) => h('span', { class: 'coin', 'aria-label': `${amount} ${amount === 1 ? 'coin' : 'coins'}` }, String(amount));

export const dot = (player) => h('i', { class: `dot ${player.connected ? '' : 'off'}`, style: { '--color': player.color } });
