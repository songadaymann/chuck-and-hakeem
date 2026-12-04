import { DurableObject } from 'cloudflare:workers';
import { WorldCore } from './world/state.js';
import { deskName } from './desk.js';

// The one true copy of every pile and every lobby mound (BUILD-SPEC §1). A thin shell: the Durable Object, its
// storage and its alarm are here; everything the World does is in worker/world/*.js, which has no cloudflare: import
// and is unit-tested in plain Node. Rooms send it their players' digs once a second and get back what changed at
// their own site, so its load grows with the number of rooms, not players. It also sets the pace.
//
// Upgraded in place: the name stays world:launch (worker/era.js). The first boot of this code moves the v1 store to
// v2 in one write and never touches the v1 keys (worker/world/migrate.js), so the R0 build can still read them.
export class World extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // the restore floor lives in the Desk, outside the World's own storage (desk.js, world/migrate.js)
    const desk = () => env.DESK.get(env.DESK.idFromName(deskName));
    this.desk = desk;
    this.core = new WorldCore({ storage: ctx.storage, env, floor: env.DESK ? () => desk().floor() : null });
    ctx.blockConcurrencyWhile(() => this.core.load());
  }

  // Room -> World. Each acts only on { v: 2, ... }; an old caller gets an error with stale: true and nothing is written.
  sync(arg) { return this.core.sync(arg); }
  assign(arg) { return this.core.assign(arg); }
  release(arg) { return this.core.release(arg); }
  heal(arg) { return this.core.heal(arg); }
  event(arg) { return this.core.event(arg); }
  status() { return this.core.status(); }

  // The private switch (/api/admin). `restore: 'pre2'` rolls the whole World back to the bookmark the migration took
  // (production only: Cloudflare keeps 30 days; Players shards are not touched). The object restarts on the old data.
  async control(patch) {
    if (patch && patch.restore === 'pre2') {
      const bk = await this.ctx.storage.get('bk:pre2');
      if (!bk?.bk || typeof this.ctx.storage.onNextSessionRestoreBookmark !== 'function') return { error: 'no bookmark to restore here', bookmark: !!bk?.bk };
      // first the floor, outside this storage: the next migration must not hand out wire numbers again
      try { await this.desk().setFloor({ nextW: this.core.reg.nextW, rv: this.core.reg.rv }); } catch (e) { return { error: 'could not save the restore floor: ' + String(e?.message || e), bookmark: true }; }
      // wrangler dev answers "does not implement point-in-time recovery" here (checked 2026-12-02): production only
      try { await this.ctx.storage.onNextSessionRestoreBookmark(bk.bk); } catch (e) { return { error: String(e?.message || e), bookmark: true }; }
      this.ctx.abort('restoring the World to bookmark pre2');
      return { restoring: true };
    }
    return this.core.control(patch);
  }

  async alarm() { await this.core.alarm(); }
}
