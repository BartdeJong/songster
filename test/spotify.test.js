import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickTrack, Spotify } from '../server/spotify.js';
import { MemoryStore } from '../server/store.js';

const track = (name, artist, album = 'Album') => ({ uri: `spotify:track:${name}/${artist}`, name, duration_ms: 1000, artists: [{ name: artist }], album: { name: album } });
const reply = (status, body, headers) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers });

test('picks the original over live, karaoke and other artists', () => {
  const song = { title: 'Heroes', artist: 'David Bowie' };
  const picked = pickTrack(song, [track('Heroes', 'Some Band'), track('Heroes - Live', 'David Bowie'), track('"Heroes" - 2017 Remaster', 'David Bowie')]);
  assert.match(picked.uri, /2017 Remaster/);
  assert.equal(pickTrack(song, [track('Heroes (Karaoke Version)', 'David Bowie')]), null);
  assert.equal(pickTrack(song, [track('Changes', 'David Bowie')]), null);
});

test('copes with accents, punctuation and featured artists', () => {
  assert.ok(pickTrack({ title: 'Zoutelande', artist: 'BLØF' }, [track('Zoutelande (feat. Geike)', 'BLØF')]));
  assert.ok(pickTrack({ title: 'Nothing Compares 2 U', artist: "Sinéad O'Connor" }, [track('Nothing Compares 2 U', "Sinead O'Connor")]));
  assert.ok(pickTrack({ title: '(Sittin\' On) The Dock of the Bay', artist: 'Otis Redding' }, [track("(Sittin' On) the Dock of the Bay", 'Otis Redding')]));
});

test('only accepts the artist itself, not acts with a similar name', () => {
  const queen = { title: 'Under Pressure', artist: 'Queen & David Bowie', artists: ['Queen', 'David Bowie'] };
  assert.equal(pickTrack(queen, [track('Under Pressure', 'Queen Tribute Band'), track('Under Pressure', 'The Royal Queen')]), null);
  assert.equal(pickTrack({ title: 'Kiss', artist: 'Prince' }, [track('Kiss', 'Prince Royce')]), null);
  assert.ok(pickTrack({ title: 'Jamming', artist: 'Bob Marley' }, [track('Jamming', 'Bob Marley & The Wailers')]));
  assert.ok(pickTrack({ title: 'Het Regent Zonnestralen', artist: 'Acda en de Munnik' }, [track('Het Regent Zonnestralen', 'Acda & De Munnik')]));
  assert.ok(pickTrack({ title: 'The Time of My Life', artist: 'Bill Medley' }, [track('The Time of My Life', 'Bill Medley')])); // "medley" is only unwanted in titles
  const both = { ...track('Under Pressure - Remastered', 'Queen'), uri: 'both', artists: [{ name: 'Queen' }, { name: 'David Bowie' }] };
  assert.equal(pickTrack(queen, [track('Under Pressure - Remastered', 'Queen'), both]).uri, 'both');
});

const player = (ids = ['web1', 'web2']) => ({
  id: null, stopped() {},
  async connect({ fresh } = {}) { if (!this.id || fresh) this.id = ids.shift(); return this.id; },
});

function client(handler, auth = {}, speaker = player()) {
  const store = new MemoryStore();
  store.write('spotify', { clientId: 'a'.repeat(32), refreshToken: 'old', scopes: 'streaming user-read-email', ...auth });
  const calls = [];
  const spotify = new Spotify({ store, speaker, redirectUri: 'http://127.0.0.1:4580/callback', fetch: async (url, options) => {
    calls.push(`${options.method} ${url}`);
    if (url.endsWith('/api/token')) return reply(200, { access_token: 't', expires_in: 3600, scope: auth.scopes, refresh_token: 'new' });
    return handler(url, options, calls);
  } });
  return { spotify, store, calls };
}

test('login uses PKCE and rejects an unknown state', async () => {
  const { spotify, store } = client(() => reply(204), { refreshToken: null });
  const url = new URL(await spotify.loginUrl());
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  await assert.rejects(spotify.finishLogin({ code: 'x', state: 'forged' }), /expired/);
  await spotify.finishLogin({ code: 'x', state: url.searchParams.get('state') });
  assert.equal(store.read('spotify').refreshToken, 'new');
});

test('simultaneous requests share one token refresh', async () => {
  const { spotify, calls } = client(() => reply(204));
  await Promise.all([spotify.pause(), spotify.pause(), spotify.pause()]);
  assert.equal(calls.filter((c) => c.endsWith('/api/token')).length, 1);
});

test('plays in this page', async () => {
  const { spotify, calls } = client(() => reply(204));
  await spotify.play({ uri: 'spotify:track:1' });
  assert.ok(calls.at(-1).endsWith('device_id=web1'));
});

test('tells why this page cannot play', async () => {
  const { spotify } = client(() => reply(204), {}, { stopped() {}, connect: async () => { throw new Error('This needs Spotify Premium.'); } });
  await assert.rejects(spotify.prepare(), /cannot play music on this device.*Premium/);
});

test('an old login that does not allow playing in the page counts as not connected', () => {
  assert.equal(client(() => reply(204)).spotify.status().connected, true);
  assert.equal(client(() => reply(204), { scopes: undefined }).spotify.status().connected, false);
  assert.equal(client(() => reply(204), { scopes: 'user-modify-playback-state' }).spotify.status().connected, false);
});

test('connects this page again when Spotify no longer knows it', async () => {
  const { spotify, calls } = client((url) => (url.includes('web1') ? reply(404, { error: { message: 'Device not found' } }) : reply(204)));
  await spotify.play({ uri: 'spotify:track:1' });
  assert.ok(calls.at(-1).endsWith('device_id=web2'));
});
