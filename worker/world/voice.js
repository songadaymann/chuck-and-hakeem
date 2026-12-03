// Proximity voice, World side (STUB, S1: off). V1 takes this file over: the kill switch, cost charge and its admin
// keys through registerAdmin. The exports below are the interface the rest of the World uses.
import { CFG } from '../../shared/config.js';

// The voice settings in force: CFG.voice with ctl2.voice on top. `on` stays false in this stub whatever is stored.
export function voiceOf(core) { return { ...CFG.voice, ...(core.ctl2?.voice || {}), on: false }; }

// What a room's sync brings for voice (reports `rp`, talkers). Stub: ignored.
export function voiceIn(core, arg, now) {}

// `voice` and `vmute` in the World -> Room reply.
export function voiceOut(core, site, now) { return { voice: { on: false }, vmute: [] }; }
