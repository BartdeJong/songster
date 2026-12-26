import { h } from '../public/common.js';

const app = document.querySelector('#app');

// Two tabs running the same game would overwrite each other, so the second one waits for the first to close.
if (navigator.locks && !new URLSearchParams(location.search).has('demo')) {
  await new Promise((resolve) => {
    const notice = setTimeout(() => app.replaceChildren(h('div', { class: 'phone' }, h('h1', {}, 'Already open'),
      h('p', { class: 'muted' }, 'Songster is running in another tab. Close that tab to continue here.'))), 800);
    navigator.locks.request('songster-host', () => {
      clearTimeout(notice);
      resolve();
      return new Promise(() => {}); // held until this page closes
    });
  });
}
// Coming back with the back button must not show a game from before the setup.
window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });

await import('../public/host.js');
