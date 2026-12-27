import { Peer } from 'peerjs';
import QRCode from 'qrcode';
import inventions from '../inventions.txt';
import quotes from '../quotes.txt';
import songs from '../songs.txt';
import { HttpError, keepLive, toast } from '../public/common.js';
import { parseCards } from '../server/parse-cards.js';
import { createSession, explain } from '../server/session.js';
import { SilentMusic } from '../server/spotify.js';
import { serve } from './room.js';
import { Speaker } from './speaker.js';
import { BrowserStore, connectSpotify, deviceStore } from './storage.js';

// How the screen that runs the game talks to it: the game itself lives in this page.

const demo = new URLSearchParams(location.search).has('demo');
const store = demo ? new BrowserStore(sessionStorage, 'songster.demo.') : deviceStore();
const speaker = demo ? null : new Speaker({ token: () => music.accessToken(), onBlocked: () => toast('Tap this screen once to turn the sound on.') });
const music = demo ? new SilentMusic() : connectSpotify(store, speaker);
music.prepare().catch((error) => console.warn(`Speaker: ${error.message}`)); // tried again when a song starts
const session = createSession({ songs: parseCards({ songs, inventions, quotes }), store, music });
const { config, game } = session;

const LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32 of them, without l, o, 0 and 1
const randomName = (length) => Array.from(crypto.getRandomValues(new Uint8Array(length)), (n) => LETTERS[n % 32]).join('');
config.room ??= randomName(10);
config.peerToken ??= randomName(20); // proves to the matchmaking server that a reloaded page is still the same host
store.write('config', config);

const joinUrl = new URL(`./#${config.room}`, location.href.split(/[?#]/)[0]).href;

// ---- phones ----

const notice = document.createElement('div');
notice.className = 'offline';
notice.textContent = 'New phones cannot join right now. Reconnecting…';
notice.hidden = true;
document.body.append(notice);

let peer;
let attempts = 0;
let retryTimer;

/** The matchmaking server is only needed to connect phones. Phones that are connected stay connected without it. */
function listen() {
  clearTimeout(retryTimer);
  if (peer && !peer.destroyed) {
    if (peer.disconnected) peer.reconnect();
    return;
  }
  peer = new Peer(`songster-${config.room}`, { token: config.peerToken, debug: 0 });
  const again = () => {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(listen, Math.min(500 * 2 ** attempts++, 10_000));
    if (attempts > 2) notice.hidden = false;
  };
  peer.on('open', () => { attempts = 0; notice.hidden = true; });
  peer.on('connection', (connection) => serve(session, connection));
  peer.on('disconnected', again);
  peer.on('close', again);
  peer.on('error', (error) => console.warn(`Phones: ${error.type}`));
}
listen();

// While another app is in front, iOS freezes this page and the connection silently dies.
let hiddenSince = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenSince = Date.now();
    return;
  }
  keepAwake();
  attempts = 0;
  if (Date.now() - hiddenSince > 3000 && peer.open) peer.disconnect(); // 'disconnected' connects again
  else if (!peer.open) listen();
});

/** The game stops when this screen locks, so ask to keep it on. */
async function keepAwake() {
  try {
    await navigator.wakeLock?.request('screen');
  } catch { /* not allowed, for example in low power mode */ }
}
keepAwake();
document.addEventListener('click', keepAwake, { once: true }); // some browsers want a tap first

// ---- for public/host.js ----

export async function request(path, { body } = {}) {
  const url = new URL(path, location.origin);
  url.searchParams.set('key', config.hostKey);
  try {
    if (url.pathname === '/api/host/session') return { joinUrl };
    const data = body ? await session.post(url.pathname, { 'x-key': config.hostKey }, body) : await session.get(url.pathname, url.searchParams);
    return structuredClone(data);
  } catch (error) {
    const { status, message } = explain(error);
    throw new HttpError(message, status);
  }
}

export const live = ({ streamUrl, ...options }) => keepLive({
  ...options,
  open: (on) => ({
    // Later, so a problem on this screen never gets in the way of the phones.
    close: session.openStream(null, { send: (event, text) => queueMicrotask(() => on[event](text)), close: () => {} }),
  }),
});

export const readHostKey = () => config.hostKey;

const codes = new Map();
export function qr(key, playerId) {
  const player = playerId && game.player(playerId);
  const text = player ? `${joinUrl}.${player.token}` : joinUrl;
  if (!codes.has(text)) codes.set(text, draw(text));
  return codes.get(text);
}

function draw(text) {
  const { size, data } = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
  let path = '';
  for (let i = 0; i < data.length; i++) if (data[i]) path += `M${i % size + 2} ${Math.floor(i / size) + 2}h1v1h-1z`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size + 4} ${size + 4}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size + 4}v${size + 4}H0z"/><path d="${path}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export const setupLink = demo ? null : 'setup.html';
