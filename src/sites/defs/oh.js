// Ohio (Brown; left out by the owner on 2026-12-03; Ohio stays sealed). Farm country: broadleaf woods, fields, barns and grain silos,
// a water tower. OWNER: no landmark model yet (K4 made landmarks for the opening sites only); pick one before Ohio
// opens, then a block in tools/models/sites/landmarks.py and a `landmark: { id, x, z, ry }` line here.
export default {
  seed: 1202,
  sky: { zenith: 0x5482b8 },
  dirt: 0x5e4a32,
  landmark: null,
  // the registry's booth (-30, 140) is 8 m from the nest at (-29, 132): this spot is 24 m from every nest and 75 m from the bus stop
  booth: { x: -45, z: 150 },
  flat: (k) => [k.patch(900, 300, 0x8a8a4a, { x: 0, y: 0.035, z: -470 }, 0.2), k.patch(300, 900, 0x7a8a48, { x: 480, y: 0.035, z: 100 }, 0.2), k.patch(300, 900, 0x9a8a52, { x: -480, y: 0.035, z: 100 }, 0.2)],
  loose: [
    { geo: (f) => f.broadleafGeo(0x5a7a36, 0x44602a), n: 46, rMin: 180, rMax: 292, colors: [0xffffff, 0xe8d090, 0xe0a070] },
    { id: 'pine', n: 10, rMin: 200, rMax: 292 },
  ],
  belt: [{ geo: (f) => f.broadleafGeo(0x557336, 0x40602a), n: 90, colors: [0xffffff, 0xd8c080] }],
  far: (f, rand) => {
    const farm = [];
    for (const a of [-1.9, -0.4, 0.8, 2.3, 3.6]) {
      const r = 700 + rand() * 400;
      farm.push({ a, r, w: 26, d: 16, h: 14, col: 0x9a3a2a }, { a: a + 0.035, r, w: 7, h: 26, col: 0xb8b8b0 }, { a: a + 0.05, r, w: 7, h: 22, col: 0xa8a8a0 });
    }
    return [
      f.treeLine(rand, { n: 150, rMin: 560, rMax: 900, h: [12, 20], cols: [0x4a6a30, 0x587838, 0x3c5a2a], round: 0.85 }),
      f.blocks(farm),
      f.cyl(9, 9, 10, 8, 0xc8c8c0, { x: 640, y: 34, z: -520 }), f.cyl(1.4, 1.4, 36, 5, 0x9a9a92, { x: 640, y: 0, z: -520 }),   // a water tower
      f.ridge(rand, { r: 1350, n: 48, h: f.hills(rand, 25, 15, [3, 7]), col: 0x5a7048, top: 0x6a7c52 }),
    ];
  },
};
