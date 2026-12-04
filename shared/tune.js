// Calibration numbers for the expansion's pacing and boosts (S3). `node tools/simweek.mjs --solve q` rewrites the
// quotaQ line below; everything else is set by hand. The owner approves the table `simweek --check` prints (§5.8).
// Nothing in the live (v1) game reads this file.
export const TUNE = {
  // quota pacing (senator piles): real m3 one shovel-second is worth, before the tool boost and the per-tier clamp.
  // Solved by simweek (--solve q): the least q at which the reference crowd (refAvg) meets every layer at the day-one
  // sites, at every simStarts open date and through a simPause closure, and, after missing the first layer outright,
  // misses nothing more (one miss is caught up within the next layer). Layers are time slices (piles.js layersFor) and a
  // met layer is dug on at aheadMul, so spare capacity goes into digging ahead rather than resting.
  // Confirmed by the owner 2026-12-03 (0.0014). Solved with arrivals picking a pile weighted by its bite (players drift to where digging counts). If they
  // pick evenly, the recovery target needs q 0.0017 (simweek --solve q --pick even), about 18% less work per m3.
  quotaQ: 0.0014, // solved by simweek --solve q on 2026-12-03 (refAvg 15, opens 2026-12-20 / 2027-01-10 / 2027-01-24 and a 21-day closure, first layer missed once)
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
  // dig ahead (S3b): a layer met before its date can be dug on into the next one at this share of the rate, instead of
  // resting (0 = rest at the gate, as S3 had it). The work per m3 ahead is 1/aheadMul times the normal.
  aheadMul: 0.25, // dig-ahead rate, confirmed by the owner 2026-12-03
  // the final layer is held this share of the pile short of done until the primary (k-primary): 0.96 of 0.97
  finalHold: 0.01,
  // sites open at once (w-three), and how the crowd raises it (pace.js sites.openMax): one more per `perOpen` people
  // online on average over the last `sustainDays` days (an exponential average), at most openMaxCap.
  openMax: 3, openMaxCap: 7, perOpen: 50, sustainDays: 7, // perOpen, sustainDays: confirmed by the owner 2026-12-03
  // convoy (t-convoy, pace.js sites.convoyMiles): road miles per person-hour spent at the senator sites (digging or
  // not), so a sustained crowd of 60 (45 at the sites) drives the first leg (Arizona, 2300 miles) in about 4 weeks
  // (28.4 days) and 15 online in about 16 weeks (then it parks: 15 never raises openMax). simweek's "avg 60" runs
  // ~71 online and opens Arizona on day 24. Dirt and calls add nothing for now.
  convoyMilesPerSiteHour: 0.075, convoyMilesPerM3: 0, convoyMilesPerCall: 0, // convoy rates: confirmed by the owner 2026-12-03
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
  // the sites find every senator pile resting, final or dug (S3b target: under 10%, met by digging ahead; with resting
  // gates, as S3 had them, it was ~40% at the reference crowd).
  onrampShare: 0.5, lockMax: 0.10,
  // ---- simweek's model of the crowd (assumptions, not measurements; the owner may change them)
  // people online on average across the whole game after the reopen, the share of them at the Capitol (vote piles,
  // bus stop), and the quiet and busy turnouts as multiples of it (checks 1, 2, 4)
  refAvg: 15, hubShare: 0.25, quietMul: 0.2, busyMul: 5,
  // the sites open on day one (S1's default; NY, PA, NV confirmed by the owner 2026-12-03) and the day simweek starts (R1 target)
  openFirst: ['ny', 'pa', 'nv'], simStart: '2026-12-20T17:00:00Z',
  // --solve q and --check run the reference crowd at each of these open dates (R1 could open anywhere in this window)
  simStarts: ['2026-12-20T17:00:00Z', '2027-01-10T17:00:00Z', '2027-01-24T17:00:00Z'],
  // --check's pause run: every site closed from day 60 for 21 days ([[fromDay, days], ...])
  simPause: [[60, 21]],
};
