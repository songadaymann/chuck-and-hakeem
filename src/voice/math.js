// Proximity voice, the browser's pure parts (V2, BUILD-SPEC §3; owner decision 16). No DOM, no WebRTC: unit-tested in
// plain Node (src/voice/voice.test.mjs).

// How loud a voice is at `d` metres: full up to `full`, silent from `range` (the Room's own cut-off, CFG.voice.range),
// a smooth fall in between so walking away fades a voice out instead of cutting it.
export function distGain(d, full = 6, range = 30) {
  if (!(d >= 0)) return 0;
  if (d <= full) return 1;
  if (d >= range || range <= full) return 0;
  const u = 1 - (d - full) / (range - full);
  return u * u * (3 - 2 * u);   // smoothstep
}

// Left/right, from the camera's view matrix (`e` = camera.matrixWorldInverse.elements), the same way the sound effects
// are panned (src/plugins/audio.js hear()): -0.8 (left) .. 0.8 (right).
export function panOf(e, x, y, z, d) {
  if (!e) return 0;
  const sx = e[0] * x + e[4] * y + e[8] * z + e[12];
  return Math.max(-0.8, Math.min(0.8, sx / (10 + Math.max(0, d))));
}

// A `vn` list against what this browser pulls now. `have` maps talker session -> { sid, mids }; `vn` is the Room's
// [[sid, talkerSess, exp, grant]]. Returns what to pull (grants, at most `max` per call) and which sessions to drop.
export function planPulls(have, vn, max = 16) {
  const want = new Map();
  for (const row of Array.isArray(vn) ? vn : []) {
    if (!Array.isArray(row) || row.length < 4) continue;
    const [sid, sess, exp, g] = row;
    if (!Number.isInteger(sid) || typeof sess !== 'string' || typeof g !== 'string' || !Number.isFinite(exp)) continue;
    want.set(sess, { sid, sess, exp, g });
  }
  const pull = [], drop = [];
  for (const [sess, w] of want) if (!have.has(sess)) pull.push(w);
  for (const sess of have.keys()) if (!want.has(sess)) drop.push(sess);
  return { pull: pull.slice(0, max), drop, want };
}

// What a `vx` reason means for the player. Off reasons hide the whole panel (voice is off for everyone).
export const OFF_WHY = new Set(['off', 'spend', 'busy', 'noprov']);
export function whyText(why) {
  switch (why) {
    case 'muted': return 'YOUR MIC IS OFF FOR NOW: PEOPLE REPORTED IT';
    case 'bad': return 'VOICE HICCUPED: TRYING AGAIN';
    case 'bye': return '';
    default: return OFF_WHY.has(why) ? 'VOICE IS OFF RIGHT NOW' : '';
  }
}

// Whether voice may be used at all: the server said so (hi.me.voice.ok, or a later `w`/`vs`), this is not a
// recording, and the page is online. Nothing at all is sent or asked for (not even the microphone) otherwise.
export const voiceAllowed = ({ ok, capture, online }) => !!ok && !capture && !!online;
