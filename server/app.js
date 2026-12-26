import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { UserError } from './game.js';
import { createSession, explain } from './session.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const FILES = new Set(['player.html', 'player.js', 'host.html', 'host.js', 'setup.html', 'setup.js', 'common.js', 'celebrate.js', 'phone.js', 'transport.js', 'style.css', 'icon.svg']);
const PAGES = { '/': 'player.html', '/host': 'host.html', '/setup': 'setup.html' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

/** Serves the PC version: the pages, the setup and the game itself over HTTP. */
export function createApp({ songs, store, music, port, getAddress, addresses = () => [], pingMs, awayMs }) {
  const session = createSession({ songs, store, music, pingMs, awayMs });
  const { game, config, requireHost, broadcast } = session;
  const baseUrl = async () => `http://${config.address ?? await getAddress()}:${port}`;

  // ---- HTTP ----

  const json = (res, status, data) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  const redirect = (res, location) => { res.writeHead(302, { location, 'cache-control': 'no-store' }); res.end(); };

  async function readBody(req) {
    // Requiring JSON stops other websites from posting to the game with a plain form.
    if (!req.headers['content-type']?.startsWith('application/json')) throw new UserError('Expected JSON.', 415);
    let text = '';
    for await (const chunk of req) {
      text += chunk;
      if (text.length > 10_000) throw new UserError('Too much data.', 413);
    }
    try {
      const body = JSON.parse(text || '{}');
      if (body && typeof body === 'object') return body;
    } catch { /* handled below */ }
    throw new UserError('Invalid JSON.');
  }

  /** Setup and login are only for someone sitting at this PC. */
  function requireLocal(req) {
    const address = req.socket.remoteAddress ?? '';
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
    if (!local || ![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) {
      throw new UserError(`Open http://127.0.0.1:${port}/setup on the PC itself.`, 403);
    }
  }

  function openStream(req, res, playerId) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    req.on('close', session.openStream(playerId, {
      send: (event, text) => res.write(`${event === 'message' ? '' : `event: ${event}\n`}data: ${text}\n\n`),
      close: () => res.end(),
    }));
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://songster');
    const path = url.pathname;
    const query = url.searchParams;

    if (req.method === 'GET') {
      if (path === '/api/stream' || path === '/api/host/stream') return openStream(req, res, session.streamOwner(path, query));
      if (path === '/api/host/session') { requireHost(query.get('key')); return json(res, 200, { joinUrl: await baseUrl() }); }
      if (path === '/api/host/qr') {
        requireHost(query.get('key'));
        const player = game.player(query.get('player'));
        const target = `${await baseUrl()}/${player ? `#t=${player.token}` : ''}`;
        res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' });
        return res.end(await QRCode.toString(target, { type: 'svg', margin: 2 }));
      }

      if (path === '/setup' || path === '/login' || path === '/callback' || path === '/api/setup') requireLocal(req);
      if (path === '/api/setup') {
        const base = await baseUrl();
        const hostUrl = `${base}/host#key=${config.hostKey}`;
        return json(res, 200, {
          music: music.status(), redirectUri: `http://127.0.0.1:${port}/callback`, hostUrl, joinUrl: base,
          address: new URL(base).hostname, addresses: addresses(), hostQr: await QRCode.toDataURL(hostUrl, { margin: 2, width: 480 }),
        });
      }
      // Spotify only accepts the 127.0.0.1 address, so that is always where the login starts.
      if (path === '/login') return redirect(res, await music.loginUrl());
      if (path === '/callback') {
        try {
          await music.finishLogin(Object.fromEntries(query));
          broadcast();
          return redirect(res, '/setup');
        } catch (error) {
          return redirect(res, `/setup?error=${encodeURIComponent(error instanceof UserError ? error.message : 'Login failed.')}`);
        }
      }

      if (path.startsWith('/api/')) return json(res, 200, await session.get(path, query));

      const file = PAGES[path] ?? path.slice(1);
      if (!FILES.has(file)) throw new UserError('Not found.', 404);
      const content = await readFile(join(PUBLIC, file));
      res.writeHead(200, {
        'content-type': TYPES[extname(file)], 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      });
      return res.end(content);
    }

    if (req.method !== 'POST') throw new UserError('Not allowed.', 405);
    const body = await readBody(req);

    if (path === '/api/setup/client' || path === '/api/setup/address') {
      requireLocal(req);
      if (path === '/api/setup/client') music.setClientId(body.clientId);
      else {
        if (!addresses().some((a) => a.address === body.address)) throw new UserError('Unknown address.');
        config.address = body.address;
        store.write('config', config);
      }
      broadcast();
      return json(res, 200, {});
    }
    return json(res, 200, await session.post(path, req.headers, body));
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch((error) => {
      const { status, message } = explain(error);
      if (res.headersSent) return res.end();
      json(res, status, { error: message });
    });
  });
  server.on('close', session.close);

  return { server, game, config };
}
