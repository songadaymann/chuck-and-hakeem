// Calibration numbers for the expansion's pacing and boosts (S3). `node tools/simweek.mjs --solve q` rewrites the
// quotaQ line below; everything else is set by hand. The owner approves the table `simweek --check` prints (§5.8).
// Nothing in the live (v1) game reads this file.
export const TUNE = {
  // quota pacing (senator piles): real m3 one shovel-second is worth, before the tool boost and the per-tier clamp.
  // Solved by simweek: the least q at which the reference crowd (refAvg) meets every layer at the opening sites, at every
  // simStarts open date and through a simPause closure. Solved with layer shares in proportion to each layer's open time
  // (simweek --slices time), which needs F0's piles.js layersFor to make those slices: with its equal slices the short
  // first layer sets q (0.0089, and the reference crowd then finds every pile resting ~90% of the time).
  quotaQ: 0.0012, // solved by simweek --solve q on 2026-12-03 (refAvg 15, opens 2026-12-20 / 2027-01-10 / 2027-01-24 and a 21-day closure, time slices)
  // a delivery is this share of what the filing date's money would add to the pile (money.js deliveryFor)
  deliveryFrac: 1,
  // a layer missed only counts (adds to the next delivery) if its site was open at least this many days of it
  missMinDays: 7,
  // a counted miss adds this share of the shortfall (m3 the layer still had to lose) to the next delivery ...
  missFrac: 0.5,
  // ... but never more than this share of the pile as it first stood
  missCap: 0.1,
  // layer targets stop here (share of the pile); the final layer, due at the primary, goes to CFG.dirt.doneAt
  layerTop: 0.94,
  // the final layer is held this share of the pile short of done until the primary (k-primary): 0.96 of 0.97
  finalHold: 0.01,
  // sites open at once (w-three), and how the crowd raises it: one more per `perOpen` people online for `sustainMin`
  openMax: 3, openMaxCap: 7, perOpen: 400, sustainMin: 60,
  // convoy (t-convoy): miles of road one real cubic metre dug at an open site moves the next site's convoy
  convoyMilesPerM3: 0.001,
  // r-away: first hour back after at least `awayDays` away, digs count `awayMul` times
  awayDays: 7, awayMul: 2, awayMin: 60,
  // w-plates: digging at your own state's senator counts `homeMul` times
  homeMul: 1.25,
  // no boost stacks past this
  boostCap: 3,
  // r-onramp targets (I1): tier reached within the first hour of steady digging at an open site
  onrampTier: 3, onrampMin: 60,
  // ... measured in simweek (check 6), at the reference crowd, counted in site minutes from arrival: at least this share
  // of new codes that stay onrampMin minutes reach onrampTier in them, and no more than lockMax of visitor-minutes at
  // the sites find every senator pile resting, final or dug. lockMax is the q-versus-rest trade-off (owner's call): the
  // rest is the spare capacity q leaves over the layers. At q 0.00095 (no margin) the reference crowd is locked out
  // ~25% of the time, but a 21-day closure tips Schumer into misses it never catches up (recovery crowd > refAvg);
  // at the solved q (margin for a closure) it is ~40%. Equal slices (F0 today) need q 0.0089 and ~90%.
  onrampShare: 0.5, lockMax: 0.45,
  // ---- simweek's model of the crowd (assumptions, not measurements; the owner may change them)
  // people online on average across the whole game after the reopen, the share of them at the Capitol (vote piles,
  // bus stop), and the quiet and busy turnouts as multiples of it (checks 1, 2, 4)
  refAvg: 15, hubShare: 0.25, quietMul: 0.2, busyMul: 5,
  // the sites open on day one (S1's default) and the day simweek starts (R1 target)
  openFirst: ['ny', 'pa', 'nv'], simStart: '2026-12-20T17:00:00Z',
  // --solve q and --check run the reference crowd at each of these open dates (R1 could open anywhere in this window)
  simStarts: ['2026-12-20T17:00:00Z', '2027-01-10T17:00:00Z', '2027-01-24T17:00:00Z'],
  // --check's pause run: every site closed from day 60 for 21 days ([[fromDay, days], ...])
  simPause: [[60, 21]],
};
