import { UserError } from './game.js';
import { base64url, randomToken } from './random.js';

const ACCOUNTS = 'https://accounts.spotify.com';
const API = 'https://api.spotify.com/v1';
const SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state'; // the first three are for playing in this page
const UNWANTED = /\b(live|remix|karaoke|cover|tribute|instrumental|acoustic|sped up|slowed|demo|medley|8d|nightcore|originally performed|made famous|in the style of)\b/i;

const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/ø/g, 'o').replace(/&/g, ' and ').replace(/['’`´.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** Drops "(feat. ...)" and " - 2011 Remaster" style additions. */
const base = (title) => plain(title.replace(/\s+-\s+.*$/, '').replace(/[([].*?[)\]]/g, ' ')) || plain(title);

/** "The Acda en de Munnik" and "Acda & De Munnik" are the same act. */
const act = (name) => plain(name).replace(/^the /, '').replace(/ en /g, ' and ').replace(/\bdeejay\b/g, 'dj');

/** Picks the search result that really is this song by this artist, or null. */
export function pickTrack(song, tracks) {
  const title = plain(song.title);
  const [main, ...others] = (song.artists ?? [song.artist]).map(act);
  const together = act(song.artist);
  // Whole names only: "Queen" is not "Queen Tribute Band", but "Bob Marley" is "Bob Marley & The Wailers".
  const isMain = (name) => name === main || name === together || name.startsWith(`${main} and `);
  let best = null;
  tracks.forEach((track, index) => {
    if (!track?.uri || track.is_playable === false) return;
    const artists = track.artists.map((a) => act(a.name));
    if (!artists.some(isMain) || track.artists.some((a) => UNWANTED.test(a.name) && !isMain(act(a.name)))) return;
    const full = plain(track.name);
    if (full !== title && base(track.name) !== base(song.title) && !full.startsWith(`${title} `)) return;
    let score = 10 - index;
    if (full === title) score += 5;
    if (isMain(artists[0])) score += 5;
    score += 2 * others.filter((name) => artists.includes(name)).length;
    if (UNWANTED.test(track.name) && !UNWANTED.test(song.title)) score -= 50;
    if (UNWANTED.test(track.album?.name ?? '')) score -= 20;
    if (!best || score > best.score) best = { score, track };
  });
  // A live or remixed version is confusing to guess, so better no match than that one.
  if (!best || best.score < -25) return null;
  return { uri: best.track.uri, durationMs: best.track.duration_ms, artists: best.track.artists.map((a) => a.name) };
}

/** Finds the songs and plays them in this page, through the speaker (web/speaker.js). */
export class Spotify {
  /** The setup page has no speaker, because it only logs in. */
  constructor({ store, redirectUri, speaker = null, fetch: fetcher = (...args) => fetch(...args) }) {
    this.store = store;
    this.speaker = speaker;
    this.redirectUri = redirectUri;
    this.fetch = fetcher;
    this.auth = store.read('spotify', {});
    this.tracks = store.read('tracks', {});
  }

  status() {
    const { clientId, refreshToken, scopes } = this.auth;
    // Logins from before Songster played the music itself do not allow it, so those have to be done again.
    const allowed = Boolean(scopes?.split(' ').includes('streaming'));
    return { configured: Boolean(clientId), connected: Boolean(refreshToken) && allowed };
  }

  save(changes) {
    Object.assign(this.auth, changes);
    this.store.write('spotify', this.auth);
  }

  setClientId(clientId) {
    const id = String(clientId ?? '').trim();
    if (!/^[0-9a-f]{32}$/i.test(id)) throw new UserError('A Spotify Client ID is 32 letters and numbers. Copy it from your app in the Spotify dashboard.');
    if (id === this.auth.clientId) return;
    this.access = null;
    this.save({ clientId: id, refreshToken: null });
  }

  // ---- login (Authorization Code with PKCE, so no client secret is needed) ----

  /** The verifier is stored, because the page itself goes away during the login. */
  async loginUrl() {
    if (!this.auth.clientId) throw new UserError('Enter your Spotify Client ID first.');
    const verifier = randomToken(48);
    const state = randomToken(16);
    this.store.write('login', { state, verifier });
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return `${ACCOUNTS}/authorize?${new URLSearchParams({
      client_id: this.auth.clientId, response_type: 'code', redirect_uri: this.redirectUri, scope: SCOPES, state,
      code_challenge_method: 'S256', code_challenge: base64url(new Uint8Array(hash)),
    })}`;
  }

  async finishLogin({ code, state, error }) {
    const login = this.store.read('login', {});
    const verifier = state && login.state === state ? login.verifier : null;
    if (verifier) this.store.write('login', {});
    if (error) throw new UserError('Spotify login was cancelled.');
    if (!verifier || !code) throw new UserError('That login link has expired. Please try again.');
    await this.requestToken({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, code_verifier: verifier });
  }

  async requestToken(params) {
    const response = await this.send(`${ACCOUNTS}/api/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.auth.clientId, ...params }).toString(),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (data.error === 'invalid_grant') this.save({ refreshToken: null });
      throw new UserError(`Spotify login is needed again. Open the setup page. (${data.error ?? response.status})`, 502);
    }
    this.access = { token: data.access_token, expires: Date.now() + (data.expires_in - 60) * 1000 };
    if (data.scope) this.save({ scopes: data.scope });
    if (data.refresh_token) this.save({ refreshToken: data.refresh_token });
  }

  async accessToken() {
    if (!this.auth.refreshToken) throw new UserError('Spotify is not connected yet. Open the setup page.', 409);
    if (this.access && this.access.expires > Date.now()) return this.access.token;
    // Share one refresh between simultaneous requests; refresh tokens can be single-use.
    this.refreshing ??= this.requestToken({ grant_type: 'refresh_token', refresh_token: this.auth.refreshToken })
      .finally(() => { this.refreshing = null; });
    await this.refreshing;
    return this.access.token;
  }

  // ---- Web API ----

  async send(url, options) {
    try {
      return await this.fetch(url, { ...options, signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new UserError('Could not reach Spotify. Is there an internet connection?', 502);
    }
  }

  async api(method, path, body, retry = true) {
    const response = await this.send(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${await this.accessToken()}`, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    if (response.status === 401 && retry) {
      this.access = null;
      return this.api(method, path, body, false);
    }
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* some player calls answer with non-JSON */ }
    if (response.ok) return data;
    const reason = data?.error?.reason;
    const error = new UserError(
      response.status === 429 ? `Spotify is asking us to slow down. Try again in ${response.headers.get('retry-after') ?? 30} seconds.`
        : response.status === 403 ? `Spotify refused this (${data?.error?.message ?? 'forbidden'}). Playback needs a Premium account.`
          : `Spotify gave an error: ${data?.error?.message ?? response.status}`, 502);
    error.spotify = { status: response.status, reason };
    throw error;
  }

  /** Gets the player in this page ready. Done early, because Safari needs a tap after that to allow sound. */
  async prepare(options) {
    if (!this.status().connected) return null;
    try {
      return await this.speaker.connect(options);
    } catch (error) {
      throw new UserError(`Songster cannot play music on this device right now. ${error.message}`, 502);
    }
  }

  /** Finds a song on Spotify and remembers the result. Returns null when there is no good match. */
  async find(song) {
    const known = this.tracks[song.id];
    if (known?.artists) return known; // older matches were less strict about the artist, so look those up again
    const strip = (text) => text.replace(/["“”:]/g, ' ');
    const main = strip(song.artists?.[0] ?? song.artist);
    const queries = [`track:${strip(song.title)} artist:${main}`, `${strip(song.title)} ${main}`];
    for (const q of queries) {
      const data = await this.api('GET', `/search?${new URLSearchParams({ q, type: 'track', limit: '10' })}`);
      const match = pickTrack(song, data?.tracks?.items ?? []);
      if (match) {
        this.tracks[song.id] = match;
        this.store.write('tracks', this.tracks);
        return match;
      }
    }
    return null;
  }

  async start(body) {
    if (!this.status().connected) throw new UserError('Connect Spotify again, on the setup page.', 409);
    const on = (id) => this.api('PUT', `/me/player/play?device_id=${encodeURIComponent(id ?? '')}`, body);
    try {
      await on(await this.prepare());
    } catch (error) {
      if (error.spotify?.status !== 404) throw error;
      await on(await this.prepare({ fresh: true })); // the connection is lost when iOS froze the page
    }
  }

  play(track) { return this.start({ uris: [track.uri], position_ms: 0 }); }

  resume() { return this.start(); }

  async pause() {
    this.speaker?.stopped();
    try {
      await this.api('PUT', '/me/player/pause');
    } catch (error) {
      // "Already paused" and "nothing is playing" are fine.
      if (![403, 404].includes(error.spotify?.status)) throw error;
    }
  }
}

/** Silent stand-in for the version without music and the tests. */
export class SilentMusic {
  log = [];
  status() { return { configured: true, connected: true, demo: true }; }
  async prepare() {}
  async find(song) { return { uri: `demo:${song.id}`, durationMs: 180_000 }; }
  async play(track) { this.log.push(`play ${track.uri}`); }
  async pause() { this.log.push('pause'); }
  async resume() { this.log.push('resume'); }
}
