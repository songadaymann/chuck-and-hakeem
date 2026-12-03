import * as THREE from 'three';
import { CFG, starsFor, rankFor } from './config.js';
import { Avatar } from './avatar.js';
import { worldH } from '../shared/terrain.js';

const P = CFG.player, L = CFG.lobby;
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const DENIED = ['CLAIM DENIED', 'OUT OF NETWORK', 'PRIOR AUTHORIZATION REQUIRED', 'NOT A COVERED DIG'];
const G = CFG.giant, C = CFG.capitol;

// Walls for walking that the height map does not have. Walking only: the dirt floor (shared/grid.js) is shared with
// the server, and changing its shape would change how big each pile is.
// 1. The parts of each bust that stand out past that floor's torso and head (measured from the models): the forearms,
//    a ledge the width of the body and about 16 m up, reaching 7 m in front of the chest, and the face, which comes
//    3 m further forward than the round head. Only while the man is there to bump into, and moving with him.
function bodyTop(game, x, z) {
  for (const gi of game.giants) {
    if (!gi.root?.visible || gi.cfg.prop || !gi.kind || gi.kind === 'stand-in') continue;   // props, and the stand-in block: the dirt floor is their shape
    const c = gi.cfg, L = gi.L || 1, f = c.facing || 0, y = gi.root.position.y;
    let dx = x - (gi.x ?? c.x), dz = z - (gi.z ?? c.z);
    if (Math.abs(dx) > 40 * L || Math.abs(dz) > 40 * L) continue;
    if (f) { const co = Math.cos(f), s = Math.sin(f); [dx, dz] = [dx * co - dz * s, dx * s + dz * co]; }   // into his own frame, as shared/grid.js does
    if (Math.abs(dx) < G.torsoRX * L && dz > G.torsoRZ * L && dz < (G.torsoRZ + 7.1) * L) return y + 13 * L;
    if ((dx / (G.headR * L)) ** 2 + ((dz - 1.5 * L) / ((G.headR + 2) * L)) ** 2 < 1) return y + (G.height - 0.5) * L;
  }
  return -Infinity;
}
// 2. The Capitol's roofs. Its walls already stop you, but the piles are taller than the roofs, so from the top of one
//    you could walk out over the building. Bare roof is closed; roof with dirt still on it stays open (some of each
//    pile spilled onto the roofs and has to be dug like the rest).
const roofAt = (x, z) => Math.abs(x) <= C.halfX && Math.abs(z) <= C.halfZ && !CFG.giants.some((c) => Math.abs(x - c.x) <= C.notchHalfX && z >= C.notchBackZ);
//    Only at the Capitol: every other site is level ground with no roofs.
const bareRoof = (game, x, z) => game.site?.terrain === 'capitol' && roofAt(x, z) && game.surface(x, z) - worldH(x, z) < 0.3;

// You: movement, digging, health and status effects. What you look like lives in Avatar.
export class Player {
  constructor(game) {
    this.game = game;
    this.avatar = new Avatar(game.scene);
    const sp = game.site?.spawn || CFG.spawn;
    this.pos = new THREE.Vector3(sp.x, 0, sp.z);
    this.vel = new THREE.Vector3(); this.want = new THREE.Vector3(); this.aim = new THREE.Vector3(); this.vy = 0;
    this.yaw = Math.PI; this.camYaw = Math.PI; this.camPitch = 0.35;
    this.hp = P.hp; this.dug = 0; this.tier = 0;
    this.serverDug = 0;   // what the server has confirmed; tools unlock on this while connected
    this.fx = { hasbara: 0, pricehike: 0, slick: 0, buyout: 0, tos: 0 };
    this.deductible = 0; this.sinceHit = 99; this.dead = 0; this.safe = 0; this.tosFree = 0; this.camDist = CFG.tools[0].cam;
    this.digging = false; this.fighting = false; this.phase = 0; this.moving = false;
    this.char = null; this.name = '';
    this.stars = 0; this.stats = null;   // stars past the top machine (CFG.paints); [kills, nests, saves] as the server last said
  }

  get body() { return this.avatar.body; }
  get toolIndex() { return Math.max(0, this.tier - (this.fx.buyout > 0 ? 1 : 0)); }
  get toolCfg() { return CFG.tools[this.toolIndex]; }
  get inVehicle() { return this.toolCfg.kind === 'vehicle' && !!this.avatar.vehicle; }

  async setCharacter(name) { this.char = name; await this.avatar.setChar(name); }

  credit(vol) {
    this.dug += vol;
    this.checkTier();
  }
  checkTier() {
    const next = CFG.tools[this.tier + 1], basis = this.game.net?.online ? this.serverDug : this.dug;
    if (next && basis >= next.need) { this.tier++; this.refreshTag(); this.game.hud.toast(`NEW TOOL: ${next.name.toUpperCase()}\nRANK: ${CFG.ranks[this.tier].toUpperCase()}`, 3.5); this.game.bus?.emit('toolUp', { tier: this.tier, tool: next, quiet: !this.game.started }); this.checkTier(); return; }
    // past the top machine: a star and a new paint job at each of CFG.paints
    const s = starsFor(basis);
    if (s > this.stars) {
      const job = CFG.paints[s - 1];
      this.setStars(s);
      if (this.game.started) { this.game.hud.toast(`NEW PAINT JOB: ${job.name.toUpperCase()}\n${'\u2605'.repeat(s)} FOR YOUR BUCKET-WHEEL`, 5, 3); this.avatar.cheer(2.5); }
      this.game.bus?.emit('paintUp', { stars: s, paint: job, quiet: !this.game.started });
    }
  }
  setStars(s) { this.stars = s; this.avatar.setPaint(s); this.refreshTag(); }
  // the name tag over you: your name, and your rank under it
  refreshTag() { this.avatar.setName(this.name, rankFor(this.tier, this.stars)); }

  hit(lobby) {
    if (this.dead > 0 || this.safe > 0) return;
    // one terms-of-service pop-up per encounter: later ones bounce off while you are "under agreement"
    if (lobby.effect === 'tos') { if (this.tosFree > 0) return; this.tosFree = L.tosEvery; }
    this.hp -= L.dmg * (this.inVehicle ? 0.5 : 1); this.sinceHit = 0;
    if (lobby.effect === 'deductible') this.deductible = Math.max(this.deductible, L.deductibleDigs);   // refreshes, never stacks
    else this.fx[lobby.effect] = lobby.secs;
    if (lobby.effect === 'slick') this.vel.set((Math.random() - 0.5) * 16, 0, (Math.random() - 0.5) * 16);   // and off you skate
    this.game.hud.effectStarted(lobby, this);
    this.game.bus.emit('hurt', { lobby, effect: lobby.effect, hp: this.hp });
    if (this.hp <= 0) this.die('lobbied', lobby);
  }

  die(why, lobby) {
    const g = this.game;
    this.dead = P.respawn; this.digging = false;
    g.puff(this.pos.x, this.pos.y + 1, this.pos.z, 20, 3);
    g.hud.toast(why === 'pricehike' ? 'PRICED OUT!' : 'LOBBIED!', P.respawn, 2);
    g.bus.emit('dead', { why, lobby });
  }

  update(dt, input) {
    const g = this.game;
    if (!this.body) return;
    for (const k in this.fx) this.fx[k] = Math.max(0, this.fx[k] - dt);
    if (this.fx.pricehike > 0 && this.dead <= 0) { this.hp -= 4 * dt; if (this.hp <= 0) this.die('pricehike'); }
    this.sinceHit += dt; this.safe = Math.max(0, this.safe - dt); this.tosFree = Math.max(0, this.tosFree - dt);
    if (this.sinceHit > P.regenDelay) this.hp = Math.min(P.hp, this.hp + P.regen * dt);
    if (this.dead > 0) {
      this.dead -= dt; this.digging = false;
      this.avatar.setVisible(false);
      if (this.dead <= 0) {   // back on your feet at the foot of the pile you were working, with a moment before anything can hit you
        this.respawnAt();
        this.vel.set(0, 0, 0); this.safe = P.grace; this.hp = P.hp; this.deductible = 0; for (const k in this.fx) this.fx[k] = 0; this.avatar.setVisible(true); g.bus.emit('respawn');
      }
      return;
    }
    this.avatar.setTier(this.toolIndex);
    const cfg = this.toolCfg, veh = cfg.kind === 'vehicle';
    this.camDist += (cfg.cam - this.camDist) * Math.min(1, dt * 2.5);

    // --- movement, relative to the camera
    let mx = input.x, mz = input.z;
    this.digging = input.dig && this.fx.tos <= 0;
    // a lobbyist within arm's reach: the same button swats instead of digging, fast, and you can keep moving
    const foe = this.digging && !veh ? g.lobby.nearest(this.pos, L.meleeR) : null;
    if (!!foe !== this.fighting) { this.fighting = !!foe; this.phase = 0; this.restart = true; }
    // Digging plants your feet, but not entirely: hand tools can edge along (so a held dig carves a trench), and a
    // machine that digs on the spot can still swing round to aim.
    const planted = this.digging && !cfg.moveDig && !foe;
    const len = Math.hypot(mx, mz);
    const speed = cfg.speed * (input.run && !veh ? P.runMul : 1) * Math.min(1, len) * (planted ? (veh ? 0 : P.shuffle) : 1);   // a thumb stick pushed part way walks slower
    const want = this.want.set(0, 0, 0);
    if (len > 0.01) {
      const a = this.camYaw + Math.atan2(mx, mz);
      const turn = veh ? cfg.turn : 12;
      this.yaw += Math.max(-turn * dt, Math.min(turn * dt, angDiff(a, this.yaw)));
      // on foot you go where the stick points; a machine goes where it is facing, so it steers instead of sliding
      const go = veh ? this.yaw : a, fwd = veh ? Math.max(0, Math.cos(angDiff(a, this.yaw))) : 1;
      want.set(Math.sin(go) * speed * fwd, 0, Math.cos(go) * speed * fwd);
    }
    if (foe) this.yaw += Math.max(-14 * dt, Math.min(14 * dt, angDiff(Math.atan2(foe.pos.x - this.pos.x, foe.pos.z - this.pos.z), this.yaw)));
    this.vel.lerp(want, Math.min(1, dt * (this.fx.slick > 0 ? 0.9 : 12)));
    this.moving = this.vel.length() > 0.3;
    this.tryMove(this.vel.x * dt, this.vel.z * dt);
    const ground = g.surface(this.pos.x, this.pos.z);
    if (this.pos.y > ground + 0.05) { this.vy -= 30 * dt; this.pos.y = Math.max(ground, this.pos.y + this.vy * dt); } else { this.pos.y = ground; this.vy = 0; }

    // --- digging: dirt comes out once per cycle, at the bite point
    if (this.digging) {
      const before = this.phase, at = foe ? 0.45 : cfg.bite;
      this.phase += dt / (foe ? L.whack : cfg.period);
      if (before < at && this.phase >= at) { if (foe) g.lobby.whack(this); else this.bite(cfg); }
      if (this.phase >= 1) this.phase -= 1;
    } else this.phase = 0;

    this.avatar.update(dt, { pos: this.pos, yaw: this.yaw, moving: this.moving, digging: this.digging, speed: this.vel.length(), clip: foe ? 'swing' : null, period: L.whack, restart: this.restart, far: this.camDist });
    this.restart = false;
    if (this.avatar.tag && g.hud.toastT > 0) this.avatar.tag.visible = false;   // your own name steps aside for the big line
  }

  // In front of the nearest pile here (the one you were working), or at the site's spawn if it has none, never
  // inside a building.
  respawnAt() {
    const g = this.game, p = this.pos;
    let best = null, bd = Infinity;
    for (const gi of g.giants) { const x = gi.x ?? gi.cfg.x, z = gi.z ?? gi.cfg.z, d = (x - p.x) ** 2 + (z - p.z) ** 2; if (d < bd) { bd = d; best = { x, z, L: gi.L || 1, f: gi.cfg.facing || 0 }; } }
    const sp = g.site?.spawn || CFG.spawn;
    for (let n = 0; n < 40; n++) {
      if (best) {
        const out = CFG.dirt.size / 2 * best.L + 16 + Math.random() * 8, side = (Math.random() - 0.5) * 20, s = Math.sin(best.f), c = Math.cos(best.f);
        p.set(best.x + s * out + c * side, 0, best.z + c * out - s * side);
      } else p.set(sp.x + (Math.random() - 0.5) * 20, 0, sp.z + (Math.random() - 0.5) * 10);
      if (!g.solids.some((b) => p.x > b.x0 && p.x < b.x1 && p.z > b.z0 && p.z < b.z1)) return;
    }
    p.set(sp.x, 0, sp.z);
  }

  // Slide along anything too steep to climb (walls are cliffs in the height map).
  tryMove(dx, dz) {
    const g = this.game, d = Math.hypot(dx, dz);
    if (d < 1e-5) return;
    // game.solids: buildings you cannot walk through, as { x0, x1, z0, z1 } (added by the scenery)
    // (a building you are somehow already inside does not hold you: nobody is ever sealed in)
    // (the same goes for the walls below: anyone already standing in one can walk out of it)
    const px = this.pos.x, pz = this.pos.z, inBody = g.surface(px, pz) < bodyTop(g, px, pz) - 0.5, onBare = bareRoof(g, px, pz);
    const R = g.site?.radius ?? CFG.worldRadius, flat = g.site?.terrain !== 'capitol';
    // A pile's grid ends in a lip: the outer ring of cells is bare and the next one in is several metres thick (more
    // at a bigger L), steeper than you can walk. On level sites you scramble up it; at the Capitol it stays as it was.
    const climb = (x, z) => { if (!flat) return 2.5; const f = g.piles?.at(x, z); return f && Math.min(x - f.x0, f.x0 + f.size - x, z - f.z0, f.z0 + f.size - z) < f.cell * 2.5 ? 12 : 2.5; };
    const ok = (x, z) => x * x + z * z < R * R && g.surface(x, z) - this.pos.y < 0.5 + d * climb(x, z) && !g.solids.some((b) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && !(px > b.x0 && px < b.x1 && pz > b.z0 && pz < b.z1))
      && (inBody || g.surface(x, z) >= bodyTop(g, x, z) - 0.5) && (onBare || !bareRoof(g, x, z));
    if (ok(this.pos.x + dx, this.pos.z + dz)) { this.pos.x += dx; this.pos.z += dz; }
    else if (ok(this.pos.x + dx, this.pos.z)) this.pos.x += dx;
    else if (ok(this.pos.x, this.pos.z + dz)) this.pos.z += dz;
  }

  bite(cfg) {
    const g = this.game;
    const x = this.pos.x + Math.sin(this.yaw) * cfg.reach, z = this.pos.z + Math.cos(this.yaw) * cfg.reach;
    if (g.storming?.()) { g.hud.toast('TAKE COVER!\nnobody digs in a dirt storm', 1, 0); return; }   // everything stops for the lobbies' dirt bomb
    g.bus.emit('bite', { x, z, tier: this.toolIndex, tool: cfg });   // the tool came down here, whether or not it found dirt
    g.lobby.strike(x, z, Math.max(cfg.r, 2.6), cfg.dmg, this.toolIndex < this.tier);
    if (g.net?.everOnline && !g.net.online) { g.hud.toast(g.net.full ? 'THE DIG IS FULL\nyou are back in when a spot opens' : 'RECONNECTING...\nyour digs count again in a moment', 1.2, 0); return; }   // cut off from the shared dig: nothing counts until we are back
    if (this.deductible > 0) { this.deductible--; g.hud.stamp(DENIED[this.denied = ((this.denied ?? -1) + 1) % DENIED.length]); g.bus.emit('denied', { x, z, left: this.deductible }); return; }
    const weak = (this.fx.hasbara > 0 ? 0.5 : 1) * (this.fx.buyout > 0 && this.tier === 0 ? 0.5 : 1);   // a buyout has no lower tool to drop to at the shovel
    const vol = g.digAt(x, z, cfg.r, cfg.depth * weak, weak, this.toolIndex < this.tier);
    if (vol > 0) { this.credit(vol); g.hud.pop(`+${vol < 10 ? vol.toFixed(1) : Math.round(vol)} m³`, x, g.surface(x, z) + 1.2, z); }
  }

  placeCamera(cam, close) {
    // camDist glides to the tool's distance (see update), so a new machine is a crane-up and a buyout is a sad zoom in
    const cfg = this.toolCfg, dist = close || this.camDist, h = !close && cfg.kind === 'vehicle' ? Math.max(2.5, dist * 0.22) : 1.5;
    const cp = Math.cos(this.camPitch);
    const t = this.aim.set(this.pos.x, this.pos.y + h, this.pos.z);
    // if the ground (a pile behind a big machine) is in the way, come closer before settling for being lifted over it
    for (let d = dist, k = 0; k < 5; k++, d *= 0.72) {
      cam.position.set(t.x - Math.sin(this.camYaw) * cp * d, t.y + Math.sin(this.camPitch) * d, t.z - Math.cos(this.camYaw) * cp * d);
      if (close || cam.position.y >= this.game.surface(cam.position.x, cam.position.z) + 0.6) break;
    }
    const floor = this.game.surface(cam.position.x, cam.position.z) + 0.6;
    if (cam.position.y < floor) cam.position.y = floor;
    cam.lookAt(t);
  }
}
