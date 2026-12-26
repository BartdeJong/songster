import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

// Builds the web version into dist/, which any static host can serve. With --serve it also runs on http://127.0.0.1:4582.

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const dist = path('../dist/');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
for (const [from, to] of [['player.html', 'index.html'], ['host.html', 'host.html'], ['setup.html', 'setup.html'], ['style.css', 'style.css'], ['icon.svg', 'icon.svg']]) {
  cpSync(path(`../public/${from}`), dist + to);
}

const options = (name) => ({
  entryPoints: [path(`${name}.js`)], outfile: `${dist}${name}.js`,
  bundle: true, minify: true, format: 'esm', target: ['safari16', 'chrome110', 'firefox115'], loader: { '.txt': 'text' }, logLevel: 'info',
  plugins: [{
    name: 'transport',
    setup: (build) => build.onResolve({ filter: /^\.\/transport\.js$/ }, () => ({ path: path(`${name}-transport.js`) })),
  }],
});

const names = ['host', 'player', 'setup'];
await Promise.all(names.map((name) => esbuild.build(options(name))));

if (process.argv.includes('--serve')) {
  const context = await esbuild.context({});
  const { port } = await context.serve({ servedir: dist, host: '127.0.0.1', port: 4582 });
  console.log(`Songster for the web: http://127.0.0.1:${port}`);
}
