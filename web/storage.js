import { Spotify } from '../server/spotify.js';

/** Keeps the game and the Spotify login in the browser. */
export class BrowserStore {
  constructor(storage, prefix) {
    this.storage = storage;
    this.prefix = prefix;
  }

  read(name, fallback) {
    try {
      return JSON.parse(this.storage.getItem(this.prefix + name)) ?? fallback;
    } catch {
      return fallback;
    }
  }

  write(name, value) {
    try {
      this.storage.setItem(this.prefix + name, JSON.stringify(value));
    } catch (error) {
      console.warn(`Could not save ${name}: ${error.message}`);
    }
  }
}

export const deviceStore = () => new BrowserStore(localStorage, 'songster.host.');

/** The setup page is also where Spotify returns to after the login. */
export const redirectUri = new URL('setup.html', location.href).href;
export const connectSpotify = (store, speaker) => new Spotify({ store, redirectUri, speaker });
