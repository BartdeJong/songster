import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fits, Game, UserError } from '../server/game.js';

const makeSongs = (n) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, year: 1960 + (i * 7) % 60, artist: `Artist ${i}`, title: `Song ${i}`, groups: [i % 3 ? 'international' : 'dutch'] }));
const sorted = (cards) => cards.every((c, i) => !i || cards[i - 1].year <= c.year);
const right = (game, p) => [...Array(p.timeline.length + 1).keys()].find((gap) => fits(p.timeline, gap, game.state.current.year));

/** Repeatable random numbers, so a failing game can be replayed. */
function dice(seed) {
  let x = seed + 1;
  return (n) => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return Math.floor((x / 2 ** 32) * n);
  };
}

test('a spot is right exactly when the timeline stays in order', () => {
  const roll = dice(1);
  for (let i = 0; i < 5000; i++) {
    const line = Array.from({ length: roll(8) }, () => ({ year: 1960 + roll(20) })).sort((a, b) => a.year - b.year);
    const year = 1960 + roll(20);
    for (let gap = 0; gap <= line.length; gap++) {
      assert.equal(fits(line, gap, year), sorted(line.toSpliced(gap, 0, { year })));
    }
  }
});

test('2000 random games with joins, removals, skips and late answers keep every rule', () => {
  let finished = 0;
  for (let seed = 0; seed < 2000; seed++) {
    const roll = dice(seed);
    const game = new Game({ songs: makeSongs(60 + roll(60)), random: roll });
    const s = game.state;
    const attempt = (action) => { try { action(); } catch (error) { if (!(error instanceof UserError)) throw error; } };
    for (let i = 0; i <= roll(5); i++) game.addPlayer(`P${i}`);
    game.configure({ mode: roll(2) ? 'turns' : 'everyone', target: 3 + roll(6) });
    game.start();
    let names = 100;
    let lastRound = 0;
    for (let step = 0; step < 150 && !['finished', 'lobby'].includes(s.phase); step++) {
      const before = new Map(s.players.map((p) => [p.id, p.timeline.length]));
      const { phase, turnId } = s;
      const p = s.players[roll(s.players.length)];
      const pick = roll(20);
      if (pick === 0) attempt(() => game.addPlayer(`N${names++}`));
      else if (pick === 1 && s.players.length > 1) game.removePlayer(p.id);
      else if (pick === 2) attempt(() => game.skipSong());
      else if (pick === 3) attempt(() => game.skipTurn());
      else if (pick === 4) attempt(() => game.reveal());
      else if (pick === 5) attempt(() => game.place(p, { round: s.round - 1, gap: 0, lock: true }));
      else if (phase === 'ready') attempt(() => game.beginRound());
      else if (phase === 'listening') attempt(() => game.place(p, { round: s.round, gap: roll(p.timeline.length + 2) - (roll(9) ? 0 : 1), lock: roll(3) > 0 }));
      else game.next();

      const where = `seed ${seed}, step ${step}`;
      const cards = new Set(s.players.flatMap((q) => q.timeline.map((c) => c.id)));
      for (const q of s.players) {
        assert.ok(sorted(q.timeline), `${where}: timeline out of order`);
        assert.equal(new Set(q.timeline.map((c) => c.id)).size, q.timeline.length, `${where}: same card twice`);
        const gained = q.timeline.length - (before.get(q.id) ?? 1);
        assert.ok(gained === 0 || (gained === 1 && ['reveal', 'finished'].includes(s.phase) && q.result === 'correct'), `${where}: card gained without a right answer`);
        if (s.mode === 'turns' && gained) assert.equal(q.id, turnId, `${where}: card gained out of turn`);
      }
      assert.ok(!s.deck.some((c) => cards.has(c.id)), `${where}: a card in play is still in the deck`);
      assert.ok(s.players.some((q) => q.id === s.turnId), `${where}: turn belongs to nobody`);
      assert.ok(s.round >= lastRound);
      lastRound = s.round;
      if (s.phase === 'finished') {
        finished++;
        assert.ok(s.winners.length && s.winners.every((id) => game.player(id).timeline.length >= s.target), `${where}: finished without a winner`);
      } else {
        assert.ok(s.players.every((q) => q.timeline.length < s.target), `${where}: someone reached the target but play went on`);
      }
    }
  }
  assert.ok(finished > 300, `only ${finished} games finished`);
});

test('turns go round in a fixed order, and a late joiner is added at the end', () => {
  const game = new Game({ songs: makeSongs(100) });
  for (const n of ['A', 'B', 'C']) game.addPlayer(n);
  game.start();
  const seen = [];
  for (let i = 0; i < 8; i++) {
    if (i === 1) game.addPlayer('D');
    seen.push(game.player(game.state.turnId).name);
    game.beginRound();
    game.reveal();
    game.next();
  }
  const order = 'ABCD';
  for (let i = 2; i < seen.length; i++) assert.equal(seen[i], order[(order.indexOf(seen[i - 1]) + 1) % 4]);
});

test('all at once: everyone who reaches the target in the same round wins', () => {
  const game = new Game({ songs: makeSongs(100) });
  const players = ['A', 'B', 'C'].map((n) => game.addPlayer(n));
  game.configure({ mode: 'everyone', target: 3 });
  game.start();
  for (let round = 1; round <= 2; round++) {
    game.beginRound();
    game.place(players[0], { round, gap: right(game, players[0]), lock: true });
    game.place(players[1], { round, gap: right(game, players[1]), lock: true });
    game.reveal();
    if (round < 2) game.next();
  }
  assert.equal(game.state.phase, 'finished');
  assert.deepEqual(game.state.winners, [players[0].id, players[1].id]);
});

test('someone joining while a song is starting does not take that song', () => {
  const game = new Game({ songs: makeSongs(30) });
  game.addPlayer('A');
  game.start();
  const starting = game.peek();
  const late = game.addPlayer('B');
  assert.notEqual(late.timeline[0].id, starting.id);
  assert.equal(game.peek().id, starting.id);
});

test('sending the same locked answer twice is fine, even after the reveal', () => {
  const game = new Game({ songs: makeSongs(30) });
  const a = game.addPlayer('A');
  game.start();
  game.beginRound();
  const answer = { round: 1, gap: right(game, a), lock: true };
  game.place(a, answer);
  game.place(a, answer);
  assert.equal(a.timeline.length, 2);
});

test('when the songs run out, the player with the most cards wins', () => {
  const game = new Game({ songs: makeSongs(5) });
  const [a] = ['A', 'B'].map((n) => game.addPlayer(n));
  game.configure({ target: 10 });
  game.start();
  for (let i = 0; i < 12 && game.state.phase !== 'finished'; i++) {
    game.beginRound();
    if (game.state.phase === 'finished') break;
    const p = game.player(game.state.turnId);
    game.place(p, { round: game.state.round, gap: p === a ? right(game, p) : 0, lock: true });
    game.next();
  }
  assert.equal(game.state.phase, 'finished');
  const most = Math.max(...game.state.players.map((p) => p.timeline.length));
  assert.deepEqual(game.state.winners, game.state.players.filter((p) => p.timeline.length === most).map((p) => p.id));
});
