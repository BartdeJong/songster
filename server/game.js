import { randomInt, randomToken } from './random.js';

/** An error whose message is safe and useful to show to a player. */
export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export const COLORS = ['#ff8a3d', '#6fd3b5', '#ffd35c', '#8fb8ff', '#ff9fb2', '#b9e36b', '#d3a6ff', '#5fd0e6', '#e8b07a', '#f27d6b'];
export const MODES = ['turns', 'everyone'];
export const SONG_SETS = ['mix', 'international', 'dutch'];
const MAX_PLAYERS = 10;

/** Coins work like the tokens in Hitster. They need turns, so they are off when everyone places at once. */
export const COINS = { start: 2, max: 5, swap: 1, challenge: 1, card: 3 };

const token = () => randomToken(18);
const cleanName = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 16);

/** True when `year` belongs in `gap` (0 = before the first card) of a sorted timeline. */
export function fits(timeline, gap, year) {
  const before = timeline[gap - 1];
  const after = timeline[gap];
  return (!before || before.year <= year) && (!after || year <= after.year);
}

/**
 * All rules and state of one game. Knows nothing about networking or music.
 * Phases: lobby -> ready -> listening -> (challenge ->) reveal -> (ready | finished)
 * The challenge phase only exists with coins: others may bet that the active player is wrong.
 */
export class Game {
  constructor({ songs, saved, random = randomInt }) {
    this.songs = songs;
    this.random = random;
    this.state = {
      phase: 'lobby', mode: 'turns', songSet: 'mix', target: 10, maxPlay: 0, useCoins: false,
      round: 0, turnId: null, current: null, deck: [], players: [], winners: [],
      played: [], bets: [], passed: [], named: false,
      seat: null, // the player who plays on the main screen itself
      showAll: false, // the main screen shows everyone's cards
      phonesOnly: null, // no shared screen: the host plays on a phone and everyone sees the score. null = not chosen yet
      ...saved,
    };
    for (const p of this.state.players) p.coins ??= COINS.start; // games saved before coins existed
  }

  get coinsOn() {
    return this.state.useCoins && this.state.mode === 'turns';
  }

  // ---- players ----

  player(id) {
    return this.state.players.find((p) => p.id === id);
  }

  playerByToken(value) {
    return value ? this.state.players.find((p) => p.token === value) : undefined;
  }

  playerByName(name) {
    const wanted = cleanName(name).toLowerCase();
    return this.state.players.find((p) => p.name.toLowerCase() === wanted);
  }

  addPlayer(rawName) {
    const name = cleanName(rawName);
    if (!name) throw new UserError('Enter your name first.');
    if (this.playerByName(name)) throw new UserError('That name is already taken.', 409);
    if (this.state.players.length >= MAX_PLAYERS) throw new UserError(`The game is full (${MAX_PLAYERS} players).`);
    const used = new Set(this.state.players.map((p) => p.color));
    const player = {
      id: randomToken(6), token: token(), name,
      color: COLORS.find((c) => !used.has(c)) ?? COLORS[0],
      timeline: [], gap: null, locked: false, result: null, coins: COINS.start,
    };
    if (!['lobby', 'finished'].includes(this.state.phase)) player.timeline = [this.drawStarter()];
    this.state.players.push(player);
    return player;
  }

  /** Hands an existing seat to a new phone. The old phone's token stops working. */
  reissueToken(player) {
    player.token = token();
    return player;
  }

  removePlayer(id) {
    const { players } = this.state;
    const index = players.findIndex((p) => p.id === id);
    if (index < 0) return;
    const wasTurn = this.state.turnId === id;
    if (wasTurn) this.state.turnId = players[(index + 1) % players.length].id;
    players.splice(index, 1);
    if (this.state.seat === id) this.state.seat = null;
    this.state.winners = this.state.winners.filter((w) => w !== id);
    this.state.bets = this.state.bets.filter((b) => b.id !== id);
    if (!players.length) {
      this.toLobby();
      this.state.played = []; // the next group is a new lobby
    } else if (this.state.phase === 'challenge') {
      if (wasTurn) this.backToReady();
      else this.revealIfAllAnswered();
    } else if (this.state.phase === 'listening') {
      if (this.state.mode === 'turns' && wasTurn) this.backToReady();
      else this.revealIfAllLocked();
    } else if (this.state.phase === 'reveal' && wasTurn) {
      this.state.turnMoved = true;
    }
  }

  // ---- game flow ----

  configure({ mode, target, songSet, maxPlay, useCoins }) {
    if (!['lobby', 'finished'].includes(this.state.phase)) throw new UserError('Settings can only change before a game starts.');
    if (mode !== undefined) {
      if (!MODES.includes(mode)) throw new UserError('Unknown game mode.');
      this.state.mode = mode;
    }
    if (target !== undefined) {
      if (!Number.isInteger(target) || target < 3 || target > 20) throw new UserError('Choose between 3 and 20 cards.');
      this.state.target = target;
    }
    if (songSet !== undefined) {
      if (!SONG_SETS.includes(songSet)) throw new UserError('Unknown song selection.');
      this.state.songSet = songSet;
    }
    if (maxPlay !== undefined) {
      if (maxPlay !== 0 && (!Number.isInteger(maxPlay) || maxPlay < 5 || maxPlay > 600)) throw new UserError('Choose between 5 and 600 seconds, or the full song.');
      this.state.maxPlay = maxPlay;
    }
    if (useCoins !== undefined) {
      if (typeof useCoins !== 'boolean') throw new UserError('Coins are either on or off.');
      this.state.useCoins = useCoins;
    }
  }

  /** Only changes what the main screen shows, so this can also be switched during a game. */
  setShowAll(value) {
    if (typeof value !== 'boolean') throw new UserError('Showing all cards is either on or off.');
    this.state.showAll = value;
  }

  setPhonesOnly(value) {
    if (typeof value !== 'boolean') throw new UserError('Playing with only phones is either on or off.');
    this.state.phonesOnly = value;
  }

  start() {
    const s = this.state;
    if (!['lobby', 'finished'].includes(s.phase)) throw new UserError('The game has already started.');
    if (!s.players.length) throw new UserError('At least one player has to join first.');
    if (s.phonesOnly && !s.seat) throw new UserError('Enter your own name first.', 409);
    s.deck = [];
    s.current = null;
    s.unplayable = [];
    if (this.available().length <= s.players.length) {
      throw new UserError(s.played.length ? 'Almost every song has been played in this lobby. Choose other songs, or use Menu > Allow all songs again.' : 'There are not enough songs. Add more to songs.txt.', 409);
    }
    s.winners = [];
    s.turnMoved = false;
    for (const p of s.players) p.timeline = [];
    for (const p of s.players) Object.assign(p, { timeline: [this.draw()], coins: COINS.start });
    this.clearAnswers();
    s.turnId = s.players[this.random(s.players.length)].id;
    s.phase = 'ready';
  }

  /** The next song, without taking it off the deck. */
  peek() {
    if (!this.state.deck.length) this.refill();
    return this.state.deck[0];
  }

  /** Drops a song that cannot be played, for the rest of this game. */
  discard(song) {
    (this.state.unplayable ??= []).push(song.id);
    this.state.deck = this.state.deck.filter((s) => s.id !== song.id);
  }

  draw() {
    const song = this.peek();
    this.state.deck.shift();
    this.state.played.push(song.id);
    return song;
  }

  /** A card that is not played first. The top song stays put, because it may already be starting. */
  drawStarter() {
    if (this.state.deck.length < 2) this.refill();
    const song = this.state.deck.pop();
    this.state.played.push(song.id);
    return song;
  }

  /** Songs never come back in the same lobby, also not in a next game, until the host allows it. */
  forgetPlayed() {
    if (!['lobby', 'finished'].includes(this.state.phase)) throw new UserError('Finish or end this game first.');
    this.state.played = [];
  }

  hasSongs() {
    return this.state.deck.length > 0 || this.available().length > 0;
  }

  /** Songs that were not used in this lobby yet and are not in the deck or unplayable. */
  available() {
    const s = this.state;
    const used = new Set([...s.players.flatMap((p) => p.timeline), ...s.deck, ...(s.current ? [s.current] : [])].map((c) => c.id));
    for (const id of [...s.played, ...(s.unplayable ?? [])]) used.add(id);
    return this.songs.filter((song) => (s.songSet === 'mix' || song.group === s.songSet) && !used.has(song.id));
  }

  /** Shuffles the available songs in below whatever is still in the deck. */
  refill() {
    const pool = this.available();
    if (!pool.length) throw new UserError('There are no songs left. Add more to songs.txt or start a new game.');
    for (let i = pool.length - 1; i > 0; i--) {
      const j = this.random(i + 1);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    this.state.deck.push(...pool);
  }

  /** Call once the song from peek() is actually playing. */
  beginRound() {
    const s = this.state;
    if (s.phase !== 'ready') throw new UserError('Not ready for a new song.');
    if (!this.hasSongs()) return this.finishWithMostCards();
    s.current = this.draw();
    s.round += 1;
    s.phase = 'listening';
    this.clearAnswers();
  }

  clearAnswers() {
    const s = this.state;
    Object.assign(s, { bets: [], passed: [], named: false });
    for (const p of s.players) Object.assign(p, { gap: null, locked: false, result: null });
  }

  /** Without songs nobody can reach the target any more, so the longest timeline wins. */
  finishWithMostCards() {
    const { players } = this.state;
    const most = Math.max(...players.map((p) => p.timeline.length));
    this.state.winners = players.filter((p) => p.timeline.length === most).map((p) => p.id);
    this.state.phase = 'finished';
  }

  isPlacing(player) {
    return this.state.phase === 'listening' && (this.state.mode === 'everyone' || this.state.turnId === player.id);
  }

  place(player, { round, gap, lock }) {
    // The same answer again means the phone missed our reply; it already counted.
    if (round === this.state.round && player.locked && player.gap === gap) return;
    // A phone that was offline may send an answer late; never apply it to another song.
    if (round !== this.state.round || this.state.phase !== 'listening') throw new UserError('This round is already over.', 409);
    if (!this.isPlacing(player)) throw new UserError("It's not your turn.", 409);
    if (player.locked) throw new UserError('Your answer is already locked in.', 409);
    if (!Number.isInteger(gap) || gap < 0 || gap > player.timeline.length) throw new UserError('Pick a spot on your timeline.');
    player.gap = gap;
    player.locked = lock === true;
    this.revealIfAllLocked();
  }

  participants() {
    return this.state.players.filter((p) => this.state.mode === 'everyone' || p.id === this.state.turnId);
  }

  revealIfAllLocked() {
    if (!this.participants().every((p) => p.locked)) return;
    if (!this.coinsOn) return this.reveal();
    this.state.phase = 'challenge';
    this.revealIfAllAnswered();
  }

  // ---- coins ----

  /** Players who can still say that the active player is wrong. */
  challengers() {
    const s = this.state;
    if (s.phase !== 'challenge') return [];
    const active = this.player(s.turnId);
    if (s.bets.length >= active.timeline.length) return []; // every other spot is taken
    return s.players.filter((p) => p !== active && p.coins >= COINS.challenge && !s.passed.includes(p.id) && !s.bets.some((b) => b.id === p.id));
  }

  revealIfAllAnswered() {
    if (!this.challengers().length) this.reveal();
  }

  /** Bets a coin on another spot of the active player's timeline. */
  challenge(player, { round, gap }) {
    const s = this.state;
    if (round === s.round && s.bets.some((b) => b.id === player.id && b.gap === gap)) return; // a repeated request
    if (round !== s.round || s.phase !== 'challenge') throw new UserError('Too late, the answer is already out.', 409);
    if (!this.challengers().includes(player)) throw new UserError('You cannot challenge this answer.', 409);
    const active = this.player(s.turnId);
    if (!Number.isInteger(gap) || gap < 0 || gap > active.timeline.length) throw new UserError('Pick a spot on the timeline.');
    if (gap === active.gap || s.bets.some((b) => b.gap === gap)) throw new UserError('That spot is already taken. Pick another one.', 409);
    player.coins -= COINS.challenge;
    s.bets.push({ id: player.id, gap });
    this.revealIfAllAnswered();
  }

  pass(player, { round }) {
    const s = this.state;
    if (round !== s.round || !this.challengers().includes(player)) return;
    s.passed.push(player.id);
    this.revealIfAllAnswered();
  }

  /** The active player pays to get another song. */
  swapSong(player) {
    if (!this.coinsOn || !this.isPlacing(player) || player.locked) throw new UserError('You can only change the song during your own turn.', 409);
    this.pay(player, COINS.swap);
    this.backToReady();
  }

  /** Buys a card, which goes straight to the right spot. */
  buyCard(player) {
    const s = this.state;
    if (!this.coinsOn || !['ready', 'listening'].includes(s.phase) || player.locked) throw new UserError('You cannot buy a card right now.', 409);
    if (player.coins < COINS.card) throw new UserError(`A card costs ${COINS.card} coins.`, 409);
    const song = this.drawStarter();
    this.pay(player, COINS.card);
    this.insert(player, song);
    player.gap = null; // the spots have moved
    if (player.timeline.length >= s.target) {
      s.winners = [player.id];
      s.phase = 'finished';
    }
    return song;
  }

  pay(player, price) {
    if (player.coins < price) throw new UserError('You do not have enough coins.', 409);
    player.coins -= price;
  }

  insert(player, song) {
    const later = player.timeline.findIndex((c) => c.year > song.year);
    const index = later < 0 ? player.timeline.length : later;
    player.timeline.splice(index, 0, song);
    return index;
  }

  /** The table decides if the active player named both artist and title. Tapping again takes the coin back. */
  toggleNamed() {
    const s = this.state;
    const active = this.player(s.turnId);
    if (!this.coinsOn || s.phase !== 'reveal' || !active || s.turnMoved) throw new UserError('There is no coin to give right now.', 409);
    if (!s.named && active.coins >= COINS.max) throw new UserError(`${active.name} already has ${COINS.max} coins, the maximum.`, 409);
    active.coins += s.named ? -1 : 1;
    s.named = !s.named;
  }

  /** Scores the round. A chosen but unlocked spot still counts, so a dropped phone isn't punished. */
  reveal() {
    const s = this.state;
    if (!['listening', 'challenge'].includes(s.phase)) throw new UserError('There is nothing to reveal yet.');
    for (const p of this.participants()) {
      if (p.gap === null) {
        p.result = 'missed';
      } else if (fits(p.timeline, p.gap, s.current.year)) {
        p.result = 'correct';
        p.timeline.splice(p.gap, 0, s.current);
      } else {
        p.result = 'wrong';
      }
    }
    this.settleBets();
    s.winners = s.players.filter((p) => p.timeline.length >= s.target).map((p) => p.id);
    s.phase = 'reveal';
  }

  /** If the active player was wrong, the first challenger with a right spot takes the card. */
  settleBets() {
    const s = this.state;
    const active = this.player(s.turnId);
    let taken = active?.result === 'correct';
    for (const { id, gap } of s.bets) {
      const p = this.player(id);
      p.result = 'lost';
      if (taken || !fits(active.timeline, gap, s.current.year)) continue;
      taken = true;
      p.result = 'stole';
      p.gap = this.insert(p, s.current);
    }
  }

  next() {
    const s = this.state;
    if (s.phase !== 'reveal') throw new UserError('Reveal the song first.');
    if (s.winners.length) {
      s.phase = 'finished';
      return;
    }
    if (!this.state.turnMoved) this.advanceTurn();
    this.state.turnMoved = false;
    this.backToReady();
  }

  advanceTurn() {
    const { players, turnId } = this.state;
    const index = players.findIndex((p) => p.id === turnId);
    this.state.turnId = players[(index + 1) % players.length].id;
  }

  backToReady() {
    const s = this.state;
    // A song that is called off before the answer gives the bets back.
    if (s.phase === 'challenge') for (const { id } of s.bets) this.player(id).coins += COINS.challenge;
    s.phase = 'ready';
    s.current = null;
    this.clearAnswers();
  }

  /** Throws away the current song; the same player gets another one. */
  skipSong() {
    if (!['listening', 'challenge'].includes(this.state.phase)) throw new UserError('No song is playing.');
    this.backToReady();
  }

  skipTurn() {
    if (!['ready', 'listening', 'challenge'].includes(this.state.phase)) throw new UserError('There is no turn to skip.');
    this.backToReady();
    this.advanceTurn();
  }

  toLobby() {
    Object.assign(this.state, { phase: 'lobby', current: null, turnId: null, winners: [], deck: [] });
    for (const p of this.state.players) Object.assign(p, { timeline: [], coins: COINS.start });
    this.clearAnswers();
  }

  // ---- what each screen may see ----

  /** The year, artist and title stay on the server until the reveal. */
  publicSong() {
    const { phase, current } = this.state;
    if (!current || !['reveal', 'finished'].includes(phase)) return null;
    const { year, artist, title } = current;
    return { year, artist, title };
  }

  summary(isConnected) {
    const s = this.state;
    return {
      phase: s.phase, mode: s.mode, songSet: s.songSet, target: s.target, round: s.round,
      turnId: s.turnId, winners: s.winners, song: this.publicSong(), maxPlay: s.maxPlay, useCoins: s.useCoins,
      coinsOn: this.coinsOn, bets: s.bets, deciding: this.challengers().map((p) => p.id), named: s.named, played: s.played.length, phonesOnly: s.phonesOnly === true,
      players: s.players.map((p) => ({
        id: p.id, name: p.name, color: p.color, count: p.timeline.length,
        locked: p.locked, result: p.result, connected: isConnected(p.id), coins: this.coinsOn ? p.coins : null,
        ...(s.phonesOnly && { timeline: p.timeline.map(card) }), // there is no shared screen to look at
      })),
    };
  }

  hostView(isConnected) {
    const { seat, showAll, phonesOnly } = this.state;
    const seated = phonesOnly && this.player(seat);
    const view = { ...this.summary(isConnected), seat, showAll, screenChosen: phonesOnly !== null, you: seated ? this.playerView(seated, isConnected) : null };
    view.players.forEach((p, i) => {
      const { timeline, gap } = this.state.players[i];
      Object.assign(p, { timeline: timeline.map(card), gap });
    });
    return view;
  }

  playerView(player, isConnected) {
    const active = this.state.phase === 'challenge' && this.player(this.state.turnId);
    return {
      ...this.summary(isConnected),
      // Challengers pick a spot on the active player's timeline.
      ...(active && { rival: { name: active.name, timeline: active.timeline.map(card), gap: active.gap } }),
      me: {
        id: player.id, name: player.name, color: player.color, timeline: player.timeline.map(card),
        gap: player.gap, locked: player.locked, result: player.result, placing: this.isPlacing(player),
        coins: this.coinsOn ? player.coins : null,
      },
    };
  }
}

const card = ({ year, artist, title }) => ({ year, artist, title });
