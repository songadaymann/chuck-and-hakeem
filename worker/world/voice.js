// Proximity voice, World side (V1, BUILD-SPEC §1, §2.4, §3; owner decision 16). No `cloudflare:` import (V10).
//
// The World holds the one global switch. Every Room learns it within a sync (~1 s) and drops all voice when it goes off.
//   on      ctl2.voice.on (admin) AND a relay exists (VOICE_FAKE, or CF_REALTIME_APP_ID + CF_REALTIME_APP_TOKEN +
//           VOICE_SECRET) AND the game is not over its daily spend AND voice is under its own daily cap.
//   vmute   hids muted for a while: by `reportsToMute` different reporters in one day, or by hand (admin `vmute`).
//           Stored under the new key `vmute` ({hid: untilMs}). hids never leave the server.
//   cost    Rooms send listener-talker seconds (`rp` rows [1, s]); they are charged to the day's spend at the
//           relay's price and counted against voice's own cap.
// Admin keys (registerAdmin):
//   voice: { on, range, full, most, pushToTalk, reportsToMute, perDay, muteHours, minDug } (null clears all to defaults)
//          `{ voice: { on: false } }` is the kill switch.
//   vmute: { add: [hid], del: [hid], clear: true }
import { CFG } from '../../shared/config.js';
import { registerAdmin } from './admin.js';
import { isFake, hasProvider } from '../sfu.js';

// OWNER: relay price and stream size. Cloudflare Realtime bills egress at $0.05/GB after 1,000 GB free a month
// (research/voice.json, 2026-12); 50 kbps per delivered talking stream is the research's assumption, not measured.
export const VOICE_COST = { kbps: 50, usdPerGB: 0.05 };
// OWNER: voice's own daily cap in USD, hours a report-mute lasts, and the total a player must have dug before others
// can hear them (0 = anyone; decision 16 leaves "minimum total dug" off unless the owner picks it).
export const VOICE_DEFAULTS = { perDay: 5, muteHours: 24, minDug: 0 };
const RANGES = { range: [2, 200], full: [0, 200], most: [1, 16], reportsToMute: [1, 50], perDay: [0, 1000], muteHours: [0, 720], minDug: [0, 1e12] };
const BOOLS = ['on', 'pushToTalk'];
const REPORTS_PER_DAY = 10;    // reports one person can make count, per day
const HID = /^[a-z2-7]{10}$/;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const fin = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

// Voice state kept on the core (memory; `vmute` is also stored).
function vx(core, now) {
  let s = core.vx;
  if (!s) {
    s = core.vx = { day: dayOf(now), usd: 0, rep: new Map(), by: new Map(), mute: new Map(), loaded: false, loading: null };
    s.loading = Promise.resolve().then(() => core.storage?.get?.('vmute')).then((got) => {
      if (got && typeof got === 'object') for (const [h, t] of Object.entries(got)) if (HID.test(h) && fin(t, 0, 1e15) !== null && !s.mute.has(h)) s.mute.set(h, t);
    }).catch(() => {}).finally(() => { s.loaded = true; });
  }
  if (s.day !== dayOf(now)) { s.day = dayOf(now); s.usd = 0; s.rep.clear(); s.by.clear(); }
  return s;
}
function saveMutes(core, s, now) {
  for (const [h, t] of s.mute) if (t <= now) s.mute.delete(h);
  return Promise.resolve(core.storage?.put?.('vmute', Object.fromEntries(s.mute))).catch(() => {});
}

// The voice settings in force: CFG.voice and the defaults here, with ctl2.voice on top.
export function voiceOf(core) { return { ...CFG.voice, ...VOICE_DEFAULTS, ...(core.ctl2?.voice || {}) }; }

// Whether voice is on right now, and if not, why: off | noprov | busy | spend.
export function voiceState(core, now = Date.now()) {
  const c = voiceOf(core), s = vx(core, now);
  if (c.on !== true) return { on: false, why: 'off' };
  if (!isFake(core.env) && !hasProvider(core.env)) return { on: false, why: 'noprov' };
  if (typeof core.limited === 'function' && core.limited(now) > 0) return { on: false, why: 'busy' };
  if (s.usd >= c.perDay) return { on: false, why: 'spend' };
  return { on: true, why: '' };
}

// What a room's sync brings for voice: `rp` rows [0, fromHid, toHid] (a report) and [1, seconds] (listener-talker
// seconds since that room's last sync).
export function voiceIn(core, arg, now = Date.now()) {
  const rows = Array.isArray(arg?.rp) ? arg.rp.slice(0, 400) : [];
  if (!rows.length) return;
  const c = voiceOf(core), s = vx(core, now);
  let changed = false;
  for (const r of rows) {
    if (!Array.isArray(r)) continue;
    if (r[0] === 1 && fin(r[1], 0, 3600 * 100 * 16) !== null) {
      const usd = r[1] * VOICE_COST.kbps * 125 / 1e9 * VOICE_COST.usdPerGB;   // kbps * 125 = bytes per second
      s.usd += usd;
      if (typeof core.charge === 'function') core.charge(now, usd);
    } else if (r[0] === 0 && HID.test(r[1]) && HID.test(r[2]) && r[1] !== r[2]) {
      const n = s.by.get(r[1]) || 0;
      if (n >= REPORTS_PER_DAY) continue;
      const set = s.rep.get(r[2]) || new Set();
      if (set.has(r[1])) continue;
      set.add(r[1]); s.rep.set(r[2], set); s.by.set(r[1], n + 1);
      if (set.size >= c.reportsToMute && !(s.mute.get(r[2]) > now)) { s.mute.set(r[2], now + c.muteHours * 3600000); changed = true; }
    }
  }
  if (changed) saveMutes(core, s, now);
}

// `voice` and `vmute` in the World -> Room reply. `fake` tells Rooms to sign with the fake key.
export function voiceOut(core, site, now = Date.now()) {
  const c = voiceOf(core), st = voiceState(core, now), s = vx(core, now);
  const voice = { on: st.on, why: st.why, fake: isFake(core.env), range: c.range, full: c.full, most: c.most, pushToTalk: !!c.pushToTalk, minDug: c.minDug };
  const vmute = [];
  for (const [h, t] of s.mute) if (t > now) vmute.push(h);
  return { voice, vmute };
}

// For the admin page: the switch, why it is off, spend today, reports and mutes (counts only).
export function voiceAdmin(core, now = Date.now()) {
  const s = vx(core, now);
  return { ...voiceState(core, now), cfg: voiceOf(core), usd: s.usd, day: s.day, reported: s.rep.size, muted: [...s.mute.values()].filter((t) => t > now).length };
}

registerAdmin('voice', (core, v) => {
  if (v === null) { core.ctl2.voice = {}; return true; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = core.ctl2.voice ||= {};
  let any = false;
  for (const k of BOOLS) if (k in v) { if (v[k] === null) delete o[k]; else if (typeof v[k] === 'boolean') o[k] = v[k]; else continue; any = true; }
  for (const [k, [lo, hi]] of Object.entries(RANGES)) if (k in v) { if (v[k] === null) delete o[k]; else if (fin(v[k], lo, hi) !== null) o[k] = v[k]; else continue; any = true; }
  return any;
});

registerAdmin('vmute', async (core, v, patch, now) => {
  if (!v || typeof v !== 'object') return false;
  const s = vx(core, now), c = voiceOf(core);
  await s.loading;
  if (v.clear === true) s.mute.clear();
  for (const h of Array.isArray(v.del) ? v.del : []) s.mute.delete(h);
  for (const h of Array.isArray(v.add) ? v.add.slice(0, 100) : []) if (HID.test(h)) s.mute.set(h, now + c.muteHours * 3600000);
  await saveMutes(core, s, now);
  return true;
});
