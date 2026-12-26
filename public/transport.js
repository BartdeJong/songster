import { HttpError, keepLive } from './common.js';

// How the screens talk to the game in the PC version. The web version replaces this file, see web/.

export async function request(path, { body, headers, timeout = 15_000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(path, {
      method: body ? 'POST' : 'GET', signal: controller.signal, cache: 'no-store',
      headers: { ...headers, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new HttpError(data.error, response.status);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export const live = ({ streamUrl, ...options }) => keepLive({
  ...options,
  open: (on) => {
    const source = new EventSource(streamUrl());
    source.onopen = on.alive;
    source.onmessage = (event) => on.message(event.data);
    source.addEventListener('ping', on.ping);
    source.addEventListener('gone', on.gone);
    source.onerror = on.error;
    return source;
  },
});

/** The iPad code on the setup page links this screen once; after that the key is remembered. */
export function readHostKey() {
  const linked = location.hash.match(/^#key=([\w-]+)$/);
  if (linked) {
    localStorage.setItem('songster.host', linked[1]);
    history.replaceState(null, '', '/host');
  }
  return localStorage.getItem('songster.host') ?? '';
}

/** The token from somebody's personal code, or null. */
export function takeToken() {
  const personal = location.hash.match(/^#t=([\w-]+)$/);
  if (personal) history.replaceState(null, '', '/');
  return personal?.[1] ?? null;
}

export const qr = (key, player) => `/api/host/qr?${new URLSearchParams({ key, ...(player && { player }) })}`;

/** Where to connect Spotify, if that can be done from this screen. */
export const setupLink = null;
