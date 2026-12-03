// Proximity voice: the browser's own little mixer (V2). Each voice heard is
//   source -> gain (distance, per-person mute) -> stereo pan -> master (mute all) -> speakers
// on the sound add-on's AudioContext when it shares one (game.audio?.ctx), else on one of our own made the first time
// voice is joined (always inside a tap, so the browser lets it play). It never touches src/plugins/audio.js.
import { distGain, panOf } from './math.js';

export class Mix {
  constructor(getCtx) {
    this.getCtx = getCtx; this.ac = null; this.master = null;
    this.voices = new Map();   // talker sess -> { sid, src, el, gain, pan, gate, osc, level }
    this.all = 1;              // 0: hear nobody
  }

  ctx() {
    if (this.ac) return this.ac;
    const ac = this.getCtx();
    if (!ac) return null;
    this.ac = ac; this.master = ac.createGain(); this.master.gain.value = this.all; this.master.connect(ac.destination);
    return ac;
  }
  resume() { if (this.ac && this.ac.state !== 'running') this.ac.resume().catch(() => {}); }

  chain(ac, sess, sid) {
    const gain = ac.createGain(), pan = ac.createStereoPanner ? ac.createStereoPanner() : null;
    gain.gain.value = 0;
    (pan ? (gain.connect(pan), pan) : gain).connect(this.master);
    const v = { sid, gain, pan, level: 0 };
    this.voices.set(sess, v);
    return v;
  }

  // A real voice from the relay. Chrome only feeds a remote WebRTC stream into Web Audio while a media element is
  // playing it too, so a muted <audio> holds it open.
  add(sess, sid, stream) {
    const ac = this.ctx();
    if (!ac) return;
    this.remove(sess);
    const v = this.chain(ac, sess, sid);
    try { const el = new Audio(); el.muted = true; el.srcObject = stream; el.play?.().catch(() => {}); v.el = el; } catch (e) { /* no media element */ }
    v.src = ac.createMediaStreamSource(stream); v.src.connect(v.gain);
  }

  // Fake relay only (local tests): a soft hum per talker, sounding while their talking flag is up, so two local
  // profiles can be heard fading with distance without a real relay.
  addFake(sess, sid) {
    const ac = this.ctx();
    if (!ac) return;
    this.remove(sess);
    const v = this.chain(ac, sess, sid);
    v.osc = ac.createOscillator(); v.osc.type = 'triangle'; v.osc.frequency.value = 150 + (sid % 8) * 25;
    v.gate = ac.createGain(); v.gate.gain.value = 0;
    v.osc.connect(v.gate); v.gate.connect(v.gain); v.osc.start();
  }

  remove(sess) {
    const v = this.voices.get(sess);
    if (!v) return;
    this.voices.delete(sess);
    try { v.osc?.stop(); } catch (e) { /* stopped */ }
    for (const n of [v.src, v.osc, v.gate, v.gain, v.pan]) try { n?.disconnect(); } catch (e) { /* gone */ }
    if (v.el) { v.el.srcObject = null; v.el = null; }
  }

  clear() { for (const s of [...this.voices.keys()]) this.remove(s); }

  setAll(on) { this.all = on ? 1 : 0; if (this.master) this.master.gain.setTargetAtTime(this.all, this.ac.currentTime, 0.05); }

  // Every frame or so: `where(sid)` -> { x, y, z, talking, muted } or null (gone), `me` the listener's spot,
  // `e` the camera's view matrix, cfg the Room's { full, range }.
  update(where, me, e, cfg) {
    if (!this.ac) return;
    const t = this.ac.currentTime;
    for (const v of this.voices.values()) {
      const w = where(v.sid);
      const d = w ? Math.hypot(w.x - me.x, w.z - me.z) : Infinity;
      v.dist = d;
      v.level = w && !w.muted ? distGain(d, cfg.full, cfg.range) : 0;
      v.gain.gain.setTargetAtTime(v.level, t, 0.08);
      if (v.pan && w) v.pan.pan.setTargetAtTime(panOf(e, w.x, w.y ?? 1, w.z, d), t, 0.08);
      if (v.gate) v.gate.gain.setTargetAtTime(w?.talking ? 0.12 : 0, t, 0.03);
    }
  }

  // For tests and the panel: [{ sess, sid, level, dist }]
  levels() { return [...this.voices].map(([sess, v]) => ({ sess, sid: v.sid, level: +v.level.toFixed(3), dist: v.dist === undefined || !isFinite(v.dist) ? null : +v.dist.toFixed(1), fake: !!v.osc })); }
}
