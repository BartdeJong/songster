// Uses Web Crypto, so the same code runs in the browser and in the tests.

const bytes = (count) => crypto.getRandomValues(new Uint8Array(count));

export const base64url = (data) => btoa(String.fromCharCode(...data)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const randomToken = (count) => base64url(bytes(count));

/** A whole number from 0 up to (not including) max, without favouring any of them. */
export function randomInt(max) {
  const limit = 2 ** 32 - (2 ** 32 % max);
  let value;
  do [value] = crypto.getRandomValues(new Uint32Array(1)); while (value >= limit);
  return value % max;
}
