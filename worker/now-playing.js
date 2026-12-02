// Cloudflare Worker: what Jackson is listening to on Spotify, for the portfolio.
//
// The site is static, so it can't hold Spotify keys. This Worker holds them as
// secrets, asks Spotify, and returns only the song, in the shape
// js/now-playing.js expects. Setup steps are in worker/README.md.
//
// Secrets (set with `npx wrangler secret put NAME`):
//   SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, SPOTIFY_REFRESH_TOKEN
//   SETUP_KEY   only while getting the refresh token; delete it afterwards
//
// Routes:
//   GET /              the current (or last played) song as JSON
//   GET /login?key=..  one-time setup: sign in to Spotify
//   GET /callback      one-time setup: shows the refresh token to save

const ALLOWED_ORIGINS = ['https://jacksonbryan28.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];
const SCOPES = 'user-read-currently-playing user-read-recently-played';
const CACHE_SECONDS = 15;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/login') return login(url, env);
    if (url.pathname === '/callback') return callback(url, env);
    if (url.pathname !== '/') return new Response('Not found', { status: 404 });

    const origin = request.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });

    // Cache briefly at the edge, so many visitors still mean few Spotify calls.
    const cache = caches.default;
    const cacheKey = new Request(url.origin + '/', { method: 'GET' });
    let res = await cache.match(cacheKey);
    if (!res) {
      try {
        res = Response.json(await nowPlaying(env), {
          headers: { 'Cache-Control': `public, max-age=${CACHE_SECONDS}` },
        });
      } catch (err) {
        return Response.json({ error: String(err.message || err) }, { status: 502, headers: cors });
      }
      ctx.waitUntil(cache.put(cacheKey, res.clone()));
    }
    res = new Response(res.body, res);
    Object.entries(cors).forEach(([k, v]) => res.headers.set(k, v));
    return res;
  },
};

async function accessToken(env) {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + btoa(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: env.SPOTIFY_REFRESH_TOKEN }),
  });
  if (!res.ok) throw new Error(`Spotify token refresh failed (${res.status})`);
  return (await res.json()).access_token;
}

function shape(item, state, progressMs) {
  return {
    state,
    title: item.name,
    artist: item.artists.map((a) => a.name).join(', '),
    album: item.album.name,
    art: item.album.images[0]?.url || '',
    url: item.external_urls.spotify,
    progressMs: progressMs ?? null,
    durationMs: state === 'idle' ? null : item.duration_ms,
    color: null,
  };
}

async function nowPlaying(env) {
  const token = await accessToken(env);
  const headers = { Authorization: `Bearer ${token}` };

  const now = await fetch('https://api.spotify.com/v1/me/player/currently-playing', { headers });
  if (now.status === 200) {
    const data = await now.json();
    // Podcasts and ads come through without a song; treat them as nothing on.
    if (data.item && data.currently_playing_type === 'track') {
      return shape(data.item, data.is_playing ? 'playing' : 'paused', data.progress_ms);
    }
  } else if (now.status !== 204) {
    throw new Error(`Spotify currently-playing failed (${now.status})`);
  }

  const recent = await fetch('https://api.spotify.com/v1/me/player/recently-played?limit=1', { headers });
  if (!recent.ok) throw new Error(`Spotify recently-played failed (${recent.status})`);
  const last = (await recent.json()).items?.[0];
  return last ? { ...shape(last.track, 'idle'), playedAt: last.played_at } : null;
}

// ---------- One-time setup ----------

function login(url, env) {
  if (!env.SETUP_KEY || url.searchParams.get('key') !== env.SETUP_KEY) {
    return new Response('Setup is off.', { status: 403 });
  }
  const auth = new URL('https://accounts.spotify.com/authorize');
  auth.search = new URLSearchParams({
    response_type: 'code',
    client_id: env.SPOTIFY_CLIENT_ID,
    scope: SCOPES,
    redirect_uri: url.origin + '/callback',
    state: env.SETUP_KEY,
  });
  return Response.redirect(auth.toString(), 302);
}

async function callback(url, env) {
  if (!env.SETUP_KEY || url.searchParams.get('state') !== env.SETUP_KEY) {
    return new Response('Setup is off.', { status: 403 });
  }
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + btoa(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: url.searchParams.get('code') || '',
      redirect_uri: url.origin + '/callback',
    }),
  });
  const data = await res.json();
  if (!data.refresh_token) return new Response(`Spotify said: ${JSON.stringify(data)}`, { status: 400 });
  return new Response(
    `Your refresh token:\n\n${data.refresh_token}\n\nSave it with:\n  npx wrangler secret put SPOTIFY_REFRESH_TOKEN\nthen turn setup off with:\n  npx wrangler secret delete SETUP_KEY\n`,
    { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } },
  );
}
