import { h } from '../public/common.js';

const app = document.querySelector('#app');
const room = () => location.hash.match(/^#([a-z0-9]+)(\.|$)/)?.[1];
const opened = room();
window.addEventListener('hashchange', () => { if (room() !== opened) location.reload(); });

if (opened) {
  await import('../public/player.js');
} else {
  app.replaceChildren(h('div', { class: 'phone' },
    h('div', { class: 'brand' }, h('img', { src: 'icon.svg', alt: '' }), 'Songster'),
    h('div', { class: 'form' },
      h('h1', {}, 'Join a game'), h('p', { class: 'muted' }, 'Scan the code on the screen or phone of the host with your camera.'),
      h('h1', {}, 'Start a game'), h('p', { class: 'muted' }, 'This device runs the game. Use an iPad as the screen for everyone, or play with only phones.'),
      h('a', { class: 'button primary big', href: 'host.html' }, 'Host a game'),
      h('a', { class: 'button', href: 'host.html?demo' }, 'Try it without music'))));
}
