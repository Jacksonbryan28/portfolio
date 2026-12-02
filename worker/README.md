# Now playing: going live

The prototypes on `now-playing.html` run on mock data. To show real Spotify
listening, pick one of the two options below. Option A is the full version;
option B is quicker but has less detail.

## Option A: Spotify through a Cloudflare Worker (recommended)

Gives the song, cover, a link to it, playing or paused, and progress. About 15
minutes, all free.

1. **Make a Spotify app.** Go to <https://developer.spotify.com/dashboard>,
   sign in with your Spotify account and choose *Create app*. Any name works.
   Tick *Web API*. Leave the redirect URI for step 3. Copy the **Client ID**
   and **Client secret** from the app's settings.
2. **Deploy the Worker.** Make a free account at <https://dash.cloudflare.com>,
   then in this folder run:
   ```sh
   npx wrangler login
   npx wrangler deploy
   ```
   It prints the Worker's address, like
   `https://now-playing.<you>.workers.dev`.
3. **Add the redirect URI.** Back in the Spotify app settings, add
   `https://now-playing.<you>.workers.dev/callback` as a redirect URI and save.
4. **Add the keys.** Each command asks for the value:
   ```sh
   npx wrangler secret put SPOTIFY_CLIENT_ID
   npx wrangler secret put SPOTIFY_CLIENT_SECRET
   npx wrangler secret put SETUP_KEY      # any long random word, used once
   ```
5. **Sign in once.** Open
   `https://now-playing.<you>.workers.dev/login?key=<your SETUP_KEY>`,
   approve, and the page shows a refresh token. Save it, then turn setup off:
   ```sh
   npx wrangler secret put SPOTIFY_REFRESH_TOKEN
   npx wrangler secret delete SETUP_KEY
   ```
6. **Check it.** Play a song and open `https://now-playing.<you>.workers.dev/`.
   You should see JSON with the song.
7. **Point the site at it.** In the page's `<head>`, set
   ```html
   <meta name="now-playing-endpoint" content="https://now-playing.<you>.workers.dev/">
   ```

The Worker only allows the portfolio's address (and localhost) to read it; the
list is at the top of `now-playing.js`. It caches each answer for 15 seconds,
so visitors never come close to Spotify's limits.

## Option B: Last.fm

No server at all, but Last.fm only knows "playing now" or "last played", with no
progress or pause.

1. Make a Last.fm account and connect Spotify under
   *Settings > Applications > Spotify scrobbling*.
2. Get an API key at <https://www.last.fm/api/account/create>. This key is
   meant to be public, so it can sit in the page.
3. In the page's `<head>`, set
   ```html
   <meta name="now-playing-lastfm" content="your-lastfm-username:your-api-key">
   ```

## Notes

- Spotify stopped giving new apps a song's tempo and energy, so the equalizer
  bars are generated, not measured. They speed up with the mock songs' tempo,
  and run at a steady pace with real data.
- The tint color comes from the cover art in the browser. Spotify's image host
  allows that; if a cover can't be read, the widget uses the site's accent.
