import { h, spotifyAppSteps } from '../public/common.js';

// The video on the setup page. seek(t) draws any moment, so record.js can save it frame by frame.
// Open tutorial.html?play to watch it, or tutorial.html?t=30 for one moment.

const ADDRESS = 'https://bartdejong.github.io/songster/setup.html';
const CLIENT_ID = '0123456789abcdef0123456789abcdef'; // not a real one
const SONGSTER = 'bartdejong.github.io/songster';
const DASHBOARD = 'developer.spotify.com/dashboard';
const SCALE = 1.7;
const PARTS = ['', '1. Create a Spotify app', '2. Log in to Spotify', '3. Play'];

const $ = (selector) => document.querySelector(selector);
const b = (text) => h('b', {}, text);
const typed = (text, t, from, seconds) => text.slice(0, Math.round(text.length * Math.min(1, Math.max(0, (t - from) / seconds))));

// ---- the pages in the film; t is the time since the scene started ----

const options = (label, list, chosen) => h('div', {}, b(label), h('div', { class: 'options' }, list.map((text, i) => h('button', { 'aria-pressed': String(text === chosen) }, text))));
const lobby = (label, dialog) => [h('div', { class: 'lobby' },
  h('div', { class: 'brand' }, h('img', { src: '../public/icon.svg', alt: '' }), 'Songster'),
  options('How to play', ['Take turns', 'All at once'], 'Take turns'), options('Cards to win', ['5', '8', '10', '15'], '10'),
  h('div', { class: 'center' }, h('button', { class: 'primary big go' }, label))), dialog];

const setup = ({ configured, connected, id = '', marked }) => {
  const steps = spotifyAppSteps(ADDRESS);
  if (marked) steps.querySelector('code').classList.add('marked');
  return h('div', { class: 'setup' },
    h('div', { class: 'brand' }, h('img', { src: '../public/icon.svg', alt: '' }), 'Songster setup'),
    h('section', { class: `step ${configured ? 'done' : ''}` }, h('h2', {}, '1. Create a Spotify app'), steps,
      h('div', { class: 'inline' }, h('input', { placeholder: 'Client ID', value: id }), h('button', { class: 'save' }, configured ? 'Replace' : 'Save'))),
    h('section', { class: `step ${connected ? 'done' : ''}` }, h('h2', {}, '2. Log in to Spotify'),
      h('p', {}, 'Only the host needs to do this, with a Premium account.'),
      configured ? h('button', { class: `login ${connected ? '' : 'primary'}` }, connected ? 'Log in again' : 'Log in with Spotify') : h('p', { class: 'muted' }, 'Finish step 1 first.')),
    h('section', { class: 'step' }, h('h2', {}, '3. Play'),
      h('a', { class: `button open ${connected ? 'primary' : ''}` }, connected ? 'Open Songster' : 'Back to Songster')));
};

const field = (label, name, value, on) => h('div', { class: 'field' }, b(label), h('div', { class: `value ${name} ${on ? 'on' : ''}` }, value));
const tick = (label, name, on) => h('div', { class: `tick ${name} ${on ? 'on' : ''}` }, label);

const form = (t) => h('div', { class: 'site' }, h('h1', {}, 'Create app'),
  field('App name *', 'name', typed('Songster', t, 1, 1), t > 0.6 && t < 2.4),
  field('App description *', 'description', typed('Music game at home', t, 2.8, 1.5), t > 2.4 && t < 4.8),
  field('Redirect URI *', 'redirect', t > 8.8 ? ADDRESS : '', t > 8 && t < 12),
  h('div', { class: 'field' }, b('Which API/SDKs are you planning to use?'), h('div', { class: 'two' },
    tick('Web API', 'web', t > 14.5), tick('Ads API', ''), tick('Web Playback SDK', ''), tick('iOS', ''), tick('Android', ''))),
  h('div', { class: 'field' }, tick('I understand and agree with the Developer Terms of Service and Design Guidelines', 'terms', t > 18.5)),
  h('div', { class: 'pill submit' }, 'Save'));

const devices = (open) => h('div', { class: 'veil', style: { visibility: open ? 'visible' : 'hidden' } }, h('div', { class: 'box' }, h('h2', {}, 'Where should the music play?'),
  h('button', { class: 'speaker' }, 'Living room (Speaker)'), h('button', {}, 'iPad (Tablet)'), h('button', {}, 'Refresh')));

// ---- the film: move is [time, where the cursor arrives], scroll is [time, what is in the middle] ----

const scenes = [
  { seconds: 4.5, full: () => [h('img', { src: '../public/icon.svg', alt: '' }), h('h1', {}, 'Connect Spotify'), h('p', {}, 'You do this once, with one Spotify Premium account.')] },
  { seconds: 5.5, part: 0, address: SONGSTER, words: [[0, 'On the device that hosts the game, tap Connect Spotify.']],
    page: () => lobby('Connect Spotify'), move: [[3, '.go']], taps: [4.2] },
  { seconds: 11, part: 1, address: `${SONGSTER}/setup.html`, words: [[0, 'Copy the address on this page. You need it in a moment.'], [6, 'Then open the Spotify Developer Dashboard.']],
    page: (t) => setup({ marked: t > 3.8 }), scroll: [[1.5, 'code'], [6.2, 'code'], [7.2, 'ol li']], move: [[3, 'code'], [6.2, 'code'], [8, 'ol a']], taps: [3.8, 9.5], copied: 4 },
  { seconds: 7.5, part: 1, address: DASHBOARD, note: true, words: [[0, 'Log in there with your Premium account and click Create app.']],
    page: () => h('div', { class: 'site' }, h('div', { class: 'top' }, h('h1', {}, 'Dashboard'), h('div', { class: 'pill create' }, 'Create app')),
      h('div', { class: 'field' }, b('Your apps'), h('small', {}, 'You have not made any apps yet.'))), move: [[4.5, '.create']], taps: [6.2] },
  { seconds: 23, part: 1, address: DASHBOARD, note: true, words: [[0, 'Any name and description will do.'], [5.5, 'Paste the address under Redirect URI. It has to be exactly the same.'],
    [12.5, 'Tick Web API.'], [16, 'Accept the terms and click Save.']],
    page: form, scroll: [[5.5, 'h1'], [6.8, '.redirect'], [12.5, '.redirect'], [13.5, '.submit']],
    move: [[0.6, '.name'], [1.8, '.name'], [2.4, '.description'], [5.5, '.description'], [7.6, '.redirect'], [12.5, '.redirect'], [14, '.web'], [16.5, '.web'], [18, '.terms'], [19.5, '.terms'], [20.7, '.submit']],
    taps: [0.6, 2.4, 8, 14.5, 18.5, 21.7] },
  { seconds: 8, part: 1, address: DASHBOARD, note: true, words: [[0, 'Copy the Client ID. You do not need the client secret.']],
    page: (t) => h('div', { class: 'site' }, h('h1', {}, 'Songster'),
      h('div', { class: 'field' }, b('Client ID'), h('div', { class: 'id' }, h('span', { class: t > 5 ? 'marked' : '' }, CLIENT_ID), h('span', { class: 'copy' }, 'Copy')), h('small', {}, 'View client secret')),
      h('div', { class: 'field' }, b('App details'), h('small', {}, 'Redirect URIs'), h('span', {}, ADDRESS))), move: [[3.5, '.copy']], taps: [5], copied: 5.2 },
  { seconds: 9.5, part: 1, address: `${SONGSTER}/setup.html`, words: [[0, 'Go back to Songster, paste the Client ID and tap Save.']],
    page: (t) => setup({ id: t > 4.2 ? CLIENT_ID : '', configured: t > 7.2 }), scroll: [[0, '.inline']], move: [[3, 'input'], [5, 'input'], [6.2, '.save']], taps: [3.5, 7.2] },
  { seconds: 5.5, part: 2, address: `${SONGSTER}/setup.html`, words: [[0, 'Tap Log in with Spotify.']],
    page: () => setup({ id: CLIENT_ID, configured: true }), scroll: [[0, '.inline'], [1.2, '.login']], move: [[0, '.save'], [2.6, '.login']], taps: [4.2] },
  { seconds: 7.5, part: 2, address: 'accounts.spotify.com', note: true, words: [[0, 'Spotify asks if Songster may see and control what is playing. Tap Agree.']],
    page: () => h('div', { class: 'site dark' }, h('h1', {}, 'Songster'), h('div', { class: 'panel' }, b('Songster will be able to:'),
      h('span', {}, '•  See what is playing, and on which devices'), h('span', {}, '•  Control what is playing')), h('div', { class: 'pill agree' }, 'Agree')), move: [[4.5, '.agree']], taps: [6.2] },
  { seconds: 6.5, part: 2, address: `${SONGSTER}/setup.html`, words: [[0, 'You are back, and Spotify is connected. Tap Open Songster.']],
    page: () => setup({ id: CLIENT_ID, configured: true, connected: true }), scroll: [[0, '.open']], move: [[3.5, '.open']], taps: [5.2] },
  { seconds: 7, part: 3, address: 'The Spotify app', note: true, words: [[0, 'Open Spotify on the device that should make the sound, and play anything for a second.']],
    page: (t) => h('div', { class: 'site dark' }, h('small', {}, 'Living room'), h('div', { class: 'panel' }, h('div', { class: 'track' }, h('div', { class: 'art' }),
      h('div', {}, h('h2', {}, 'Any song'), h('small', {}, 'Any artist')), h('div', { class: 'play' }, t > 4 ? '❚❚' : '▶')),
      h('div', { class: 'line' }, h('i', { style: { width: `${Math.max(0, t - 4) * 1.5}%` } })))), move: [[3, '.play']], taps: [4] },
  { seconds: 9.5, part: 3, address: SONGSTER, words: [[0, 'Back in Songster, tap Choose music device and pick that device.']],
    page: (t) => lobby(t > 7.2 ? 'Start the game' : 'Choose music device', devices(t > 4.2 && t <= 7.2)), move: [[3, '.go'], [4.6, '.go'], [6, '.speaker']], taps: [4.2, 7.2] },
  { seconds: 11, full: () => [h('h1', {}, 'Not working?'), h('ul', {},
    h('li', {}, b('Invalid redirect URI'), 'The address in Spotify is not exactly the same. Correct it and log in again.'),
    h('li', {}, b('Using another account?'), 'Add it to the app under User Management first.'),
    h('li', {}, b('No device to choose'), 'Play something in Spotify on that device, with the same account, and look again.'))] },
  { seconds: 4, full: () => [h('img', { src: '../public/icon.svg', alt: '' }), h('h1', {}, 'Have fun!'), h('p', {}, 'All steps are also written below this video.')] },
];

export const duration = scenes.reduce((sum, scene) => sum + scene.seconds, 0);

const ease = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
/** The value at time t between keyframes; each move takes at most a second and ends on its own time. */
function between(frames, t, value, mix) {
  const next = frames.findIndex(([time]) => time > t);
  if (next === 0) return value(frames[0][1]);
  const last = value(frames.at(next === -1 ? -1 : next - 1)[1]);
  if (next === -1) return last;
  const length = Math.min(1, frames[next][0] - frames[next - 1][0]);
  const x = (t - (frames[next][0] - length)) / length;
  return x <= 0 ? last : mix(last, value(frames[next][1]), ease(x));
}
const mix = (from, to, x) => from + (to - from) * x;

export function seek(time) {
  let t = Math.min(Math.max(time, 0), duration - 0.001);
  const scene = scenes.find(({ seconds }) => t < seconds || ((t -= seconds), false));
  const fade = Math.min(1, t / 0.3, (scene.seconds - t) / 0.3);
  // in steps of half a second, so that record.js can skip frames where nothing else changes
  $('#progress').style.width = `${(Math.ceil(time * 2) / 2 / duration) * 100}%`;
  $('#full').hidden = !scene.full;
  $('#cursor').style.display = $('#ring').style.display = 'none';
  if (scene.full) {
    $('#full').replaceChildren(...scene.full());
    for (const el of $('#full').children) el.style.opacity = fade;
    return;
  }

  $('#part').textContent = PARTS[scene.part];
  $('#part').hidden = !scene.part;
  const [from, words] = scene.words.findLast(([start]) => t >= start);
  $('#caption').textContent = words;
  $('#caption').style.opacity = Math.min(1, (t - from) / 0.3);
  $('#address').textContent = scene.address;
  $('#note').hidden = !scene.note;
  const page = $('#page');
  page.replaceChildren(...[scene.page(t)].flat().filter(Boolean));
  page.style.opacity = Math.min(1, t / 0.3);
  $('#copied').hidden = !(t > scene.copied && t < scene.copied + 1.6);

  const view = $('.view').getBoundingClientRect();
  page.style.transform = `scale(${SCALE})`;
  const room = Math.max(0, page.getBoundingClientRect().height - view.height);
  const middle = (selector) => {
    const box = page.querySelector(selector).getBoundingClientRect();
    return Math.min(room, Math.max(0, box.top + box.height / 2 - view.top - view.height / 2));
  };
  const scroll = scene.scroll ? between(scene.scroll, t, middle, mix) : 0;
  page.style.transform = `translateY(${-scroll}px) scale(${SCALE})`;

  const point = (selector) => {
    if (!selector) return [1000, 860];
    const el = page.querySelector(selector);
    const box = el.getBoundingClientRect();
    if (el.matches('.tick')) return [box.left + 14, box.top + box.height / 2];
    return [box.left + box.width * 0.86, box.top + box.height * 0.68]; // beside the words, not on them
  };
  const [x, y] = between([[0, null], ...scene.move], t, point, (p, q, k) => [mix(p[0], q[0], k), mix(p[1], q[1], k)]);
  const tap = scene.taps.findLast((at) => t >= at - 0.1);
  const since = tap === undefined ? 9 : t - tap;
  $('#cursor').style.display = '';
  $('#cursor').style.transform = `translate(${x - 11}px, ${y - 5}px) scale(${since < 0.12 ? 0.85 : 1})`;
  if (since >= 0 && since < 0.5) {
    $('#ring').style.display = '';
    $('#ring').style.transform = `translate(${x}px, ${y}px) scale(${0.3 + since * 1.6})`;
    $('#ring').style.opacity = 1 - since * 2;
  }
}

await document.fonts.ready;
const query = new URLSearchParams(location.search);
seek(Number(query.get('t')));
if (query.has('play')) {
  const start = performance.now();
  const frame = () => { seek((performance.now() - start) / 1000); requestAnimationFrame(frame); };
  frame();
}
Object.assign(window, { seek, duration });
