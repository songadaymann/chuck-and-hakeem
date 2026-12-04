// A small QR code encoder of our own (BUILD-SPEC C7, f-qr): byte mode, error correction level M, versions 1-40.
// No dependencies, no network. The reps panel uses it on a desktop to hand a phone number to the player's phone:
// the code holds a link to call.html on this site, which looks the office up itself (see public/call.html).
// The algorithm follows ISO/IEC 18004 as laid out in Project Nayuki's reference encoder (MIT).
//
//   encode(text)           -> { size, dark(x, y), version }   (throws if it does not fit in version 40)
//   svg(text, { quiet })   -> an <svg> element: one <path> for every dark module, on a light square
//
// It is also loaded as a plugin (src/plugins/index.js loads every file here): game.plugins.qr = { encode, svg }.

// error correction codewords per block and number of blocks, level M, by version (index 0 unused)
const ECC_M = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
const BLOCKS_M = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
const FORMAT_M = 0;   // the two format bits for level M

const rawModules = (v) => {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v >= 7) n -= 36; }
  return n;
};
const dataCodewords = (v) => Math.floor(rawModules(v) / 8) - ECC_M[v] * BLOCKS_M[v];

// ---- Reed-Solomon over GF(2^8), polynomial 0x11D
const gfMul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z & 255; };
function rsDivisor(degree) {
  const r = new Array(degree).fill(0); r[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) { r[j] = gfMul(r[j], root); if (j + 1 < degree) r[j] ^= r[j + 1]; }
    root = gfMul(root, 2);
  }
  return r;
}
function rsRemainder(data, div) {
  const r = new Array(div.length).fill(0);
  for (const b of data) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= gfMul(c, f); }); }
  return r;
}

// ---- the data bits: mode 0100, the count, the bytes, terminator, padding
function codewords(bytes, v) {
  const bits = [], put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const cap = dataCodewords(v) * 8;
  put(0, Math.min(4, cap - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; out.push(b); }
  return out;
}

// split into blocks, add each block's error correction, interleave
function interleave(data, v) {
  const nb = BLOCKS_M[v], ecl = ECC_M[v], raw = Math.floor(rawModules(v) / 8), short = nb - (raw % nb), shortLen = Math.floor(raw / nb);
  const div = rsDivisor(ecl), blocks = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const dat = data.slice(k, k + shortLen - ecl + (i < short ? 0 : 1)); k += dat.length;
    const ecc = rsRemainder(dat, div);
    if (i < short) dat.push(0);
    blocks.push(dat.concat(ecc));
  }
  const out = [];
  for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => { if (i !== shortLen - ecl || j >= short) out.push(b[i]); });
  return out;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function build(v, cw, mask) {
  const size = v * 4 + 17, m = new Uint8Array(size * size), fn = new Uint8Array(size * size);
  const set = (x, y, d) => { m[y * size + x] = d ? 1 : 0; fn[y * size + x] = 1; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  if (v > 1) {
    const na = Math.floor(v / 7) + 2, step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (na * 2 - 2)) * 2, pos = [6];
    for (let p = size - 7; pos.length < na; p -= step) pos.splice(1, 0, p);
    pos.forEach((ax, i) => pos.forEach((ay, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === na - 1) || (i === na - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
  }
  // format bits (drawn now so they are marked as function modules, and again with the real values below)
  const format = () => {
    const data = (FORMAT_M << 3) | mask;
    let r = data; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const b = ((data << 10) | r) ^ 0x5412, bit = (i) => (b >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, 1);
  };
  format();
  if (v >= 7) {
    let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const b = (v << 12) | r;
    for (let i = 0; i < 18; i++) { const d = (b >>> i) & 1, a = size - 11 + (i % 3), c = Math.floor(i / 3); set(a, c, d); set(c, a, d); }
  }
  // the codewords, in the zigzag, then the mask over everything that is not a function module
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
      if (!fn[y * size + x] && i < cw.length * 8) { m[y * size + x] = (cw[i >>> 3] >>> (7 - (i & 7))) & 1; i++; }
    }
  }
  const f = MASKS[mask];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y * size + x] && f(x, y)) m[y * size + x] ^= 1;
  format();
  return { size, m };
}

// The usual penalty score: long runs, 2x2 blocks, finder look-alikes, and an uneven share of dark modules.
function penalty({ size, m }) {
  let p = 0, dark = 0;
  const at = (x, y) => m[y * size + x];
  for (let pass = 0; pass < 2; pass++) {
    for (let a = 0; a < size; a++) {
      let run = 0, prev = -1;
      const line = [];
      for (let b = 0; b < size; b++) {
        const c = pass ? at(a, b) : at(b, a);
        line.push(c);
        if (c === prev) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else { prev = c; run = 1; }
      }
      // 1:1:3:1:1 with four light modules on one side (outside the symbol counts as light)
      const s = [0, 0, 0, 0, ...line, 0, 0, 0, 0];
      for (let k = 0; k + 11 <= s.length; k++) {
        const w = s.slice(k, k + 11).join('');
        if (w === '10111010000' || w === '00001011101') p += 40;
      }
    }
  }
  for (let y = 0; y + 1 < size; y++) for (let x = 0; x + 1 < size; x++) {
    const c = at(x, y);
    if (c === at(x + 1, y) && c === at(x, y + 1) && c === at(x + 1, y + 1)) p += 3;
  }
  for (const c of m) dark += c;
  const total = size * size;
  p += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return p;
}

export function encode(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let v = 1;
  while (v <= 40 && dataCodewords(v) < Math.ceil((4 + (v < 10 ? 8 : 16) + bytes.length * 8) / 8)) v++;
  if (v > 40) throw new Error('qr: too long');
  const cw = interleave(codewords(bytes, v), v);
  let best = null, bestP = Infinity;
  for (let mask = 0; mask < 8; mask++) { const q = build(v, cw, mask), p = penalty(q); if (p < bestP) { best = q; bestP = p; } }
  const { size, m } = best;
  return { size, version: v, dark: (x, y) => x >= 0 && y >= 0 && x < size && y < size && m[y * size + x] === 1 };
}

const NS = 'http://www.w3.org/2000/svg';
export function svg(text, { quiet = 4, dark = '#14110d', light = '#ffffff' } = {}) {
  const q = encode(text), n = q.size + quiet * 2;
  let d = '';
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.dark(x, y)) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', `0 0 ${n} ${n}`); s.setAttribute('shape-rendering', 'crispEdges'); s.setAttribute('role', 'img');
  const bg = document.createElementNS(NS, 'rect'), path = document.createElementNS(NS, 'path');
  bg.setAttribute('width', n); bg.setAttribute('height', n); bg.setAttribute('fill', light);
  path.setAttribute('d', d); path.setAttribute('fill', dark);
  s.append(bg, path);
  return s;
}

export function init() { return { encode, svg }; }
