import { Game, UserError } from './game.js';
import { randomToken } from './random.js';

/** Compares without giving away through timing how much of a key was right. */
function same(a, b) {
  const x = String(a ?? '');
  const y = String(b ?? '');
  let difference = x.length ^ y.length;
  for (let i = 0; i < y.length; i++) difference |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return difference === 0;
}

/** What to tell somebody whose request failed. */
export function explain(error) {
  if (error instanceof UserError) return { status: error.status, message: error.message };
  console.error(error);
  return { status: 500, message: 'Something went wrong in the game.' };
}

/**
 * One running game with its screens, phones and music. Knows nothing about how they are connected:
 * the PC version uses HTTP (app.js), the web version runs this on the iPad and uses WebRTC (web/).
 */
export function createSession({ songs, store, music, pingMs = 8000, awayMs = 25_000 }) {
  const game = new Game({ songs, saved: store.read('game', undefined) });
  const config = store.read('config', {});
  if (!config.hostKey) {
    config.hostKey = randomToken(9);
    store.write('config', config);
  }

  const streams = new Set(); // { sink, playerId | null for the host screen }
  const lastSeen = new Map(); // playerId, or null for the host screen -> time of the last sign of life
  let playing = false;
  let busy = false;
  let endTimer;
  let endsAt = 0;
  let remaining = 0;

  const songIsOver = () => !playing && remaining < 4000;

  // ---- live updates ----

  /** iPhones that lock their screen leave dead connections behind, so an open stream alone proves nothing. */
  const isOnline = (id) => Date.now() - (lastSeen.get(id) ?? 0) < awayMs && [...streams].some((s) => s.playerId === id);
  const isConnected = (id) => isOnline(id) || (id === game.state.seat && isOnline(null));

  function viewFor(stream) {
    if (stream.playerId === null) return { ...game.hostView(isConnected), music: { ...music.status(), playing, busy, over: songIsOver() }, musicBusy: busy };
    const player = game.player(stream.playerId);
    return player && { ...game.playerView(player, isConnected), musicBusy: busy };
  }

  function end(stream) {
    streams.delete(stream);
    stream.sink.send('gone', '{}');
    stream.sink.close();
  }

  function sendTo(stream) {
    const view = viewFor(stream);
    if (!view) {
      end(stream);
      return;
    }
    const text = JSON.stringify(view);
    if (text === stream.last) return;
    stream.last = text;
    stream.sink.send('message', text);
  }

  const broadcast = () => { for (const stream of [...streams]) sendTo(stream); };
  const commit = () => {
    store.write('game', game.state);
    broadcast();
  };

  const pinger = setInterval(() => {
    for (const stream of streams) stream.sink.send('ping', '{}');
    broadcast(); // picks up phones that went quiet
  }, pingMs);
  pinger.unref?.();

  function closeStreams(playerId) {
    for (const stream of [...streams]) {
      if (stream.playerId === playerId) end(stream);
    }
  }

  // ---- music ----

  function stopAfter(ms) {
    clearTimeout(endTimer);
    endsAt = Date.now() + ms;
    endTimer = setTimeout(() => quietly(pauseMusic()), ms);
    endTimer.unref?.();
  }

  async function startTrack(track) {
    clearTimeout(endTimer); // the previous song's timer must not stop this one
    await music.play(track);
    playing = true;
    // Stop just before the end, or Spotify's autoplay continues with a random song.
    const full = Math.max(1000, track.durationMs - 1500);
    stopAfter(Math.min(full, (game.state.maxPlay || Infinity) * 1000));
  }

  async function pauseMusic() {
    clearTimeout(endTimer);
    if (!playing) return;
    playing = false;
    remaining = Math.max(0, endsAt - Date.now());
    broadcast();
    await music.pause();
  }

  const quietly = (promise) => promise.catch((error) => console.warn(`Music: ${error.message}`));

  async function playNextSong() {
    if (game.state.phase !== 'ready') throw new UserError('Not ready for a new song.', 409);
    if (busy) throw new UserError('The song is already starting…', 409);
    if (game.kind() !== 'song') return game.beginRound(); // nothing to look up or play
    busy = true;
    broadcast();
    try {
      let track = null;
      let song;
      for (let tries = 0; tries < 15 && !track; tries++) {
        if (!game.hasSongs()) return game.finishWithMostCards();
        song = game.peek();
        track = await music.find(song);
        if (!track) {
          console.warn(`Skipped, not found on Spotify: ${song.artist} - ${song.title}`);
          game.discard(song);
        }
      }
      if (!track) throw new UserError('Could not find the next songs on Spotify. Try again.', 502);
      await startTrack(track);
      // The host may have skipped the turn or ended the game while Spotify was starting.
      if (game.state.phase !== 'ready' || game.state.deck[0]?.id !== song.id) {
        quietly(pauseMusic());
        return;
      }
      game.beginRound();
    } catch (error) {
      quietly(pauseMusic()); // the previous song may still be playing
      throw error;
    } finally {
      busy = false;
      commit();
    }
  }

  /** Everybody has this button, so only the first tap counts. */
  function next({ round }) {
    if (round !== undefined && (round !== game.state.round || game.state.phase !== 'reveal')) return;
    game.next();
    return playNextSong();
  }

  /** Looks up the next song during the reveal, so it starts without a delay. */
  async function preload() {
    if (game.kind() !== 'song' || !music.status().connected || !game.hasSongs()) return;
    const song = game.peek();
    if (!(await music.find(song))) game.discard(song);
  }

  // ---- actions ----

  const requireMusic = () => { if (game.kind() !== 'song') throw new UserError('There is no music in this category.', 409); };

  const hostActions = {
    configure: (body) => game.configure(body),
    showAll: ({ showAll }) => game.setShowAll(showAll),
    phonesOnly: ({ phonesOnly }) => game.setPhonesOnly(phonesOnly),
    /** Whoever holds the main screen can play on it too, without a phone. */
    join: ({ name }) => {
      if (game.state.seat) throw new UserError('Somebody is already playing on this screen.', 409);
      const existing = game.playerByName(name);
      if (existing && isConnected(existing.id)) throw new UserError(`${existing.name} is already playing on a phone. Choose another name.`, 409);
      game.state.seat = joinByName({ name }).id;
    },
    start: () => {
      const { connected, device } = music.status();
      const needsMusic = game.kind() === 'song';
      if (needsMusic && !connected) throw new UserError('Connect Spotify first, on the setup page.', 409);
      if (needsMusic && !device) throw new UserError('Choose where the music should play first.', 409);
      game.start();
      if (!needsMusic) quietly(pauseMusic()); // the last song of the previous game
      quietly(preload());
    },
    play: playNextSong,
    reveal: () => { game.reveal(); preloadOnReveal(); },
    next,
    forgetPlayed: () => game.forgetPlayed(),
    skipSong: () => { game.skipSong(); quietly(pauseMusic()); },
    skipTurn: () => { game.skipTurn(); quietly(pauseMusic()); },
    lobby: () => { game.toLobby(); quietly(pauseMusic()); },
    remove: ({ id }) => {
      const before = game.state.phase;
      game.removePlayer(id);
      closeStreams(id);
      const inRound = (phase) => ['listening', 'reveal'].includes(phase);
      if (inRound(before) && !inRound(game.state.phase)) quietly(pauseMusic());
    },
    pause: pauseMusic,
    resume: async () => {
      requireMusic();
      if (songIsOver()) return hostActions.replay();
      await music.resume();
      playing = true;
      stopAfter(remaining);
    },
    replay: async () => {
      requireMusic();
      const { current } = game.state;
      if (!current) throw new UserError('No song is playing.');
      const track = await music.find(current);
      if (!track) throw new UserError('This song is no longer available.');
      await startTrack(track);
    },
    device: ({ id }) => music.selectDevice(id),
  };

  /** After an answer that may have been the last one. */
  const preloadOnReveal = () => { if (game.state.phase === 'reveal') quietly(preload()); };

  const playerActions = {
    seen: () => {},
    place: (player, body) => { game.place(player, body); preloadOnReveal(); },
    next: (player, body) => next(body),
    play: (player) => {
      if (game.state.mode === 'turns' && game.state.turnId !== player.id) throw new UserError("It's not your turn.", 409);
      return playNextSong();
    },
  };

  /** Takes over an existing seat on a new or wiped phone. */
  function claim(player) {
    if (isConnected(player.id)) {
      throw new UserError(`${player.name} is still connected. Is that you? Tap ${player.name} on ${game.state.phonesOnly ? "the host's phone" : 'the iPad'} and scan the personal code.`, 409);
    }
    closeStreams(player.id);
    if (game.state.seat === player.id) game.state.seat = null;
    return game.reissueToken(player);
  }

  function joinByName({ name }) {
    const existing = game.playerByName(name);
    return existing ? claim(existing) : game.addPlayer(name);
  }

  // ---- requests ----

  function requireHost(key) {
    if (!same(key, config.hostKey)) throw new UserError('This screen is not linked. Scan the iPad code on the setup page.', 401);
  }

  function requirePlayer(token) {
    const player = game.playerByToken(token);
    if (!player) throw new UserError('Please join again.', 401);
    return player;
  }

  /** The player on the main screen has no token there; the screen's own key is enough. */
  function requireSeat(key) {
    requireHost(key);
    const player = game.player(game.state.seat);
    if (!player) throw new UserError('Nobody is playing on this screen.', 409);
    return player;
  }

  /** Tells who may listen to this live stream: a player id, or null for the host screen. */
  function streamOwner(path, query) {
    if (path === '/api/stream') return requirePlayer(query.get('token')).id;
    requireHost(query.get('key'));
    return null;
  }

  /** Sends every change to the sink: { send(event, text), close() }. Returns a function that stops it. */
  function openStream(playerId, sink) {
    const stream = { sink, playerId };
    streams.add(stream);
    lastSeen.set(playerId, Date.now());
    if (playerId && playerId === game.state.seat) { // scanned their personal code, so they continue on that phone
      game.state.seat = null;
      store.write('game', game.state);
    }
    broadcast();
    return () => { if (streams.delete(stream)) broadcast(); };
  }

  async function get(path, query) {
    if (path === '/api/session') return { name: requirePlayer(query.get('token')).name };
    if (path === '/api/seats') {
      return { players: game.state.players.map((p) => ({ id: p.id, name: p.name, color: p.color, connected: isConnected(p.id) })) };
    }
    if (path === '/api/host/devices') { requireHost(query.get('key')); return { devices: await music.devices() }; }
    throw new UserError('Not found.', 404);
  }

  async function post(path, headers, body) {
    if (path === '/api/join' || path === '/api/claim') {
      let player;
      if (path === '/api/join') {
        player = joinByName(body);
      } else {
        player = game.player(body.id);
        if (!player) throw new UserError('That player has left the game.', 404);
        claim(player);
      }
      commit();
      return { token: player.token, name: player.name };
    }

    const [, scope, action] = path.match(/^\/api\/(host|seat|player)\/(\w+)$/) ?? [];
    if (scope === 'host') {
      requireHost(headers['x-key']);
      if (!Object.hasOwn(hostActions, action)) throw new UserError('Not found.', 404);
      lastSeen.set(null, Date.now());
      await hostActions[action](body);
      commit();
      return {};
    }
    if (scope) {
      const player = scope === 'seat' ? requireSeat(headers['x-key']) : requirePlayer(headers['x-token']);
      if (!Object.hasOwn(playerActions, action)) throw new UserError('Not found.', 404);
      lastSeen.set(scope === 'seat' ? null : player.id, Date.now());
      const result = await playerActions[action](player, body);
      if (action === 'seen') broadcast();
      else commit();
      return result ?? {};
    }
    throw new UserError('Not found.', 404);
  }

  function close() {
    clearInterval(pinger);
    clearTimeout(endTimer);
  }

  return { game, config, get, post, streamOwner, openStream, requireHost, broadcast, close };
}
