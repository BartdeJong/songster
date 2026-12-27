import { followWinner } from './celebrate.js';
import { answerCard, dialog, dot, h, promptCard, songCard, spotLabel, toast, WORDS } from './common.js';
import { createPhone, scores } from './phone.js';
import { live, qr, readHostKey, request, setupLink } from './transport.js';

const app = document.querySelector('#app');
const offline = document.querySelector('#offline');
const key = readHostKey();
let state;
let joinUrl = '';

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
    phase === 'listening' && item(`Skip this ${state.kind}`, 'skipSong'),
    ['ready', 'listening'].includes(phase) && state.mode === 'turns' && item('Skip this turn', 'skipTurn'),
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

const options = (label, field, list, action = 'configure') => h('div', {}, h('b', {}, label), h('div', { class: 'options' },
  list.map(([value, text]) => h('button', { 'aria-pressed': String(state[field] === value), onclick: () => act(action, { [field]: value }) }, text))));

const joinCode = () => h('div', { class: 'join' }, h('h1', {}, 'Scan to join'), h('img', { class: 'qr', src: qr(key), alt: 'Join code' }),
  h('p', { class: 'muted' }, joinUrl.replace(/^https?:\/\//, '')));

function startButton() {
  const needsMusic = state.kind === 'song';
  if (needsMusic && !state.music.connected) {
    return setupLink ? h('a', { class: 'button primary big', href: setupLink }, 'Connect Spotify') : h('p', {}, 'Spotify is not connected yet. Open the setup page on the PC.');
  }
  if (needsMusic && !state.music.device) return h('button', { class: 'primary big', onclick: chooseDevice }, 'Choose music device');
  if (state.phonesOnly && !state.seat) return h('button', { class: 'primary big', onclick: joinHere }, 'Enter your name');
  return h('button', { class: 'primary big', disabled: !state.players.length, onclick: () => act('start') }, state.players.length ? 'Start the game' : 'Waiting for players');
}

const CATEGORIES = [
  ['With music', [['mix', 'Mix'], ['international', 'International'], ['dutch', 'Dutch'], ['rock', 'Rock'], ['urban', 'Urban & hip-hop'],
    ['summer', 'Summer hits'], ['foute', 'Foute uur'], ['unknown', 'Unknown songs']]],
  ['Without music', [['inventions', 'Inventions'], ['quotes', 'Uitspraken'], ['dutchquotes', 'Nederlandse uitspraken']]],
];
const categoryName = () => CATEGORIES.flatMap(([, list]) => list).find(([value]) => value === state.songSet)[1];

function chooseCategory() {
  const el = dialog('Category', CATEGORIES.map(([title, list]) => [h('p', { class: 'muted' }, title),
    h('div', { class: 'categories' }, list.map(([value, text]) => h('button', { 'aria-pressed': String(state.songSet === value),
      onclick: async () => { if (await act('configure', { songSet: value })) el.close(); } }, text)))]));
}

const gameOptions = () => [
  options('How to play', 'mode', [['turns', 'Take turns'], ['everyone', 'All at once']]),
  h('div', {}, h('b', {}, 'Category'), h('div', { class: 'options' }, h('button', { onclick: chooseCategory }, `${categoryName()} ▾`))),
  options('Cards to win', 'target', [[5, '5'], [8, '8'], [10, '10'], [15, '15']]),
  state.kind === 'song' && options('Maximum play time', 'maxPlay', [[20, '20 s'], [30, '30 s'], [60, '60 s'], [0, 'Full']]),
];
const lobby = () => h('div', { class: 'lobby-grid' },
  joinCode(),
  h('div', { class: 'settings' }, gameOptions(),
    options('Cards on screen', 'showAll', [[false, 'One'], [true, 'All']], 'showAll'),
    startButton()));

// ---- buttons that run a round ----

const playButton = () => h('button', { class: 'primary big', disabled: state.music.busy, onclick: () => act('play') }, state.music.busy ? 'Starting…' : WORDS[state.kind].play);
const songButtons = () => (state.kind !== 'song' ? [button('Reveal now', 'reveal')] : [
  state.music.playing ? button('Pause', 'pause') : !state.music.over && button('Resume', 'resume'), button(state.phonesOnly ? 'Restart song' : 'Play from the start', 'replay'), button('Reveal now', 'reveal')]);
const nextButton = () => (state.music.busy ? h('button', { class: 'primary big', disabled: true }, 'Starting…')
  : button('Next', 'next', 'primary big', { round: state.round }));
const pauseButton = () => state.music.playing && button('Pause', 'pause');
const finishButtons = () => [button('Play again', 'start', 'primary big'), button('Back to lobby', 'lobby', 'big')];

// ---- the player on this iPad ----

const seated = () => state.players.find((p) => p.id === state.seat);
const isPlacing = (p) => state.phase === 'listening' && !p.locked && (state.mode === 'everyone' || state.turnId === p.id);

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
  return me && player === me && isPlacing(me) ? { chosen: me.gap, choose: (gap) => place(gap, false) } : null;
}

function seatActions() {
  const me = seated();
  return me && isPlacing(me) && h('div', { class: 'actions mine' }, h('span', { class: 'who' }, dot(me), me.name),
    h('button', { class: 'primary big', disabled: me.gap === null, onclick: () => place(seated().gap, true) }, me.gap === null ? 'Tap a spot' : 'Lock it in'));
}

// ---- timelines ----

function timeline(player) {
  if (!player) return null;
  const { phase } = state;
  const right = ['reveal', 'finished'].includes(phase) && player.result === 'correct';
  // When everybody places at once, the others must not see a choice before the answer.
  const secret = phase === 'listening' && state.mode === 'everyone' && player.id !== state.seat;
  // The spot the player picked. A right answer already has its card there.
  const mark = !right && !secret && ['listening', 'reveal'].includes(phase) && player.gap !== null
    && h('div', { class: 'here', style: { '--color': player.color } }, h('b', {}, phase === 'reveal' ? '✕' : '♪'), h('span', {}, player.name));
  const pick = picker(player);
  if (pick) {
    const last = player.timeline.length;
    const slot = (gap) => {
      const chosen = pick.chosen === gap;
      return h('button', { class: `slot ${chosen ? 'chosen' : ''} ${gap === last ? 'after' : ''}`, 'aria-pressed': String(chosen),
        'aria-label': spotLabel(player.timeline, gap), onclick: () => pick.choose(gap) }, chosen ? '♪' : '+');
    };
    return h('div', { class: 'cards pick' }, player.timeline.map((song, i) => h('div', { class: 'cell' }, slot(i), songCard(song), i === last - 1 && slot(last))));
  }
  const items = [];
  for (let i = 0; i <= player.timeline.length; i++) {
    if (mark && player.gap === i) items.push(mark);
    if (i < player.timeline.length) items.push(songCard(player.timeline[i], right && player.gap === i ? 'new' : ''));
  }
  return h('div', { class: 'cards' }, items);
}

/** Every player's timeline at the same time, one row each. */
const board = () => h('div', { class: `board ${state.players.length > 5 ? 'many' : ''}` }, state.players.map((p) => {
  const turn = state.phase === 'finished' ? state.winners.includes(p.id) : state.mode === 'turns' && p.id === state.turnId;
  const note = noteFor(p);
  // With many players there is only room for either the score or what somebody is doing.
  const acting = ['Choosing…', 'Locked in'].includes(note);
  return h('div', { class: `row ${turn ? 'turn' : ''} ${picker(p) ? 'picking' : ''}` },
    h('button', { class: `owner ${acting ? 'acting' : ''}`, onclick: () => showPlayer(p) },
      h('span', { class: 'line' }, dot(p), h('span', { class: 'name' }, p.name)),
      h('span', { class: 'line' }, h('b', {}, `${p.count}/${state.target}`), h('small', {}, note))),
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
  const fits = (card) => card.scrollHeight <= card.clientHeight && card.scrollWidth <= card.clientWidth;
  const least = small ? 12 : 14;
  const crowded = [...box.querySelectorAll('.card')].filter((card) => {
    card.classList.remove('tight', 'bare');
    for (let text = Math.max(least + 1, Math.min(26, size / 6.5)); ; text = Math.max(least, text - 1)) {
      card.style.setProperty('--text', `${text}px`);
      if (fits(card)) return false;
      if (text === least) break;
    }
    card.classList.add('tight');
    return !fits(card);
  });
  // Anything that moves the year or title is done for all cards together, so they stay on the same height.
  box.classList.remove('tighter', 'line');
  const stillCrowded = (step) => {
    box.classList.add(step);
    return crowded.filter((card) => !fits(card));
  };
  if (!crowded.length || !stillCrowded('tighter').length || !small) return; // a very long title ends in …
  for (const card of stillCrowded('line')) card.classList.add('bare'); // the year matters most
}

/** On the board every row already shows who is still choosing. */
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
    return [h('h1', {}, winners.length ? `🏆 ${winners.map((p) => p.name).join(' and ')} won!` : 'Game over'), cards(winners[0]),
      h('div', { class: 'actions' }, pauseButton(), finishButtons())];
  }
  if (phase === 'ready') {
    return [h('h1', {}, turns ? `${active?.name} is up` : 'Everyone ready?'),
      playButton(),
      cards(turns ? active : me), seatActions()];
  }
  if (phase === 'listening') {
    const waiting = state.players.filter((p) => !p.locked);
    return [promptCard(state.prompt) ?? h('div', { class: `bars ${music.playing ? 'on' : ''}`, 'aria-hidden': 'true' }, [1, 2, 3, 4, 5].map(() => h('i'))),
      h('h1', {}, !turns ? 'Where does it go?' : active === me ? `${me.name}, where does it go?` : `Where does ${active?.name} put it?`),
      !turns && !state.showAll && h('p', { class: 'muted' }, waitingFor(waiting)),
      h('div', { class: 'actions' }, songButtons()),
      cards(turns ? active : me), seatActions()];
  }
  const right = state.players.filter((p) => p.result === 'correct').map((p) => p.name);
  const verdict = turns ? { correct: `${active?.name} got it!`, wrong: `Not quite, ${active?.name}`, missed: 'No answer this time' }[active?.result] ?? 'The answer'
    : right.length ? `${right.join(', ')} got it!` : 'Nobody got it';
  return [h('h1', {}, verdict), h('div', { class: 'solution' }, answerCard(song, 'answer')),
    h('div', { class: 'actions' }, pauseButton(), nextButton()),
    cards(turns ? active : me)];
}

function noteFor(p) {
  const playing = state.phase === 'listening' && state.mode === 'everyone';
  return !p.connected ? 'Away' : playing ? (p.locked ? 'Locked in' : 'Choosing…') : p.id === state.seat ? 'This iPad' : '';
}

function person(p) {
  const note = noteFor(p);
  const started = state.phase !== 'lobby';
  return h('button', { class: `person ${state.mode === 'turns' && p.id === state.turnId ? 'turn' : ''}`, onclick: () => showPlayer(p) },
    h('span', { class: 'line' }, dot(p), h('span', { class: 'name' }, p.name), note && h('small', {}, note),
      started && h('span', { class: 'n' }, String(p.count))),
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
    h('div', { class: 'settings' }, options('Screens', 'phonesOnly', [[true, 'Only phones'], [false, 'One big screen']], 'phonesOnly'),
      gameOptions(),
      state.music.connected && h('div', {}, h('b', {}, 'Music plays on'), h('div', { class: 'options' }, h('button', { onclick: chooseDevice }, state.music.device?.name ?? 'Choose device'))))),
  h('div', { class: 'bottom' }, startButton())];
}

function phoneHost() {
  const { phase, you } = state;
  if (phase === 'lobby') return phoneLobby();
  const menu = h('button', { class: 'menu', onclick: showMenu }, 'Menu');
  const row = (...buttons) => h('div', { class: 'extras' }, ...buttons);
  const controls = phase === 'listening' ? row(songButtons())
    : ['reveal', 'finished'].includes(phase) && state.music.playing ? row(pauseButton()) : null;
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
    followWinner(state, next, next.you?.me.id);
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
