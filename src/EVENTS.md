# What the game announces, and what add-ons may call

Add-ons live in `src/plugins/<name>.js` (`export function init(game)`, may return `{ update(dt) }`) and in
`src/scenery/mods/` (`export async function build(game)`). They listen on the bus and call the small API below; they
never edit the core files. `game.bus.on(type, fn)` returns an unsubscribe function. Listeners must be cheap and must
not throw. Positions are world metres (+Y up) in the frame of the site this page shows (`game.site`). At the hub the
Capitol's west front faces +Z; north is -X (Senate).

**Piles (protocol v2).** A page shows one site (`?site=<id>`, the hub `capitol` if missing; travel is a reload). Its
piles are `game.piles.list` (`{ i, w, id, def, field, giant }`), in the same order as `game.fields` and
`game.giants`; `i` in the events below is that index, which is only good until the next `piles` event. A pile's
lasting name is its wire number `w` / its `id` (`shared/piles.js`); use those for anything you keep. `field.giant`
and `giant.cfg` are the pile's def (BUILD-SPEC §2.3) plus `x`, `z`, `pid` (the pile id) and `id` (the pile id, or
`chuck` / `hakeem` for the archived legacy pair, as before).

A site may have **no piles at all** (the hub online, before a vote pile opens), one, or many, and the list can be
rebuilt at any moment (`piles`). Anything an add-on keeps per pile must be made from `game.fields` / `game.giants`
when it loads and again on every `piles` event, and every loop over them must cope with an empty list. Piles differ
in size: scale distances and heights by the pile's `L` (`field.L`, `giant.L`; 1 = the Capitol pair) and measure up
from its `giant.root.userData.baseY`, not from `CFG.giant.baseY`; "in front of" a pile is its `facing`
(`giant.root.userData.facing`, three.js rotation.y: local +z, so the front is `(sin f, cos f)`).

## Events

| event | data | when |
| --- | --- | --- |
| `start` | | Play was pressed (check `game.started` too: an add-on may load after it) |
| `bite` | `x, z, tier, tool` | your tool came down at this spot, whether or not it found dirt |
| `dig` | `x, y, z, r, vol, tier, tool` | that bite removed dirt; `vol` is the full-strength cubic metres credited |
| `denied` | `x, z, left` | a bite was refused by the health-insurance deductible |
| `toolUp` | `tier, tool, quiet` | a new tool was unlocked (`quiet`: restored on load, not earned just now) |
| `paintUp` | `stars, paint, quiet` | a new star and paint job, for any machine (`paint` is from `CFG.paints`; parts named `Paint_*` take it) |
| `stats` | `st, prev` | the server's count of your `[kills, nests, saves]` (`prev`: the last one, `null` on arrival). Also in `player.stats` |
| `badge` | `stat, at` | a badge was earned: `stat` is kills, nests or saves, `at` the count (`CFG.badges`) |
| `hurt` | `lobby, effect, hp` | a lobbyist's shot hit you (`effect`: hasbara, deductible, pricehike, slick, buyout, tos) |
| `dead` / `respawn` | `why, lobby?` | you went down (`why`: lobbied or pricehike) / you are back, at the foot of your pile |
| `cheer` | `x, y, z, self?` | someone threw their arms up: you (key E, `self`) or bystanders in the scenery |
| `shot` | `agent, lobby, x, y, z` | a lobbyist threw something |
| `whack` | `agent, x, y, z, down` | you swatted a lobbyist (`down`: that finished them) |
| `splat` | `agent, x, y, z` | you drove over one |
| `agentSpawn` / `agentDown` | `agent, lobby` (+ `mound` / `x, y, z`) | a lobbyist walked out of a mound / was removed; `agent.pos` is where |
| `moundOpen` / `moundHit` / `moundDown` | `mound, quiet?, hp?, was?` | `mound` has `x, z, lobby, hp, root`. The game calls an open mound a lobby's "nest" in its messages |
| `milestone` | `giant, at, msg` | a pile passed 10 / 25 / 50 / 75 / 90 % |
| `giant` | `i, w, giant, status, was` | a pile here changed state: `status` is `dug` (out: he floats away) or `lost` (in, lost, or a deadline pile's clock ran out) |
| `clock` | `i, w, giant, secs` | a deadline pile's clock (vote piles) passed 24 h, 1 h or 10 min to go |
| `toast` | `msg, secs, pri` | the big centre-screen line changed |
| `cells` | `giant, w, field, pairs` | the server sent dirt other people dug: `pairs` is `[cell, cm, cell, cm, ...]`; cell `k` is at `field.x0 + (k % field.n) * field.cell`, `field.z0 + floor(k / field.n) * field.cell` |
| `dirtBomb` | `id, i, w, lobby, start, hit, end, late` | a lobby is airdropping dirt onto pile `i` (times are this browser's `Date.now()`; `late`: we joined after the warning). Nobody digs from `start` to `end` (see `game.storming()`) |
| `regrow` | `giant, w, field` | a dirt bomb landed: the pile is swelling back up to the server's new copy |
| `online` | `count, room, back` | connected to the shared dig (`back`: this is a reconnect) |
| `newBuild` | — | a newer build is being served than this tab is running (update.js has put up its reload banner) |
| `protoOld` | `code` | the server closed us with 4426: this page speaks an older protocol (update.js puts its banner up; net.js stops reconnecting) |
| `piles` | `list, site` | the piles here were (re)built: `game.fields`, `game.giants` and `game.piles.list` are new objects. Re-read anything you hold by index |
| `pilesGone` | `list` | the piles here are about to be replaced (the old list) |
| `me` | `me, first` | `hi.me` arrived: `{ inv, pc, eq, local, founder, st2, shifts, away, voice }` (also in `game.me`) |
| `sites` | the `m` message | every 5 s online: `sites` rows `[id, st, online, nextDueMs, openedAt, done, total]`, `piles` (pl rows at open sites), `openMax`, `convoy`, `cal`, `season` (also in `game.piles.reg.sites` / `.siteRows`) |
| `msg` | the message | every JSON message from the room except `p` (positions), after the core has handled it. Message kinds the core does not know (`e`, `stamp`, `ring`, `crew`, `vs`, `vn`, `vx`, ...) arrive only here; see "Room messages for add-ons" below |
| `join` / `leave` | `sid, name` | someone entered / left your room |
| `remoteDig` | `x, y, z, tier, tool, near` | another player's bite landed (`near`: they are drawn with a full body) |
| `remoteTool` | `remote, sid, name, tier, tool` | another player in your room earned a tool |
| `remoteDown` | `remote, sid, name` | another player was knocked out by lobbyists |
| `remoteCheer` | `remote, sid` | another player cheered |
| `remoteWhack` | `agent, sid, name, mine, near, x, y, z` | another player swatted a lobbyist of the shared swarm (`mine`: one that was after you; `near`: within 45 m of you) |
| `remoteFx` | `remote, sid, effect` | another player came under (or out of: `effect` is `''`) a lobby effect |
| `called` | `chamber, party, state, office` | you logged a phone call to a member of Congress (emitted by the reps add-on; the core sends `office`, the member's Bioguide id, one call per message, so the room counts each office once a day) |
| `spot` | `id, on, site?` | you walked into (`on` true) or out of a commons spot at the hub: `id` `bus`, `booth`, `photo` or `map` (`site`: the site state under you on the floor map) (emitted by `src/sites/hub-extras.js`) |
| `honk` | `x, y, z, kind` | a vehicle in the street honked or rang at you (emitted by the traffic scenery) |
| `pigeons` | `x, y, z` | the pigeon flock took off (emitted by the people scenery) |
| `ding` | `x, y, z, kind?` | a bell: a bicycle in the traffic scenery, or a flagpole struck (emitted by the juice add-on) |
| `giantSay` | `i, w, giant, text, secs` | a buried giant said something (emitted by the giants add-on) |

There is no end screen any more and no `over` event: `game.over` stays `null`. The piles are many and they never all settle at once.

## Room messages for add-ons (through `msg`)

| `t` | fields | when |
| --- | --- | --- |
| `w` | as the core reads it, plus `ev` and `res` | ~1 Hz. At the hub only: `ev` = the vote events on show (scheduled, open, resolved), each `{ w, id, st, state, title, prop, slot, chamber, dir, mode, preset, opensAt, deadline, openedAt, resolvedAt, result, song, note, src: [{url, label}], co: [s, m, f], progress, ring }` (`ring`: ms time a ring boost ends, 0 for none); `res` = results to announce, `[[w, st, resolvedAt]]`. Elsewhere both are `[]` |
| `stamp` | `kind, key` or `k`, `n?`, `w?` | a stamp went into your passport: `kind` `shift` (`key` `shift:<date>`, `n` days worked), `visit` (`key` `visit:<site>`, `n` sites visited) or `vote` (`w` the event, `k` `vote:<w>`) |
| `ring` | `w` | somebody at this site logged a call about pile `w`: its ring boost is on (never says who called) |
| `e` | `sid, eq` | a player in your room changed what they wear or drive (`eq` as in `j`) |
| `crew` | `op, ok?, err?, rows?, me?` / `sid, local` | the answer to your own Locals op (`err`: `emblem`, `nope`, `later`, `slow`; `me`: `{ n, emblem, members, dug, join }` or `{ n: 0 }`); or, cast to the room, player `sid` is now in Local `local` |
| `r` | `rv, sites, piles` | the registry changed; the core rebuilds the piles here if they differ (then `piles`) |
| `vs` / `vn` / `vx` | | voice (ships switched off); `w` also carries `voice: 0|1`, the switch as it is now |
| `m` | `sites, piles, openMax, convoy, cal, season, states, news` | the map, when it changes: `states` = `[[ST, m3]]` per-state totals (the state board), `news` = `[[at, kind, ref]]` public news (drafts never; at most 30) |

## State you may read

`game.player` (`pos`, `yaw`, `camYaw`, `vel`, `tier`, `toolIndex`, `toolCfg`, `digging`, `fighting`, `moving`, `inVehicle`, `hp`, `fx`, `deductible`, `dead`, `safe`, `dug`, `name`, `avatar`),
`game.fields[i]` (`progress`, `giant`, `heightAt(x, z)`, `floorAt(x, z)`, `inside(x, z)`; its shape `L`, `size`, `x0`, `z0`, `n`, `cell`, `peak`, `radius`; `follow`: true while it follows the server's copy, false for a pile dug for show only (the director sets it on staged piles, so their digs are not pulled back); `ahead()`: how many m³ the drawn pile is ahead of the server's, 0 under `?solo`),
`game.giants[i]` (`root` (its `userData.baseY` / `userData.facing`), `head`, `cfg`, `sign`, `was`, `x`, `z`, `L`, `kind`: `model` / `stand-in` (a bust with no head yet) / `prop` / `blocks` (a prop with no model yet) / null until loaded, `lod`: `{ near, far, level }` when it has a far look),
`game.lobby` (`mounds`, `agents` (an agent with `owner` set is a mirror of one sent after that player), `moundsLeft`, `company`: people beside you), `game.net` (`online`, `everOnline`, `full`, `count`, `remotes`: Map of `{ sid, name, char, tier, flags, pos, yaw, avatar }`),
`game.surface(x, z)`, `game.status(i)` (`buried` / `dug` / `lost` / `closed`: not in play here), `game.supercharged(i)`, `game.clock(i)` (`''` for a pile with no clock), `game.deadlines[i]` (ms; `Infinity` for none; for a senator pile, when its current layer is due), `game.st[i]` (state code, `shared/proto.js` ST), `game.time` (seconds of game time), `game.started`, `game.over` (always `null`), `game.solo`,
`game.site` (this page's site record, `shared/piles.js` SITES), `game.piles` (`list`, `byW(w)`, `byId(id)`, `indexOf(w)`, `fieldOf(w)`, `at(x, z)`; `reg`: every def the server sent (`reg.def(w)`, `reg.byId(id)`, `reg.rec(w)` for money and lobbies), `reg.row(w)` (the World's `pl` row as `{ w, st, mul0, q, au, dg, k, dueMs, prog, layerProg, deadlineMs }`), `reg.sites`, `reg.siteState(id)`), `game.me` (see `me`), remotes also carry `local` and `eq`,
`game.tot` (cubic metres everyone has dug, ever), `game.dg[i]` (people digging each pile right now), `game.calls` (calls to Congress logged by all players),
`game.bomb` (the dirt bomb in progress or null), `game.bombs` (how many have been dropped), `game.storming()` (true while one is on: nobody digs),
`game.lastVisit` (`{ seen, pct }` from the previous session on this device, or null), `game.watching` (true on a `?watch` page: no seat, `online` never fires, `game.started` stays false), `game.hub` (at the hub only: `{ spots, photo, siteAt(x, z), here, refresh(), update(dt) }`, the commons), `game.audio.ctx` (the sound add-on's AudioContext, null until the first tap), `game.sceneryMods.<name>` (what each scenery module returned, e.g. `traffic.vehicles`, `sky.flyers`), `game.plugins.<name>`.

## Things you may call

- `game.hud.toast(msg, secs, pri)`: the big line. pri 0 status effects, 1 lobby news, 2 milestones, 3 new tool, 4 a man out. A lower pri never overwrites a higher one still showing.
- `game.hud.pop(text, x, y, z, cls)`: a small word that floats up from a world position. cls: `''`, `'dim'` (quiet, for other people's things), `'loud'`.
- `game.hud.say(text, x, y, z, secs, cls)`: a speech bubble pinned to a world position (follows the camera). cls `'lobby'` for the dark variant. Returns the element.
- `game.hud.feed(text)`: a line in the small crowd-news list (top right, 4 lines, 6 s each).
- `game.hud.stamp(text)`: the red rubber stamp. `game.hud.later(el, secs)`: remove an element after game-time seconds (use this, not setTimeout, so recordings stay in step).
- `game.puff(x, y, z, n, spread, color)`: n flying clods; `color` optional (a hex number or an array of them) for water, paper, confetti. They live until they land.
- `game.shake = Math.max(game.shake, metres)`: camera shake, dies away by itself. Keep it small (0.05 to 0.4; over 1 only for the biggest moments).
- `avatar.cheer(secs)`: arms up (`game.player.avatar`, or a remote's `r.avatar`). People in vehicles keep driving.
- `game.giants[i].turn` / `.nod`: extra head yaw / pitch in radians added to the giant's idle sway each frame (set them every frame you want them; reset to 0 when done).
- `game.plugins.audio?.play(name, { x, y, z, vol, pan })` (names: the keys of MIX at the top of src/plugins/audio.js; unknown names are ignored); `game.plugins.giants?.say(i, text)`.
- `game.plugins.giants.song`: `{ playing, title, w, url }`, an event pile's own song (its def's `song`) playing because you are near it. The soundtrack should step aside while `playing`.
- `game.plugins.giants.voices` / `.duets`: who is here and how many lines each has loaded (`/content/people/<person>.json`), and how many duets this site has (only where every voice in one has a pile here).
- `game.plugins.dirtbomb.test(i, lobby)`: a bomb in this browser only; `.pile`: `{ w, i, x, z }` of the bomb on now.
- Finds (juice) are kept on the device per site: `dig-them-out-finds` (the Capitol, a plain list as before) and `dig-them-out-finds:<site>` (every other site's key from the start, even while it still digs up the Capitol's list). Saved finds this build does not know are kept. Add-ons treat `closed` as "not open yet", never as lost.
- `src/shots.js`: camera moves for any site from its piles (`siteMoves`, `orbitKeys`, `near`, `pilesOf`); pure, so `tools/livefilm.mjs` uses it too.
- Sound has two switches, both remembered on the device (the SOUND tab opens them; key M is all off / back again). `game.plugins.audio.muted`: the sound effects are off (everything the synthesiser makes: effects, the ambient bed, engines); `play` then does nothing. `game.plugins.audio.music`: the song, `{ on, playing, time, level, el, title, by }`. `on` is the player's switch; `playing` is whether it is sounding right now (it is not before Start, for `MUSIC_START` seconds after it, in the `MUSIC_GAP` between two plays, or in a hidden tab); `time` is seconds into the song, `level` its gain now (`MUSIC_LEVEL` once faded in), `el` the one `<audio>` element or null. Both `muted` and `music.on` may be set. Under `?capture` there is no sound at all: `muted` is true, `music.on` false, and nothing is created.
- `game.hud.says`: the live list of speech bubbles (`{ el, x, y, z, t }`); move a bubble by changing its x, y, z.
- `game.net.put(key, value)`: send a field to the room with the next message (`co`, `crew`, `eq`, `st2`, `vo`, `vb`, `vu`, `rp`; the latest value of a key wins; a message stays under 1,500 characters and the rest waits). `game.net.flagBits`: set bits 8 (talking) and 9 (on a call) of your flags (`shared/proto.js` FLAG).
- `game.relocate(siteId, why)`: save and reload this page at another site (travel, C5).
- `game.plugins.atlas`: `open()`, `close()`, `depart(siteId) → bool`, `getOff()`, `ride` (null or `{ from, to, secs, t, phase }`), `rows()`. Key B is the bus; the arrival toast rides in sessionStorage `dig-them-out-ride`.
- `game.hud.board`: `open(w)`, `close()`, `list()` (key N); `game.plugins.receipts.open(w)` (key R). The placards in `#giants`, `#here` and `#strip` belong to `src/hud.js`.
- `game.plugins.passport.open()`; `game.plugins.away.boost` (the away boost on now, or null). Stamp kinds `shift`, `visit`, `vote` arrive as `stamp` messages.
- `game.plugins.crew`: `open()`, `close()`, `local()`, `emblemOf(n)`, `flag(emblem, w, h)`, `colours` (key L). Avatars: `avatar.setLine3({ text, color, icon: { img, sx, sy, sw, sh } })` (game-made text only, 24 characters at most).
- `game.plugins.voice`: `state`, `ok`, `talking`, `join()`, `leave()`, `talk(on)`, `mute(sid)`, `block(sid)`, `unblock(sid)`, `report(sid)`, `hearAll(on)`, `debug` (hold V to talk). Nothing is created while the server says voice is off.
- `game.plugins.qr`: `encode(text)`, `svg(text)`.
- `game.cam = { pos, look, fov? }` (free camera; null to give it back), `game.view = [fx, fy]` then `game.resize()` (slide the picture), `game.solids` (push `{ x0, x1, z0, z1 }`), `game.share(buttonEl)`.

Your own DOM goes inside `#hud` (children are `position: fixed; pointer-events: none` unless you set otherwise) or `document.body`; your own CSS in `src/plugins/<name>.css`, imported from your JS.
Use the look in `src/style.css`: `var(--px)` pixel font, `var(--big)` display font, `var(--yellow)`, `var(--ink)`, `var(--card)`, `var(--red)`, hard 3px borders and offset shadows, no rounded corners, no gradients except hazard stripes.
`?capture` in the URL means a recording is being stepped frame by frame: never use wall-clock timers for anything visible.

## DOM containers

Empty, for the packages that fill them (all in `index.html`, so nobody else edits it): inside `#hud`: `#here` (the
here-card), `#strip`, `#crew`, `#voice`; at the top level, each `hidden` until used: `#board`, `#receipts`, `#atlas`,
`#travel`, `#cards` (shift, passport and away cards). `#giants` holds one placard per pile here
(`#man-<id>`, `#face-<id>`, `#pct-<id>`, `#tag-<id>`, by `giant.cfg.id`); `src/hud.js` rebuilds it on every `piles` event.

Keys taken: B bus (atlas), N pile board, R receipts, C calls, L Locals, V talk, M sound. A key handler that opens a
panel must do nothing while `.modal-open` is on the page.
