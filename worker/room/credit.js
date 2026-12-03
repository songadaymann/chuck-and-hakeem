// Room v2: crediting what players dug (per pile, from the World's `vw`), what goes into a save, the hid used on top
// lists, and the small per-sync aggregates (`here`, `tp`). No `cloudflare:` import (V10).
import { NONE_W } from '../../shared/proto.js';
import { byW } from './mirror.js';
import { invOf } from './inv.js';
import { dayOf } from './msgs.js';
import { gridOf } from '../../shared/piles.js';

// hid: a player's id on public top lists. First 10 characters of base32(sha256(code + ':hid')). Computed here, sent
// to the World with top-list rows, never to a browser (BUILD-SPEC §2.5).
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
export async function hidOf(code) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code + ':hid')));
  const bits = [...h.subarray(0, 7)].map((b) => b.toString(2).padStart(8, '0')).join('');   // 56 bits, 50 used
  let out = '';
  for (let i = 0; i < 10; i++) out += B32[parseInt(bits.slice(i * 5, i * 5 + 5), 2)];
  return out;
}

// A shard's per-pile totals in whatever shape it sends ({w: dug}, [[w, dug]] or [{w, dug}]) as a Map w -> dug.
export function pcOf(v) {
  if (Array.isArray(v) && v.length && v[0] && !Array.isArray(v[0]) && typeof v[0] === 'object') return new Map(v.filter((r) => Number.isInteger(r.w) && Number.isFinite(r.dug)).map((r) => [r.w, r.dug]));
  const m = byW(v);
  for (const [w, d] of m) if (!Number.isFinite(d)) m.delete(w);
  return m;
}

// The World's answer to a batch of ops: vols[i] m3 to op i's player, vw[i] the pile it came off. The lifetime total and
// the per-pile total both grow; a player who left while their bites were in flight is returned to be saved once.
// boost (optional, inv.credit): (p, w, v) -> the m3 to credit for v off pile w (away/home boosts; the pile is unchanged).
export function creditOps(list, vols, vw, boost) {
  const gone = new Set();
  if (!Array.isArray(vols)) return gone;
  vols.forEach((v, i) => {
    if (!(v > 0) || !list[i]) return;
    const p = list[i][4];
    const w = Array.isArray(vw) ? vw[i] : NONE_W;
    if (typeof boost === 'function') { const b = boost(p, w, v); if (b > 0) v = b; }
    p.dug += v; p.credit = true;
    if (Number.isInteger(w) && w !== NONE_W) { p.pc.set(w, (p.pc.get(w) || 0) + v); p.pcNew.set(w, (p.pcNew.get(w) || 0) + v); p.pcTop.add(w); }
    if (p.left) gone.add(p);
  });
  return gone;
}

// Anything of this player's not yet written down.
export const unsaved = (p) => p.dug > p.saved || p.st.some((v, i) => v > p.stSaved[i]) || p.pcNew.size > 0 || p.invNew.size > 0 || Object.keys(p.xNew).length > 0;

// Take a save's worth from a player: marks it saved now and returns what to send plus how to undo if the write fails.
//   args: [code, delta, char, name, st, x?]  (x only when there is v2 news: S4's Players.add takes it, R0's ignores it)
// x.shiftDay (UTC 'YYYY-MM-DD') rides on this seat's first save of the day that carries digging; the shard answers
// firstToday when that began a new shift (the Room counts those as `newDay`). p.day remembers the day it was sent.
export function takeSave(p, now = Date.now()) {
  const delta = p.dug - p.saved, sent = p.dug, sd = p.st.map((v, i) => v - p.stSaved[i]);
  const pc = [...p.pcNew], inv = [...p.invNew], extra = p.xNew, day = dayOf(now), prevDay = p.day;
  const x = { ...extra };
  if (pc.length) x.pc = pc;
  if (inv.length) x.inv = inv;
  if (delta > 0 && p.day !== day) { x.shiftDay = day; p.day = day; }
  p.saved = sent; p.stSaved = p.st.slice(); p.savedAt = now; p.pcNew = new Map(); p.invNew = new Map(); p.xNew = {};
  const args = [p.code, delta, p.char, p.name, sd];
  if (Object.keys(x).length) args.push(x);
  const undo = () => {
    p.saved -= delta; p.stSaved = p.stSaved.map((v, i) => v - sd[i]);
    for (const [w, d] of pc) p.pcNew.set(w, (p.pcNew.get(w) || 0) + d);
    for (const [k, d] of inv) p.invNew.set(k, (p.invNew.get(k) || 0) + d);   // increases: add back
    for (const k of Object.keys(extra)) if (!(k in p.xNew)) p.xNew[k] = extra[k];
    p.day = prevDay;
  };
  return { args, sent, undo };
}

// After a save the shard tells us its totals, which can be higher than ours if another seat on this code saved too.
// Returns true when the player's lifetime total moved up (the caller re-pins and tells the browser).
export function settleSave(p, r, sent) {
  if (p.left || !r) return false;
  const total = typeof r === 'number' ? r : r.dug;
  if (typeof r === 'object') {
    ['kills', 'nests', 'saves'].forEach((k, i) => { const more = (r[k] || 0) - p.stSaved[i]; if (more > 0) { p.st[i] += more; p.stSaved[i] += more; p.stNew = true; } });
    if (r.pc !== undefined) for (const [w, d] of pcOf(r.pc)) if (d > (p.pc.get(w) || 0) - (p.pcNew.get(w) || 0)) p.pc.set(w, d + (p.pcNew.get(w) || 0));
    // inventory totals of the keys this save touched; a fact only goes up (another seat may have raised it too)
    if (r.inv && typeof r.inv === 'object') for (const [k, n] of Object.entries(invOf(r.inv))) {
      if (Number.isFinite(n) && n + (p.invNew.get(k) || 0) > (p.inv[k] || 0)) p.inv[k] = n + (p.invNew.get(k) || 0);
    }
  }
  if (Number.isFinite(total) && total > sent + 0.05) { const extra = total - sent; p.dug += extra; p.saved += extra; return true; }
  return false;
}

// Top-list rows for piles whose totals moved since the last sync: [[w, hid, name, total]].
export function topRows(players) {
  const out = [];
  for (const p of players) {
    if (!p.pcTop.size || !p.hid) { p.pcTop.clear(); continue; }
    for (const w of p.pcTop) out.push([w, p.hid, p.name, Math.round((p.pc.get(w) || 0) * 10) / 10]);
    p.pcTop.clear();
  }
  return out;
}

// How many seated players stand on each pile at the site: [[w, n]] (only piles with someone on them).
export function hereRows(players, defs) {
  const out = [];
  for (const d of defs || []) {
    if (!Number.isFinite(d.x) || !Number.isFinite(d.z)) continue;
    const r = gridOf(d.L > 0 ? d.L : 1).size / 2;   // W2 integration: def.size is a volume multiple, not metres
    let n = 0;
    for (const p of players) if (Math.abs(p.x - d.x) <= r && Math.abs(p.z - d.z) <= r) n++;
    if (n) out.push([d.w, n]);
  }
  return out;
}
