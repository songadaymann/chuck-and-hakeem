// Nevada (Cortez Masto). The WELCOME TO NEVADA sign turned toward the people arriving, Joshua trees, rocks and
// sagebrush on the desert floor, bare mountains round the valley and a strip of towers far off to the north-east.
// OWNER: landmark pick.
export default {
  seed: 1404,
  sky: { zenith: 0x3c7cc8 },
  dirt: 0x8a6a46,
  light: { sun: 0xfff0d6, sunK: 1.6 },
  landmark: { id: 'nv_sign', x: -100, z: -70, ry: 0.5 },
  loose: [
    { id: 'joshua_tree', n: 26, rMin: 150, rMax: 290, gap: 12 },
    { id: 'desert_rock', n: 18, rMin: 170, rMax: 292, gap: 14, s: [0.6, 1.4] },
    { id: 'scrub', n: 90, rMin: 75, rMax: 295, gap: 5, s: [0.7, 1.5] },
  ],
  belt: [{ id: 'scrub', n: 120, s: [0.8, 1.6], gap: 6 }, { id: 'joshua_tree', n: 24, gap: 18 }],
  far: (f, rand) => [
    f.ridge(rand, { r: 1150, n: 96, h: f.hills(rand, 120, 110, [4, 9, 23]), col: 0x8a6a58, top: 0xa88a70 }),
    f.ridge(rand, { r: 1350, n: 64, h: f.hills(rand, 200, 120, [3, 7, 15]), col: 0x8e7e88, top: 0xb0a0a8 }),
    f.skyline(rand, { a0: 0.9, a1: 1.3, n: 16, rMin: 900, rMax: 1100, hMin: 30, hMax: 140, cols: [0xd8c8a8, 0xc0a878, 0xe4dccc, 0x806858] }),
  ],
};
