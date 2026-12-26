import { explain } from '../server/session.js';

/** What a phone may ask for. Running the game is only possible on the host's own screen. */
const ALLOWED = /^\/api\/(session|seats|join|claim|player\/\w+)$/;

/**
 * Answers one connected phone.
 * Phone -> host: { id, path, body, token } for a request, or { stream: path } to follow the game.
 * (PeerJS delivers a missing body or token as null.)
 * Host -> phone: { id, data } or { id, error } as the answer, and { event, text } for the live updates.
 */
export function serve(session, connection) {
  let stop = null;
  const send = (message) => { if (connection.open) connection.send(message); };
  const end = () => {
    stop?.();
    stop = null;
  };

  function follow(path) {
    end();
    const url = new URL(path, 'http://songster');
    if (url.pathname !== '/api/stream') return connection.close();
    stop = session.openStream(session.streamOwner(url.pathname, url.searchParams), {
      send: (event, text) => send({ event, text }),
      close: () => {},
    });
  }

  async function answer({ path, body, token }) {
    const url = new URL(path, 'http://songster');
    if (!ALLOWED.test(url.pathname)) return { error: { status: 404, message: 'Not found.' } };
    if (body === undefined || body === null) return { data: await session.get(url.pathname, url.searchParams) };
    if (!body || typeof body !== 'object' || JSON.stringify(body).length > 10_000) return { error: { status: 400, message: 'Invalid request.' } };
    return { data: await session.post(url.pathname, { 'x-token': token }, body) };
  }

  connection.on('data', async (message) => {
    if (typeof message?.stream === 'string') {
      try {
        follow(message.stream);
      } catch {
        connection.close(); // the phone checks its token again and then asks to join
      }
      return;
    }
    if (typeof message?.path !== 'string') return;
    const reply = await answer(message).catch((error) => ({ error: explain(error) }));
    send({ id: message.id, ...reply });
  });
  connection.on('close', end);
  connection.on('error', end);
}
