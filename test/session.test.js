import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { UserError } from '../server/game.js';
import { createSession, explain } from '../server/session.js';
import { SilentMusic } from '../server/spotify.js';
import { MemoryStore } from '../server/store.js';

const songs = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, year: 1970 + i, artist: `Artist ${i}`, title: `Song ${i}`, groups: ['international'] }));
const cleanup = [];
afterEach(() => { for (const stop of cleanup.splice(0)) stop(); });

function boot(store = new MemoryStore(), options = {}) {
  const music = options.music ?? new SilentMusic();
  const session = createSession({ songs, store, music, pingMs: 30, ...options });
  cleanup.push(session.close);
  const answer = (promise) => promise.then((data) => ({ status: 200, ...data }), (error) => {
    const { status, message } = explain(error);
    return { status, error: message };
  });
  const split = (path) => {
    const url = new URL(path, 'http://songster');
    return [url.pathname, url.searchParams];
  };
  const get = (path) => answer(session.get(...split(path)));
  const post = (path, body = {}, headers = {}) => answer(session.post(path, headers, body));
  const host = (action, body) => post(`/api/host/${action}`, body, { 'x-key': session.config.hostKey });
  const open = (path) => {
    const stream = { views: [], events: [] };
    stream.close = session.openStream(session.streamOwner(...split(path)), {
      send: (event, text) => { if (event === 'message') stream.views.push(JSON.parse(text)); else stream.events.push(event); },
      close: () => {},
    });
    return stream;
  };
  return { game: session.game, config: session.config, get, post, host, open, music, stop: session.close };
}

async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail('timed out');
}

test('a phone that drops mid-round gets its cards and chosen spot back', async () => {
  const app = boot();
  const { token } = await app.post('/api/join', { name: 'Ann' });
  const first = app.open(`/api/stream?token=${token}`);
  await app.host('start');
  await app.post('/api/player/play', {}, { 'x-token': token });
  await app.post('/api/player/place', { round: 1, gap: 1, lock: false }, { 'x-token': token });
  await until(() => first.views.at(-1)?.me.gap === 1);
  first.close();

  const again = app.open(`/api/stream?token=${token}`);
  await until(() => again.views.length);
  const { me, phase, round, song } = again.views.at(-1);
  assert.deepEqual([phase, round, song, me.gap, me.timeline.length], ['listening', 1, null, 1, 1]);
});

test('the whole game survives a reload of the page of the host', async () => {
  const store = new MemoryStore();
  const before = boot(store);
  const { token } = await before.post('/api/join', { name: 'Ann' });
  await before.host('start');
  await before.host('play');
  const card = before.game.state.players[0].timeline[0];
  const { hostKey } = before.config;
  before.stop();

  const after = boot(store);
  assert.equal(after.config.hostKey, hostKey);
  const phone = after.open(`/api/stream?token=${token}`);
  await until(() => phone.views.length);
  assert.equal(phone.views[0].phase, 'listening');
  assert.equal(phone.views[0].me.timeline[0].title, card.title);
});

test('a wiped phone can continue by name, but nobody can take a connected seat', async () => {
  const app = boot();
  const { token } = await app.post('/api/join', { name: 'Ann' });
  const phone = app.open(`/api/stream?token=${token}`);
  await until(() => phone.views.at(-1)?.players[0].connected);
  assert.equal((await app.post('/api/join', { name: 'ann' })).status, 409);
  assert.equal((await app.post('/api/claim', { id: app.game.state.players[0].id })).status, 409);

  phone.close();
  let joined; // the game needs a moment to notice the phone is gone
  for (let i = 0; i < 50 && !joined?.token; i++) {
    joined = await app.post('/api/join', { name: ' ann ' });
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(joined.token && joined.token !== token);
  assert.equal(app.game.state.players.length, 1);
  assert.equal((await app.get(`/api/session?token=${token}`)).status, 401);
});

test('a silent phone counts as away even if its connection looks open', async () => {
  const app = boot(new MemoryStore(), { awayMs: 100 });
  const { token } = await app.post('/api/join', { name: 'Ann' });
  const host = app.open(`/api/host/stream?key=${app.config.hostKey}`);
  app.open(`/api/stream?token=${token}`);
  await until(() => host.views.at(-1)?.players[0]?.connected === true);
  await until(() => host.views.at(-1)?.players[0]?.connected === false);
  await app.post('/api/player/seen', {}, { 'x-token': token });
  await until(() => host.views.at(-1)?.players[0]?.connected === true);
});

test('removed players are told, and keys are required', async () => {
  const app = boot();
  const { token } = await app.post('/api/join', { name: 'Ann' });
  const phone = app.open(`/api/stream?token=${token}`);
  assert.equal((await app.post('/api/host/start', {}, { 'x-key': 'nope' })).status, 401);
  assert.equal((await app.get('/api/host/devices?key=nope')).status, 401);
  assert.throws(() => app.open('/api/host/stream?key=nope'), /Only the host/);
  await app.host('remove', { id: app.game.state.players[0].id });
  await until(() => phone.events.includes('gone'));
});

test('a playback problem leaves the turn as it was, so you can just retry', async () => {
  const music = new SilentMusic();
  const play = music.play;
  music.play = async () => { throw new Error('boom'); };
  const app = boot(new MemoryStore(), { music });
  await app.post('/api/join', { name: 'Ann' });
  await app.host('start');
  const quiet = console.error;
  console.error = () => {};
  assert.equal((await app.host('play')).status, 500);
  console.error = quiet;
  assert.equal(app.game.state.phase, 'ready');
  music.play = play;
  const [one, two] = await Promise.all([app.host('play'), app.host('play')]);
  assert.deepEqual([one.status, two.status].sort(), [200, 409]);
  assert.equal(app.game.state.round, 1);
});

test('joining while Spotify is still starting a song does not cancel the round', async () => {
  const music = new SilentMusic();
  let started;
  music.play = () => new Promise((resolve) => { started = resolve; });
  const app = boot(new MemoryStore(), { music });
  await app.post('/api/join', { name: 'Ann' });
  await app.host('start');
  const play = app.host('play');
  await until(() => started);
  const song = app.game.peek();
  assert.equal((await app.post('/api/join', { name: 'Bob' })).status, 200);
  started();
  assert.equal((await play).status, 200);
  assert.equal(app.game.state.phase, 'listening');
  assert.equal(app.game.state.current.id, song.id);
});

test('next starts the next song at once, and a song stops after the maximum play time', async () => {
  const app = boot();
  await app.post('/api/join', { name: 'Ann' });
  assert.equal((await app.host('configure', { maxPlay: 3 })).status, 400);
  assert.equal((await app.host('configure', { maxPlay: 5 })).status, 200);
  app.game.state.maxPlay = 0.1; // no need to wait five seconds here
  const host = app.open(`/api/host/stream?key=${app.config.hostKey}`);
  await app.host('start');
  await app.host('play');
  await until(() => host.views.at(-1)?.phase === 'listening' && host.views.at(-1).music.over);
  assert.equal(app.music.log.at(-1), 'pause');
  await app.host('reveal');
  assert.equal((await app.host('next')).status, 200);
  assert.deepEqual([app.game.state.phase, app.game.state.round], ['listening', 2]);
  assert.match(app.music.log.filter((entry) => entry !== 'pause').at(-1), /^play/);
});

test('every player can go to the next song, and only the first tap counts', async () => {
  const app = boot();
  const tokens = [];
  for (const name of ['Ann', 'Bob']) tokens.push({ 'x-token': (await app.post('/api/join', { name })).token });
  await app.host('start');
  await app.host('play');
  await app.post('/api/player/next', { round: 1 }, tokens[0]);
  assert.equal(app.game.state.phase, 'listening'); // not before the answer
  await app.host('reveal');
  const taps = await Promise.all([...tokens.map((token) => app.post('/api/player/next', { round: 1 }, token)), app.host('next', { round: 1 })]);
  assert.deepEqual(taps.map((tap) => tap.status), [200, 200, 200]);
  assert.deepEqual([app.game.state.phase, app.game.state.round], ['listening', 2]);
});

test('a problem after next stops the old song and leaves a play button', async () => {
  const app = boot();
  await app.post('/api/join', { name: 'Ann' });
  await app.host('start');
  await app.host('play');
  await app.host('reveal');
  app.music.play = async () => { throw new UserError('asleep', 409); };
  assert.equal((await app.host('next')).status, 409);
  assert.equal(app.game.state.phase, 'ready');
  assert.equal(app.music.log.at(-1), 'pause');
});

test('the game ends with a winner when no playable song is left', async () => {
  const music = new SilentMusic();
  music.find = async () => null;
  const app = boot(new MemoryStore(), { music });
  await app.post('/api/join', { name: 'Ann' });
  await app.host('start');
  for (let i = 0; i < 5 && app.game.state.phase !== 'finished'; i++) await app.host('play');
  assert.equal(app.game.state.phase, 'finished');
  assert.equal(app.game.state.winners.length, 1);
});

test('somebody can play on the main screen and later move to a phone', async () => {
  const app = boot();
  const key = { 'x-key': app.config.hostKey };
  const host = app.open(`/api/host/stream?key=${app.config.hostKey}`);
  assert.equal((await app.post('/api/seat/place', {}, key)).status, 409);
  assert.equal((await app.host('join', { name: 'Ann' })).status, 200);
  assert.equal((await app.host('join', { name: 'Bob' })).status, 409);
  const [ann] = app.game.state.players;
  await until(() => host.views.at(-1)?.seat === ann.id && host.views.at(-1).players[0].connected);
  assert.equal((await app.post('/api/claim', { id: ann.id })).status, 409);

  await app.host('start');
  assert.equal((await app.post('/api/seat/play', {}, key)).status, 200);
  assert.equal((await app.post('/api/seat/place', { round: 1, gap: 0, lock: true }, { 'x-key': 'nope' })).status, 401);
  assert.equal((await app.post('/api/seat/place', { round: 1, gap: 0, lock: true }, key)).status, 200);
  assert.equal(app.game.state.phase, 'reveal');

  app.open(`/api/stream?token=${ann.token}`); // the personal code
  await until(() => host.views.at(-1)?.seat === null);
  assert.equal((await app.post('/api/seat/place', {}, key)).status, 409);
  assert.equal((await app.host('join', { name: 'ann' })).status, 409);
});

test('the main screen player survives a restart, and leaves the seat when removed', async () => {
  const store = new MemoryStore();
  const before = boot(store);
  await before.host('join', { name: 'Ann' });
  before.stop();
  const app = boot(store);
  const [ann] = app.game.state.players;
  assert.equal(app.game.state.seat, ann.id);
  await app.host('remove', { id: ann.id });
  assert.equal(app.game.state.seat, null);
});

test('showing all cards can be switched during a game', async () => {
  const app = boot();
  const host = app.open(`/api/host/stream?key=${app.config.hostKey}`);
  await app.post('/api/join', { name: 'Ann' });
  await app.host('start');
  assert.equal((await app.host('showAll', { showAll: 'yes' })).status, 400);
  assert.equal((await app.host('showAll', { showAll: true })).status, 200);
  await until(() => host.views.at(-1)?.showAll === true);
});
