import { DurableObject } from 'cloudflare:workers';
import * as B from './room/crew.js';
import { withTune } from '../shared/tunables.js';

// The Room passes the owner's live tuning with make and join (shared/tunables.js: the Locals limits). It is in force
// for that one call only (withTune), so a Room's copy never stays behind for other objects in this isolate. An older
// Room passes nothing, and then the numbers in force here are used.

// Locals (t-locals): the book of numbered crews. One object, named B.localsName, reached only by Rooms over RPC. This
// is the shell: the tables and rules are in ./room/crew.js (no cloudflare: import, unit-tested on node:sqlite). Every
// method is synchronous, so each runs as one implicit transaction. Members are known by hid, never by code.
export class Locals extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    B.migrateLocals(ctx.storage.sql);
  }
  make(hid, emblem, tune) { return withTune(tune, () => B.makeLocal(this.ctx.storage.sql, hid, emblem, Date.now())); }
  join(hid, code, tune) { return withTune(tune, () => B.joinLocal(this.ctx.storage.sql, hid, code, Date.now())); }
  leave(hid) { return B.leaveLocal(this.ctx.storage.sql, hid); }
  mine(hid) { return B.mineLocal(this.ctx.storage.sql, hid); }
  look(ns) { return B.lookLocals(this.ctx.storage.sql, ns); }
  top(k) { return B.topLocals(this.ctx.storage.sql, k); }
  add(rows) { return B.addDug(this.ctx.storage.sql, rows); }
}
