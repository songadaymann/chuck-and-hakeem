// Hawaii (Schatz). Palms and flowering shrubs, a beach behind the pile, the Pacific to the horizon, green ridges on one
// side and a crater-topped headland on the other. OWNER: no landmark model yet (K4 made landmarks for the opening
// sites only); pick one, then a block in tools/models/sites/landmarks.py and a `landmark: { id, x, z, ry }` line here.
// OWNER: palms are drawn with the scenery kit's shapes (src/sites/kit/flora.js); a K4 palm would match the kit.
const BIRDS = { goose: [0x2a2a2e, 0x111114], flock: [0xf2f2ee, 0x9aa0a6] };
export default {
  seed: 1707,
  sky: { zenith: 0x2f86d0 },
  dirt: 0x6a4a34,
  light: { sun: 0xfff4dc, sunK: 1.6 },
  landmark: null,
  // the shore runs across behind the pile, outside the fence: sand, then the sea out to the horizon
  flat: (k) => [k.patch(2800, 70, 0xd8c79a, { x: 0, y: 0.035, z: -285 }, 0.2), k.patch(2800, 1200, 0x2f7a9a, { x: 0, y: 0.04, z: -920 }, 0.2), k.patch(2800, 14, 0x5aa8c0, { x: 0, y: 0.045, z: -327 }, 0.2)],
  loose: [
    { geo: (f) => f.palmGeo(), both: true, n: 44, rMin: 140, rMax: 292, gap: 10, s: [0.85, 1.25] },
    { geo: (f) => f.shrubGeo(0x3f7a34, 0xe0406a), n: 26, rMin: 90, rMax: 290, gap: 8 },
    { geo: (f) => f.shrubGeo(0x467a3a, 0xf2c030), n: 20, rMin: 90, rMax: 290, gap: 8 },
    { id: 'desert_rock', n: 10, rMin: 160, rMax: 292, gap: 16, s: [0.5, 1], colors: [0x6a6260] },
  ],
  belt: [{ geo: (f) => f.palmGeo(), both: true, n: 50, a0: 1.3, a1: 4.98, gap: 11 }],
  far: (f, rand) => [
    f.ridge(rand, { r: 1150, a0: 1.4, a1: 4.9, n: 72, h: f.hills(rand, 180, 120, [5, 11, 23]), col: 0x2e5a30, top: 0x4a7a3a }),
    f.peak(-1.1, 1050, { base: 260, h: 150, col: 0x6a6a4a, sides: 10, top: 0x7a7a56 }),
  ],
  birds: BIRDS,
};
