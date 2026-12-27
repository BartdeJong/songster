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

function client(handler, auth = {}, speaker = null) {
  const store = new MemoryStore();
  store.write('spotify', { clientId: 'a'.repeat(32), refreshToken: 'old', device: { id: 'd1', name: 'iPad', type: 'Tablet' }, ...auth });
  const calls = [];
  const spotify = new Spotify({ store, speaker, redirectUri: 'http://127.0.0.1:4580/callback', fetch: async (url, options) => {
    calls.push(`${options.method} ${url}`);
    if (url.endsWith('/api/token')) return reply(200, { access_token: 't', expires_in: 3600, scope: auth.granted, refresh_token: 'new' });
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
  const { spotify, calls } = client(() => reply(200, { devices: [] }));
  await Promise.all([spotify.devices(), spotify.devices(), spotify.devices()]);
  assert.equal(calls.filter((c) => c.endsWith('/api/token')).length, 1);
});

test('finds a device again after its id changed', async () => {
  const { spotify, store } = client((url) => {
    if (url.endsWith('/devices')) return reply(200, { devices: [{ id: 'd2', name: 'iPad', type: 'Tablet' }] });
    return url.includes('d1') ? reply(404, { error: { message: 'Device not found' } }) : reply(204);
  });
  await spotify.play({ uri: 'spotify:track:1' });
  assert.equal(store.read('spotify').device.id, 'd2');
});

test('explains what to do when the device is asleep', async () => {
  const { spotify } = client((url) => (url.endsWith('/devices') ? reply(200, { devices: [] }) : reply(404, { error: { message: 'Device not found' } })));
  await assert.rejects(spotify.play({ uri: 'x' }), /asleep/);
});

const speaker = (ids = ['web1', 'web2']) => ({
  name: 'Songster', id: null, stopped() {},
  async connect({ fresh } = {}) { if (!this.id || fresh) this.id = ids.shift(); return this.id; },
});

test('offers this page itself as a device, also when no Spotify app is awake', async () => {
  const { spotify, store } = client(() => reply(200, { devices: [{ id: 'web1', name: 'Songster', type: 'Computer' }] }), { granted: 'streaming user-read-email' }, speaker());
  const { devices, problem } = await spotify.choices();
  assert.deepEqual([devices.map((d) => d.id), problem], [['here'], null]);
  await spotify.selectDevice('here');
  assert.equal(store.read('spotify').device.id, 'here');
});

test('asks for a new login when the old one does not allow playing in the page', async () => {
  const { spotify } = client(() => reply(200, { devices: [] }), { granted: 'user-read-playback-state' }, speaker());
  assert.deepEqual(await spotify.choices(), { devices: [], problem: { loginAgain: true } });
});

test('connects this page again when Spotify no longer knows it', async () => {
  const { spotify, calls } = client((url) => (url.includes('web1') ? reply(404, { error: { message: 'Device not found' } }) : reply(204)), { device: { id: 'here' } }, speaker());
  await spotify.play({ uri: 'spotify:track:1' });
  assert.ok(calls.at(-1).endsWith('device_id=web2'));
});
