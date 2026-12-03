// Vote events on the Capitol floor (STUB, S1). S6 takes this file over: create / approve / open / resolve / archive,
// stamps, call outcomes, the cloture preset, and its admin keys through registerAdmin. The exports below are the
// interface the rest of the World uses; S6 keeps their names and shapes.

// GET /api/event/<w> (worker/index.js passes it on as world.event({v:2, w})). No events yet.
export async function event(core, arg) {
  return { status: 404, error: 'no such event' };
}

// Event piles the World should hold and tick (runtime piles, w >= EVENT_W0). None yet.
export function eventPiles(core) { return []; }

// `ev` in the World -> Room reply: events a room at this site should know about. `res`: results to announce.
export const evRows = (core, site, now) => [];
export const resRows = (core, site, now) => [];

// /api/status `events`.
export const statusEvents = (core, now) => [];

// Once a second (sync) and on every alarm: lifecycle steps. Returns the next time it wants to be woken (ms) or Infinity.
export function tickEvents(core, now) { return Infinity; }
