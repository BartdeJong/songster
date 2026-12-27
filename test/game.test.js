import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fits, Game, SONG_SETS } from '../server/game.js';
import { parseCards, parseInventions, parseQuotes } from '../server/parse-cards.js';
import { parseSongs } from '../server/parse-songs.js';

const songs = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, year: 1970 + i, artist: `Artist ${i}`, title: `Song ${i}`, groups: [i % 2 ? 'dutch' : 'international'] }));
const right = (game, p) => [...Array(p.timeline.length + 1).keys()].find((gap) => fits(p.timeline, gap, game.state.current.year));
const wrong = (game, p) => [...Array(p.timeline.length + 1).keys()].find((gap) => !fits(p.timeline, gap, game.state.current.year));

function setup(names, settings = {}) {
  const game = new Game({ songs });
  const players = names.map((n) => game.addPlayer(n));
  game.configure(settings);
  game.start();
  return { game, players };
}

test('the real lists are valid and every category is large enough', () => {
  const read = (name) => readFileSync(new URL(`../${name}.txt`, import.meta.url), 'utf8');
  const list = parseCards({ songs: read('songs'), inventions: read('inventions'), quotes: read('quotes') });
  assert.ok(list.length > 350);
  for (const set of SONG_SETS.filter((s) => s !== 'mix')) {
    assert.ok(list.filter((s) => s.groups.includes(set)).length >= 70, `${set} has too few songs`);
  }
  assert.deepEqual([...new Set(list.flatMap((s) => s.groups))].filter((g) => !SONG_SETS.includes(g)), []);
  assert.throws(() => parseSongs('Artist | 1999 | Title'), /line 1/);
});

test('a song can be in several categories, and the mix leaves out unknown songs', () => {
  const list = parseSongs('[dutch]\n1973 | A | One\n[rock]\n1973 | A | One\n1980 | B | Two\n[unknown]\n1990 | C | Three');
  assert.deepEqual(list.map((s) => s.groups), [['dutch', 'rock'], ['rock'], ['unknown']]);
  const titles = (songSet) => new Game({ songs: list, saved: { songSet } }).available().map((s) => s.title);
  assert.deepEqual(titles('dutch'), ['One']);
  assert.deepEqual(titles('rock'), ['One', 'Two']);
  assert.deepEqual(titles('unknown'), ['Three']);
  assert.deepEqual(titles('mix'), ['One', 'Two']);
  assert.throws(() => parseSongs('1973 | A | One\n1974 | A | One'), /line 2.*1973/);
});

test('inventions and quotes show what to place, but never the answer', () => {
  const cards = [
    ...parseInventions(Array.from({ length: 5 }, (_, i) => `${1800 + i} | Inventor ${i} | Thing ${i} | https://example.org/${i}.jpg`).join('\n')),
    ...parseQuotes(Array.from({ length: 5 }, (_, i) => `${1900 + i} | Speaker ${i} | Words ${i}`).join('\n')),
    ...parseQuotes(`[dutch]\n${Array.from({ length: 5 }, (_, i) => `${1950 + i} | Spreker ${i} | Woorden ${i}`).join('\n')}`),
  ];
  assert.throws(() => parseQuotes('Speaker | 1900 | Words'), /quotes.txt line 1/);
  for (const [songSet, kind] of [['inventions', 'invention'], ['quotes', 'quote'], ['dutchquotes', 'quote']]) {
    const game = new Game({ songs: cards });
    const player = game.addPlayer('A');
    game.configure({ songSet });
    game.start();
    game.beginRound();
    const view = game.playerView(player, () => true);
    const { current } = game.state;
    assert.equal(view.kind, kind);
    assert.equal(view.song, null);
    assert.deepEqual(view.prompt, kind === 'quote' ? { title: current.title, quote: true } : { title: current.title, picture: current.picture });
    game.reveal();
    assert.equal(game.summary(() => true).prompt, null);
    assert.equal(game.publicSong().year, current.year);
    assert.equal(game.publicSong().artist, current.artist);
  }
  assert.equal(new Game({ songs: cards }).available().length, 0); // never in the mix
});

test('Dutch quotes have their own category and are also in all quotes', () => {
  const cards = parseQuotes('1969 | Neil | One small step\n[dutch]\n2001 | Máxima | Een beetje dom');
  const titles = (songSet) => new Game({ songs: cards, saved: { songSet } }).available().map((s) => s.title);
  assert.deepEqual(titles('quotes'), ['One small step', 'Een beetje dom']);
  assert.deepEqual(titles('dutchquotes'), ['Een beetje dom']);
});

test('inventions can be from before the year 1000', () => {
  const years = (text) => parseInventions(text).map((c) => c.year);
  assert.deepEqual(years('3500 BC | A | Wheel\n105 AD | B | Paper\n1876 | C | Telephone'), [-3500, 105, 1876]);
  for (const typo of ['187', '-3500', '0 BC', '3500 bc', '18760', '']) assert.throws(() => years(`${typo} | A | Thing`), /line 1/);
  const line = [{ year: -3500 }, { year: 105 }];
  assert.deepEqual([0, 1, 2].map((g) => fits(line, g, -500)), [false, true, false]);
});

test('equal years fit on either side', () => {
  const line = [{ year: 1980 }, { year: 1990 }];
  assert.deepEqual([0, 1, 2].map((g) => fits(line, g, 1980)), [true, true, false]);
  assert.deepEqual([0, 1, 2].map((g) => fits(line, g, 1985)), [false, true, false]);
});

test('a right answer earns the card, a wrong one does not, and turns rotate', () => {
  const { game } = setup(['A', 'B']);
  const first = game.player(game.state.turnId);
  game.beginRound();
  game.place(first, { round: 1, gap: right(game, first), lock: true });
  assert.equal(game.state.phase, 'reveal');
  assert.equal(first.result, 'correct');
  assert.equal(first.timeline.length, 2);
  game.next();
  const second = game.player(game.state.turnId);
  assert.notEqual(second.id, first.id);
  game.beginRound();
  game.place(second, { round: 2, gap: wrong(game, second), lock: true });
  assert.equal(second.result, 'wrong');
  assert.equal(second.timeline.length, 1);
});

test('all at once: reveals when everyone has locked in', () => {
  const { game, players: [a, b] } = setup(['A', 'B'], { mode: 'everyone' });
  game.beginRound();
  game.place(a, { round: 1, gap: right(game, a), lock: true });
  assert.equal(game.state.phase, 'listening');
  game.place(b, { round: 1, gap: wrong(game, b), lock: true });
  assert.equal(game.state.phase, 'reveal');
  assert.deepEqual([a.result, b.result], ['correct', 'wrong']);
});

test('a late answer never counts for another song', () => {
  const { game } = setup(['A']);
  game.beginRound();
  const player = game.state.players[0];
  assert.throws(() => game.place(player, { round: 0, gap: 0, lock: true }), /already over/);
  assert.equal(player.gap, null);
});

test('an unlocked choice still counts when the host reveals', () => {
  const { game, players: [a] } = setup(['A', 'B'], { mode: 'everyone' });
  game.beginRound();
  game.place(a, { round: 1, gap: right(game, a), lock: false });
  game.reveal();
  assert.deepEqual(game.state.players.map((p) => p.result), ['correct', 'missed']);
});

test('reaching the target finishes the game at once', () => {
  const { game, players: [a] } = setup(['A'], { target: 3 });
  for (let round = 1; round <= 2; round++) {
    game.beginRound();
    game.place(a, { round, gap: right(game, a), lock: true });
    if (round < 2) game.next();
  }
  assert.equal(game.state.phase, 'finished');
  assert.deepEqual(game.state.winners, [a.id]);
  assert.equal(game.playerView(a, () => true).song.title, game.state.current.title);
  const saved = { ...structuredClone(game.state), phase: 'reveal' }; // how older versions waited for Next
  assert.equal(new Game({ songs, saved }).state.phase, 'finished');
});

test('removing players mid-game keeps the turn order intact', () => {
  const { game } = setup(['A', 'B', 'C']);
  const ids = game.state.players.map((p) => p.id);
  const after = (id, n = 1) => ids[(ids.indexOf(id) + n) % 3];
  const active = game.state.turnId;
  game.beginRound();
  game.reveal();
  game.removePlayer(active);
  game.next();
  assert.equal(game.state.turnId, after(active));
  game.beginRound();
  game.removePlayer(game.state.turnId);
  assert.equal(game.state.phase, 'ready');
  assert.equal(game.state.turnId, after(active, 2));
  game.removePlayer(game.state.turnId);
  assert.equal(game.state.phase, 'lobby');
});

test('song selection is respected, and no song comes back in the same lobby', () => {
  const { game, players: [a] } = setup(['A'], { songSet: 'dutch' });
  const seen = new Set([a.timeline[0].id]);
  const play = (times) => {
    for (let i = 0; i < times; i++) {
      game.beginRound();
      const { id, groups } = game.state.current;
      assert.deepEqual(groups, ['dutch']);
      assert.ok(!seen.has(id));
      seen.add(id);
      game.skipSong();
    }
  };
  play(9);
  game.toLobby();
  game.start(); // a next game in the same lobby
  assert.ok(!seen.has(a.timeline[0].id));
  seen.add(a.timeline[0].id);
  play(9);
  assert.equal(seen.size, 20);
  game.beginRound();
  assert.equal(game.state.phase, 'finished');
  assert.throws(() => game.start(), /already|played in this lobby/);
  game.forgetPlayed();
  game.start();
  assert.equal(game.state.phase, 'ready');
});

test('a new group starts with all songs again', () => {
  const { game, players: [a] } = setup(['A']);
  assert.equal(game.state.played.length, 1);
  game.removePlayer(a.id);
  assert.equal(game.state.played.length, 0);
});

test('a game saved by an older version still loads', () => {
  const { game } = setup(['A']);
  const saved = structuredClone(game.state);
  for (const key of ['played', 'maxPlay']) delete saved[key];
  const again = new Game({ songs, saved });
  again.beginRound();
  assert.equal(again.hostView(() => true).maxPlay, 0);

  // Older versions had coins, with which others could challenge an answer before the reveal.
  again.place(again.state.players[0], { round: 1, gap: right(again, again.state.players[0]), lock: false });
  const challenged = new Game({ songs, saved: { ...structuredClone(again.state), phase: 'challenge', useCoins: true, bets: [] } });
  assert.deepEqual([challenged.state.phase, challenged.state.players[0].result], ['reveal', 'correct']);
});

test('several artists are shown together', () => {
  const [duo, trio] = parseSongs('1981 | Queen; David Bowie | Under Pressure\n2019 | A; B; C | D');
  assert.deepEqual([duo.artist, duo.artists, trio.artist], ['Queen & David Bowie', ['Queen', 'David Bowie'], 'A, B & C']);
});

test('nobody sees the answer before the reveal', () => {
  const { game, players: [a] } = setup(['A']);
  game.beginRound();
  const { title, id } = game.state.current;
  for (const view of [game.hostView(() => true), game.playerView(a, () => true)]) {
    assert.equal(view.song, null);
    assert.ok(!JSON.stringify(view).includes(`"${title}"`) && !JSON.stringify(view).includes(id + '"'));
    assert.ok(!JSON.stringify(view).includes(a.token));
  }
});
