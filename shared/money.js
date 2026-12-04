// Money to dirt (BUILD-SPEC §1 "Pile size", §2.1). Pure maths, shared by the browser, the server and the tools.
//
// A senator's pile is sized by FEC "big money" (business-PAC dollars + individual cheques of $2,000 or more to the
// campaign that won the seat; DECISIONS 10) on a square-root scale:
//   size = max(1, sqrt(usd / REF_USD))    (1 = a standard pile: L = 1 on flat ground, about 49,700 m3)
//   L    = min(LMAX, cbrt(size))          (every length scales by L, so volume scales by L^3 = size, up to the cap)
// Schumer, $29,234,027, gives size 4.41 and L 1.64.

// Owner may change this until the first non-legacy pile def is written (§5.7); after that each def freezes its own L.
export const REF_USD = 1_500_000;
// The biggest a pile may be drawn: 81 x 81 cells, about 2.6 times today's width.
export const LMAX = 1.7;
// The cap in force: LMAX unless the owner tuned it live (shared/tunables.js, admin "Tuning"). A pile's def freezes its
// own L when its site opens, so a change here only reaches piles made after it.
export const LIVE = { LMAX };

export const sizeFor = (usd) => Math.max(1, Math.sqrt(Math.max(0, +usd || 0) / REF_USD));
export const lFor = (size) => Math.min(LIVE.LMAX, Math.cbrt(size));

// How many calendar quarters a money window covers: '2017-22' = 2017 through 2022 = 24 quarters; '2026' = 4.
export function quartersIn(window) {
  const m = /^(\d{4})(?:-(\d{2}|\d{4}))?$/.exec(String(window || ''));
  if (!m) return 24;   // a six-year Senate cycle, if we cannot tell
  const a = +m[1], b = m[2] ? (m[2].length === 2 ? Math.floor(a / 100) * 100 + +m[2] : +m[2]) : a;
  return Math.max(1, (b - a + 1) * 4);
}

// Placeholder until M1 (real per-quarter FEC money): one filing date's worth of big money is the pile's average
// quarter over its money window.
export const quarterUsd = (money) => (money?.usd > 0 ? money.usd / quartersIn(money.window) : 0);

// Cubic metres one delivery (p-delivery, on a DUES date) puts back on a pile of `vol0` m3 as it first stood.
// The dirt follows the same square-root rule as the pile itself: the quarter's money makes the pile as much bigger
// as that money would have, times `frac` (tune.js deliveryFrac). Never negative; 0 for a pile with no money record.
// `usdSoFar` is the money already counted (the pile's own plus earlier deliveries), so later deliveries of the same
// money are a little smaller, as the square root says.
export function deliveryFor(rec, vol0, usdSoFar = rec?.money?.usd ?? 0, frac = 1) {
  const q = quarterUsd(rec?.money);
  if (!(q > 0) || !(vol0 > 0) || !(usdSoFar > 0)) return 0;
  const grow = Math.sqrt((usdSoFar + q) / usdSoFar) - 1;
  return Math.max(0, vol0 * grow * frac);
}
