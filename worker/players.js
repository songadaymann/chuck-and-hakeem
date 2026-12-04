import { DurableObject } from 'cloudflare:workers';
import * as S from './players/schema.js';
import { withTune } from '../shared/tunables.js';

// Saved progress, keyed by the player's code. There are many of these objects (one per first two characters of
// the code), each a tiny SQLite table, so no single one is ever busy. This is the shell: the logic, and the tables it
// keeps, are in ./players/schema.js (no cloudflare: import, so it is unit-tested on node:sqlite).
export class Players extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Runs before any add() can reach the shard: the R0 founder snapshot (once per shard), then the R1 columns/tables.
    S.migrate(ctx.storage.sql);
  }
  // { ...row (eq as an array of 8), inv: {k: n}, pc: {w: dug}, blk: [codes] }, or null for an unknown code.
  load(code) { return S.load(this.ctx.storage.sql, code); }
  // How many codes are saved here, and how many of them have dug at least a cubic metre (for the admin page's count).
  count() { return S.count(this.ctx.storage.sql); }
  // Tier histogram and top ten totals (ladder calibration).
  hist(needs) { return S.hist(this.ctx.storage.sql, needs); }
  // Adds what was dug since the last save and returns the new totals. Adding (rather than overwriting) means two
  // connections on one code, or a reconnect that raced a stale one, can never erase each other's digging.
  // st: what was added to the other counts since the last save, [kills, nests, saves]. x: the R1 facts (see schema.js).
  // x.tune: the owner's live tuning, sent by the Room with a new eq (eq is checked against the tier totals, which can be
  // tuned live). It is in force for this one call only (withTune). schema.js ignores the key.
  add(code, delta, char, name, st, x) { return withTune(x?.tune, () => S.add(this.ctx.storage.sql, code, delta, char, name, st, x)); }
  // Block (on=true) or unblock another code; returns the block list.
  block(code, other, on = true) { return S.block(this.ctx.storage.sql, code, other, on); }
}
