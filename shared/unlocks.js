// STUB (F0). What a player has unlocked, derived from the facts their inventory stores (BUILD-SPEC §1 "Players":
// inventory stores facts only; unlocks are worked out here, never stored). S4 replaces the bodies; the exports and
// their shapes stay.
//   facts = { dug, founder, inv: { [k]: n }, pc: { [w]: dug }, shovelDug }
import { tierFor, starsFor } from './config.js';

// The equipment slots a player may set (proto.js EQ), and which values each may take right now.
export function unlocksFor(facts = {}) {
  const dug = facts.dug || 0;
  return { tier: tierFor(dug), stars: starsFor(dug), paints: [], patterns: [], attachments: [], hats: [], pets: [], plates: [], founder: !!facts.founder };
}

// Is this eq array (8 numbers) allowed for these facts? The stub allows only all zeros.
export function eqAllowed(eq, facts = {}) {
  return Array.isArray(eq) && eq.length === 8 && eq.every((v) => v === 0);
}
