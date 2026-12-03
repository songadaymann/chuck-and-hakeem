// Room v2: proximity voice (V1). STUB from S2 with fixed exports; V1 fills in the bodies. Voice ships dark:
// while the World says voice is off (the default, CFG.voice.on = false) every `vo` is refused and nothing is relayed.
// No `cloudflare:` import (V10).
export function makeVoice() {
  return {
    on: false,
    // The World's `voice` / `vmute` from each sync.
    fromWorld(voice, vmute) { this.on = false; this.mute = Array.isArray(vmute) ? vmute : []; },
    // Browser -> Room `vo vb vu rp`. Returns a message for the sender, or null. Off: refused.
    message(p, m) { return m.vo !== undefined ? { t: 'vx', why: 'off' } : null; },
    // Reports to pass to the World (`rp` in sync).
    reports() { return []; },
  };
}
