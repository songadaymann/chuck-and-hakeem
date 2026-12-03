// Calibration numbers for the expansion's pacing and boosts. PLACEHOLDERS: S3 solves them with
// `tools/simweek.mjs --solve q` (which rewrites this file), and the owner approves the table (BUILD-SPEC §5.8).
// Nothing in the live game reads this file yet.
export const TUNE = {
  // quota pacing (senator piles): real m3 one shovel-second is worth, before toolMul and the per-tier clamp.
  quotaQ: 0.02,
  // a delivery is this share of what the filing date's money would add to the pile (money.js deliveryFor)
  deliveryFrac: 1,
  // a layer missed only counts (adds to the next delivery) if its site was open at least this many days of it
  missMinDays: 7,
  // most a missed layer may add to the next delivery, as a share of the pile as it first stood
  missCap: 0.1,
  // layer targets stop here (share of the pile); the final layer, due at the primary, goes to CFG.dirt.doneAt
  layerTop: 0.94,
  // sites open at once (w-three), and how the crowd raises it: one more per `perOpen` people online for `sustainMin`
  openMax: 3, openMaxCap: 7, perOpen: 400, sustainMin: 60,
  // convoy (t-convoy): miles of road a full-strength cubic metre moves the next site's convoy
  convoyMilesPerM3: 0.001,
  // r-away: first hour back after at least `awayDays` away, digs count `awayMul` times
  awayDays: 7, awayMul: 2, awayMin: 60,
  // w-plates: digging at your own state's senator counts `homeMul` times
  homeMul: 1.25,
  // no boost stacks past this
  boostCap: 3,
  // r-onramp targets (I1): tier reached within the first hour of steady digging at an open site
  onrampTier: 3, onrampMin: 60,
};
