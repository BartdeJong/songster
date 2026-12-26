import { Peer } from 'peerjs';
import { HttpError, keepLive } from '../public/common.js';
import { randomToken } from '../server/random.js';

// Replaces public/transport.js on the phones: they talk directly to the host's screen over WebRTC.

const room = () => location.hash.match(/^#([a-z0-9]+)/)?.[1];
let link = null;

/** One connection to the host. It is thrown away as a whole when anything goes wrong. */
function dial() {
  const waiting = new Map();
  let lastId = 0;
  let connection;
  let giveUp;
  const peer = new Peer(`songster-p-${randomToken(12).replace(/[^A-Za-z0-9]/g, 'x')}`, { debug: 0 });
  const self = { events: null };

  self.close = () => {
    if (self.closed) return;
    self.closed = true;
    if (link === self) link = null;
    clearTimeout(timer);
    const lost = new Error('No connection.');
    giveUp(lost);
    for (const { reject } of waiting.values()) reject(lost);
    waiting.clear();
    peer.destroy();
    self.events?.error();
  };
  const timer = setTimeout(self.close, 15_000);

  function receive(message) {
    if (message?.event) return self.events?.[message.event]?.(message.text);
    const request = waiting.get(message?.id);
    if (!request) return;
    if (message.error) request.reject(new HttpError(message.error.message, message.error.status));
    else request.resolve(message.data);
  }

  self.ready = new Promise((resolve, reject) => {
    giveUp = reject;
    peer.on('open', () => {
      if (connection) return;
      connection = peer.connect(`songster-${room()}`, { reliable: true });
      connection.on('open', () => { clearTimeout(timer); resolve(); });
      connection.on('data', receive);
      connection.on('close', self.close);
      connection.on('error', self.close);
    });
    // Once connected to the host, the matchmaking server is not needed any more.
    peer.on('error', () => { if (!connection?.open) self.close(); });
  });
  self.ready.catch(() => {});

  self.ask = async (path, body, token, timeout) => {
    await self.ready;
    const id = ++lastId;
    return new Promise((resolve, reject) => {
      const expired = setTimeout(self.close, timeout);
      const done = (finish) => (value) => {
        clearTimeout(expired);
        waiting.delete(id);
        finish(value);
      };
      waiting.set(id, { resolve: done(resolve), reject: done(reject) });
      connection.send({ id, path, body, token });
    });
  };
  self.follow = (path) => connection.send({ stream: path });
  return self;
}

// ---- the same functions as public/transport.js ----

export async function request(path, { body, headers, timeout = 15_000 } = {}) {
  link ??= dial();
  return link.ask(path, body, headers?.['x-token'], timeout);
}

export const live = ({ streamUrl, ...options }) => keepLive({
  ...options,
  open: (on) => {
    const mine = link; // check() has just used it
    if (!mine) {
      queueMicrotask(on.error);
      return { close() {} };
    }
    mine.events = on;
    mine.follow(streamUrl());
    return { close: () => { mine.events = null; mine.close(); } };
  },
});

/** The token from somebody's personal code (#room.token), or null. The room stays in the address, so a reload works. */
export function takeToken() {
  const personal = location.hash.match(/^#([a-z0-9]+)\.([\w-]+)$/);
  if (personal) history.replaceState(null, '', `#${personal[1]}`);
  return personal?.[2] ?? null;
}
