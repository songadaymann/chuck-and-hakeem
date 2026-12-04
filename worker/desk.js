import { DurableObject } from 'cloudflare:workers';

// The Desk (scout drafts and the owner's desk, later). Shipped empty in R0 so the class and its migration exist
// before any code uses it.
//
// It also keeps the World's restore floor (data review, Wave 4): just before the World is restored to its pre-migration
// bookmark (world.js control `restore: 'pre2'`), the World writes here the highest wire number and register version it
// has handed out, and its next migration starts above them (world/migrate.js). Kept as a running maximum.
export const deskName = 'desk';
export class Desk extends DurableObject {
  async floor() { return (await this.ctx.storage.get('worldFloor')) || null; }
  async setFloor(v) {
    const was = (await this.ctx.storage.get('worldFloor')) || { nextW: 0, rv: 0 };
    const ok = (n) => Number.isInteger(n) && n >= 0 && n < 1e9;
    const next = { nextW: Math.max(was.nextW, ok(v?.nextW) ? v.nextW : 0), rv: Math.max(was.rv, ok(v?.rv) ? v.rv : 0) };
    await this.ctx.storage.put('worldFloor', next);
    return next;
  }
}
