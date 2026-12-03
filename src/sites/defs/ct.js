// Connecticut (Blumenthal). New England woods, a white church steeple and wooded hills. OWNER: no landmark model yet
// (K4 made landmarks for the opening sites only); pick one, then a block in tools/models/sites/landmarks.py and a
// `landmark: { id, x, z, ry }` line here.
const GULLS = { goose: [0x4b3d2f, 0x17140f], flock: [0xeeeeea, 0x8a9098] };
export default {
  seed: 1606,
  sky: { zenith: 0x4a7cb8 },
  dirt: 0x5a4430,
  landmark: null,
  loose: [
    { geo: (f) => f.broadleafGeo(0x5a7434, 0x46602a), n: 40, rMin: 185, rMax: 292, colors: [0xffffff, 0xf0b060, 0xe07040, 0xe8d070] },
    { id: 'pine', n: 22, rMin: 190, rMax: 292, s: [0.8, 1.15] },
    { id: 'desert_rock', n: 10, rMin: 160, rMax: 290, gap: 16, s: [0.4, 0.8], colors: [0x9a9a98] },
  ],
  belt: [{ geo: (f) => f.broadleafGeo(0x557034, 0x40602a), n: 70, colors: [0xffffff, 0xf0a050, 0xd86a3a] }, { id: 'pine', n: 40 }],
  far: (f, rand) => [
    f.ridge(rand, { r: 980, n: 72, h: f.hills(rand, 55, 35, [3, 7, 15]), col: 0x4a6038, top: 0x6a7044 }),
    f.ridge(rand, { r: 1320, n: 48, h: f.hills(rand, 90, 40, [2, 5, 9]), col: 0x56684e, top: 0x6e7a60 }),
    // the church: a white box, a tower and a spire, toward the north-east
    f.box(24, 14, 40, 0xf4f2ea, { x: 420, z: -620, ry: 0.5 }), f.box(8, 26, 8, 0xf4f2ea, { x: 409, z: -603, ry: 0.5 }), f.cone(5, 22, 6, 0xe8e6de, { x: 409, y: 26, z: -603 }),
  ],
  birds: GULLS,
};
