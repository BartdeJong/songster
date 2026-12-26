import { answerCard, dialog, dot, h, promptCard, songCard, spotLabel, toast, WORDS } from './common.js';

function gapButton(timeline, gap, chosen, enabled, onclick) {
  const label = spotLabel(timeline, gap);
  return h('button', { class: `gap ${chosen ? 'chosen' : ''}`, 'aria-pressed': String(chosen), disabled: !enabled, onclick },
    chosen ? `♪ ${label}` : label);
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
  const note = (p) => (!p.connected ? 'Away' : phase === 'listening' && mode === 'everyone' && p.locked ? '✓' : '');
  return h('section', { class: 'scores', 'aria-label': 'Scores' },
    h('h2', {}, started ? `First to ${target}` : `Players (${list.length})`),
    h('div', { class: 'list' }, list.map((p) => {
      const lit = phase === 'finished' ? state.winners.includes(p.id) : started && mode === 'turns' && p.id === state.turnId;
      return h('button', { class: `score ${lit ? 'turn' : ''}`, disabled: !started && !manage, onclick: () => (started ? showCards(p, target, manage) : manage(p)) },
        dot(p), h('span', { class: 'name' }, p.name), note(p) && h('small', {}, note(p)), started && h('b', {}, String(p.count)));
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
  let shownAt = 0;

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

  function status() {
    const { me, phase, mode, song } = state;
    const words = WORDS[state.kind];
    const active = state.players.find((p) => p.id === state.turnId);
    const main = state.phonesOnly ? "the host's phone" : 'the iPad';
    const mine = mode === 'everyone' || state.turnId === me.id;
    const box = (kind, title, text, ...more) => h('div', { class: `status ${kind}` }, h('h2', {}, title), text && h('p', {}, text), ...more);

    if (phase === 'lobby') return box('', `Hi ${me.name}, you're in!`, `The game starts on ${main}.`);
    if (phase === 'finished') {
      const winners = state.players.filter((p) => state.winners.includes(p.id));
      const card = song && answerCard(song);
      return state.winners.includes(me.id) ? box('correct', '🏆 You won!', `You collected ${me.timeline.length} cards.`, card)
        : box('', `${winners.map((p) => p.name).join(' and ') || 'Nobody'} won`, `You collected ${me.timeline.length} cards.`, card);
    }
    if (phase === 'reveal') {
      const card = song && answerCard(song);
      if (me.result === 'correct') return box('correct', 'Right! The card is yours.', null, card);
      if (me.result === 'wrong') return box('wrong', 'Not quite.', 'This card is gone.', card);
      if (me.result === 'missed') return box('missed', 'No answer this time.', null, card);
      const verdict = { correct: `${active?.name} got it!`, wrong: `Not quite, ${active?.name}`, missed: `No answer from ${active?.name}` }[active?.result];
      return box('', verdict ?? 'The answer', null, card);
    }
    if (phase === 'ready') {
      if (mode === 'everyone') return box('', 'Get ready', isHost ? words.ready : `${words.starts} ${main}.`);
      return mine ? box('go', "It's your turn", words.ready) : box('', `${active?.name} is up`, words.others);
    }
    if (me.locked) return box('', 'Locked in', 'Waiting for the others…', promptCard(state.prompt));
    return mine ? box('go', words.ask, 'Tap the right spot on your timeline.', promptCard(state.prompt)) : box('', `${active?.name} is choosing`, 'What would you pick?', promptCard(state.prompt));
  }

  /** `controls` go below the status; `bottom` is used when this player has nothing to press there. */
  function view(next, { controls, bottom, menu } = {}) {
    state = next;
    const { me } = state;
    const open = me.placing && !me.locked && !sending;
    const items = [];
    const spot = (gap) => gapButton(me.timeline, gap, me.gap === gap, open, () => place(gap, false));
    me.timeline.forEach((song, i) => {
      if (me.placing) items.push(spot(i));
      items.push(songCard(song, ['reveal', 'finished'].includes(state.phase) && me.result === 'correct' && me.gap === i ? 'new' : ''));
    });
    if (me.placing) items.push(spot(me.timeline.length));

    if (state.phase === 'reveal' && shownRound !== state.round) {
      shownRound = state.round;
      shownAt = Date.now();
      setTimeout(redraw, 1000);
      requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    }
    // Next appears where "Lock it in" was, so a double tap must not skip the answer.
    const tooSoon = Date.now() - shownAt < 950;

    const canStart = state.phase === 'ready' && state.mode === 'turns' && state.turnId === me.id;
    const buttons = [
      me.placing && !me.locked && h('div', { class: 'bottom' },
        h('button', { class: 'primary big', disabled: me.gap === null || sending, onclick: () => place(state.me.gap, true) }, sending ? 'Sending…' : 'Lock it in')),
      canStart && h('div', { class: 'bottom' },
        h('button', { class: 'primary big', disabled: state.musicBusy, onclick: (event) => tell(event, 'play') }, state.musicBusy ? 'Starting…' : WORDS[state.kind].play)),
      state.phase === 'reveal' && h('div', { class: 'bottom' },
        h('button', { class: 'primary big', disabled: tooSoon, onclick: (event) => tell(event, 'next', { round: state.round }) }, 'Next')),
    ].filter(Boolean);
    return [h('div', { class: 'phone' },
      h('header', {}, dot({ ...me, connected: true }), me.name, h('span', { class: 'count muted' }, state.phase === 'lobby' ? '' : `${me.timeline.length} of ${state.target}`),
        menu),
      state.phonesOnly && scores(state, manage),
      status(),
      controls,
      h('div', { class: 'timeline' }, items)),
    ...(buttons.length ? buttons : [bottom].filter(Boolean))];
  }

  return { view };
}
