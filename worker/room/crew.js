// Room v2: Locals (t-locals). STUB from S2 with fixed exports; S7 fills in make/join/leave and the `crew` message.
// No `cloudflare:` import (V10). A Local is a number 100-9999 (BUILD-SPEC §2.6); 0 means none.
import { isInt } from './msgs.js';

export const localOf = (known) => (isInt(known?.local, 100, 9999) ? known.local : 0);

// Browser -> Room `crew: {op, ...}`. The stub accepts nothing. Returns a message for the sender, or null.
export function crewMessage(p, m) { return null; }
