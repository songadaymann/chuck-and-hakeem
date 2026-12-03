import { FLAG } from '../../shared/proto.js';
import { at } from '../base.js';
import { Relay } from '../voice/rtc.js';
import { Mix } from '../voice/mix.js';
import { planPulls, whyText, OFF_WHY, voiceAllowed } from '../voice/math.js';
import '../voice/voice.css';

// Proximity voice, the browser side (V2, BUILD-SPEC §3; owner decision 16). Ships dark.
//
// While the server says voice is off (hi.me.voice.ok false, the default) this add-on draws nothing, sends nothing and
// asks for nothing: no `vo`, no POST /api/voice, no microphone prompt, no AudioContext. When it is on, a VOICE tab
// appears. Joining (a tap) asks the Room for a ticket (vo:1), opens a listen-only session at the relay, tells the Room
// it is ours (vo:[sess, mid, own]) and then pulls whoever the Room says is in range (`vn`), loud by distance and panned
// by where they are on screen. The microphone is asked for only the first time you press TALK (hold V, or hold the
// TALK button on a touch screen): the session is then opened again, this time publishing the mic, which sends sound
// only while TALK is held (push-to-talk; an open-mic switch appears only if the server turns push-to-talk off).
// Every person you hear has MUTE (here only), BLOCK (vb: neither of you hears the other) and REPORT (rp: also blocks;
// goes to the server as ids only). There is no typing anywhere.
//
// Blocks are saved on the server (V3) and come back after a reconnect as `vs.blk`. Three different people's reports in a
// day turn a talker's mic off for a while (vx 'muted'); they can still listen.
// Messages (worker/room/voice.js): vs (ticket / session accepted / blocks / re: open again), vn (who you may hear, with grants),
// vx (refused or stopped). Your talking shows to others as flag bit 8 (game.net.flagBits).

const KEY = 'voice-join';   // remembered on this device: you joined voice last time, so rejoin when it is on
// OWNER: whether voice starts joined for a player who never touched it. Today: no, the player taps VOICE once.
const START_JOINED = false;
const DEF_CFG = { range: 30, full: 6, most: 8, ptt: true };
const ROW_MAX = 8;

export function init(game) {
  const q = new URLSearchParams(location.search);
  if (q.has('capture')) return {};   // a recording has no voice at all
  const net = game.net, bus = game.bus;
  const TOUCH = matchMedia('(pointer: coarse)').matches;

  let ok = false;            // the server says voice is on
  let want = START_JOINED;   // the player wants to be in voice
  try { const v = localStorage.getItem(KEY); if (v !== null) want = v === '1'; } catch (e) { /* private window */ }
  let state = 'idle';        // idle | asking | opening | on
  let relay = null, mic = null, wantMic = false, talk = false, cfg = { ...DEF_CFG };
  let held = false, latched = false, transmitting = false, retries = 0, note = '', noteT = 0, asked = 0;
  let hear = [];             // sids from the last vn, nearest first
  const blocked = new Set(), mutedOne = new Set();
  let muteAll = false, vnChain = Promise.resolve(), vnGen = 0, regrant = 0;
  let ac = null;
  const mix = new Mix(() => {
    if (ac) return ac;
    const AC = window.AudioContext || window.webkitAudioContext;
    ac = game.audio?.ctx || (AC ? new AC() : null);
    return ac;
  });

  const post = async (body) => {
    // the Room we are seated in answers for the relay (worker/index.js), so it is named on every call
    const r = await fetch(at('/api/voice') + '?room=' + encodeURIComponent(net.room || ''), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(out.error || 'voice ' + r.status), { status: r.status });
    return out;
  };
  const allowed = () => voiceAllowed({ ok, capture: false, online: net.online });
  const say = (text, secs = 4) => { note = text; noteT = secs; paint(); };

  // ---- talking
  const setTransmit = () => {
    const on = state === 'on' && talk && !!mic && !!relay?.me?.mid && (held || latched);
    transmitting = on;
    if (mic) mic.enabled = on;
    net.flagBits = on ? (net.flagBits | FLAG.talking) : (net.flagBits & ~FLAG.talking);
    talkBtn.classList.toggle('on', on);
  };
  const getMic = async () => {
    if (mic) return true;
    if (!navigator.mediaDevices?.getUserMedia) { say('NO MICROPHONE HERE: YOU CAN STILL LISTEN'); return false; }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      mic = s.getAudioTracks()[0] || null;
      if (mic) mic.enabled = false;
      return !!mic;
    } catch (e) { say('NO MICROPHONE: YOU CAN STILL LISTEN'); return false; }
  };
  const dropMic = () => { try { mic?.stop(); } catch (e) { /* stopped */ } mic = null; };
  const talkDown = async () => {
    if (!allowed()) return;
    held = true;
    if (state === 'idle') { want = true; remember(); join(); }
    if (!talk && state === 'on') { say('YOU CAN LISTEN, BUT NOT TALK RIGHT NOW'); return; }
    if (!wantMic) {
      if (!(await getMic())) return;
      wantMic = true;
      if (state === 'on' || state === 'opening') ask();   // open again, this time with the microphone
    }
    setTransmit();
  };
  const talkUp = () => { held = false; setTransmit(); };

  // ---- joining and leaving
  const remember = () => { try { localStorage.setItem(KEY, want ? '1' : '0'); } catch (e) { /* private window */ } };
  const ask = () => { if (!allowed()) return; state = state === 'on' ? 'on' : 'asking'; asked = performance.now(); net.put('vo', 1); paint(); };
  const join = () => {
    if (!allowed() || state !== 'idle') return;
    mix.ctx(); mix.resume();   // inside the tap, so the browser lets it play
    ask();
  };
  const teardown = () => {
    vnGen++;
    relay?.close(); relay = null; mix.clear(); hear = []; blocked.clear();
    state = 'idle'; held = false; latched = false; setTransmit();
    if (!want || !ok) { dropMic(); wantMic = false; }
    paint();
  };
  const leave = () => { if (state !== 'idle' && net.online) net.put('vo', 0); want = false; remember(); teardown(); };

  // A ticket arrived: open a session at the relay (with the mic if we have it and may talk), then claim it.
  const onTicket = async (m) => {
    talk = !!m.talk;
    if (m.cfg && typeof m.cfg === 'object') cfg = { ...DEF_CFG, ...m.cfg };
    const old = relay, gen = ++vnGen;
    const r = new Relay({ post, onTrack: (s, sid, stream) => mix.add(s, sid, stream), onFake: (s, sid) => mix.addFake(s, sid), onGone: (s) => mix.remove(s) });
    relay = r; state = 'opening'; paint();
    try {
      if (wantMic && talk && !mic) await getMic();
      const me = await r.open({ rid: m.rid, sid: m.sid, exp: m.exp, tk: m.tk }, talk && wantMic ? mic : null);
      if (relay !== r || gen !== vnGen) { r.close(); return; }
      old?.close();
      net.put('vo', [me.sess, me.mid, me.own]);
    } catch (e) {
      if (relay === r) { r.close(); relay = old; }
      if (old) { state = 'on'; paint(); return; }   // keep listening on the session we had
      teardown();
      if (e.status === 503) { ok = false; paint(); return; }
      say('VOICE COULD NOT CONNECT');
    }
  };

  // Who we may hear changed: pull the new ones, drop the gone ones (one change at a time).
  const onVn = (n) => {
    hear = (Array.isArray(n) ? n : []).map((r) => r?.[0]).filter(Number.isInteger);
    const gen = vnGen;
    vnChain = vnChain.then(async () => {
      if (gen !== vnGen || !relay?.me) return;
      const plan = planPulls(relay.talkers, n);
      if (plan.drop.length) await relay.drop(plan.drop).catch(() => {});
      if (plan.pull.length) await relay.pull(plan.pull).catch((e) => {
        // every grant was stale (we were slow): ask for fresh ones, at most every few seconds
        if (e.status === 403 && performance.now() - regrant > 4000) { regrant = performance.now(); net.put('vo', 2); }
      });
      paint();
    });
  };

  bus.on('me', ({ me }) => { ok = !!me?.voice?.ok; if (!ok && state !== 'idle') teardown(); paint(); });
  bus.on('online', () => {
    ok = !!game.me?.voice?.ok;
    if (state !== 'idle') teardown();   // a new connection is a new Room membership
    if (want && allowed()) join();
    paint();
  });
  bus.on('msg', (m) => {
    if (m.t === 'w' && m.voice !== undefined) {   // if the Room ever tells everyone when voice switches (see report)
      const was = ok; ok = !!(m.voice?.on ?? m.voice);
      if (was && !ok && state !== 'idle') teardown(); else if (!was && ok && want) join();
      paint(); return;
    }
    if (m.t === 'vs') {
      if (m.tk) { ok = true; retries = 0; onTicket(m); }
      else if (m.sess) { if (relay?.me?.sess === m.sess) { state = 'on'; setTransmit(); } }
      if (Array.isArray(m.blk)) { blocked.clear(); for (const s of m.blk) blocked.add(s); }   // also after a reconnect (saved blocks)
      // V3: after a block the Room asks a publishing blocker for a fresh session; the old track is then closed at the relay
      if (m.re && state === 'on') ask();
      paint();
    } else if (m.t === 'vn') onVn(m.n);
    else if (m.t === 'vx') {
      const why = String(m.why || 'off');
      if (OFF_WHY.has(why)) { ok = false; teardown(); say(whyText(why)); return; }
      if (why === 'bye') return;
      teardown();
      say(whyText(why));
      if (why === 'muted' || (why === 'bad' && retries++ < 2)) setTimeout(() => { if (want && allowed() && state === 'idle') join(); }, 3000);
    }
  });

  // ---- keys: hold V to talk (never while typing in a field or a panel has the keys)
  addEventListener('keydown', (e) => {
    if (e.code !== 'KeyV' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || game.typing?.() || !game.started) return;
    if (cfg.ptt === false && state === 'on') { latched = !latched; setTransmit(); paint(); return; }
    talkDown();
  });
  addEventListener('keyup', (e) => { if (e.code === 'KeyV') talkUp(); });
  addEventListener('blur', talkUp);
  addEventListener('pagehide', () => { if (state !== 'idle') { relay?.close(); dropMic(); } });

  // ---- the panel: a VOICE tab under SOUND, its card, and a hold-to-talk button
  const root = document.getElementById('voice') || Object.assign(document.createElement('div'), { id: 'voice' });
  if (!root.parentNode) document.getElementById('hud')?.append(root);
  root.hidden = true;
  root.innerHTML = '<button class="vctab" aria-expanded="false">VOICE</button><div class="vccard" hidden><div class="vcrow"><button class="vcjoin" role="switch"></button><button class="vcall" role="switch"></button></div><p class="vchint"></p><ol class="vclist"></ol><p class="vcnote"></p><small class="vcfoot"></small></div>';
  const tab = root.querySelector('.vctab'), card = root.querySelector('.vccard'), joinBtn = root.querySelector('.vcjoin'), allBtn = root.querySelector('.vcall');
  const hint = root.querySelector('.vchint'), list = root.querySelector('.vclist'), noteEl = root.querySelector('.vcnote');
  // OWNER: the footer wording.
  root.querySelector('.vcfoot').textContent = 'Voices go through a relay: nobody sees your address. Reports go to the moderators.';
  const talkBtn = document.createElement('button');
  talkBtn.id = 'vctalk'; talkBtn.textContent = 'TALK'; talkBtn.hidden = true;
  document.getElementById('hud')?.append(talkBtn);

  const press = (el, fn) => {
    el.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); e.stopPropagation(); fn(); });
    el.addEventListener('click', (e) => { if (e.detail === 0) fn(); });   // the keyboard
  };
  press(tab, () => { card.hidden = !card.hidden; tab.setAttribute('aria-expanded', String(!card.hidden)); if (!card.hidden) document.exitPointerLock?.(); paint(); });
  press(joinBtn, () => { if (state === 'idle') { want = true; remember(); join(); } else leave(); });
  press(allBtn, () => { muteAll = !muteAll; mix.setAll(!muteAll); paint(); });
  talkBtn.addEventListener('pointerdown', (e) => {
    if (e.button) return; e.preventDefault(); e.stopPropagation();
    if (cfg.ptt === false && state === 'on') { latched = !latched; setTransmit(); return; }
    talkBtn.setPointerCapture?.(e.pointerId); talkDown();
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) talkBtn.addEventListener(t, () => { if (cfg.ptt !== false) talkUp(); });
  card.addEventListener('mousedown', (e) => e.stopPropagation());
  card.addEventListener('contextmenu', (e) => e.preventDefault());

  // One row per person you hear (and anyone you blocked): MUTE (local), BLOCK / UNBLOCK (vb / vu), REPORT (rp, two taps).
  const sure = new Map();   // sid -> seconds left to confirm a report
  list.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('button[data-a]');
    if (!b || e.button) return;
    e.preventDefault(); e.stopPropagation();
    const sid = +b.dataset.s, a = b.dataset.a;
    if (a === 'mute') { if (mutedOne.has(sid)) mutedOne.delete(sid); else mutedOne.add(sid); }
    else if (a === 'block') { tell('vb', sid); blocked.add(sid); }
    else if (a === 'unblock') { tell('vu', sid); blocked.delete(sid); }
    else if (a === 'report') {
      if (!sure.has(sid)) sure.set(sid, 3);
      else { sure.delete(sid); tell('rp', sid); blocked.add(sid); say('REPORTED, AND BLOCKED. THANK YOU'); }
    }
    listKey = ''; paint();
  });

  let listKey = '';
  // vb / vu / rp go one per message (the latest value of a net.put key wins, so two quick blocks would lose one)
  const outbox = [];
  const tell = (k, sid) => { if (outbox.length < 16) outbox.push([k, sid]); };
  const nameOf = (sid) => net.remotes.get(sid)?.name || 'DIGGER';
  const talking = (sid) => !!((net.remotes.get(sid)?.flags | 0) & FLAG.talking);
  function paint() {
    const show = allowed() || (ok && state !== 'idle');
    root.hidden = !show;
    talkBtn.hidden = !show || state === 'idle' || !talk || !(TOUCH || wantMic);
    if (!show) { card.hidden = true; return; }
    tab.classList.toggle('on', state === 'on'); tab.classList.toggle('talk', transmitting);
    if (card.hidden) return;
    joinBtn.textContent = state === 'idle' ? 'JOIN VOICE' : state === 'on' ? 'LEAVE VOICE' : 'JOINING...';
    joinBtn.setAttribute('aria-checked', String(state !== 'idle'));
    allBtn.textContent = muteAll ? 'HEAR: OFF' : 'HEAR: ON'; allBtn.setAttribute('aria-checked', String(!muteAll));
    hint.textContent = state === 'idle' ? 'Hear diggers near you.' : !talk ? 'LISTENING ONLY' : cfg.ptt === false ? (TOUCH ? 'TAP TALK: MIC ON / OFF' : 'PRESS V: MIC ON / OFF') : (TOUCH ? 'HOLD TALK TO TALK' : 'HOLD V TO TALK');
    noteEl.textContent = note;
    const rows = [...new Set([...hear.filter((s) => net.remotes.has(s)), ...[...blocked].filter((s) => net.remotes.has(s))])].slice(0, ROW_MAX);
    const key = rows.map((s) => `${s}:${blocked.has(s) ? 'b' : ''}${mutedOne.has(s) ? 'm' : ''}${sure.has(s) ? 'r' : ''}:${nameOf(s)}`).join(',') + '|' + state;
    if (key !== listKey) {
      listKey = key;
      list.replaceChildren(...rows.map((sid) => {
        const li = document.createElement('li'), nm = document.createElement('b');
        li.dataset.s = sid; nm.textContent = nameOf(sid);
        const btn = (a, label) => { const b = document.createElement('button'); b.dataset.a = a; b.dataset.s = sid; b.textContent = label; return b; };
        if (blocked.has(sid)) { li.className = 'blk'; li.append(nm, btn('unblock', 'UNBLOCK')); }
        else li.append(nm, btn('mute', mutedOne.has(sid) ? 'UNMUTE' : 'MUTE'), btn('block', 'BLOCK'), btn('report', sure.has(sid) ? 'SURE?' : 'REPORT'));
        return li;
      }));
      if (!rows.length && state === 'on') { const li = document.createElement('li'); li.className = 'none'; li.textContent = 'nobody in earshot'; list.append(li); }
    }
    for (const li of list.children) if (li.dataset.s) li.classList.toggle('talking', talking(+li.dataset.s) && !blocked.has(+li.dataset.s));
  }

  let paintT = 0;
  const update = (dt) => {
    if (state !== 'idle' && !net.online) { teardown(); dropMic(); }   // the socket went (or the tab slept): the Room has already forgotten us
    if (outbox.length && net.online && !['vb', 'vu', 'rp'].some((k) => k in net.extra)) net.put(...outbox.shift());
    if (state === 'asking' && performance.now() - asked > 10000) { teardown(); say('VOICE DID NOT ANSWER'); }
    if (noteT > 0 && (noteT -= dt) <= 0) { note = ''; paint(); }
    for (const [s, t] of sure) if ((t - dt) <= 0) { sure.delete(s); listKey = ''; } else sure.set(s, t - dt);
    if (mix.voices.size) {
      const p = game.player.pos, e = game.camera.matrixWorldInverse.elements;
      mix.update((sid) => {
        const r = net.remotes.get(sid);
        return r && !blocked.has(sid) ? { x: r.pos.x, y: r.pos.y + 1.5, z: r.pos.z, talking: talking(sid), muted: mutedOne.has(sid) } : null;
      }, p, e, cfg);
    }
    if ((paintT += dt) > 0.25) { paintT = 0; paint(); }
  };

  paint();
  return {
    update,
    get state() { return state; }, get ok() { return ok; }, get talking() { return transmitting; },
    join() { if (!allowed()) return; want = true; remember(); join(); }, leave, talk(on) { if (on) talkDown(); else talkUp(); },
    // for tests: what this browser is doing with voice right now
    debug: () => ({ ok, want, state, talk, wantMic, mic: !!mic, transmitting, fake: !!relay?.fake, sess: relay?.me?.sess || null, mid: relay?.me?.mid ?? null, hear: hear.slice(), blocked: [...blocked], muted: [...mutedOne], muteAll, cfg, levels: mix.levels(), flagBit: !!(net.flagBits & FLAG.talking) }),
    mute(sid, on = true) { if (on) mutedOne.add(sid); else mutedOne.delete(sid); listKey = ''; paint(); },
    block(sid) { tell('vb', sid); blocked.add(sid); listKey = ''; paint(); },
    unblock(sid) { tell('vu', sid); blocked.delete(sid); listKey = ''; paint(); },
    report(sid) { tell('rp', sid); blocked.add(sid); listKey = ''; paint(); },
    hearAll(on) { muteAll = !on; mix.setAll(on); paint(); },
  };
}
