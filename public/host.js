import { coin, dialog, dot, h, songCard, spotLabel, toast } from './common.js';
import { createPhone, scores } from './phone.js';
import { live, qr, readHostKey, request, setupLink } from './transport.js';

const app = document.querySelector('#app');
const offline = document.querySelector('#offline');
const key = readHostKey();
let state;
let joinUrl = '';
let bet = null; // { round, gap }: the spot the player on this iPad is about to challenge with

/** Scope 'host' runs the game, 'seat' plays along as the player on this iPad. */
async function act(action, body = {}, scope = 'host') {
  try {
    return await request(`/api/${scope}/${action}`, { body, headers: { 'x-key': key }, timeout: 60_000 });
  } catch (error) {
    toast(error.status ? error.message : 'No connection with the game.');
    return null;
  }
}

const button = (label, action, kind = '', body, scope) => h('button', {
  class: kind, onclick: async (event) => { event.target.disabled = true; await act(action, body, scope); event.target.disabled = false; },
}, label);

/** What the screen running the game is called. */
const here = () => (state.phonesOnly ? 'this phone' : 'this iPad');

// ---- dialogs ----

async function chooseDevice() {
  const list = h('div', { class: 'list' }, h('p', { class: 'muted' }, 'Looking for devices…'));
  const el = dialog('Where should the music play?', h('p', { class: 'muted' }, 'Missing one? Open Spotify there, play anything for a second, then refresh.'), list);
  const load = async () => {
    try {
      const { devices } = await request(`/api/host/devices?key=${key}`);
      list.replaceChildren(
        ...devices.map((d) => h('button', { onclick: async () => { if (await act('device', { id: d.id })) el.close(); } }, `${d.name} (${d.type})`)),
        !devices.length ? h('p', {}, 'No Spotify devices are awake.') : '',
        h('a', { class: 'button', href: 'spotify:' }, `Open Spotify on ${here()}`),
        h('button', { onclick: load }, 'Refresh'));
    } catch (error) {
      list.replaceChildren(h('p', {}, error.status ? error.message : 'No connection with the game.'), h('button', { onclick: load }, 'Try again'));
    }
  };
  load();
}

/** The person holding this screen joins without another phone. */
function joinHere() {
  const name = h('input', { maxlength: 16, placeholder: 'Your name', 'aria-label': 'Your name', autocomplete: 'off', enterkeyhint: 'go' });
  const problem = h('p', { class: 'danger', role: 'alert' });
  const el = dialog(`Play on ${here()}`,
    h('p', { class: 'muted' }, state.phonesOnly ? 'You play and run the game on this phone.' : 'You place your songs right here on the main screen. No phone needed.'),
    h('form', { class: 'form', onsubmit: async (event) => {
      event.preventDefault();
      try {
        await request('/api/host/join', { body: { name: name.value }, headers: { 'x-key': key } });
        el.close();
      } catch (error) {
        problem.textContent = error.status ? error.message : 'No connection with the game.';
      }
    } }, name, problem, h('button', { class: 'primary big' }, 'Join')));
  name.focus();
}

function showPlayer(player) {
  const el = dialog(player.name,
    h('p', { class: 'muted' }, player.id === state.seat ? `${player.name} plays on ${here()}. Rather use another phone? Scan this to continue there.`
      : `Lost the game, or switching phones? Scan this to continue as ${player.name}.`),
    h('img', { class: 'qr', src: qr(key, player.id), alt: `Personal code for ${player.name}` }),
    h('button', { class: 'danger', onclick: async () => {
      if (confirm(`Remove ${player.name} and their cards?`) && await act('remove', { id: player.id })) el.close();
    } }, 'Remove from game'));
}

function showMenu() {
  const { phase } = state;
  const item = (label, action, question, kind, body) => h('button', { class: kind ?? '', onclick: async () => {
    if ((!question || confirm(question)) && await act(action, body)) el.close();
  } }, label);
  const el = dialog('Game menu', h('div', { class: 'list' },
    ['listening', 'challenge'].includes(phase) && item('Skip this song', 'skipSong'),
    ['ready', 'listening', 'challenge'].includes(phase) && state.mode === 'turns' && item('Skip this turn', 'skipTurn'),
    phase !== 'lobby' && !state.phonesOnly && item(state.showAll ? "Show one player's cards" : "Show everyone's cards", 'showAll', null, '', { showAll: !state.showAll }),
    phase !== 'lobby' && !state.seat && h('button', { onclick: () => { el.close(); joinHere(); } }, `Play on ${here()}`),
    state.phonesOnly && phase !== 'lobby' && h('button', { onclick: () => { el.close(); showJoinCode(); } }, 'Join code'),
    h('button', { onclick: () => { el.close(); chooseDevice(); } }, 'Change music device'),
    setupLink && ['lobby', 'finished'].includes(phase) && h('a', { class: 'button', href: setupLink }, 'Spotify setup'),
    ['lobby', 'finished'].includes(phase) && item(state.phonesOnly ? 'Use this as a screen for everyone' : 'Play with only phones', 'phonesOnly', null, '', { phonesOnly: !state.phonesOnly }),
    ['lobby', 'finished'].includes(phase) && state.played > 0
      && item('Allow all songs again', 'forgetPlayed', `${state.played} songs were already used in this lobby. Allow them again?`),
    phase !== 'lobby' && item('End this game', 'lobby', 'End this game? Everyone stays in, but the cards are cleared.', 'danger')));
}

const showJoinCode = () => dialog('Join or come back', h('img', { class: 'qr', src: qr(key), alt: 'Join code' }), h('p', { class: 'url' }, joinUrl));

// ---- screens ----

const options = (label, field, list, { disabled = false, action = 'configure' } = {}) => h('div', {}, h('b', {}, label), h('div', { class: 'options' },
  list.map(([value, text]) => h('button', { 'aria-pressed': String(state[field] === value && !disabled), disabled, onclick: () => act(action, { [field]: value }) }, text))));

const joinCode = () => h('div', { class: 'join' }, h('h1', {}, 'Scan to join'), h('img', { class: 'qr', src: qr(key), alt: 'Join code' }),
  h('p', { class: 'muted' }, joinUrl.replace(/^https?:\/\//, '')));

function startButton() {
  if (!state.music.connected) {
    return setupLink ? h('a', { class: 'button primary big', href: setupLink }, 'Connect Spotify') : h('p', {}, 'Spotify is not connected yet. Open the setup page on the PC.');
  }
  if (!state.music.device) return h('button', { class: 'primary big', onclick: chooseDevice }, 'Choose music device');
  if (state.phonesOnly && !state.seat) return h('button', { class: 'primary big', onclick: joinHere }, 'Enter your name');
  return h('button', { class: 'primary big', disabled: !state.players.length, onclick: () => act('start') }, state.players.length ? 'Start the game' : 'Waiting for players');
}

const gameOptions = () => [
  options('How to play', 'mode', [['turns', 'Take turns'], ['everyone', 'All at once']]),
  options('Songs', 'songSet', [['mix', 'Mix'], ['international', 'International'], ['dutch', 'Dutch']]),
  options('Cards to win', 'target', [[5, '5'], [8, '8'], [10, '10'], [15, '15']]),
  options('Maximum play time', 'maxPlay', [[20, '20 s'], [30, '30 s'], [60, '60 s'], [0, 'Full']]),
];
const coinOption = () => options(state.mode === 'turns' ? 'Hitster coins' : 'Coins (turns only)', 'useCoins', [[false, 'Off'], [true, 'On']], { disabled: state.mode !== 'turns' });

const lobby = () => h('div', { class: 'lobby-grid' },
  joinCode(),
  h('div', { class: 'settings' }, gameOptions(),
    h('div', { class: 'pair' }, coinOption(), options('Cards on screen', 'showAll', [[false, 'One'], [true, 'All']], { action: 'showAll' })),
    startButton()));

// ---- buttons that run a round ----

const playButton = () => h('button', { class: 'primary big', disabled: state.music.busy, onclick: () => act('play') }, state.music.busy ? 'Starting…' : 'Play the song');
const songButtons = () => [
  state.music.playing ? button('Pause', 'pause') : !state.music.over && button('Resume', 'resume'), button(state.phonesOnly ? 'Restart song' : 'Play from the start', 'replay'), button('Reveal now', 'reveal')];
const nextButton = () => (state.music.busy ? h('button', { class: 'primary big', disabled: true }, 'Starting…')
  : button(state.winners.length ? 'See the winner' : 'Next', 'next', 'primary big'));
const finishButtons = () => [button('Play again', 'start', 'primary big'), button('Back to lobby', 'lobby', 'big')];
function namedButton() {
  const active = state.players.find((p) => p.id === state.turnId);
  return state.coinsOn && active && (state.named || active.coins < 5)
    && button(state.named ? `✓ ${active.name} got a coin` : 'Named artist + title: +1 coin', 'named', state.named ? 'given' : '');
}

// ---- the player on this iPad ----

const seated = () => state.players.find((p) => p.id === state.seat);
const isPlacing = (p) => state.phase === 'listening' && !p.locked && (state.mode === 'everyone' || state.turnId === p.id);
const isDeciding = (p) => state.deciding.includes(p.id);

/** An unlocked spot already counts, just like on a phone. */
async function place(gap, lock) {
  const me = seated();
  const before = me.gap;
  me.gap = gap;
  render();
  if (await act('place', { round: state.round, gap, lock }, 'seat')) return;
  me.gap = before;
  render();
}

/** What tapping a spot on this timeline does, if the player on this iPad may pick one now. */
function picker(player) {
  const me = seated();
  if (!me) return null;
  if (player === me && isPlacing(me)) return { chosen: me.gap, choose: (gap) => place(gap, false) };
  if (player.id === state.turnId && isDeciding(me)) return { chosen: bet?.gap, choose: (gap) => { bet = { round: state.round, gap }; render(); } };
  return null;
}

async function buyCard() {
  if (!confirm('Buy a card for 3 coins? It goes to the right spot by itself.')) return;
  const card = (await act('buy', {}, 'seat'))?.card;
  if (card) toast(`New card: ${card.year}, ${card.title} by ${card.artist}`);
}

function seatActions() {
  const me = seated();
  if (!me) return null;
  const { round, coinsOn, phase } = state;
  const placing = isPlacing(me);
  const actions = [
    coinsOn && placing && me.coins >= 1 && button(['Other song ', coin(1)], 'swap', '', {}, 'seat'),
    coinsOn && me.coins >= 3 && ['ready', 'listening'].includes(phase) && !me.locked && h('button', { onclick: buyCard }, 'Buy a card ', coin(3)),
    placing && h('button', { class: 'primary big', disabled: me.gap === null, onclick: () => place(seated().gap, true) }, me.gap === null ? 'Tap a spot' : 'Lock it in'),
    isDeciding(me) && button('Pass', 'pass', 'big', { round }, 'seat'),
    isDeciding(me) && h('button', { class: 'primary big', disabled: !bet, onclick: () => act('challenge', bet, 'seat') }, 'Challenge ', coin(1)),
  ].filter(Boolean);
  return actions.length > 0 && h('div', { class: 'actions mine' }, h('span', { class: 'who' }, dot(me), me.name), actions);
}

// ---- timelines ----

function timeline(player) {
  if (!player) return null;
  const { phase } = state;
  const right = phase === 'reveal' && ['correct', 'stole'].includes(player.result);
  // When everybody places at once, the others must not see a choice before the answer.
  const secret = phase === 'listening' && state.mode === 'everyone' && player.id !== state.seat;
  // The spots picked by the player and by challengers. A right answer already has its card there.
  const marks = new Map();
  if (!right && !secret && ['listening', 'challenge', 'reveal'].includes(phase)) {
    if (player.gap !== null) marks.set(player.gap, h('div', { class: 'here', style: { '--color': player.color } }, h('b', {}, phase === 'reveal' ? '✕' : '♪'), h('span', {}, player.name)));
    for (const { id, gap } of player.id === state.turnId ? state.bets : []) {
      const p = state.players.find((q) => q.id === id);
      if (p) marks.set(gap, h('div', { class: 'here', style: { '--color': p.color } }, h('b', {}, phase === 'reveal' ? (p.result === 'stole' ? '✓' : '✕') : '?'), h('span', {}, p.name)));
    }
  }
  const pick = picker(player);
  if (pick) {
    const last = player.timeline.length;
    const slot = (gap) => {
      const chosen = pick.chosen === gap;
      const taken = player.id !== state.seat && marks.has(gap);
      return h('button', { class: `slot ${chosen ? 'chosen' : ''} ${gap === last ? 'after' : ''}`, disabled: taken, 'aria-pressed': String(chosen),
        'aria-label': spotLabel(player.timeline, gap), onclick: () => pick.choose(gap) }, taken ? '✕' : chosen ? '♪' : '+');
    };
    return h('div', { class: 'cards pick' }, player.timeline.map((song, i) => h('div', { class: 'cell' }, slot(i), songCard(song), i === last - 1 && slot(last))));
  }
  const items = [];
  for (let i = 0; i <= player.timeline.length; i++) {
    if (marks.has(i)) items.push(marks.get(i));
    if (i < player.timeline.length) items.push(songCard(player.timeline[i], right && player.gap === i ? 'new' : ''));
  }
  return h('div', { class: 'cards' }, items);
}

/** Every player's timeline at the same time, one row each. */
const board = () => h('div', { class: `board ${state.players.length > 5 ? 'many' : ''}` }, state.players.map((p) => {
  const turn = state.phase === 'finished' ? state.winners.includes(p.id) : state.mode === 'turns' && p.id === state.turnId;
  const note = noteFor(p);
  // With many players there is only room for either the score or what somebody is doing.
  const acting = ['Choosing…', 'Locked in', 'Deciding…', 'Challenges!'].includes(note);
  return h('div', { class: `row ${turn ? 'turn' : ''} ${picker(p) ? 'picking' : ''}` },
    h('button', { class: `owner ${acting ? 'acting' : ''}`, onclick: () => showPlayer(p) },
      h('span', { class: 'line' }, dot(p), h('span', { class: 'name' }, p.name)),
      h('span', { class: 'line' }, h('b', {}, `${p.count}/${state.target}`), p.coins !== null && coin(p.coins), h('small', {}, note))),
    timeline(p));
}));

function fitCards() {
  const boxes = [...app.querySelectorAll('.cards')];
  // On the board all rows get cards of the same size, except the row somebody is picking a spot in.
  const most = Math.max(...boxes.filter((box) => !box.matches('.pick')).map((box) => box.children.length));
  for (const box of boxes) fitBox(box, box.matches('.board .cards:not(.pick)') ? most : box.children.length);
}

/** Makes the cards as large as possible while all of them stay on the screen. */
function fitBox(box, count) {
  if (!count) return;
  const small = box.matches('.board .cards');
  const gap = small ? 6 : 10;
  const between = box.matches('.pick') ? 48 : gap; // room for the spots to tap
  const width = box.clientWidth - (box.matches('.pick') ? 2 * between : 0);
  const height = box.clientHeight;
  let best = { size: 1, columns: count, w: 1, h: height };
  // One long row is easiest to read, so extra rows have to make the cards clearly bigger.
  for (let columns = count; columns >= 1; columns--) {
    const rows = Math.ceil(count / columns);
    const w = Math.min(230, (width - between * (columns - 1)) / columns);
    const h = Math.min(210, (height - gap * (rows - 1)) / rows);
    const size = Math.min(w, h * 1.25);
    if (size > best.size * 1.15) best = { size, columns, w, h };
  }
  const { size, columns, w, h: tall } = best;
  box.style.gridTemplateColumns = `repeat(${columns}, ${Math.floor(w)}px)`;
  box.style.gridAutoRows = `${Math.floor(tall)}px`;
  box.style.setProperty('--size', `${size}px`);
  // Long titles get smaller text. If that gets hard to read, the artist makes room: year and title matter most.
  const fitsWith = (card, text) => {
    card.style.setProperty('--text', `${text}px`);
    return card.scrollHeight <= card.clientHeight && card.scrollWidth <= card.clientWidth;
  };
  for (const card of box.querySelectorAll('.card')) {
    card.classList.remove('tight', 'tighter', 'line', 'bare');
    const least = small ? 12 : 14;
    let text = Math.max(least + 1, Math.min(26, size / 6.5));
    while (!fitsWith(card, text)) {
      if (text > least) text -= 1;
      else if (!card.classList.contains('tight')) card.classList.add('tight');
      else {
        card.classList.add('tighter'); // a very long title ends in …
        if (small && !fitsWith(card, text)) card.classList.add('line');
        if (small && !fitsWith(card, text)) card.classList.add('bare'); // the year matters most
        break;
      }
    }
  }
}

/** On the board every row already shows who is still deciding. */
const waitingFor = (players) => (state.showAll ? '' : ` Waiting for ${players.map((p) => p.name).join(', ')}`);

function stage() {
  const { phase, mode, music, song } = state;
  const active = state.players.find((p) => p.id === state.turnId);
  const turns = mode === 'turns';
  const me = seated();
  const cards = (player) => (state.showAll ? board() : timeline(player));
  if (phase === 'lobby') return [lobby()];
  if (phase === 'finished') {
    const winners = state.players.filter((p) => state.winners.includes(p.id));
    return [h('h1', {}, winners.length ? `${winners.map((p) => p.name).join(' and ')} won!` : 'Game over'), cards(winners[0]),
      h('div', { class: 'actions' }, finishButtons())];
  }
  if (phase === 'ready') {
    return [h('h1', {}, turns ? `${active?.name} is up` : 'Everyone ready?'),
      playButton(),
      cards(turns ? active : me), seatActions()];
  }
  if (phase === 'challenge') {
    const deciding = state.players.filter((p) => state.deciding.includes(p.id));
    return [h('h1', {}, `Is ${active?.name} right?`),
      h('p', { class: 'muted' }, `${me && isDeciding(me) ? `Think not? ${me.name}, tap the right spot. Others use their phone.` : 'Challenge on your phone for 1 coin.'}${waitingFor(deciding)}`),
      h('div', { class: 'actions' }, songButtons()), cards(active), seatActions()];
  }
  if (phase === 'listening') {
    const waiting = state.players.filter((p) => !p.locked);
    return [h('div', { class: `bars ${music.playing ? 'on' : ''}`, 'aria-hidden': 'true' }, [1, 2, 3, 4, 5].map(() => h('i'))),
      h('h1', {}, !turns ? 'Where does it go?' : active === me ? `${me.name}, where does it go?` : `Where does ${active?.name} put it?`),
      !turns && !state.showAll && h('p', { class: 'muted' }, waitingFor(waiting)),
      h('div', { class: 'actions' }, songButtons()),
      cards(turns ? active : me), seatActions()];
  }
  const right = state.players.filter((p) => p.result === 'correct').map((p) => p.name);
  const thief = state.players.find((p) => p.result === 'stole');
  const verdict = thief ? `${thief.name} takes the card!` : turns ? { correct: `${active?.name} got it!`, wrong: `Not quite, ${active?.name}`, missed: 'No answer this time' }[active?.result] ?? 'The answer'
    : right.length ? `${right.join(', ')} got it!` : 'Nobody got it';
  return [h('h1', {}, verdict), songCard(song, 'answer'),
    h('div', { class: 'actions' }, music.playing && button('Pause', 'pause'), namedButton(), nextButton()),
    cards(turns ? active : me)];
}

function noteFor(p) {
  const playing = state.phase === 'listening' && state.mode === 'everyone';
  const challenge = state.phase === 'challenge' && p.id !== state.turnId
    && (state.deciding.includes(p.id) ? 'Deciding…' : state.bets.some((b) => b.id === p.id) ? 'Challenges!' : '');
  return !p.connected ? 'Away' : playing ? (p.locked ? 'Locked in' : 'Choosing…') : challenge || (p.id === state.seat ? 'This iPad' : '');
}

function person(p) {
  const note = noteFor(p);
  const started = state.phase !== 'lobby';
  return h('button', { class: `person ${state.mode === 'turns' && p.id === state.turnId ? 'turn' : ''}`, onclick: () => showPlayer(p) },
    h('span', { class: 'line' }, dot(p), h('span', { class: 'name' }, p.name), note && h('small', {}, note),
      started && p.coins !== null && coin(p.coins), started && h('span', { class: 'n' }, String(p.count))),
    started && h('span', { class: 'pips', style: { '--color': p.color }, 'aria-hidden': 'true' },
      Array.from({ length: Math.max(state.target, p.count) }, (_, i) => h('i', { class: i < p.count ? 'have' : '' }))));
}

// ---- only phones: the host plays on this phone, and everyone sees the score on their own ----

const phone = createPhone({
  isHost: true, manage: showPlayer, redraw: () => render(),
  send: (action, body = {}) => request(`/api/seat/${action}`, { body, headers: { 'x-key': key }, timeout: 40_000 }),
});

function phoneLobby() {
  return [h('div', { class: 'phone host-phone' },
    h('header', {}, h('div', { class: 'brand' }, h('img', { src: 'icon.svg', alt: '' }), 'Songster'), h('button', { class: 'menu', onclick: showMenu }, 'Menu')),
    joinCode(),
    state.players.length > 0 && scores(state, showPlayer),
    h('div', { class: 'settings' }, options('Screens', 'phonesOnly', [[true, 'Only phones'], [false, 'One big screen']], { action: 'phonesOnly' }),
      gameOptions(), coinOption(),
      state.music.connected && h('div', {}, h('b', {}, 'Music plays on'), h('div', { class: 'options' }, h('button', { onclick: chooseDevice }, state.music.device?.name ?? 'Choose device'))))),
  h('div', { class: 'bottom' }, startButton())];
}

function phoneHost() {
  const { phase, music, you } = state;
  if (phase === 'lobby') return phoneLobby();
  const menu = h('button', { class: 'menu', onclick: showMenu }, 'Menu');
  const row = (...buttons) => h('div', { class: 'extras' }, ...buttons);
  const controls = ['listening', 'challenge'].includes(phase) ? row(songButtons())
    : phase === 'reveal' ? row(music.playing && button('Pause', 'pause'), namedButton()) : null;
  const main = { ready: playButton, reveal: nextButton }[phase]?.();
  const bottom = phase === 'finished' ? h('div', { class: 'bottom two' }, finishButtons()) : main && h('div', { class: 'bottom' }, main);
  if (you) return phone.view(you, { controls, bottom, menu });
  // The host's own seat is gone, for example because they moved to another phone. The game still runs here.
  return [h('div', { class: 'phone' }, h('header', {}, h('span', { class: 'count' }), menu), scores(state, showPlayer), controls,
    h('button', { onclick: joinHere }, `Play on ${here()}`)), bottom].filter(Boolean);
}

function render() {
  if (state.phonesOnly) return app.replaceChildren(...phoneHost());
  const { music } = state;
  const me = seated();
  const taken = (gap) => state.bets.some((b) => b.gap === gap) || state.players.find((p) => p.id === state.turnId)?.gap === gap;
  if (bet && (!me || !isDeciding(me) || bet.round !== state.round || taken(bet.gap))) bet = null; // somebody else was first
  const all = state.showAll && state.phase !== 'lobby';
  let content = stage();
  if (all) { // what is above the board shares a line where possible, so the cards get the space
    const at = content.findIndex((el) => el?.matches?.('.board'));
    content = [h('div', { class: 'head' }, content.slice(0, at)), content.slice(at)];
  }
  app.replaceChildren(h('div', { class: `host in-${state.phase} ${all ? 'all' : ''}` },
    h('div', { class: 'top' }, h('div', { class: 'brand' }, h('img', { src: 'icon.svg', alt: '' }), 'Songster'), h('div', { class: 'space' }),
      music.connected && h('button', { onclick: chooseDevice }, `♪ ${music.device?.name ?? 'Choose device'}`),
      state.phase !== 'lobby' && h('button', { onclick: showJoinCode }, 'Join code'),
      h('button', { onclick: showMenu }, 'Menu')),
    h('section', { class: 'stage' }, content),
    !all && h('aside', { class: 'side' }, h('h2', {}, state.phase === 'lobby' ? `Players (${state.players.length})` : `First to ${state.target}`),
      h('div', { class: `people ${state.players.length > 6 ? 'many' : ''}` }, state.players.length ? state.players.map(person) : h('p', { class: 'muted' }, 'Nobody yet')),
      state.phase === 'lobby' && !me && h('button', { onclick: joinHere }, 'Play on this iPad too'))));
  fitCards();
}

window.addEventListener('resize', fitCards);

live({
  check: async () => { ({ joinUrl } = await request(`/api/host/session?key=${encodeURIComponent(key)}`)); },
  streamUrl: () => `/api/host/stream?key=${key}`,
  onState: (next) => {
    state = next;
    render();
    // Somebody who opens this on a phone most likely has no iPad in the middle of the table.
    if (!state.screenChosen) act('phonesOnly', { phonesOnly: window.innerWidth <= 700 || window.innerHeight < 500 });
  },
  onStatus: (ok) => { offline.hidden = ok; },
  onAlive: () => { if (state?.seat) request('/api/seat/seen', { body: {}, headers: { 'x-key': key } }).catch(() => {}); },
  onRejected: () => {
    offline.hidden = true;
    app.replaceChildren(h('div', { class: 'phone' }, h('h1', {}, 'Link this iPad'),
      h('p', { class: 'muted' }, 'Open the setup page on the PC and scan the iPad code with the camera. Playing along? '), h('a', { class: 'button', href: './' }, 'Join as a player')));
  },
});
