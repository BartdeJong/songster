const SDK = 'https://sdk.scdn.co/spotify-player.js';
const PATIENCE = 10_000;

/** Lets this page make the sound itself, as a Spotify device. The Spotify app does not have to be open. */
export class Speaker {
  name = 'Songster';
  id = null; // Spotify's id for this page, new on every visit
  activated = false;
  blocked = false;

  constructor({ token, onBlocked }) {
    this.token = token;
    this.onBlocked = onBlocked;
    // Safari only plays sound after a tap, also when somebody else's phone starts the song.
    document.addEventListener('click', () => this.activate(), { capture: true });
  }

  activate() {
    if (!this.player || (this.activated && !this.blocked)) return;
    this.activated = true;
    this.player.activateElement().catch(() => { this.activated = false; });
    if (this.blocked) {
      this.blocked = false;
      this.player.resume().catch(() => {});
    }
  }

  /** Resolves to the device id. With `fresh` it connects again, for when Spotify no longer knows this page. */
  connect({ fresh = false } = {}) {
    if (this.id && !fresh) return Promise.resolve(this.id);
    this.connecting ??= this.open().finally(() => { this.connecting = null; });
    return this.connecting;
  }

  async open() {
    this.id = null;
    if (!this.player) {
      await loadSdk();
      this.create();
    } else {
      this.player.disconnect();
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Spotify did not answer. Try again.')), PATIENCE);
      this.settle = (error, id) => {
        clearTimeout(timer);
        if (error) reject(error); else resolve(id);
      };
      this.player.connect().then((ok) => { if (!ok) this.settle(new Error('Could not connect to Spotify.')); }, this.settle);
    });
  }

  create() {
    const player = new window.Spotify.Player({
      name: this.name,
      volume: 1,
      enableMediaSession: false, // would show the answer on the lock screen
      getOAuthToken: (use) => { this.token().then(use, (error) => this.settle?.(error)); },
    });
    player.addListener('ready', ({ device_id: id }) => { this.id = id; this.settle?.(null, id); });
    player.addListener('not_ready', () => { this.id = null; });
    player.addListener('autoplay_failed', () => { this.blocked = true; this.onBlocked(); });
    for (const kind of ['initialization_error', 'authentication_error', 'account_error']) {
      player.addListener(kind, ({ message }) => this.settle?.(new Error(kind === 'account_error' ? 'This needs Spotify Premium.' : message)));
    }
    player.addListener('playback_error', ({ message }) => console.warn(`Speaker: ${message}`));
    this.player = player;
  }

  /** A song that was stopped must not start again at the next tap. */
  stopped() { this.blocked = false; }
}

let sdk;
function loadSdk() {
  sdk ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      sdk = null;
      reject(new Error('Could not load the Spotify player.'));
    };
    const timer = setTimeout(fail, PATIENCE);
    window.onSpotifyWebPlaybackSDKReady = () => { clearTimeout(timer); resolve(); };
    script.src = SDK;
    script.onerror = fail;
    document.head.append(script);
  });
  return sdk;
}
