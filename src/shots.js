// Camera moves that work at any site with any number of piles, from the piles' own positions, sizes and facings.
// Pure (no three.js, no DOM), so node tools can import it: tools/livefilm.mjs flies these over the live dig, and the
// director (src/plugins/director.js) uses the same framings for its site shots.
//
// A pile here is { id, name, x, z, L, facing, base }: x, z its middle, L its size (1 = the Capitol pair), facing the
// way its face looks (radians, as three.js rotation.y: 0 = +z), base the ground under it.
// A key is [camX, camY, camZ, lookX, lookY, lookZ, fov]; a move runs through its keys on a smooth curve.

// Keys round a point: `n` keys from bearing a0 to a1 (0 = straight down +z from the point), radius r, height h, looking at height ly.
export const orbitKeys = (cx, cz, r, h, ly, a0, a1, fov, n = 7) => Array.from({ length: n }, (_, i) => {
  const t = a0 + (a1 - a0) * i / (n - 1);
  return [cx + Math.sin(t) * r, h, cz + Math.cos(t) * r, cx, ly, cz, fov];
});

// A point `ahead` metres in front of a pile and `side` metres to its right (times its L), `up` above its base.
export const near = (p, ahead, side = 0, up = 0) => {
  const L = p.L || 1, f = p.facing || 0, s = Math.sin(f), c = Math.cos(f);
  return [p.x + (ahead * s + side * c) * L, (p.base || 0) + up * L, p.z + (ahead * c - side * s) * L];
};

// The middle of everything here and how far it spreads, for the wide moves.
export function spread(piles) {
  if (!piles.length) return { x: 0, z: 0, r: 60 };
  const x = piles.reduce((a, p) => a + p.x, 0) / piles.length, z = piles.reduce((a, p) => a + p.z, 0) / piles.length;
  const r = Math.max(...piles.map((p) => Math.hypot(p.x - x, p.z - z) + 32 * (p.L || 1)));
  return { x, z, r };
}

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pile';

// Moves for one site: a grand orbit of the whole site and an overhead, then for each pile a dive in to his face, an
// orbit at head height and a rise from his feet to the whole pile. `near` is where the (hidden) camera player stands,
// so the diggers drawn are the ones in frame.
export function siteMoves(piles, { site = 'site' } = {}) {
  const all = spread(piles), moves = [];
  const front = piles[0] ? near(piles[0], 42) : [all.x, 0, all.z + 42];
  moves.push({ name: `${site}-grand-orbit`, secs: 14, near: [front[0], front[2]], keys: orbitKeys(all.x, all.z, Math.max(120, all.r * 2.2), Math.max(70, all.r * 1.1), 12, -0.9, 0.9, 50) });
  moves.push({ name: `${site}-overhead`, secs: 12, near: [front[0], front[2]], keys: [
    [all.x - all.r, Math.max(150, all.r * 2.4), all.z + 50, all.x - 10, 0, all.z + 8, 55],
    [all.x, Math.max(165, all.r * 2.6), all.z + 52, all.x, 0, all.z + 9, 55],
    [all.x + all.r, Math.max(150, all.r * 2.4), all.z + 50, all.x + 10, 0, all.z + 8, 55]] });
  for (const p of piles) {
    const L = p.L || 1, b = p.base || 0, head = b + 30 * L, n = slug(p.id || p.name), at = near(p, 42);
    const k = (ahead, side, up, look, fov) => { const c = near(p, ahead, side, up); return [c[0], c[1], c[2], p.x, b + look * L, p.z, fov]; };
    moves.push({ name: `${n}-dive`, secs: 11, near: [at[0], at[2]], keys: [k(220, 160, 150, 15, 55), k(150, 100, 80, 18, 55), k(75, 30, 30, 22, 58), k(50, 12, 20, 26, 62)] });
    moves.push({ name: `${n}-orbit`, secs: 14, near: [at[0], at[2]], keys: orbitKeys(p.x, p.z, 70 * L, b + 38 * L, b + 16 * L, (p.facing || 0) - 1.1, (p.facing || 0) + 1.1, 58) });
    moves.push({ name: `${n}-rise`, secs: 13, near: [at[0], at[2]], keys: [k(54, 4, 5, 24, 62), k(86, 10, 24, 24, 60), k(140, 30, 62, 18, 56), k(195, 50, 105, 12, 52)] });
    moves.push({ name: `${n}-face`, secs: 10, near: [at[0], at[2]], keys: orbitKeys(p.x, p.z, 52 * L, head + 10 * L, head + 2 * L, (p.facing || 0) + 0.9, (p.facing || 0) - 0.9, 55, 5) });
  }
  return moves;
}

// The piles of a running page, in the shape above (call inside the page: window.__game).
export function pilesOf(game) {
  return (game.piles?.list || []).map((p) => {
    const gi = p.giant, c = gi?.cfg || p.def || {};
    return { id: p.id, name: c.name, x: gi?.x ?? c.x ?? 0, z: gi?.z ?? c.z ?? 0, L: gi?.L || c.L || 1, facing: gi?.root?.userData.facing ?? c.facing ?? 0, base: gi?.root?.userData.baseY ?? 0 };
  });
}
