// The pipe between the two games: where it goes and where you came from. The same contract lives in BANG BANG
// BALLROOM (src/game/pipe/link.js there): entering a pipe goes to <the other game>?pipe=<origin>, origin being
// `ballroom` or `chuck-and-hakeem`.
//   production: https://mann.cool/ballroom/ (BANG BANG BALLROOM, BALLROOM_URL) and https://mann.cool/leave/ (this game)
//   localhost / 127.0.0.1 / a private LAN address: the same host, port 5300 (ballroom) or 5301 (Chuck and Hakeem)
//   ?pipeTo=<url> overrides the destination (tests); only http(s) on a local / LAN host or mann.cool is accepted
export const ORIGIN = 'chuck-and-hakeem';
export const BALLROOM_URL = 'https://mann.cool/ballroom/';   // the ballroom's mann.cool slug is 'ballroom'
export const PROD = { ballroom: BALLROOM_URL, 'chuck-and-hakeem': 'https://mann.cool/leave/' };
export const LOCAL_PORT = { ballroom: 5300, 'chuck-and-hakeem': 5301 };
export const ORIGINS = ['ballroom', 'chuck-and-hakeem'];

export function localHost(h) {
  h = String(h || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.local') || h.endsWith('.localhost')
    || /^10\.\d+\.\d+\.\d+$/.test(h) || /^192\.168\.\d+\.\d+$/.test(h) || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h);
}

export function pipeDest(to = 'ballroom', loc = location) {
  const q = new URLSearchParams(loc.search);
  let u = null;
  const over = q.get('pipeTo');
  if (over) {
    try {
      const t = new URL(over, loc.href);
      if ((t.protocol === 'http:' || t.protocol === 'https:') && (localHost(t.hostname) || t.hostname === 'mann.cool')) u = t;
    } catch (e) { u = null; }
  }
  if (!u) u = localHost(loc.hostname) ? new URL(`${loc.protocol}//${loc.hostname}:${LOCAL_PORT[to]}/`) : new URL(PROD[to]);
  u.searchParams.set('pipe', ORIGIN);
  return u.href;
}

export function arrivedFrom(loc = location) {
  const v = new URLSearchParams(loc.search).get('pipe');
  return v && ORIGINS.includes(v) && v !== ORIGIN ? v : null;
}

export function forgetArrival() {
  try {
    const u = new URL(location.href);
    if (!u.searchParams.has('pipe')) return;
    u.searchParams.delete('pipe');
    history.replaceState(history.state, '', u.pathname + (u.searchParams.toString() ? '?' + u.searchParams : '') + u.hash);
  } catch (e) { /* harmless */ }
}
