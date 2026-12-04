// New York (Schumer). The Brooklyn Bridge's tower stands on the west side of the site and its deck runs out over the
// East River beyond the fence; Manhattan fills that horizon, Brooklyn's rooftops the rest. OWNER: landmark pick.
const WATER = 0x3f6478, GULLS = { goose: [0x4b3d2f, 0x17140f], flock: [0xeeeeea, 0x8a9098] };
export default {
  seed: 1101,
  sky: { zenith: 0x467fc0 },
  dirt: 0x6b5236,
  // ry PI/2: the bridge's length (model z) runs along x; the tower at x -250, the land approach toward the pile.
  landmark: { id: 'ny_bridge', x: -250, z: -120, ry: Math.PI / 2 },
  flat: (k) => [k.patch(40, 2800, WATER, { x: -325, y: 0.04, z: 0 }, 0.2), k.patch(6, 2800, 0x8d8a80, { x: -302, y: 0.045, z: 0 }, 0.2)],
  loose: [
    { geo: (f) => f.broadleafGeo(0x557a3a, 0x40602c), n: 34, rMin: 190, rMax: 290, colors: [0xffffff, 0xd8e0c0, 0xf0d8a0] },
    { id: 'pine', n: 14, rMin: 200, rMax: 292, s: [0.7, 1] },
  ],
  belt: [{ geo: (f) => f.broadleafGeo(0x4f7236, 0x3a5a28), n: 70, a0: -0.6, a1: 4.0, colors: [0xffffff, 0xc8d4b0] }],
  far: (f, rand) => [
    f.skyline(rand, { a0: -2.35, a1: -0.75, n: 70, rMin: 820, rMax: 1320, hMin: 30, hMax: 260, cols: [0x8f969c, 0xb4ada0, 0x6d757d, 0xc9c2b4, 0x5a6470] }),
    f.skyline(rand, { a0: -0.75, a1: 3.9, n: 90, rMin: 640, rMax: 1100, hMin: 10, hMax: 46, cols: [0x9a5a44, 0xa8806a, 0x8c8a84, 0xb7a68c], w: [18, 40] }),
  ],
  birds: GULLS,
};
