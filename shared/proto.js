// Protocol v2 constants (BUILD-SPEC §2.6). Shared by the browser, the Worker, the Room and the World so nobody
// hard-codes a number twice. Nothing in the live (v1) game reads this yet.
import { PROTO, NONE_W, EVENT_W0 } from './piles.js';

export { PROTO, NONE_W, EVENT_W0 };

// A browser that does not say v=2 is accepted and then closed with this code before any World call ('update').
export const CLOSE_UPDATE = 4426;

// Binary frames (Uint16). Kinds 1-3 (v1, keyed by array position) are never sent again.
//   [11, w, gen, ...every cell]   a whole pile (on join)
//   [12, w, ...cell, cm pairs]    cells that changed
//   [13, w, gen, ...every cell]   a pile replaced after dirt went back up (bomb, delivery): replace, do not merge
export const FRAME = { full: 11, cells: 12, regrow: 13 };
export const FRAME_V1 = { full: 1, cells: 2, regrow: 3 };

// Player flags, 16 bits. Bits 0-7 are exactly as in v1 (src/net.js): 0 moving, 1 digging, 2 down, 3 swatting,
// 4-6 lobby effect (index into FX), 7 cheering. Bit 10 is the lobby effect's fourth bit (p-lobbies, later).
export const FLAG = { moving: 1, digging: 2, down: 4, swatting: 8, cheer: 1 << 7, talking: 1 << 8, onCall: 1 << 9, fx3: 1 << 10 };
export const FLAG_MASK = 0xffff;
export const fxOf = (flags) => ((flags >> 4) & 7) | (((flags >> 10) & 1) << 3);
export const withFx = (flags, fx) => (flags & ~((7 << 4) | (1 << 10))) | ((fx & 7) << 4) | (((fx >> 3) & 1) << 10);

// Pile state codes (def.st, pl rows).
export const ST = { sealed: 0, open: 1, rest: 2, final: 3, dug: 4, in: 5, out: 6, changed: 7, draft: 8, scheduled: 9, won: 10, lost: 11, ducked: 12, archived: 13 };
export const ST_NAMES = Object.keys(ST);
// A pile in one of these is finished: its site may free its slot once every pile there is.
export const ST_FINISHED = new Set([ST.dug, ST.in, ST.out, ST.archived]);

// Site states. Only open and resting hold a slot toward openMax.
export const SITE_ST = ['sealed', 'open', 'resting', 'closed'];
export const holdsSlot = (st) => st === 'open' || st === 'resting';

// Field order of the World's per-pile row, `pl` in the World -> Room reply.
export const PL = ['w', 'st', 'mul0', 'q', 'au', 'dg', 'k', 'dueMs', 'prog1e5', 'layerProg1e5', 'deadlineMs'];
// Field order of a player tuple in hi.players and j.p (11 fields).
export const PLAYER = ['sid', 'name', 'char', 'tier', 'x', 'z', 'yaw', 'flags', 'stars', 'local', 'eq'];
// eq slots (Browser -> Room `eq`, hi.me.eq).
export const EQ = ['drive', 'paint', 'pattern', 'attachBits', 'hat', 'pet', 'reserved', 'plate'];

// Messages from a browser are capped at this many characters.
export const MSG_MAX = 1500;
// call caps (f-shovel): one logged call per office per day, three per player per day
export const CALLS = { perOfficeDay: 1, perDay: 3 };
