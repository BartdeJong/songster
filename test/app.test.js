import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createApp } from '../server/app.js';
import { UserError } from '../server/game.js';
import { SilentMusic } from '../server/spotify.js';
import { MemoryStore } from '../server/store.js';

const songs = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, year: 1970 + i, artist: `Artist ${i}`, title: `Song ${i}`, group: 'international' }));
const cleanup = [];
afterEach(async () => { for (const stop of cleanup.splice(0)) await stop(); });

async function boot(store = new MemoryStore(), options = {}) {
  const music = options.music ?? new SilentMusic();
  const app = createApp({ songs, store, music, port: 0, getAddress: async () => '127.0.0.1', pingMs: 30, ...options });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const stop = () => new Promise((resolve) => { app.server.close(resolve); app.server.closeAllConnections(); });
  cleanup.push(stop);
  const post = async (path, body = {}, headers = {}) => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: response.status, ...(await response.json()) };
  };
  const host = (action, body) => post(`/api/host/${action}`, body, { 'x-key': app.config.hostKey });
  const open = async (path) => {
    const controller = new AbortController();
    const response = await fetch(base + path, { signal: controller.signal });
    const stream = { views: [], events: [], close: () => controller.abort() };
    (async () => {
      let text = '';
      try {
        for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
          text += chunk;
          const parts = text.split('\n\n');
          text = parts.pop();
          for (const part of parts) {
            const event = part.match(/^event: (.+)$/m)?.[1];
            if (event) stream.events.push(event);
            else stream.views.push(JSON.parse(part.slice(6)));
          }
        }
      } catch { /* closed */ }
    })();
    cleanup.unshift(stream.close);
    return stream;
  };
  return { ...app, base, post, host, open, music, stop };
}

async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail('timed out');
}

test('a phone that drops mid-round gets its cards and chosen spot back', async () => {
  const app = await boot();
  const { token } = await app.post('/api/join', { name: 'Ann' });
  const first = await app.open(`/api/stream?token=${token}`);
  await app.host('start');
  await app.post('/api/player/play', {}, { 'x-token': token });
  await app.post('/api/player/place', { round: 1, gap: 1, lock: false }, { 'x-token': token });
  await until(() => first.views.at(-1)?.me.gap === 1);
  first.close();

  const again = await app.open(`/api/stream?token=${token}`);
  await until(() => again.views.length);
  const { me, phase, round, song } = again.views.at(-1);
  assert.deepEqual([phase, round, song, me.gap, me.timeline.length], ['listening', 1, null, 1, 1]);
});

test('the whole game survives a server restart', async () => {
  const store = new MemoryStore();
  const before = await boot(store);
  const { token } = await before.post('/api/join', { name: 'Ann' });
  await before.host('start');
  await before.host('play');
  const card = before.game.state.players[0].timeline[0];
  const { hostKey } = before.config;
  await before.stop();

  const after = await boot(store);
  assert.equal(after.config.hostKey, hostKey);
  const phone = await after.open(`/api/stream?token=${token}`);
  await until(() => phone.views.length);
  assert.equal(phone.views[0].phase, 'listening');
  assert.equal(phone.views[0].me.timeline[0].title, card.title);
});

test('a wiped phone can continue by name, but nobody can take a connected seat', async () => {
  const app = await boot();
  const { token } = await app.post('/api/join', { name: 'Ann' });
  const phone = await app.open(`/api/stream?token=${token}`);
  await until(() => phone.views.at(-1)?.players[0].connected);
  assert.equal((await app.post('/api/join', { name: 'ann' })).status, 409);
  assert.equal((await app.post('/api/claim', { id: app.game.state.players[0].id })).status, 409);

  phone.close();
  let joined; // the PC needs a moment to notice the phone is gone
  for (let i = 0; i < 50 && !joined?.token; i++) {
    joined = await app.post('/api/join', { name: ' ann ' });
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(joined.token && joined.token !== token);
  assert.equal(app.game.state.players.length, 1);
  assert.equal((await fetch(`${app.base}/api/session?token=${token}`)).status, 401);
});

test('a silent phone counts as away even if its connection looks open', async () => {
  const app = await boot(new MemoryStore(), { awayMs: 100 });
  const { token } = await app.post('/api/join', { name: 'Ann' });
  const host = await app.open(`/api/host/stream?key=${app.config.hostKey}`);
  await app.open(`/api/stream?token=${token}`);
  await until(() => host.views.at(-1)?.players[0]?.connected === true);
  await until(() => host.views.at(-1)?.players[0]?.connected === false);
  await app.post('/api/player/seen', {}, { 'x-token': token });
  await until(() => host.views.at(-1)?.players[0]?.connected === true);
});

test('removed players are told, and keys are required', async () => {
  const app = await boot();
  const { token } = await app.post('/api/join', { name: 'Ann' });
  const phone = await app.open(`/api/stream?token=${token}`);
  assert.equal((await app.post('/api/host/start', {}, { 'x-key': 'nope' })).status, 401);
  assert.equal((await fetch(`${app.base}/api/host/qr?key=nope`)).status, 401);
  assert.equal((await fetch(`${app.base}/data/spotify.json`)).status, 404);
  await app.host('remove', { id: app.game.state.players[0].id });
  await until(() => phone.events.includes('gone'));
});

test('a playback problem leaves the turn as it was, so you can just retry', async () => {
  const music = new SilentMusic();
  const play = music.play;
  music.play = async () => { throw new Error('boom'); };
  const app = await boot(new MemoryStore(), { music });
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

test('every page and the files it needs can be loaded', async () => {
  const app = await boot();
  for (const path of ['/', '/host', '/player.js', '/host.js', '/setup.js', '/common.js', '/style.css', '/icon.svg']) {
    const response = await fetch(app.base + path);
    assert.equal(response.status, 200, path);
    assert.ok((await response.text()).length > 100, path);
  }
  const { token } = await app.post('/api/join', { name: 'Ann' });
  assert.ok(token);
  const code = await fetch(`${app.base}/api/host/qr?key=${app.config.hostKey}&player=${app.game.state.players[0].id}`);
  assert.match(await code.text(), /<svg/);
});

test('joining while Spotify is still starting a song does not cancel the round', async () => {
  const music = new SilentMusic();
  let started;
  music.play = () => new Promise((resolve) => { started = resolve; });
  const app = await boot(new MemoryStore(), { music });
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
  const app = await boot();
  await app.post('/api/join', { name: 'Ann' });
  assert.equal((await app.host('configure', { maxPlay: 3 })).status, 400);
  assert.equal((await app.host('configure', { maxPlay: 5 })).status, 200);
  app.game.state.maxPlay = 0.1; // no need to wait five seconds here
  const host = await app.open(`/api/host/stream?key=${app.config.hostKey}`);
  await app.host('start');
  await app.host('play');
  await until(() => host.views.at(-1)?.phase === 'listening' && host.views.at(-1).music.over);
  assert.equal(app.music.log.at(-1), 'pause');
  await app.host('reveal');
  assert.equal((await app.host('next')).status, 200);
  assert.deepEqual([app.game.state.phase, app.game.state.round], ['listening', 2]);
  assert.match(app.music.log.filter((entry) => entry !== 'pause').at(-1), /^play/);
});

test('a problem after next stops the old song and leaves a play button', async () => {
  const app = await boot();
  await app.post('/api/join', { name: 'Ann' });
  await app.host('start');
  await app.host('play');
  await app.host('reveal');
  app.music.play = async () => { throw new UserError('asleep', 409); };
  assert.equal((await app.host('next')).status, 409);
  assert.equal(app.game.state.phase, 'ready');
  assert.equal(app.music.log.at(-1), 'pause');
});

test('coins work over the network: challenge, swap and buy', async () => {
  const app = await boot();
  const tokens = {};
  for (const name of ['Ann', 'Bob']) tokens[name] = { 'x-token': (await app.post('/api/join', { name })).token };
  await app.host('configure', { useCoins: true });
  await app.host('start');
  await app.host('play');
  const active = app.game.player(app.game.state.turnId);
  const other = app.game.state.players.find((p) => p !== active);
  const phone = await app.open(`/api/stream?token=${tokens[other.name]['x-token']}`);
  assert.equal((await app.post('/api/player/swap', {}, tokens[active.name])).status, 200);
  assert.deepEqual([app.game.state.phase, app.game.state.round, active.coins], ['listening', 2, 1]);
  await app.post('/api/player/place', { round: 2, gap: 0, lock: true }, tokens[active.name]);
  await until(() => phone.views.at(-1)?.rival);
  assert.equal(phone.views.at(-1).song, null);
  assert.deepEqual(phone.views.at(-1).deciding, [other.id]);
  assert.equal((await app.post('/api/player/challenge', { round: 2, gap: 1 }, tokens[other.name])).status, 200);
  assert.equal(app.game.state.phase, 'reveal');
  await app.host('next');
  other.coins = 3;
  const bought = await app.post('/api/player/buy', {}, tokens[other.name]);
  assert.ok(bought.card.title);
});

test('the game ends with a winner when no playable song is left', async () => {
  const music = new SilentMusic();
  music.find = async () => null;
  const app = await boot(new MemoryStore(), { music });
  await app.post('/api/join', { name: 'Ann' });
  await app.host('start');
  for (let i = 0; i < 5 && app.game.state.phase !== 'finished'; i++) await app.host('play');
  assert.equal(app.game.state.phase, 'finished');
  assert.equal(app.game.state.winners.length, 1);
});

test('somebody can play on the main screen and later move to a phone', async () => {
  const app = await boot();
  const key = { 'x-key': app.config.hostKey };
  const host = await app.open(`/api/host/stream?key=${app.config.hostKey}`);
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

  await app.open(`/api/stream?token=${ann.token}`); // the personal code
  await until(() => host.views.at(-1)?.seat === null);
  assert.equal((await app.post('/api/seat/place', {}, key)).status, 409);
  assert.equal((await app.host('join', { name: 'ann' })).status, 409);
});

test('the main screen player survives a restart, and leaves the seat when removed', async () => {
  const store = new MemoryStore();
  const before = await boot(store);
  await before.host('join', { name: 'Ann' });
  await before.stop();
  const app = await boot(store);
  const [ann] = app.game.state.players;
  assert.equal(app.game.state.seat, ann.id);
  await app.host('remove', { id: ann.id });
  assert.equal(app.game.state.seat, null);
});

test('showing all cards can be switched during a game', async () => {
  const app = await boot();
  const host = await app.open(`/api/host/stream?key=${app.config.hostKey}`);
  await app.post('/api/join', { name: 'Ann' });
  await app.host('start');
  assert.equal((await app.host('showAll', { showAll: 'yes' })).status, 400);
  assert.equal((await app.host('showAll', { showAll: true })).status, 200);
  await until(() => host.views.at(-1)?.showAll === true);
});
