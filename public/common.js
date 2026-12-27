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
 * screen, lost Wi-Fi and a restarted game. How to connect is up to open(), see web/.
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

/** 1876, 105 AD or 3500 BC. Years BC are negative. */
export const yearText = (year) => (year < 0 ? `${-year} BC` : year < 1000 ? `${year} AD` : String(year));

/** The year on a card, with a small AD or BC so that it takes little room. */
function cardYear(year) {
  const [digits, era] = yearText(year).split(' ');
  return h('div', { class: `year ${digits.length > 4 ? 'long' : ''}` }, h('span', {}, digits, era && h('small', {}, era)));
}

/** Every decade has its own color, and before the year 1000 every century. */
const eraColor = (year) => `var(--era-${Math.abs(Math.floor(year / (year < 1000 ? 100 : 10))) % 10})`;

export const songCard = (song, extra = '') => h('div', { class: `card ${extra}`, style: { '--era': eraColor(song.year) } },
  cardYear(song.year),
  h('div', { class: 'what' }, h('b', {}, song.title), h('span', {}, song.artist)));

const picture = (url) => url && h('img', { class: 'picture', src: url, alt: '', referrerpolicy: 'no-referrer', onerror: (event) => event.target.remove() });

/** The answer: the card, and the picture if there is one. */
export const answerCard = (song, extra = '') => [picture(song.picture), songCard(song, extra)];

/** The invention or quote to place, for categories without music. */
export const promptCard = (prompt) => prompt && h('div', { class: 'prompt' }, picture(prompt.picture),
  h('b', {}, prompt.quote ? `“${prompt.title}”` : prompt.title));

/** How to make a Spotify app, for the setup page. */
export const spotifyAppSteps = (redirectUri) => h('ol', {},
  h('li', {}, 'Open the ', h('a', { href: 'https://developer.spotify.com/dashboard', target: '_blank', rel: 'noreferrer' }, 'Spotify Developer Dashboard'),
    ' and log in with your Spotify Premium account.'),
  h('li', {}, 'Click ', h('b', {}, 'Create app'), '. Any name and description will do. Already have an app? Open it and edit its settings instead.'),
  h('li', {}, 'Add this address under ', h('b', {}, 'Redirect URIs'), ', exactly as it is here: ', h('code', {}, redirectUri)),
  h('li', {}, 'If it asks which API you want to use, tick ', h('b', {}, 'Web API'), '. Accept the terms and click ', h('b', {}, 'Save'), '.'),
  h('li', {}, 'Copy the ', h('b', {}, 'Client ID'), ' of the app and paste it below. You do not need the client secret, so keep that to yourself.'));

export const spotifyHelp = () => h('details', {}, h('summary', {}, 'Something not working?'), h('ul', {},
  h('li', {}, h('b', {}, 'Invalid redirect URI: '), 'the address in the Spotify app is not exactly the same as in step 1. Correct it, save and log in again.'),
  h('li', {}, h('b', {}, 'Logging in with another account than the one that made the app: '), 'add that account in the app under User Management first.'),
  h('li', {}, h('b', {}, 'No music device to choose: '), 'log in again in step 2 and pick “This device” to play the music in Songster itself. For another device, open Spotify there, play anything for a second and look again.')));

/** The words that differ between songs, inventions and quotes. */
export const WORDS = {
  song: { play: 'Play the song', ready: 'Start the song when everyone is quiet.', starts: 'The next song starts on', others: 'Listen along!', ask: 'When did this song come out?' },
  invention: { play: 'Show the invention', ready: 'Show the invention when everyone is ready.', starts: 'The next invention starts on', others: 'Think along!', ask: 'When was this invented?' },
  quote: { play: 'Show the quote', ready: 'Show the quote when everyone is ready.', starts: 'The next quote starts on', others: 'Think along!', ask: 'What year is this quote from?' },
};

/** Describes a spot on a timeline: 0 is before the first card. */
export function spotLabel(timeline, gap) {
  const [before, after] = [timeline[gap - 1], timeline[gap]].map((card) => card && yearText(card.year));
  return !before ? `Before ${after}` : !after ? `After ${before}` : `Between ${before} and ${after}`;
}

export const dot = (player) => h('i', { class: `dot ${player.connected ? '' : 'off'}`, style: { '--color': player.color } });
