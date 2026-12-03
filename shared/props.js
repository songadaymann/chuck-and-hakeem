// What stands under a vote pile (BUILD-SPEC §2.2): the solid shape each prop gives the dirt's floor, so the server
// and every browser agree where you can stand. Shapes are in metres at L = 1, in the prop's own frame (x to its right,
// z towards the front, y up from the ground it stands on); a pile scales them by its L.
// The art (K4: tools/models/vote_props.py, public/models/events/<id>.glb) writes a sidecar whose `stand` must match
// these shapes. There is no ballot box, and there never will be one (DECISIONS 1).
//
// Each shape is a list of parts: { box: [x0, x1, z0, z1], h } or { cyl: [x, z, r], h }. h is the top of the part.
export const PROP_SHAPES = {
  // the bill: a thick stack of paper, standing on its long edge like an open book
  bill: { title: 'THE BILL', parts: [{ box: [-11, 11, -3, 3], h: 30 }] },
  // the chair (an empty seat at a vote): seat and high back
  chair: { title: 'THE EMPTY CHAIR', parts: [{ box: [-9, 9, -6, 9], h: 15 }, { box: [-9, 9, -9, -6], h: 34 }] },
  // the gavel, lying on its side: handle and head
  gavel: { title: 'THE GAVEL', parts: [{ box: [-16, 4, -1.6, 1.6], h: 3.2 }, { box: [4, 13, -5, 5], h: 10 }] },
  // a pen, lying down
  pen: { title: 'THE PEN', parts: [{ box: [-18, 18, -1.4, 1.4], h: 2.8 }] },
  // a can (kicked down the road)
  can: { title: 'THE CAN', parts: [{ cyl: [0, 0, 7.5], h: 25 }] },
  // a receipt, standing on end, curling
  receipt: { title: 'THE RECEIPT', parts: [{ box: [-6, 6, -1, 1], h: 28 }] },
  // a plain crate
  box: { title: 'THE BOX', parts: [{ box: [-10, 10, -10, 10], h: 20 }] },
};
export const PROP_IDS = Object.keys(PROP_SHAPES);

// Height of the prop's solid top above its base at a point in its own frame (lx, lz), scaled by L; -Infinity where
// there is no prop.
export function propTop(id, lx, lz, L = 1) {
  const s = PROP_SHAPES[id];
  if (!s) return -Infinity;
  const x = lx / L, z = lz / L;
  let h = -Infinity;
  for (const p of s.parts) {
    if (p.box) { const [x0, x1, z0, z1] = p.box; if (x >= x0 && x <= x1 && z >= z0 && z <= z1) h = Math.max(h, p.h * L); }
    else if (p.cyl) { const [cx, cz, r] = p.cyl; if ((x - cx) ** 2 + (z - cz) ** 2 < r * r) h = Math.max(h, p.h * L); }
  }
  return h;
}
