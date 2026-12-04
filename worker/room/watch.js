// Room v2: watch sockets (r-watch; client C11). A watcher sees a site's room as it is (piles, positions, the world
// news) but is never a player: it takes no seat (the Worker does not call World.assign for it), is not counted in the
// room's `count` (so /api/status `online` does not change), is not in anyone's player list, and anything it sends
// is ignored. No `cloudflare:` import (V10).
export const WATCH = {
  most: 40,               // watchers one room will hold, on top of its players
  perIp: 4,               // watchers from one network address in one room
  maxSec: 6 * 3600,       // a watch socket is closed after this long (a kiosk redials)
};

// The room a watcher joins: the site's first room, which is where fill-the-fullest seating puts most people.
export const watchRoom = (site) => `${site}:r1`;

// May this watcher come in? `watchers` is the room's Map ws -> { ip, at }.
export function watchRefusal(watchers, ip) {
  if (watchers.size >= WATCH.most) return [4503, 'full'];
  let same = 0;
  for (const w of watchers.values()) if (ip && w.ip === ip) same++;
  return same >= WATCH.perIp ? [4429, 'too many connections from one place'] : null;
}

// Watchers who have been here too long.
export function staleWatchers(watchers, now) {
  const out = [];
  for (const [ws, w] of watchers) if (now - w.at > WATCH.maxSec * 1000) out.push(ws);
  return out;
}
