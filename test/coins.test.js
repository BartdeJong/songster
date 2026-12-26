import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fits, Game, UserError } from '../server/game.js';

const songs = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, year: 1960 + (i * 7) % 60, artist: `Artist ${i}`, title: `Song ${i}`, group: 'international' }));
const card = (year) => ({ id: `y${year}`, year, artist: 'x', title: String(year), group: 'international' });

/** A's turn, with A's timeline at 1980 and 1990 and the given song playing. */
function round(year, names = ['A', 'B', 'C']) {
  const game = new Game({ songs });
  const players = names.map((n) => game.addPlayer(n));
  game.configure({ useCoins: true });
  game.start();
  game.state.turnId = players[0].id;
  players[0].timeline = [card(1980), card(1990)];
  game.beginRound();
  game.state.current = card(year);
  return { game, players, lock: (gap) => game.place(players[0], { round: 1, gap, lock: true }) };
}

test('a challenger with the right spot takes the card when the player is wrong', () => {
  const { game, players: [a, b, c], lock } = round(1985);
  lock(0);
  assert.equal(game.state.phase, 'challenge');
  const before = b.timeline.length;
  game.challenge(b, { round: 1, gap: 1 });
  assert.throws(() => game.challenge(c, { round: 1, gap: 1 }), /already taken/);
  game.pass(c, { round: 1 });
  assert.equal(game.state.phase, 'reveal');
  assert.deepEqual([a.result, b.result, c.result], ['wrong', 'stole', null]);
  assert.deepEqual([a.timeline.length, b.timeline.length, b.coins, c.coins], [2, before + 1, 1, 2]);
  assert.equal(b.timeline[b.gap].year, 1985);
});

test('a right answer keeps the card and costs the challenger a coin', () => {
  const { game, players: [a, b, c], lock } = round(1980);
  lock(0);
  game.challenge(b, { round: 1, gap: 1 }); // same year, so this spot is right as well
  game.challenge(b, { round: 1, gap: 1 }); // repeated by a flaky phone: paid once
  game.challenge(c, { round: 1, gap: 2 });
  assert.deepEqual([a.result, b.result, c.result], ['correct', 'lost', 'lost']);
  assert.deepEqual([a.timeline.length, b.coins, c.coins], [3, 1, 1]);
});

test('without coins there is nothing to wait for, and calling the song off refunds bets', () => {
  const poor = round(1985);
  for (const p of poor.players) p.coins = 0;
  poor.lock(0);
  assert.equal(poor.game.state.phase, 'reveal');

  const { game, players: [, b], lock } = round(1985);
  lock(0);
  game.challenge(b, { round: 1, gap: 1 });
  game.skipSong();
  assert.deepEqual([game.state.phase, b.coins], ['ready', 2]);
});

test('naming the song earns one coin, up to five, and can be corrected', () => {
  const { game, players: [a, b, c], lock } = round(1985);
  lock(1);
  game.pass(b, { round: 1 });
  game.pass(c, { round: 1 });
  game.toggleNamed();
  assert.equal(a.coins, 3);
  game.toggleNamed();
  assert.equal(a.coins, 2);
  a.coins = 5;
  assert.throws(() => game.toggleNamed(), /maximum/);
});

test('coins buy another song or a card, only when affordable', () => {
  const { game, players: [a, b] } = round(1985);
  assert.throws(() => game.swapSong(b), /own turn/);
  assert.throws(() => game.buyCard(a), /3 coins/);
  a.coins = 4;
  const bought = game.buyCard(a);
  assert.ok(a.timeline.some((c) => c.id === bought.id));
  assert.ok(a.timeline.every((c, i) => !i || a.timeline[i - 1].year <= c.year));
  game.swapSong(a);
  assert.deepEqual([a.coins, game.state.phase, game.state.turnId], [0, 'ready', a.id]);
});

test('coins are off when everyone places at once', () => {
  const game = new Game({ songs });
  const [a, b] = ['A', 'B'].map((n) => game.addPlayer(n));
  game.configure({ useCoins: true, mode: 'everyone' });
  game.start();
  game.beginRound();
  for (const p of [a, b]) game.place(p, { round: 1, gap: 0, lock: true });
  assert.equal(game.state.phase, 'reveal');
  assert.equal(game.hostView(() => true).players[0].coins, null);
});

test('1000 random games with coins keep every rule', () => {
  let finished = 0;
  let stolen = 0;
  for (let seed = 0; seed < 1000; seed++) {
    let x = seed + 1;
    const roll = (n) => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return Math.floor((x / 2 ** 32) * n); };
    const game = new Game({ songs, random: roll });
    const s = game.state;
    const attempt = (action) => { try { action(); } catch (error) { if (!(error instanceof UserError)) throw error; } };
    for (let i = 0; i < 2 + roll(5); i++) game.addPlayer(`P${i}`);
    game.configure({ useCoins: true, target: 3 + roll(6) });
    game.start();
    for (let step = 0; step < 200 && !['finished', 'lobby'].includes(s.phase); step++) {
      const p = s.players[roll(s.players.length)];
      const active = game.player(s.turnId);
      const any = { round: s.round, gap: roll(active.timeline.length + 1), lock: true };
      const pick = roll(25);
      if (pick === 0) attempt(() => game.addPlayer(`N${step}`));
      else if (pick === 1 && s.players.length > 1) game.removePlayer(p.id);
      else if (pick === 2) attempt(() => game.skipTurn());
      else if (pick === 3) attempt(() => game.swapSong(p));
      else if (pick === 4) attempt(() => game.buyCard(p));
      else if (pick === 5) attempt(() => game.toggleNamed());
      else if (pick === 6) attempt(() => game.reveal());
      else if (s.phase === 'ready') game.beginRound();
      else if (s.phase === 'listening') game.place(active, any);
      else if (s.phase === 'challenge') attempt(() => (roll(3) ? game.challenge(p, any) : game.pass(p, any)));
      else {
        stolen += s.players.filter((q) => q.result === 'stole').length;
        game.next();
      }
      const where = `seed ${seed}, step ${step}`;
      const cards = s.players.flatMap((q) => q.timeline);
      assert.equal(new Set(cards.map((c) => c.id)).size, cards.length, `${where}: a card exists twice`);
      for (const q of s.players) {
        assert.ok(q.timeline.every((c, i) => fits(q.timeline.toSpliced(i, 1), i, c.year)), `${where}: timeline out of order`);
        assert.ok(q.coins >= 0 && q.coins <= 5, `${where}: ${q.coins} coins`);
      }
      assert.ok(s.phase !== 'challenge' || game.challengers().length, `${where}: waiting for nobody`);
    }
    if (s.phase === 'finished') {
      finished++;
      assert.ok(s.winners.some((id) => game.player(id).timeline.length >= s.target), `seed ${seed}: finished without a winner`);
    }
  }
  assert.ok(finished > 300 && stolen > 100, `${finished} finished, ${stolen} stolen`);
});
