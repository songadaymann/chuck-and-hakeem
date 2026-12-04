// Arizona (Kelly). Sonoran desert: saguaros, rocks and brush, red mesas and buttes on the horizon.
// OWNER: no landmark model yet (K4 made landmarks for the opening sites only). Until there is one the site office
// and the kit carry it; a candidate is for the owner (spec §5.11), then one block in tools/models/sites/landmarks.py
// and a `landmark: { id, x, z, ry }` line here.
export default {
  seed: 1505,
  sky: { zenith: 0x2f72c4 },
  dirt: 0x9a5e36,
  light: { sun: 0xfff0d0, sunK: 1.6 },
  landmark: null,
  loose: [
    { id: 'saguaro', n: 40, rMin: 120, rMax: 292, gap: 11, s: [0.8, 1.35] },
    { id: 'desert_rock', n: 22, rMin: 150, rMax: 292, gap: 14, s: [0.6, 1.6], colors: [0xffffff, 0xf0c8a8] },
    { id: 'scrub', n: 80, rMin: 75, rMax: 295, gap: 5, s: [0.7, 1.4] },
  ],
  belt: [{ id: 'saguaro', n: 50, gap: 14 }, { id: 'scrub', n: 90, gap: 6 }],
  far: (f, rand) => {
    const mesas = [];
    for (let i = 0; i < 9; i++) mesas.push({ a: -2.6 + i * 0.62 + rand() * 0.3, r: 900 + rand() * 350, w: 90 + rand() * 160, d: 70 + rand() * 80, h: 50 + rand() * 90, col: [0xa8543a, 0xb8683e, 0x94482e][i % 3] });
    for (let i = 0; i < 6; i++) mesas.push({ a: rand() * 6.28, r: 760 + rand() * 300, w: 20 + rand() * 25, h: 60 + rand() * 70, col: 0xa04a30 });   // buttes
    return [f.ridge(rand, { r: 1380, n: 64, h: f.hills(rand, 60, 50, [3, 6, 14]), col: 0x9a6a5a, top: 0xb88870 }), f.blocks(mesas)];
  },
};
