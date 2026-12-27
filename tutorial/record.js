import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { mp4 } from './mp4.js';

// Records tutorial.html as public/connect-spotify.mp4, with a picture to show before it plays.
// Needs only Chrome, which draws and encodes every frame. Set CHROME if it is not found.
// With times as arguments (node tutorial/record.js out/ 12 30.5) it only saves those moments as pictures.

const FPS = 30;
const KEY = FPS * 4; // frames between two complete pictures, where the film can be cut
const BROWSERS = 4; // each records its own part of the film at the same time
const [WIDTH, HEIGHT] = [1280, 960];
const root = fileURLToPath(new URL('../', import.meta.url));
const [folder, ...moments] = process.argv.slice(2);
const chromePath = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find((path) => path && existsSync(path));
if (!chromePath) throw new Error('Chrome was not found. Set CHROME to its path.');

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = createServer((request, response) => {
  const file = join(root, normalize(new URL(request.url, 'http://x').pathname));
  if (!file.startsWith(root) || !TYPES[extname(file)] || !existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, { 'content-type': TYPES[extname(file)] }).end(readFileSync(file));
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));

/** Runs in the page: turns pictures into H.264. */
function encoder(width, height, fps, key) {
  const chunks = [];
  let config;
  let failed;
  const video = new VideoEncoder({
    output(chunk, meta) {
      config ??= meta.decoderConfig?.description && new Uint8Array(meta.decoderConfig.description).toBase64();
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ key: chunk.type === 'key', data: data.toBase64() });
    },
    error(error) { failed = error; },
  });
  video.configure({ codec: 'avc1.4d0028', width, height, framerate: fps, bitrate: 900_000, avc: { format: 'avc' }, hardwareAcceleration: 'prefer-software' });
  let picture;
  return {
    async add(index, png) {
      if (failed) throw failed;
      if (png) picture = await createImageBitmap(new Blob([Uint8Array.fromBase64(png)], { type: 'image/png' }));
      const frame = new VideoFrame(picture, { timestamp: Math.round((index * 1e6) / fps), duration: Math.round(1e6 / fps) });
      video.encode(frame, { keyFrame: index % key === 0 });
      frame.close();
      while (video.encodeQueueSize > 8) await new Promise((resolve) => { setTimeout(resolve, 2); });
    },
    async finish() {
      await video.flush();
      if (failed) throw failed;
      return { config, chunks };
    },
  };
}

// Without the graphics card and its frame rate, taking a picture is about 18 times faster.
const FASTER = ['--disable-gpu', '--disable-frame-rate-limit', '--disable-gpu-vsync', '--run-all-compositor-stages-before-draw'];

/** Opens the film in its own Chrome, gives it to work(), and cleans up. */
async function withFilm(work) {
  const profile = mkdtempSync(join(tmpdir(), 'songster-video-'));
  const chrome = spawn(chromePath, ['--headless=new', ...FASTER, '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars',
    '--force-color-profile=srgb', `--window-size=${WIDTH},${HEIGHT}`, 'about:blank'], { stdio: 'ignore' });
  const closed = new Promise((resolve) => { chrome.once('exit', resolve); });
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
    await sleep(200);
    const port = readFileSync(portFile, 'utf8').split('\n')[0];
    const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(({ type }) => type === 'page');
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const waiting = new Map();
    let count = 0;
    socket.onmessage = ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      waiting.get(id)?.(error ? Promise.reject(new Error(error.message)) : result);
      waiting.delete(id);
    };
    const send = (method, params = {}) => new Promise((resolve) => { waiting.set(++count, resolve); socket.send(JSON.stringify({ id: count, method, params })); });
    const run = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    const picture = async (options = { format: 'png', optimizeForSpeed: true }) => (await send('Page.captureScreenshot', options)).data;

    await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/tutorial/tutorial.html` });
    for (let i = 0; i < 100 && !(await run('typeof seek === "function"').catch(() => false)); i++) await sleep(100);
    const result = await work({ run, picture });
    socket.close();
    return result;
  } finally {
    chrome.kill();
    await closed;
    await sleep(300);
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

const recordPart = (from, to) => withFilm(async ({ run, picture }) => {
  await run(`window.film = (${encoder})(${WIDTH}, ${HEIGHT}, ${FPS}, ${KEY}); 0`);
  let drawn;
  for (let i = from; i < to; i++) {
    const now = await run(`seek(${i / FPS}); document.querySelector('.film').outerHTML`);
    await run(`film.add(${i}, ${now === drawn ? 'null' : `"${await picture()}"`})`);
    drawn = now;
  }
  console.log(`${from / FPS} to ${to / FPS} seconds is ready`);
  return run('film.finish()');
});

if (moments.length) {
  await withFilm(async ({ run, picture }) => {
    for (const moment of moments) {
      await run(`seek(${Number(moment)})`);
      writeFileSync(join(folder, `${moment}.png`), Buffer.from(await picture(), 'base64'));
    }
  });
} else {
  const duration = await withFilm(async ({ run, picture }) => {
    await run('seek(2)');
    writeFileSync(join(root, 'public/connect-spotify.jpg'), Buffer.from(await picture({ format: 'jpeg', quality: 85 }), 'base64'));
    return run('duration');
  });
  const frames = Math.round(duration * FPS);
  const size = Math.ceil(frames / KEY / BROWSERS) * KEY;
  const results = await Promise.allSettled(Array.from({ length: Math.ceil(frames / size) }, (_, i) => recordPart(i * size, Math.min(frames, (i + 1) * size))));
  const failed = results.find(({ reason }) => reason);
  if (failed) throw failed.reason; // only now, so that every Chrome is closed
  const parts = results.map(({ value }) => value);
  if (parts.some(({ config }) => config !== parts[0].config)) throw new Error('The parts were encoded differently.');
  const chunks = parts.flatMap((part) => part.chunks);
  if (chunks.length !== frames) throw new Error(`${chunks.length} of ${frames} frames were encoded.`);
  const file = mp4({ width: WIDTH, height: HEIGHT, fps: FPS, config: Buffer.from(parts[0].config, 'base64'), frames: chunks.map(({ key, data }) => ({ key, data: Buffer.from(data, 'base64') })) });
  writeFileSync(join(root, 'public/connect-spotify.mp4'), file);
  console.log(`public/connect-spotify.mp4: ${duration} seconds, ${(file.length / 1e6).toFixed(1)} MB`);
}
process.exit();
