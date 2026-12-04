// Proximity voice: this browser's one session at the relay (V2). Media goes browser -> Cloudflare Realtime -> browser,
// never peer to peer (worker/sfu.js); this file speaks POST /api/voice with the proof the Room signed:
//   open  : a `vs` ticket -> a relay session (publishing the microphone if there is one) -> { sess, mid, own }
//   pull  : `vn` grants -> an offer from the relay, answered with renego; each pulled track arrives in onTrack
//   drop  : stop pulling some talkers (close their mids)
// Every step runs one after another (a renegotiation in the middle of another breaks the connection).
//
// Fake relay (VOICE_FAKE, local tests only): its SDP is made up ("v=0 fake-..."), so it is never handed to WebRTC.
// Pulled talkers then come out of onFake(sess, sid) instead, and the rest of the path (tickets, grants, mids) is real.

const ICE = [{ urls: 'stun:stun.cloudflare.com:3478' }];
const isFakeSdp = (s) => typeof s === 'string' && s.startsWith('v=0 fake');

export class Relay {
  // post(body) -> Promise<json> (throws an Error with .status on HTTP errors). onTrack(sess, sid, stream),
  // onFake(sess, sid), onGone(sess): a pulled talker's audio arrived / was made up / stopped.
  constructor({ post, onTrack, onFake, onGone, RTC = globalThis.RTCPeerConnection }) {
    this.post = post; this.onTrack = onTrack || (() => {}); this.onFake = onFake || (() => {}); this.onGone = onGone || (() => {});
    this.RTC = RTC; this.pc = null; this.fake = false; this.closed = false;
    this.me = null;              // { rid, sid, sess, mid, own }
    this.talkers = new Map();    // talker sess -> { sid, mids: [] }
    this.byMid = new Map();      // mid -> talker sess
    this.q = Promise.resolve();
  }

  run(fn) { const p = this.q.then(() => (this.closed ? null : fn())); this.q = p.catch(() => {}); return p; }
  base() { const m = this.me; return { rid: m.rid, sid: m.sid, sess: m.sess, mid: m.mid, own: m.own }; }

  newPc() {
    if (!this.RTC) return null;
    const pc = new this.RTC({ iceServers: ICE, bundlePolicy: 'max-bundle' });
    pc.ontrack = (ev) => {
      const sess = this.byMid.get(ev.transceiver?.mid);
      const t = sess && this.talkers.get(sess);
      if (t) this.onTrack(sess, t.sid, ev.streams?.[0] || new MediaStream([ev.track]));
    };
    return pc;
  }

  // ticket: the Room's `vs` { rid, sid, exp, tk }. mic: a MediaStreamTrack to publish, or null to only listen.
  open(ticket, mic) {
    return this.run(async () => {
      const body = { op: 'new', rid: ticket.rid, sid: ticket.sid, exp: ticket.exp, tk: ticket.tk };
      let tr = null;
      if (mic) {
        this.pc = this.newPc();
        if (!this.pc) throw new Error('no webrtc');
        tr = this.pc.addTransceiver(mic, { direction: 'sendonly' });
        await this.pc.setLocalDescription(await this.pc.createOffer());
        body.sdp = this.pc.localDescription.sdp; body.mid = tr.mid || '0';
      }
      const r = await this.post(body);
      this.me = { rid: ticket.rid, sid: ticket.sid, sess: r.sess, mid: r.mid || '', own: r.own };
      if (r.sdp) {
        if (isFakeSdp(r.sdp)) this.fake = true;
        else await this.pc.setRemoteDescription({ type: 'answer', sdp: r.sdp });
      }
      return this.me;
    });
  }

  // grants: [{ sid, sess, exp, g }] from the Room's `vn`. Resolves to the sessions now pulled; rejects with
  // status 403 when every grant was refused (expired: ask the Room for fresh ones with vo:2).
  pull(grants) {
    return this.run(async () => {
      if (!this.me || !grants.length) return [];
      const r = await this.post({ op: 'pull', ...this.base(), pulls: grants.map((x) => [x.sess, x.exp, x.g]) });
      const got = [];
      for (const t of r.tracks || []) {
        if (!t || t.error || !t.mid) continue;
        const sid = grants.find((x) => x.sess === t.sess)?.sid;
        if (!sid) continue;
        const was = this.talkers.get(t.sess);
        this.talkers.set(t.sess, { sid, mids: [...(was?.mids || []), String(t.mid)] });
        this.byMid.set(String(t.mid), t.sess);
        got.push(t.sess);
      }
      if (isFakeSdp(r.sdp)) this.fake = true;
      if (this.fake) { for (const s of got) this.onFake(s, this.talkers.get(s).sid); return got; }
      if (!r.sdp) return got;
      if (!this.pc) this.pc = this.newPc();
      if (!this.pc) return got;
      await this.pc.setRemoteDescription({ type: 'offer', sdp: r.sdp });
      await this.pc.setLocalDescription(await this.pc.createAnswer());
      await this.post({ op: 'renego', ...this.base(), sdp: this.pc.localDescription.sdp });
      return got;
    });
  }

  // Stop hearing these talker sessions.
  drop(sessList) {
    return this.run(async () => {
      const mids = [];
      for (const s of sessList) {
        const t = this.talkers.get(s);
        if (!t) continue;
        this.talkers.delete(s);
        for (const m of t.mids) { this.byMid.delete(m); mids.push(m); }
        this.onGone(s);
      }
      if (!mids.length || !this.me) return;
      if (this.fake || !this.pc) { await this.post({ op: 'close', ...this.base(), mids: mids.slice(0, 16) }).catch(() => {}); return; }
      for (const tr of this.pc.getTransceivers()) if (mids.includes(tr.mid)) { try { tr.stop(); } catch (e) { /* already */ } }
      await this.pc.setLocalDescription(await this.pc.createOffer());
      const r = await this.post({ op: 'close', ...this.base(), mids: mids.slice(0, 16), sdp: this.pc.localDescription.sdp });
      if (r?.sdp) await this.pc.setRemoteDescription({ type: 'answer', sdp: r.sdp });
    });
  }

  // Hang up: the relay times the session out on its own; the Room has already been told (vo:0) or dropped us.
  close() {
    this.closed = true;
    for (const s of this.talkers.keys()) this.onGone(s);
    this.talkers.clear(); this.byMid.clear();
    try { this.pc?.close(); } catch (e) { /* closed */ }
    this.pc = null;
  }
}
