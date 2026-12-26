import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { afterEach, test } from 'node:test';
import { createSession } from '../server/session.js';
import { SilentMusic } from '../server/spotify.js';
import { MemoryStore } from '../server/store.js';
import { serve } from '../web/room.js';

const songs = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, year: 1970 + i, artist: `Artist ${i}`, title: `Song ${i}`, groups: ['international'] }));
const cleanup = [];
afterEach(() => { for (const stop of cleanup.splice(0)) stop(); });

function boot() {
  const session = createSession({ songs, store: new MemoryStore(), music: new SilentMusic() });
  cleanup.push(session.close);
  const host = (action, body = {}) => session.post(`/api/host/${action}`, { 'x-key': session.config.hostKey }, body);
  /** A phone whose messages lose undefined values, just like over PeerJS. */
  const phone = () => {
    const connection = new EventEmitter();
    const views = [];
    const events = [];
    const waiting = new Map();
    let id = 0;
    Object.assign(connection, {
      open: true,
      send: (message) => {
        if (message.event === 'message') views.push(JSON.parse(message.text));
        else if (message.event) events.push(message.event);
        else waiting.get(message.id)(message);
      },
      close: () => { connection.open = false; connection.emit('close'); },
    });
    serve(session, connection);
    const ask = (path, body = null, token = null) => new Promise((resolve) => {
      waiting.set(++id, resolve);
      connection.emit('data', { id, path, body, token });
    });
    return { connection, views, events, ask, follow: (token) => connection.emit('data', { stream: `/api/stream?token=${token}` }) };
  };
  return { session, host, phone };
}

test('a phone joins, follows the game and counts as away once it is gone', async () => {
  const { session, phone } = boot();
  const ann = phone();
  const { data } = await ann.ask('/api/join', { name: 'Ann' });
  assert.equal((await ann.ask(`/api/session?token=${data.token}`)).data.name, 'Ann');
  ann.follow(data.token);
  assert.equal(ann.views.at(-1).me.name, 'Ann');
  assert.equal((await phone().ask('/api/seats')).data.players[0].connected, true);
  ann.connection.close();
  assert.equal((await phone().ask('/api/seats')).data.players[0].connected, false);
  assert.equal(session.game.state.players.length, 1);
});

test('a phone cannot run the game, not even with the key of the host', async () => {
  const { session, phone } = boot();
  const { hostKey } = session.config;
  const ann = phone();
  for (const path of ['/api/host/start', '/api/seat/place', '/api/setup/client', `/api/host/devices?key=${hostKey}`]) {
    assert.equal((await ann.ask(path, {}, hostKey)).error.status, 404);
  }
  assert.equal((await ann.ask('/api/player/seen', {}, 'nope')).error.status, 401);
  ann.connection.emit('data', { stream: `/api/host/stream?key=${hostKey}` });
  assert.equal(ann.connection.open, false);
  assert.equal(ann.views.length, 0);
});

test('nonsense from a phone does not stop the game', async () => {
  const { phone } = boot();
  const ann = phone();
  for (const junk of [null, 'x', 5, {}, { path: 5 }, { stream: {} }]) ann.connection.emit('data', junk);
  assert.equal((await ann.ask('/api/join', 'x')).error.status, 400);
  assert.equal((await ann.ask('/api/join', { name: 'x'.repeat(20_000) })).error.status, 400);
  assert.equal((await ann.ask('/api/join', { name: 'Ann' })).data.name, 'Ann');
});

test('with only phones the host plays along and everyone gets the scores', async () => {
  const { session, host, phone } = boot();
  const ann = phone();
  const { data } = await ann.ask('/api/join', { name: 'Ann' });
  ann.follow(data.token);
  assert.equal(ann.views.at(-1).players[0].timeline, undefined); // the iPad shows the cards
  await host('phonesOnly', { phonesOnly: true });
  await assert.rejects(host('start'), /your own name/);
  await host('join', { name: 'Hanna' });
  await host('start');
  const { players } = ann.views.at(-1);
  assert.deepEqual(players.map((p) => [p.name, p.count, p.timeline.length]), [['Ann', 1, 1], ['Hanna', 1, 1]]);
  const view = session.game.hostView(() => true);
  assert.equal(view.you.me.name, 'Hanna');
  await host('play');
  assert.equal(ann.views.at(-1).song, null);
  assert.doesNotMatch(JSON.stringify(ann.views.at(-1)), new RegExp(session.game.state.current.title + '"')); // no spoilers
});

test('a category without music needs no Spotify and plays nothing', async () => {
  const quotes = Array.from({ length: 10 }, (_, i) => ({ id: `q${i}`, kind: 'quote', year: 1950 + i, artist: `A${i}`, title: `Q${i}`, groups: ['quotes'] }));
  const music = new SilentMusic();
  music.status = () => ({ configured: false, connected: false, device: null });
  const session = createSession({ songs: quotes, store: new MemoryStore(), music });
  cleanup.push(session.close);
  const host = (action, body = {}) => session.post(`/api/host/${action}`, { 'x-key': session.config.hostKey }, body);
  await host('configure', { songSet: 'quotes' });
  await host('join', { name: 'A' });
  await host('start');
  await host('play');
  assert.equal(session.game.state.phase, 'listening');
  await assert.rejects(host('replay'), /no music/);
  await host('reveal');
  await host('next', { round: 1 });
  assert.equal(session.game.state.round, 2);
  assert.deepEqual(music.log, []);
});
