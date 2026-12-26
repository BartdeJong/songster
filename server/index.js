import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { bestAddress, lanAddresses } from './network.js';
import { loadSongs } from './songs.js';
import { SilentMusic, Spotify } from './spotify.js';
import { MemoryStore, Store } from './store.js';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const demo = process.argv.includes('--demo');
const port = Number(process.env.PORT) || (demo ? 4581 : 4580);

const songs = loadSongs(path('../songs.txt'));
const store = demo ? new MemoryStore() : new Store(path('../data'));
const music = demo ? new SilentMusic() : new Spotify({ store, redirectUri: `http://127.0.0.1:${port}/callback` });
const { server } = createApp({ songs, store, music, port, getAddress: bestAddress, addresses: lanAddresses });

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Is Songster already running?` : error);
  process.exit(1);
});
server.listen(port, '0.0.0.0', async () => {
  console.log(`\n  Songster is running${demo ? ' in demo mode (no sound, nothing saved)' : ''} with ${songs.length} songs.\n`);
  console.log(`  Setup, on this PC:   http://127.0.0.1:${port}/setup`);
  console.log(`  Players, on phones:  http://${await bestAddress()}:${port}\n`);
  console.log('  Keep this window open while you play. Press Ctrl+C to stop.\n');
});
