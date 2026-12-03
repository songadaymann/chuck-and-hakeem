// The hub's own extras (C3 fills this in: vote piles' surroundings, the commons around the House-floor pile, bus stop,
// calendar and season board, photo spot, phone booth, the US floor map). src/sites/index.js already calls it when the
// page is the hub, so C3 never edits the boot path. Returns what other code may read (game.site.extras) or null.
export async function build(/* game, site */) { return null; }
