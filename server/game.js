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
export const SONG_SETS = ['mix', 'international', 'dutch', 'rock', 'urban', 'summer', 'foute', 'unknown', 'inventions', 'quotes', 'dutchquotes'];
/** These are played without music: a picture or a text is shown instead. */
const SILENT_SETS = { inventions: 'invention', quotes: 'quote', dutchquotes: 'quote' };
/** The mix has every song, except those that are only listed as unknown. Inventions and quotes are never mixed in. */
const inSet = (song, set) => (set === 'mix' ? !song.kind && song.groups.some((group) => group !== 'unknown') : song.groups.includes(set));
const MAX_PLAYERS = 10;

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
 * Phases: lobby -> ready -> listening -> reveal -> ready, or finished as soon as somebody has enough cards
 */
export class Game {
  constructor({ songs, saved, random = randomInt }) {
    this.songs = songs;
    this.random = random;
    this.state = {
      phase: 'lobby', mode: 'turns', songSet: 'mix', target: 10, maxPlay: 0,
      round: 0, turnId: null, current: null, deck: [], players: [], winners: [],
      played: [],
      seat: null, // the player who plays on the main screen itself
      showAll: false, // the main screen shows everyone's cards
      phonesOnly: null, // no shared screen: the host plays on a phone and everyone sees the score. null = not chosen yet
      ...saved,
    };
    // Games saved by older versions: a winner had to wait for Next, and an answer could wait for a challenge.
    if (this.state.phase === 'reveal' && this.state.winners.length) this.state.phase = 'finished';
    if (this.state.phase === 'challenge') {
      this.state.phase = 'listening';
      this.reveal();
    }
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
      timeline: [], gap: null, locked: false, result: null,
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
    if (!players.length) {
      this.toLobby();
      this.state.played = []; // the next group is a new lobby
    } else if (this.state.phase === 'listening') {
      if (this.state.mode === 'turns' && wasTurn) this.backToReady();
      else this.revealIfAllLocked();
    } else if (this.state.phase === 'reveal' && wasTurn) {
      this.state.turnMoved = true;
    }
  }

  // ---- game flow ----

  configure({ mode, target, songSet, maxPlay }) {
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
      throw new UserError(s.played.length ? 'Almost every song has been played in this lobby. Choose other songs, or use Menu > Allow all songs again.' : 'There are not enough cards in this category.', 409);
    }
    s.winners = [];
    s.turnMoved = false;
    for (const p of s.players) p.timeline = [];
    for (const p of s.players) p.timeline = [this.draw()];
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

  /** 'song', 'invention' or 'quote'. */
  kind() {
    return SILENT_SETS[this.state.songSet] ?? 'song';
  }

  hasSongs() {
    return this.state.deck.length > 0 || this.available().length > 0;
  }

  /** Songs that were not used in this lobby yet and are not in the deck or unplayable. */
  available() {
    const s = this.state;
    const used = new Set([...s.players.flatMap((p) => p.timeline), ...s.deck, ...(s.current ? [s.current] : [])].map((c) => c.id));
    for (const id of [...s.played, ...(s.unplayable ?? [])]) used.add(id);
    return this.songs.filter((song) => inSet(song, s.songSet) && !used.has(song.id));
  }

  /** Shuffles the available songs in below whatever is still in the deck. */
  refill() {
    const pool = this.available();
    if (!pool.length) throw new UserError('There are no cards left. Start a new game.');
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
    for (const p of this.state.players) Object.assign(p, { gap: null, locked: false, result: null });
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
    if (this.participants().every((p) => p.locked)) this.reveal();
  }

  /** Scores the round. A chosen but unlocked spot still counts, so a dropped phone isn't punished. */
  reveal() {
    const s = this.state;
    if (s.phase !== 'listening') throw new UserError('There is nothing to reveal yet.');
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
    s.winners = s.players.filter((p) => p.timeline.length >= s.target).map((p) => p.id);
    s.phase = s.winners.length ? 'finished' : 'reveal';
  }

  next() {
    const s = this.state;
    if (s.phase !== 'reveal') throw new UserError('Reveal the song first.');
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
    s.phase = 'ready';
    s.current = null;
    this.clearAnswers();
  }

  /** Throws away the current song; the same player gets another one. */
  skipSong() {
    if (this.state.phase !== 'listening') throw new UserError('No song is playing.');
    this.backToReady();
  }

  skipTurn() {
    if (!['ready', 'listening'].includes(this.state.phase)) throw new UserError('There is no turn to skip.');
    this.backToReady();
    this.advanceTurn();
  }

  toLobby() {
    Object.assign(this.state, { phase: 'lobby', current: null, turnId: null, winners: [], deck: [] });
    for (const p of this.state.players) p.timeline = [];
    this.clearAnswers();
  }

  // ---- what each screen may see ----

  /** The year, artist and title stay on the server until the reveal. */
  publicSong() {
    const { phase, current } = this.state;
    if (!current || !['reveal', 'finished'].includes(phase)) return null;
    const { year, artist, title, picture } = current;
    return { year, artist, title, ...(picture && { picture }) };
  }

  /** What there is to see instead of hear while placing. Never the year, and not who invented or said it. */
  prompt() {
    const { phase, current } = this.state;
    if (phase !== 'listening' || !current?.kind) return null;
    const { kind, title, picture } = current;
    return kind === 'quote' ? { title, quote: true } : { title, picture };
  }

  summary(isConnected) {
    const s = this.state;
    return {
      phase: s.phase, mode: s.mode, songSet: s.songSet, target: s.target, round: s.round,
      turnId: s.turnId, winners: s.winners, song: this.publicSong(), kind: this.kind(), prompt: this.prompt(), maxPlay: s.maxPlay,
      played: s.played.length, phonesOnly: s.phonesOnly === true,
      players: s.players.map((p) => ({
        id: p.id, name: p.name, color: p.color, count: p.timeline.length,
        locked: p.locked, result: p.result, connected: isConnected(p.id),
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
    return {
      ...this.summary(isConnected),
      me: {
        id: player.id, name: player.name, color: player.color, timeline: player.timeline.map(card),
        gap: player.gap, locked: player.locked, result: player.result, placing: this.isPlacing(player),
      },
    };
  }
}

const card = ({ year, artist, title }) => ({ year, artist, title });
