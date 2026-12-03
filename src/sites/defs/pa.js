// Pennsylvania (Fetterman). A Braddock-style steel works beside the pile, the Monongahela beyond the back fence and
// wooded ridges all round. OWNER: landmark pick.
export default {
  seed: 1303,
  sky: { zenith: 0x5a86b4 },
  dirt: 0x5e4630,
  // Beside the pile, turned to face it, so the walk in shows it. (-95, -75), not (-100, -80): it keeps 7 m from the hub
  // mound spots at (-120, -95) and (-64, -84), where src/lobby.js still puts mounds on every site.
  landmark: { id: 'pa_mill', x: -95, z: -75, ry: Math.PI / 2 },
  flat: (k) => [k.patch(2800, 44, 0x4a5f5a, { x: 0, y: 0.04, z: -332 }, 0.2), k.patch(2800, 5, 0x7f7a6c, { x: 0, y: 0.045, z: -308 }, 0.2)],
  loose: [
    { geo: (f) => f.broadleafGeo(0x5a7238, 0x46602c), n: 30, rMin: 185, rMax: 292, colors: [0xffffff, 0xe0c890, 0xd8a070] },
    { id: 'pine', n: 22, rMin: 190, rMax: 292, s: [0.75, 1.1] },
  ],
  belt: [{ id: 'pine', n: 60, a0: 1.2, a1: 5.1 }, { geo: (f) => f.broadleafGeo(0x557038, 0x3f5a28), n: 40, a0: 1.0, a1: 5.3, colors: [0xffffff, 0xd8b878] }],
  far: (f, rand) => [
    f.ridge(rand, { r: 1000, n: 72, h: f.hills(rand, 70, 55, [3, 8, 17]), col: 0x3f5a36, top: 0x5c6e40 }),
    f.ridge(rand, { r: 1300, n: 48, h: f.hills(rand, 120, 60, [2, 5, 11]), col: 0x4c6448, top: 0x6c7c5a }),
    f.blocks([{ a: -0.7, r: 820, w: 5, h: 70, col: 0x6a5e54 }, { a: -0.62, r: 840, w: 5, h: 64, col: 0x6a5e54 }, { a: 0.45, r: 900, w: 60, d: 30, h: 22, col: 0x5c5a58 }]),
  ],
};
