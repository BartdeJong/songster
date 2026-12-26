import { coin, dialog, dot, h, songCard, spotLabel, toast } from './common.js';

function gapButton(timeline, gap, chosen, enabled, onclick, owner) {
  const label = spotLabel(timeline, gap);
  return h('button', { class: `gap ${chosen ? 'chosen' : ''}`, 'aria-pressed': String(chosen), disabled: !enabled, onclick },
    owner ? `${owner}: ${label.toLowerCase()}` : chosen ? `♪ ${label}` : label);
}

function showCards(player, target, manage) {
  const el = dialog(`${player.name}: ${player.count} of ${target}`,
    h('div', { class: 'timeline' }, player.timeline.map((song) => songCard(song))),
    manage && h('div', { class: 'list' }, h('button', { onclick: () => { el.close(); manage(player); } }, 'Switch phone or remove')));
}

/** Everyone's score, for when there is no shared screen. Tap somebody to see their cards. */
export function scores(state, manage) {
  const { phase, mode, target } = state;
  const started = phase !== 'lobby';
  const list = phase === 'finished' ? [...state.players].sort((a, b) => b.count - a.count) : state.players;
  const note = (p) => (!p.connected ? 'Away' : phase === 'listening' && mode === 'everyone' && p.locked ? '✓' : state.deciding.includes(p.id) ? '…' : '');
  return h('section', { class: 'scores', 'aria-label': 'Scores' },
    h('h2', {}, started ? `First to ${target}` : `Players (${list.length})`),
    h('div', { class: 'list' }, list.map((p) => {
      const lit = phase === 'finished' ? state.winners.includes(p.id) : started && mode === 'turns' && p.id === state.turnId;
      return h('button', { class: `score ${lit ? 'turn' : ''}`, disabled: !started && !manage, onclick: () => (started ? showCards(p, target, manage) : manage(p)) },
        dot(p), h('span', { class: 'name' }, p.name), note(p) && h('small', {}, note(p)), started && p.coins !== null && coin(p.coins), started && h('b', {}, String(p.count)));
    })));
}

/**
 * What one player sees on a phone. The host's phone uses it as well, with extra buttons.
 * send(action, body) passes an action on to the game, redraw() shows the view again.
 */
export function createPhone({ send, redraw, manage, isHost = false }) {
  let state;
  let sending = false;
  let shownRound;
  let bet = null; // { round, gap }: the spot this phone is about to challenge with

  /** Locking is safe to repeat: the game ignores answers for a finished round. */
  async function place(gap, lock) {
    if (sending) return;
    sending = lock;
    state.me.gap = gap;
    redraw();
    const body = { round: state.round, gap, lock };
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          await send('place', body);
          break;
        } catch (error) {
          if (error.status || attempt >= 4 || !lock) throw error;
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    } catch (error) {
      if (error.status) toast(error.message);
      else if (lock) toast('No connection. Tap "Lock it in" again once you are back online.');
    } finally {
      sending = false;
      redraw();
    }
  }

  async function tell(event, action, body) {
    event.target.disabled = true;
    try {
      return await send(action, body);
    } catch (error) {
      toast(error.status ? error.message : 'No connection with the game.');
      redraw();
      return null;
    }
  }

  async function buyCard(event) {
    if (!confirm('Buy a card for 3 coins? It goes to the right spot by itself.')) return;
    const card = (await tell(event, 'buy'))?.card;
    if (card) toast(`New card: ${card.year}, ${card.title} by ${card.artist}`);
  }

  function status() {
    const { me, phase, mode, song } = state;
    const active = state.players.find((p) => p.id === state.turnId);
    const main = state.phonesOnly ? "the host's phone" : 'the iPad';
    const mine = mode === 'everyone' || state.turnId === me.id;
    const box = (kind, title, text, ...more) => h('div', { class: `status ${kind}` }, h('h2', {}, title), text && h('p', {}, text), ...more);

    if (phase === 'lobby') return box('', `Hi ${me.name}, you're in!`, `The game starts on ${main}.`);
    if (phase === 'finished') {
      const winners = state.players.filter((p) => state.winners.includes(p.id));
      return state.winners.includes(me.id) ? box('correct', 'You won!', `You collected ${me.timeline.length} cards.`)
        : box('', `${winners.map((p) => p.name).join(' and ') || 'Nobody'} won`, `You collected ${me.timeline.length} cards.`);
    }
    if (phase === 'reveal') {
      const card = song && songCard(song);
      if (me.result === 'correct') return box('correct', 'Right! The card is yours.', null, card);
      if (me.result === 'wrong') return box('wrong', 'Not quite.', 'This card is gone.', card);
      if (me.result === 'stole') return box('stole', `You take ${active?.name}'s card!`, null, card);
      if (me.result === 'lost') return box('lost', 'Challenge lost.', 'Your coin is gone.', card);
      if (me.result === 'missed') return box('missed', 'No answer this time.', null, card);
      const thief = state.players.find((p) => p.result === 'stole');
      const verdict = thief ? `${thief.name} takes the card!`
        : { correct: `${active?.name} got it!`, wrong: `Not quite, ${active?.name}`, missed: `No answer from ${active?.name}` }[active?.result];
      return box('', verdict ?? 'The answer', null, card);
    }
    if (phase === 'ready') {
      if (mode === 'everyone') return box('', 'Get ready', isHost ? 'Start the song when everyone is quiet.' : `The next song starts on ${main}.`);
      return mine ? box('go', "It's your turn", 'Start the song when everyone is quiet.') : box('', `${active?.name} is up`, 'Listen along!');
    }
    if (phase === 'challenge' && !mine) {
      if (state.deciding.includes(me.id)) return box('go', `Is ${active?.name} right?`, 'If not, pick the right spot for 1 coin. The first to be right takes the card.');
      return state.bets.some((b) => b.id === me.id) ? box('', 'Challenge!', 'Waiting for the others…') : box('', `${active?.name} has chosen`, 'Waiting for the others…');
    }
    if (me.locked) return box('', 'Locked in', phase === 'challenge' ? 'The others may challenge you now…' : 'Waiting for the others…');
    return mine ? box('go', 'When did this song come out?', 'Tap the right spot on your timeline.') : box('', `${active?.name} is choosing`, 'What would you pick?');
  }

  /** `controls` go below the status; `bottom` is used when this player has nothing to press there. */
  function view(next, { controls, bottom, menu } = {}) {
    state = next;
    const { me } = state;
    const open = me.placing && !me.locked && !sending;
    const { rival } = state;
    const deciding = state.deciding.includes(me.id);
    const isFree = (gap) => gap !== rival.gap && !state.bets.some((b) => b.gap === gap);
    if (bet && (!deciding || bet.round !== state.round || !isFree(bet.gap))) bet = null; // somebody else was first
    const items = [];
    if (deciding) {
      // A challenge is about the active player's timeline, not your own.
      const spot = (gap) => {
        const owner = gap === rival.gap ? rival.name : state.players.find((p) => state.bets.some((b) => b.gap === gap && b.id === p.id))?.name;
        return gapButton(rival.timeline, gap, bet?.gap === gap, isFree(gap), () => { bet = { round: state.round, gap }; redraw(); }, owner);
      };
      items.push(h('h2', {}, `${rival.name}'s timeline`));
      rival.timeline.forEach((song, i) => items.push(spot(i), songCard(song)));
      items.push(spot(rival.timeline.length));
    } else {
      const spot = (gap) => gapButton(me.timeline, gap, me.gap === gap, open, () => place(gap, false));
      me.timeline.forEach((song, i) => {
        if (me.placing) items.push(spot(i));
        items.push(songCard(song, state.phase === 'reveal' && ['correct', 'stole'].includes(me.result) && me.gap === i ? 'new' : ''));
      });
      if (me.placing) items.push(spot(me.timeline.length));
    }
    const canBuy = me.coins >= 3 && ['ready', 'listening'].includes(state.phase) && !me.locked && !sending;
    const canSwap = me.coins >= 1 && open;

    const canStart = state.phase === 'ready' && state.mode === 'turns' && state.turnId === me.id;
    const buttons = [
      me.placing && !me.locked && h('div', { class: 'bottom' },
        h('button', { class: 'primary big', disabled: me.gap === null || sending, onclick: () => place(state.me.gap, true) }, sending ? 'Sending…' : 'Lock it in')),
      deciding && h('div', { class: 'bottom two' },
        h('button', { class: 'big', onclick: (event) => tell(event, 'pass', { round: state.round }) }, 'Pass'),
        h('button', { class: 'primary big', disabled: !bet, onclick: (event) => tell(event, 'challenge', bet) }, 'Challenge ', coin(1))),
      canStart && h('div', { class: 'bottom' },
        h('button', { class: 'primary big', disabled: state.musicBusy, onclick: (event) => tell(event, 'play') }, state.musicBusy ? 'Starting…' : 'Play the song')),
    ].filter(Boolean);
    if (state.phase === 'reveal' && shownRound !== state.round) {
      shownRound = state.round;
      requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    }
    return [h('div', { class: 'phone' },
      h('header', {}, dot({ ...me, connected: true }), me.name, h('span', { class: 'count muted' }, state.phase === 'lobby' ? '' : `${me.timeline.length} of ${state.target}`),
        state.phase !== 'lobby' && me.coins !== null && coin(me.coins), menu),
      state.phonesOnly && scores(state, manage),
      status(),
      controls,
      (canBuy || canSwap) && h('div', { class: 'extras' },
        canSwap && h('button', { onclick: (event) => tell(event, 'swap') }, 'Other song ', coin(1)),
        canBuy && h('button', { onclick: buyCard }, 'Buy a card ', coin(3))),
      h('div', { class: 'timeline' }, items)),
    ...(buttons.length ? buttons : [bottom].filter(Boolean))];
  }

  return { view };
}
