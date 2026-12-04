// ?perf: a small corner readout of what each frame costs (draw calls, triangles, milliseconds), and game.perf for
// scripts (tools/perfcheck.mjs). Without ?perf this does nothing at all and patches nothing.
//   calls / tris   what the last rendered frame drew (renderer.info, summed over every render() in that frame)
//   work ms        main-thread time of the animation-frame callback that rendered (the whole game.frame, render included)
//   frame ms       time between two rendered frames (what the player sees; never below the display's refresh)
// Medians and 95th percentiles are over the last WINDOW rendered frames. game.perf.reset() starts a fresh window;
// game.perf.stats() returns the numbers; game.perf.static() lists what the GPU holds.
const WINDOW = 240;

const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
};
const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

export function init(game) {
  const q = new URLSearchParams(location.search);
  if (!q.has('perf')) return {};
  const renderer = game.renderer, info = renderer.info;

  // Sum renderer.info over every render() in one animation frame (portraits and the like render too).
  let rendered = false, fCalls = 0, fTris = 0;
  const render = renderer.render.bind(renderer);
  renderer.render = (scene, camera) => {
    render(scene, camera);
    rendered = true; fCalls += info.render.calls; fTris += info.render.triangles;
  };

  // Time every animation-frame callback; the ones that rendered are game frames. three.js asks window for the next
  // frame every time (WebGLAnimation), so wrapping requestAnimationFrame here catches the game's own loop as well.
  const work = [], frame = [], calls = [], tris = [];
  let lastEnd = 0, frames = 0;
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((t) => {
    rendered = false; fCalls = 0; fTris = 0;
    const t0 = performance.now();
    try { cb(t); } finally {
      if (rendered) {
        const t1 = performance.now();
        push(work, t1 - t0);
        if (lastEnd) push(frame, t1 - lastEnd);
        lastEnd = t1;
        push(calls, fCalls); push(tris, fTris); frames++;
      }
    }
  });
  function push(a, v) { a.push(v); if (a.length > WINDOW) a.shift(); }

  const stats = () => ({
    frames: calls.length,
    calls: { p50: pct(calls, 50), max: Math.max(0, ...calls) },
    tris: { p50: pct(tris, 50), max: Math.max(0, ...tris) },
    workMs: { p50: round(pct(work, 50), 2), p95: round(pct(work, 95), 2) },
    frameMs: { p50: round(pct(frame, 50), 2), p95: round(pct(frame, 95), 2) },
  });
  const staticInfo = () => {
    let meshes = 0, instanced = 0, skinned = 0, sprites = 0;
    const mats = new Set();
    game.scene.traverse((o) => {
      if (o.isSprite) sprites++;
      if (!o.isMesh) return;
      meshes++; if (o.isInstancedMesh) instanced++; if (o.isSkinnedMesh) skinned++;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m) mats.add(m.uuid);
    });
    return { geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs?.length ?? 0, meshes, instanced, skinned, sprites, materials: mats.size };
  };
  const reset = () => { work.length = frame.length = calls.length = tris.length = 0; lastEnd = 0; };
  game.perf = { stats, static: staticInfo, reset, get frames() { return frames; } };

  // The readout: top left, out of the way of the HUD's own corners; ?perf=quiet keeps the numbers but hides the box.
  if (q.get('perf') === 'quiet') return {};
  const box = document.createElement('div');
  box.id = 'perfbox'; box.setAttribute('aria-hidden', 'true');
  box.style.cssText = 'position:fixed;left:6px;top:6px;z-index:60;pointer-events:none;white-space:pre;padding:4px 6px;'
    + 'background:rgba(0,0,0,0.7);color:#9f9;font:11px/1.25 ui-monospace,Menlo,monospace;';
  document.body.appendChild(box);
  let t = 0;
  return {
    update(dt) {
      if ((t += dt) < 0.5) return;
      t = 0;
      const s = stats();
      box.textContent = `${s.calls.p50} calls  ${(s.tris.p50 / 1000).toFixed(1)}k tris\n`
        + `work ${s.workMs.p50.toFixed(1)} / ${s.workMs.p95.toFixed(1)} ms\n`
        + `frame ${s.frameMs.p50.toFixed(1)} / ${s.frameMs.p95.toFixed(1)} ms`;
    },
  };
}
