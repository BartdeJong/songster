import { h, toast } from './common.js';
import { request } from './transport.js';

const app = document.querySelector('#app');
const problem = new URLSearchParams(location.search).get('error');
if (problem) {
  toast(problem);
  history.replaceState(null, '', '/setup');
}

async function save(action, body) {
  try {
    await request(`/api/setup/${action}`, { body });
    await render();
  } catch (error) {
    toast(error.message);
  }
}

async function render() {
  const s = await request('/api/setup');
  const clientId = h('input', { placeholder: 'Client ID', 'aria-label': 'Spotify Client ID', autocomplete: 'off', spellcheck: 'false' });
  const address = h('select', { 'aria-label': 'Network address', onchange: () => save('address', { address: address.value }) },
    s.addresses.map((a) => h('option', { value: a.address, selected: a.address === s.address }, `${a.address} (${a.name})`)));

  app.replaceChildren(h('div', { class: 'setup' },
    h('div', { class: 'brand' }, h('img', { src: 'icon.svg', alt: '' }), 'Songster setup'),
    h('section', { class: `step ${s.music.configured ? 'done' : ''}` },
      h('h2', {}, '1. Create a Spotify app'),
      h('p', {}, 'In the ', h('a', { href: 'https://developer.spotify.com/dashboard', target: '_blank', rel: 'noreferrer' }, 'Spotify Developer Dashboard'),
        ', create an app, tick Web API and use this redirect address:'),
      h('p', {}, h('code', {}, s.redirectUri)),
      h('form', { class: 'inline', onsubmit: (event) => { event.preventDefault(); save('client', { clientId: clientId.value }); } },
        clientId, h('button', {}, s.music.configured ? 'Replace' : 'Save'))),
    h('section', { class: `step ${s.music.connected ? 'done' : ''}` },
      h('h2', {}, '2. Log in to Spotify'),
      h('p', {}, 'Only you need to do this, with a Premium account.'),
      s.music.configured ? h('a', { class: `button ${s.music.connected ? '' : 'primary'}`, href: '/login' }, s.music.connected ? 'Log in again' : 'Log in with Spotify')
        : h('p', { class: 'muted' }, 'Finish step 1 first.')),
    h('section', { class: 'step' },
      h('h2', {}, '3. Open Songster on the iPad'),
      h('p', {}, 'Scan this with the iPad camera. It makes that iPad the main screen, so do not share it with the players.'),
      h('img', { class: 'qr', src: s.hostQr, alt: 'iPad code' }),
      h('p', {}, h('code', {}, s.hostUrl)),
      s.addresses.length > 1 && h('label', {}, "Doesn't open? Try another network address:", address))));
}

render().catch((error) => app.replaceChildren(h('div', { class: 'setup' }, h('h1', {}, 'Setup'), h('p', {}, error.message))));
