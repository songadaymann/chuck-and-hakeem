// S2: the Worker's /ws gate and routing (worker/index.js) with fake bindings. The Durable Object classes index.js
// re-exports are stood in by empty classes (so this test never depends on a sibling package's World mid-build), and
// its one JSON import is loaded as a module.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const HOOKS = `
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const STUBS = { './world.js': 'World', './room.js': 'Room', './players.js': 'Players', './desk.js': 'Desk', './locals.js': 'Locals' };
export async function resolve(s, c, next) {
  if (c.parentURL && c.parentURL.endsWith('/worker/index.js') && STUBS[s]) return { url: 'data:text/javascript,' + encodeURIComponent('export class ' + STUBS[s] + ' {}'), shortCircuit: true };
  return next(s, c);
}
export async function load(url, c, next) {
  if (url.endsWith('.json') && !(c.importAttributes && c.importAttributes.type)) return { format: 'module', source: 'export default ' + await readFile(fileURLToPath(url), 'utf8'), shortCircuit: true };
  return next(url, c);
}`;
register('data:text/javascript,' + encodeURIComponent(HOOKS));

class FakeWS { constructor() { this.closed = null; } accept() {} close(c, w) { this.closed = [c, w]; } }
let lastPair = null;
globalThis.WebSocketPair = class { constructor() { this[0] = new FakeWS(); this[1] = new FakeWS(); lastPair = this; } };
const RealResponse = globalThis.Response;
globalThis.Response = class {
  constructor(body, init = {}) { if (init.status === 101) { this.status = 101; this.webSocket = init.webSocket; return; } return new RealResponse(body, init); }
  static json(...a) { return RealResponse.json(...a); }
  static redirect(...a) { return RealResponse.redirect(...a); }
};
const { default: worker } = await import('../../worker/index.js');

function env(o = {}) {
  const E = { assigns: [], events: [], rooms: [], assignAnswer: (a) => `${a.site}:r1`, eventAnswer: () => null, ...o };
  const world = { async assign(a) { E.assigns.push(a); return E.assignAnswer(a); }, async event(a) { E.events.push(a); return E.eventAnswer(a); }, async status() { return { online: 0 }; } };
  return Object.assign(E, {
    WORLD: { idFromName: (n) => n, get: () => world },
    ROOM: { idFromName: (n) => n, get: (name) => ({ fetch: async (req) => { E.rooms.push({ name, headers: Object.fromEntries(req.headers), url: req.url }); return { status: 101, room: name }; } }) },
    ASSETS: { fetch: async () => new RealResponse('asset', { status: 200 }) },
  });
}
const ws = (q, h = {}) => new Request('http://localhost/ws' + q, { headers: { Upgrade: 'websocket', 'CF-Connecting-IP': '203.0.113.9', ...h } });

test('a socket without v (or v=1) is closed 4426 before the World is asked anything', async () => {
  for (const q of ['', '?v=1', '?site=pa', '?v=x']) {
    const E = env(), res = await worker.fetch(ws(q), E);
    assert.equal(res.status, 101);
    assert.deepEqual(lastPair[1].closed, [4426, 'update'], q);
    assert.equal(E.assigns.length, 0, q); assert.equal(E.rooms.length, 0, q);
  }
});

test('v=2 is seated by the World at the site asked for, in a <site>:r<i> room, with x-site and x-country', async () => {
  const E = env(), res = await worker.fetch(ws('?v=2&site=pa&code=X', { 'CF-IPCountry': 'US', 'x-watch': '1' }), E);
  assert.equal(res.room, 'pa:r1');
  assert.deepEqual(E.assigns, [{ v: 2, site: 'pa' }]);
  const h = E.rooms[0].headers;
  assert.deepEqual([h['x-room'], h['x-site'], h['x-country'], h['x-ip']], ['pa:r1', 'pa', 'US', '203.0.113.9']);
  assert.equal(h['x-watch'], undefined, 'a client cannot claim to be a watcher by header');
});

test('a sealed site seats at the hub; an unknown site asks for the hub; full is 4503', async () => {
  let E = env({ assignAnswer: () => ({ room: 'capitol:r2', site: 'capitol' }) });
  await worker.fetch(ws('?v=2&site=oh'), E);
  assert.deepEqual([E.rooms[0].name, E.rooms[0].headers['x-site']], ['capitol:r2', 'capitol']);
  E = env();
  await worker.fetch(ws('?v=2&site=atlantis'), E);
  assert.deepEqual(E.assigns, [{ v: 2, site: 'capitol' }]);
  E = env({ assignAnswer: () => null });
  const res = await worker.fetch(ws('?v=2&site=pa'), E);
  assert.equal(res.status, 101); assert.deepEqual(lastPair[1].closed, [4503, 'full']); assert.equal(E.rooms.length, 0);
  E = env({ assignAnswer: () => { throw Object.assign(new Error('stale'), { stale: true }); } });
  await worker.fetch(ws('?v=2&site=pa'), E);
  assert.deepEqual(lastPair[1].closed, [4503, 'full']);
});

test('watch=1 takes no seat: no assign, the site\'s first room, marked for the room', async () => {
  const E = env();
  await worker.fetch(ws('?v=2&site=ny&watch=1'), E);
  assert.equal(E.assigns.length, 0);
  assert.deepEqual([E.rooms[0].name, E.rooms[0].headers['x-watch'], E.rooms[0].headers['x-site']], ['ny:r1', '1', 'ny']);
});

test('/api/event/<w> passes {v:2, w} to World.event; nothing there is 404', async () => {
  let E = env();
  let res = await worker.fetch(new Request('http://localhost/api/event/32768'), E);
  assert.equal(res.status, 404);
  assert.deepEqual(E.events, [{ v: 2, w: 32768 }]);
  E = env({ eventAnswer: (a) => ({ w: a.w, name: 'A BILL' }) });
  res = await worker.fetch(new Request('http://localhost/leave/api/event/40000'), E);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { w: 40000, name: 'A BILL' });
  res = await worker.fetch(new Request('http://localhost/api/event/65535'), E);
  assert.equal(res.status, 404, 'NONE_W is never a pile');
  res = await worker.fetch(new Request('http://localhost/api/event/5', { method: 'POST' }), E);
  assert.equal(res.status, 405);
  E = env({ eventAnswer: () => { throw new Error('no such method'); } });
  res = await worker.fetch(new Request('http://localhost/api/event/7'), E);
  assert.equal(res.status, 404, 'a World without event() yet');
});
