import { h, spotifyAppSteps, spotifyHelp, toast } from '../public/common.js';
import { connectSpotify, deviceStore, redirectUri } from './storage.js';

const app = document.querySelector('#app');
const spotify = connectSpotify(deviceStore());
// Made once, so that it stays where it was when the page is drawn again.
const video = h('video', { class: 'video', src: 'connect-spotify.mp4', poster: 'connect-spotify.jpg', controls: true, playsinline: true, preload: 'none',
  'aria-label': 'Video without sound that shows the steps below' });

function render() {
  const { configured, connected } = spotify.status();
  const clientId = h('input', { placeholder: 'Client ID', 'aria-label': 'Spotify Client ID', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const attempt = async (action) => {
    try {
      await action();
      render();
    } catch (error) {
      toast(error.message);
    }
  };
  app.replaceChildren(h('div', { class: 'setup' },
    h('div', { class: 'brand' }, h('img', { src: 'icon.svg', alt: '' }), 'Songster setup'),
    h('p', { class: 'muted' }, 'Do this once, on the device that hosts the game. The login stays on this device.'),
    video,
    h('section', { class: `step ${configured ? 'done' : ''}` },
      h('h2', {}, '1. Create a Spotify app'),
      spotifyAppSteps(redirectUri),
      h('form', { class: 'inline', onsubmit: (event) => { event.preventDefault(); attempt(() => spotify.setClientId(clientId.value)); } },
        clientId, h('button', {}, configured ? 'Replace' : 'Save'))),
    h('section', { class: `step ${connected ? 'done' : ''}` },
      h('h2', {}, '2. Log in to Spotify'),
      h('p', {}, 'Only the host needs to do this, with a Premium account. Spotify asks if Songster may play music, control what is playing and see your account details: agree, and you come back here.'),
      configured ? h('button', { class: connected ? '' : 'primary', onclick: () => attempt(async () => location.assign(await spotify.loginUrl())) }, connected ? 'Log in again' : 'Log in with Spotify')
        : h('p', { class: 'muted' }, 'Finish step 1 first.'),
      spotifyHelp()),
    h('section', { class: 'step' },
      h('h2', {}, '3. Play'),
      h('p', {}, 'The music comes from the device that hosts the game. The Spotify app does not have to be open.'),
      h('a', { class: `button ${connected ? 'primary' : ''}`, href: 'host.html' }, connected ? 'Open Songster' : 'Back to Songster'))));
}

const answer = Object.fromEntries(new URLSearchParams(location.search));
if (answer.state) {
  history.replaceState(null, '', redirectUri);
  await spotify.finishLogin(answer).catch((error) => toast(error.message));
}
render();
