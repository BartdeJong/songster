import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

// Builds the website into dist/, which any static host can serve. With --serve it also runs on http://127.0.0.1:4582.

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const dist = path('../dist/');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
for (const [from, to] of [['player.html', 'index.html'], ['host.html', 'host.html'], ['setup.html', 'setup.html'], ['style.css', 'style.css'], ['icon.svg', 'icon.svg'],
  ['connect-spotify.mp4', 'connect-spotify.mp4'], ['connect-spotify.jpg', 'connect-spotify.jpg']]) {
  cpSync(path(`../public/${from}`), dist + to);
}

const options = (name) => ({
  entryPoints: [path(`${name}.js`)], outfile: `${dist}${name}.js`,
  bundle: true, minify: true, format: 'esm', target: ['safari16', 'chrome110', 'firefox115'], loader: { '.txt': 'text' }, logLevel: 'info',
});

const names = ['host', 'player', 'setup'];
await Promise.all(names.map((name) => esbuild.build(options(name))));

if (process.argv.includes('--serve')) {
  const context = await esbuild.context({});
  const { port } = await context.serve({ servedir: dist, host: '127.0.0.1', port: 4582 });
  console.log(`Songster: http://127.0.0.1:${port}`);
}
