# Songster

A private music party game for at home. An iPad is the main screen, or you play with only phones, and everyone builds a personal timeline. Hear a song, then put it in the right place on your timeline. The first to collect enough cards wins.

There are two versions with the same game:

- **Web version:** a website without a server. The iPad or phone that hosts runs the game, and the other phones connect to it directly.
- **PC version:** the PC runs the game and everything stays on your own Wi-Fi.

## Web version

1. Open the website on the device that hosts and tap **Host a game**. *Try it without music* shows how it works without Spotify.
2. Tap **Connect Spotify** and follow the steps once. They are also under [Connecting Spotify](#connecting-spotify).
3. Players scan the join code.

**Only phones:** pick *Only phones* under *Screens* in the lobby. The host plays along on the phone that runs the game, and everyone sees the scores on their own phone. Tap a name to see that player's cards.

Good to know:

- Keep the page open on the host's device. While you are in another app the game waits, and the phones reconnect when you come back.
- The game, the Spotify login and the Client ID are kept in the host's browser and are not part of the website. Clearing the browser's website data removes them.
- Phones find the host through the free [PeerJS](https://peerjs.com) server. The game itself goes directly between the devices, or through a PeerJS relay when the network does not allow that.
- If the music plays on the host's phone, that phone also shows the song in the lock screen and Control Center. A speaker or another device is better.

To change the website: `npm run web` builds it and runs it on <http://127.0.0.1:4582>. Every push to `main` publishes it with GitHub Pages.

## PC version: first-time setup

You need [Node.js](https://nodejs.org) 20 or newer and one Spotify Premium account. Players need nothing but a browser.

1. Double-click `start.cmd`, or run `npm install` once and then `npm start`. The setup page is <http://127.0.0.1:4580/setup> and only opens on the PC itself.
2. Follow [Connecting Spotify](#connecting-spotify) on that page.
3. Scan the iPad code on the setup page with the iPad camera.

If phones cannot open the game, check that they are on the same Wi-Fi (not a guest network) and that Windows Firewall lets Node.js accept connections on your current network type.

## Connecting Spotify

You do this once, with one Spotify Premium account. Players do not need Spotify, and neither do the categories without music.

1. Open the setup page: tap **Connect Spotify** in the web version, or open <http://127.0.0.1:4580/setup> on the PC.
2. Log in to the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) with your Premium account and click **Create app**. Any name and description will do.
3. Under **Redirect URIs**, add the address that the setup page shows. For the PC version that is `http://127.0.0.1:4580/callback`. It has to be exactly the same.
4. If it asks which API you want to use, tick **Web API**. Accept the terms and click **Save**.
5. Copy the app's **Client ID**, paste it on the setup page and tap **Save**. The client secret is not needed.
6. Tap **Log in with Spotify** and agree.
7. Open Spotify on the device that should make the sound, play anything for a second, and pick that device in Songster.

If it does not work:

- **Invalid redirect URI:** the address in the Spotify app differs from the one on the setup page. Correct it, save and log in again.
- **Another account than the one that made the app:** add that account in the app under **User Management** first.
- **No device to pick:** Spotify is asleep on that device. Play something there for a second and look again.

## Playing

- Open Spotify on the device that should make the sound and play anything for a second. Then pick that device on the iPad.
- Players scan the join code on the iPad and enter a name.
- **Take turns:** one player places each song. **All at once:** everybody places every song.
- **Playing on the iPad itself:** tap *Play on this iPad too* in the lobby (or *Menu > Play on this iPad* during a game) and enter a name. You then place your songs on the main screen, without a phone. To move to a phone later, tap your name and scan the code.
- **Everyone's cards on the iPad:** set *Cards on screen* to *All* in the lobby, or switch it at any time in the *Menu*.
- **Next** starts the next song right away. Every player has it on their phone, and the first tap counts. *Maximum play time* in the lobby stops each song after 20, 30 or 60 seconds, or lets it play in full.
- A song never comes back in the same lobby, also not in the next game. To start over, use *Menu > Allow all songs again* in the lobby.
- Set the iPad's Auto-Lock to *Never* while playing.
- The Spotify app, lock screen and Control Center show the current song on every device that uses the same account. Keep those out of sight.

## Reconnecting

Every seat is kept on the PC, including cards, turn and chosen spot.

- **Locked phone, lost Wi-Fi or closed tab:** open the page again. It reconnects by itself.
- **Different phone or cleared browser:** scan the join code and choose *Continue as …*, or enter the same name.
- **Still not working:** tap the player on the iPad and scan their personal code.
- **PC or server restarted:** start Songster again. The game continues where it was.

If someone stays away, use *Reveal now* or *Menu > Skip this turn*.

## Songs

`songs.txt` holds the songs, one per line: `year | artist | title`. Separate several artists with a semicolon: `1981 | Queen; David Bowie | Under Pressure`. The first one must match the artist on Spotify exactly, so covers and tribute bands are not picked. Years are when a song first came out. Songs that cannot be found on Spotify are skipped and listed in the server window. Restart after editing.

The headers `[international]`, `[dutch]`, `[rock]`, `[urban]`, `[summer]`, `[foute]` and `[unknown]` are the choices under *Songs* in the lobby. List a song under several headers to put it in several categories, with the same year each time. *Mix* uses every song except those listed only under `[unknown]`.

Three categories work without music and without Spotify:

- **Inventions** come from `inventions.txt`: `year | inventor | invention | picture`. Write years before 1000 with AD or BC, like `105 AD` or `3500 BC`. The pictures load from Wikimedia Commons, so every device needs internet to see them. The source and license of a picture are on its Wikimedia Commons page.
- **Uitspraken** come from `quotes.txt`: `year | who said it | quote`. Who said it is only shown with the answer.
- **Nederlandse uitspraken** are the quotes under the header `[dutch]` in `quotes.txt`. They are part of *Uitspraken* too.

## Good to know

- Spotify's developer policy does not allow games made with its API, so keep this private and do not publish it. All Spotify code is in `server/spotify.js`, so another music source can replace it.
- The rules are in `server/game.js` and `server/session.js`, the screens in `public/`. Both versions use them. `web/` holds only what the web version does differently.
- The PC version stores the Spotify login and the current game in `data/`, which git ignores. Do not share that folder.
- `npm run demo` starts a silent version on port 4581 without Spotify. `npm test` runs the tests.
