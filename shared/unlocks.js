// What a player has unlocked, worked out from the facts their save stores (BUILD-SPEC §1 "Players": inventory stores
// facts only; unlocks are derived here, never stored). Shared by the Players shard (which refuses an `eq` it does not
// allow), the Room, and later the garage (G1) and the client.
//
//   facts = { dug, founder, st2, shovelDug, inv: { [k]: n }, pc: { [w]: dug } }
//
// eq (proto.js EQ), 8 small non-negative integers:
//   [drive, paint, pattern, attachBits, hat, pet, reserved, plate]
//   drive      the tool you dig with: any tier you have earned (0 = shovel), so a big player can walk again (m-golden)
//   paint      0 = the tool's own colour, 1..stars = CFG.paints[paint - 1] (earned exactly as stars are today)
//   pattern    0 only until m-patterns (R2) adds its table
//   attachBits a bit per attachment; 0 only until m-attach (R2)
//   hat        0 only until m-wardrobe (R2)
//   pet        0 only until m-pets (later)
//   reserved   always 0
//   plate      PLATES below: 0 none, 1 your home state (needs st2), 2 founders' "dug them out" plate (needs founder)
// A new kind of unlock adds rows to the tables here; a stored eq that later stops being allowed is simply refused the
// next time it is sent, never rewritten in the save.
import { CFG, tierFor, starsFor } from './config.js';
import { EQ } from './proto.js';

export const EQ_LEN = EQ.length;   // 8
// m-golden: this many m3 dug with a hand tool after you own a machine earns the golden shovel.
export const GOLDEN_M3 = 1e6;
// The first tier that is a machine (the skid steer today). Owning one = lifetime total at or past its need.
export const MACHINE_TIER = CFG.tools.findIndex((t) => t.kind === 'vehicle');
export const ownsMachine = (dug) => MACHINE_TIER > 0 && tierFor(dug || 0) >= MACHINE_TIER;
export const isHandTier = (tier) => CFG.tools[tier]?.kind === 'hand';
// Plates, by eq[7] value. Index 0 is "no plate".
export const PLATES = ['none', 'state', 'founder'];
// Unlock tables that are still empty (filled by R2 packages): ids by value - 1.
export const PATTERNS = [];
export const ATTACHMENTS = [];
export const HATS = [];
export const PETS = [];

const keysWith = (inv, prefix) => Object.keys(inv || {}).filter((k) => k.startsWith(prefix) && inv[k] > 0).map((k) => k.slice(prefix.length));

// Everything this player may use or show, from their facts.
export function unlocksFor(facts = {}) {
  const dug = Number.isFinite(facts.dug) && facts.dug > 0 ? facts.dug : 0;
  const tier = tierFor(dug), stars = starsFor(dug), founder = !!facts.founder;
  const inv = facts.inv || {};
  const plates = [0];
  if (facts.st2) plates.push(1);
  if (founder) plates.push(2);
  const done = keysWith(inv, 'done:').map(Number).filter(Number.isInteger);
  return {
    tier, stars, founder,
    drives: [...Array(tier + 1).keys()],                    // eq[0] values
    paints: [...Array(stars + 1).keys()],                   // eq[1] values (0 = none)
    patterns: [0, ...PATTERNS.map((_, i) => i + 1)],
    attachments: ATTACHMENTS.map((_, i) => i),              // bit numbers allowed in eq[3]
    hats: [0, ...HATS.map((_, i) => i + 1)],
    pets: [0, ...PETS.map((_, i) => i + 1)],
    plates,
    golden: ownsMachine(dug) && (facts.shovelDug || 0) >= GOLDEN_M3,
    // m-bobble: one per pile you helped finish (done:<w>); founders also have the two legacy giants (w 0 and 1)
    bobbles: [...new Set([...(founder ? [0, 1] : []), ...done])].sort((a, b) => a - b),
    visits: keysWith(inv, 'visit:'),
    votes: keysWith(inv, 'vote:'),
  };
}

// Is this a well-formed eq (8 non-negative integers, each small enough for a Uint16)?
export const eqShape = (eq) => Array.isArray(eq) && eq.length === EQ_LEN && eq.every((v) => Number.isInteger(v) && v >= 0 && v <= 0xffff);

// Is this eq allowed for these facts? Anything unearned, unknown or malformed is refused as a whole.
export function eqAllowed(eq, facts = {}) {
  if (!eqShape(eq)) return false;
  const u = unlocksFor(facts);
  const [drive, paint, pattern, attachBits, hat, pet, reserved, plate] = eq;
  const attachMask = u.attachments.reduce((m, b) => m | (1 << b), 0);
  return u.drives.includes(drive) && u.paints.includes(paint) && u.patterns.includes(pattern)
    && (attachBits & ~attachMask) === 0 && u.hats.includes(hat) && u.pets.includes(pet) && reserved === 0 && u.plates.includes(plate);
}

// The all-default eq every player may use.
export const EQ_NONE = Object.freeze(Array(EQ_LEN).fill(0));
