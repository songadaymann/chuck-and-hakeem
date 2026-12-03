"""Bagger 293 (tier 11): the biggest bucket-wheel excavator. Front is -Y, ground z=0, slew axis at x=0,y=0.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python tools/models/bagger_293.py [-- --preview PATH]

Parts: Tracks (root) > Paint_Upper (slews) > Paint_WheelBoom > BucketWheel, Seat ; Paint_Upper > Paint_CounterBoom,
Paint_Bridge (the long discharge bridge) > LoadingUnit, Stay_Tip and Stay_Mid (the luffing stays, two ropes each), Slot_*.
Paint_* parts take the paint jobs (CFG.paints); Slot_* are empty markers for attachments, unrotated, so their axes are
the machine's: Slot_Plate on the back of the counterweight, Slot_Ornament on the boom over the wheel, Slot_Pet on the
front of the deck, Slot_Rider1..4 on the machinery-house roofs (the real one is run by a crew of five: m-crew riders).
Stays are single bars re-aimed and stretched every frame (node scale along their own Z), as in dragline.py.
Clips: 'idle' (only the wheel turns, slowly), 'dig' (wheel turns while the upper slews right and left and the boom
luffs into the face; registered last, starts and ends on the rest pose). The game should loop 'dig' (loopClip)."""
import sys, os
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from lowpoly import *
import lowpoly as LP
import bpy

ROOT = os.path.dirname(os.path.dirname(HERE))
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PREVIEW = argv[argv.index('--preview') + 1] if '--preview' in argv else os.path.join(ROOT, 'previews/bagger_293.png')
reset()
pal = Palette('bagger_293')

GREY = (0.74, 0.75, 0.72)
GREY_D = (0.52, 0.53, 0.51)
WHITE = (0.88, 0.88, 0.84)
RED = (0.72, 0.14, 0.10)
YEL = (0.93, 0.68, 0.08)
DARK = (0.11, 0.12, 0.14)
STEEL = (0.30, 0.31, 0.34)
RUST = (0.45, 0.24, 0.12)
GLASS = (0.10, 0.16, 0.24)

pal.color('grey', GREY, grime=0.35)
pal.color('grey_d', GREY_D, grime=0.3)
pal.color('red', RED, grime=0.2)
pal.color('yellow', YEL, grime=0.3)
pal.color('steel', STEEL, noise=0.1, grime=0.4)
pal.color('dark', DARK, noise=0.1)
pal.color('rope', (0.12, 0.12, 0.14), noise=0.05)
pal.color('rust', RUST, noise=0.15, grime=0.4)
pal.color('concrete', (0.55, 0.54, 0.50), noise=0.1, grime=0.45)
pal.color('roof', (0.42, 0.44, 0.46), noise=0.08)
pal.color('seat', (0.55, 0.12, 0.08), noise=0.06)
pal.color('rubber', (0.07, 0.07, 0.08), noise=0.15)
pal.stripes('tread', (0.10, 0.10, 0.11), (0.27, 0.25, 0.23), width=2, diagonal=False)
pal.stripes('hazard', (0.95, 0.75, 0.05), (0.08, 0.08, 0.08), width=4)
pal.stripes('stairs', (0.50, 0.52, 0.55), (0.14, 0.14, 0.16), width=2, diagonal=False)
pal.stripes('ringteeth', (0.20, 0.21, 0.23), (0.40, 0.41, 0.44), width=2, diagonal=True)


def _truss(col):
    def fn(x, y):
        if y <= 1 or y >= 14 or x == 0 or x == 15:
            return col
        if abs(x - y) <= 1 or abs(x - (15 - y)) <= 1:
            return col
        return DARK
    return fn


pal.pattern('truss', _truss(GREY))
pal.pattern('truss_w', _truss(WHITE))


def _belt(x, y):
    if x <= 2 or x >= 13:
        return GREY
    if y % 4 == 0:
        return (0.22, 0.22, 0.24)
    return (0.08, 0.08, 0.09)


pal.pattern('belt', _belt)


def _beltflat(x, y):
    return (0.24, 0.24, 0.26) if (x + y) % 5 == 0 else (0.09, 0.09, 0.10)


pal.pattern('beltflat', _beltflat)


def _bogies(x, y):
    if y >= 13 or y <= 1:
        return (0.10, 0.10, 0.11)
    cx = (x % 5) - 2
    if cx * cx + (y - 5) * (y - 5) <= 5:
        return (0.42, 0.42, 0.45)
    if 9 <= y <= 11:
        return RED
    return (0.17, 0.17, 0.19)


pal.pattern('bogies', _bogies)


def _house(x, y):     # pale grey cladding, a red band, ribbon windows, louvres
    if y >= 15:
        return (0.3, 0.3, 0.32)
    if 12 <= y <= 13:
        return RED
    if 8 <= y <= 10 and x % 4 in (1, 2):
        return GLASS
    if 2 <= y <= 5 and x % 2 == 0 and x >= 8:
        return (0.35, 0.35, 0.37)
    if y <= 6 and 2 <= x <= 5:
        return (0.45, 0.46, 0.48)
    k = 0.82 + 0.18 * min(1, y / 6)
    return (GREY[0] * k, GREY[1] * k, GREY[2] * k)


pal.pattern('house', _house)


def _rail(x, y):
    if y >= 14 or y in (7, 8) or x % 5 == 0:
        return YEL
    if y <= 1:
        return STEEL
    return DARK


pal.pattern('rail', _rail)


def _deck(x, y):
    if y >= 12:
        return (0.9, 0.9, 0.85) if x % 4 < 2 else RED
    if y <= 2:
        return (0.2, 0.2, 0.22)
    return GREY if (x % 8) else GREY_D


pal.pattern('deck', _deck)


def _spokes(x, y):
    dx, dy = x - 7.5, y - 7.5
    r = math.hypot(dx, dy)
    if r < 2.2:
        return STEEL
    if r > 6.2:
        return YEL
    ax, ay = abs(dx), abs(dy)
    if ax < 1 or ay < 1 or abs(ax - ay) < 0.8:
        return YEL
    return DARK


pal.pattern('spokes', _spokes)


def _bucket(x, y):
    if y >= 13:
        return (0.75, 0.76, 0.78) if x % 4 < 2 else (0.2, 0.2, 0.22)
    if (x * 7 + y * 3) % 11 == 0:
        return RUST
    return (0.36, 0.33, 0.30)


pal.pattern('bucket', _bucket)


def _grate(x, y):
    return (0.3, 0.31, 0.33) if (x % 4 == 0 or y % 4 == 0) else (0.16, 0.16, 0.18)


pal.pattern('grate', _grate)


def _cw(x, y):        # counterweight: concrete with big painted 293 stripes
    if y <= 2:
        return (0.40, 0.39, 0.36)
    if 6 <= y <= 9:
        return RED if (x // 2) % 2 else WHITE
    return (0.58, 0.57, 0.53) if (x * 3 + y * 5) % 7 else (0.50, 0.49, 0.46)


pal.pattern('cw', _cw)


# ---------------------------------------------------------------- helpers
def truss(part, a, b, w0, h0, w1=None, h1=None, n=1, side='truss', top=None, bot=None):
    """Segmented box beam from a to b. w is horizontal width, h is the 'up' depth. One swatch per segment face."""
    a, b = Vector(a), Vector(b)
    w1 = w0 if w1 is None else w1
    h1 = h0 if h1 is None else h1
    d = (b - a).normalized()
    s = d.cross(Vector((0, 0, 1)))
    if s.length < 1e-4:
        s = Vector((1, 0, 0))
    s.normalize()
    u = s.cross(d).normalized()
    verts = []
    for i in range(n + 1):
        t = i / n
        c = a.lerp(b, t)
        w = (w0 + (w1 - w0) * t) / 2
        h = (h0 + (h1 - h0) * t) / 2
        verts += [c - s * w - u * h, c + s * w - u * h, c + s * w + u * h, c - s * w + u * h]
    faces = [(0, 1, 2, 3), tuple(n * 4 + k for k in range(4))]
    for i in range(n):
        for k in range(4):
            faces.append((i * 4 + k, i * 4 + (k + 1) % 4, (i + 1) * 4 + (k + 1) % 4, (i + 1) * 4 + k))

    def col(f):
        dd = f.normal.dot(u)
        if top and dd > 0.7:
            return top
        if bot and dd < -0.7:
            return bot
        return side
    return poly(part, pal, col, [tuple(v) for v in verts], faces)


def bar(part, a, b, t=0.3, color='rope'):
    return truss(part, a, b, t, t, side=color)


def zcol(top, side):
    return lambda f: top if f.normal.z > 0.7 else side


ROPES = []


def rope(name, base_part, a, tip_part, b, color='rope', t=0.45, pair=0.0):
    """A rope from a point on base_part to a point on tip_part (world coords, rest pose). Made as a unit bar up +Z
    from its pivot; every frame of every clip it is turned to point at the far end and scaled along Z to reach it.
    pair > 0 makes it two parallel ropes that far either side along X (only for ropes that stay in their part's
    YZ plane, so the turn is always about X and the pair never rolls)."""
    a = Vector(a)
    p = Part(name, a, base_part)
    for x in ((-pair, pair) if pair else (0.0,)):
        box(p, pal, color, (t, t, 1.0), a + Vector((x, 0, 0.5)))
    ROPES.append((p, base_part, a, tip_part, Vector(b)))
    return p


def _rope_pose(parts, frames_out):
    """Bake the ropes after the kit has baked everything else (wraps lowpoly._bake_anims)."""
    sc = bpy.context.scene
    Z = Vector((0, 0, 1))
    # anchors in their parts' own frames: at rest every part sits unrotated at its pivot
    local = [(a - pa.pivot, b - pb.pivot) for _, pa, a, pb, b in ROPES]

    def aim(pa, pb, al, bl):
        A, B = pa.obj.matrix_world @ al, pb.obj.matrix_world @ bl
        d = B - A
        q = pa.obj.matrix_world.to_quaternion().inverted() @ Z.rotation_difference(d.normalized())
        return q, (1.0, 1.0, d.length)
    span = {}
    for clip in LP.ANIMS:
        n = frames_out[clip]['frames']
        LP._solo(parts, clip)
        rec, prev = {}, {}
        for f in range(n + 1):
            sc.frame_set(f)
            bpy.context.view_layer.update()
            for (p, pa, a, pb, b), (al, bl) in zip(ROPES, local):
                q, s = aim(pa, pb, al, bl)
                if p.name in prev and prev[p.name].dot(q) < 0:   # keep quaternion signs continuous
                    q.negate()
                prev[p.name] = q
                rec.setdefault(p.name, []).append((f, {'rotation_quaternion': q, 'scale': s}))
                lo, hi = span.get(p.name, (s[2], s[2]))
                span[p.name] = (min(lo, s[2]), max(hi, s[2]))
        for (p, *_r) in ROPES:
            p.obj.rotation_mode = 'QUATERNION'
            LP._key_action(p.obj, clip, rec[p.name], linear=True)
    # every clip ends on the rest pose (see _hold_all), so the parts are at rest here; set the ropes' own rest
    for (p, pa, a, pb, b), (al, bl) in zip(ROPES, local):
        d = b - a
        p.obj.rotation_quaternion = Z.rotation_difference(d.normalized())
        p.obj.scale = (1.0, 1.0, d.length)
    LP._solo(parts, None)
    bpy.context.view_layer.update()
    print('ROPE_LENGTH', {k: (round(a, 1), round(b, 1)) for k, (a, b) in span.items()})


def _hold_all():
    """Blender keeps whatever a clip last wrote into a property, so a part one clip moves would sit wherever that
    clip left it while another clip is sampled. Give every clip a rest key for every part any clip moves."""
    moved = {name for _s, keys, _l in LP.ANIMS.values() for name in keys}
    for clip, (_s, keys, _l) in LP.ANIMS.items():
        for name in moved - set(keys):
            keys[name] = [(0.0, {'rot': (0, 0, 0), 'loc': (0, 0, 0)})]


_kit_bake = LP._bake_anims


def _bake_with_ropes(parts):
    if ROPES:
        _hold_all()
    out = _kit_bake(parts)
    if ROPES and LP.ANIMS:
        _rope_pose(parts, out)
    return out


LP._bake_anims = _bake_with_ropes

# ---------------------------------------------------------------- Tracks (root)
tracks = Part('Tracks', (0, 0, 0))


def crawler(x, yc, L=15.0, W=2.8, H=3.6):
    h = L / 2
    pts = [(-h + 1.6, 0), (h - 1.6, 0), (h, 1.2), (h, 2.6), (h - 1.0, H), (-h + 1.0, H), (-h, 2.6), (-h, 1.2)]
    profile(tracks, pal, 'tread', pts, W, loc=(x, yc, 0), side_color='rubber')
    box(tracks, pal, 'bogies', (W + 0.3, L - 3.0, 2.6), (x, yc, 1.8))


for x in (-12.6, -9.2, 9.2, 12.6):
    crawler(x, -4.0)
for x in (-1.8, 1.8):
    crawler(x, 17.0)
box(tracks, pal, 'steel', (6.8, 5.0, 1.1), (-10.9, -4.0, 4.15))
box(tracks, pal, 'steel', (6.8, 5.0, 1.1), (10.9, -4.0, 4.15))
box(tracks, pal, 'steel', (7.0, 5.0, 1.1), (0, 17.0, 4.15))
box(tracks, pal, zcol('roof', 'grey_d'), (21.0, 17.0, 2.2), (0, 0.5, 5.8))
box(tracks, pal, zcol('roof', 'grey_d'), (8.0, 9.0, 2.2), (0, 13.5, 5.8))
cyl(tracks, pal, 'ringteeth', 7.2, 1.4, (0, 0, 7.6), segs=10, cap_color='steel')
truss(tracks, (8.6, 18.5, 0.3), (8.6, 9.0, 6.8), 1.8, 0.6, n=1, side='yellow', top='stairs', bot='steel')

# ---------------------------------------------------------------- Upper
upper = Part('Paint_Upper', (0, 0, 8.3), tracks)
box(upper, pal, zcol('roof', 'deck'), (17.0, 24.0, 2.4), (0, 1.0, 9.5))                  # deck, top z 10.7
HZ = 10.7 + 6.4
box(upper, pal, zcol('roof', 'house'), (5.0, 15.0, 6.4), (6.2, 3.0, 10.7 + 3.2))             # machinery houses
box(upper, pal, zcol('roof', 'house'), (5.0, 10.0, 6.4), (-6.2, 0.0, 10.7 + 3.2))
box(upper, pal, zcol('roof', 'house'), (4.2, 6.0, 3.6), (6.2, 7.0, HZ + 1.8))                # switch room on top
box(upper, pal, 'steel', (1.4, 1.4, 2.6), (6.2, 10.8, HZ + 1.3))                          # exhaust stack
for sx in (-1, 1):                                                                         # roof rails
    box(upper, pal, 'rail', (0.12, 9.0, 1.0), (sx * 8.45, 1.0, HZ + 0.5))
    box(upper, pal, 'rail', (0.15, 24.0, 1.2), (sx * 8.42, 1.0, 11.3))
# main tower: two tall lattice legs and a cross girder, sheave house on top
TOP = 41.0
truss(upper, (0, -5.5, 10.7), (0, -0.6, TOP), 5.0, 3.2, 3.0, 2.2, n=6, side='truss_w')
truss(upper, (0, 9.5, 10.7), (0, 2.4, TOP), 5.0, 3.2, 3.0, 2.2, n=6, side='truss_w')
truss(upper, (0, -3.2, 25.0), (0, 6.0, 25.0), 3.0, 2.0, n=2, side='truss_w')
box(upper, pal, zcol('roof', 'red'), (5.2, 5.8, 2.0), (0, 0.9, TOP + 0.8))
box(upper, pal, 'hazard', (0.6, 0.6, 1.2), (0, 0.9, TOP + 2.4))
for sx in (-1, 1):                                                                         # hinge cheeks
    box(upper, pal, 'steel', (0.8, 4.4, 5.6), (sx * 3.8, -7.4, 13.6))
    box(upper, pal, 'steel', (0.8, 4.4, 5.6), (sx * 3.5, 10.4, 13.6))
cyl(upper, pal, 'steel', 1.8, 1.2, (-5.6, 7.5, 11.3), segs=8, cap_color='dark')            # bridge turret
Part('Slot_Pet', (0, -10.4, 10.7), upper)
for i, (x, y) in enumerate(((6.2, -3.5), (6.2, 1.0), (-6.2, -3.0), (-6.2, 2.5))):
    Part('Slot_Rider%d' % (i + 1), (x, y, HZ), upper)

# ---------------------------------------------------------------- WheelBoom
HINGE = Vector((0, -7.2, 14.0))
TIP = Vector((0, -33.5, 10.4))
HUB = Vector((0, -43.0, 8.7))
wboom = Part('Paint_WheelBoom', HINGE, upper)
truss(wboom, HINGE, TIP, 6.4, 4.4, 5.2, 3.2, n=6, side='truss', top='belt')
cyl(wboom, pal, 'dark', 0.9, 8.4, HINGE, axis='X', segs=6)
for sx in (-1, 1):
    truss(wboom, (sx * 2.25, -32.4, 10.5), (sx * 2.25, -44.2, 8.5), 0.8, 2.6, 0.8, 1.8, n=2, side='grey', top='steel')
box(wboom, pal, 'steel', (1.3, 3.0, 3.0), (-3.25, -43.0, 8.7))                            # wheel gearbox
box(wboom, pal, 'rust', (3.2, 2.0, 1.8), (0, -32.6, 13.1), taper=(0.7, 0.6))              # transfer chute
Part('Slot_Ornament', (0, -30.0, 12.0), wboom)
# operator cabin hanging on the +X side of the boom, near the wheel
SEAT = Vector((4.6, -28.0, 9.0))
Part('Seat', SEAT, wboom)
cx, cy, cz = SEAT
box(wboom, pal, zcol('grate', 'grey'), (2.6, 2.8, 0.18), (cx, cy - 0.2, cz - 0.09))
for dy in (-1.3, 0.9):
    box(wboom, pal, 'steel', (3.6, 0.3, 0.4), (cx - 0.6, cy + dy, cz - 0.35))
for dx in (-1.15, 1.15):
    for dy in (-1.5, 1.1):
        box(wboom, pal, 'grey', (0.16, 0.16, 2.3), (cx + dx, cy + dy, cz + 1.15))
box(wboom, pal, zcol('roof', 'red'), (3.2, 3.0, 0.25), (cx - 0.2, cy - 0.2, cz + 2.42))
box(wboom, pal, 'steel', (0.5, 0.45, 0.33), (cx, cy + 0.05, cz + 0.165))
box(wboom, pal, 'seat', (0.6, 0.55, 0.12), (cx, cy + 0.02, cz + 0.39))
box(wboom, pal, 'seat', (0.6, 0.12, 0.75), (cx, cy + 0.37, cz + 0.825))
box(wboom, pal, 'dark', (0.9, 0.3, 0.8), (cx, cy - 1.0, cz + 0.4))
box(wboom, pal, 'rail', (0.08, 2.6, 0.5), (cx + 1.2, cy - 0.2, cz + 0.25))

# ---------------------------------------------------------------- BucketWheel
wheel = Part('BucketWheel', HUB, wboom)
cyl(wheel, pal, 'yellow', 6.8, 1.6, HUB, axis='X', segs=18, cap_color='spokes')
cyl(wheel, pal, 'dark', 0.7, 5.2, HUB, axis='X', segs=6)
NB = 18
for k in range(NB):
    th = 2 * math.pi * k / NB
    rv = Vector((0, -math.sin(th), math.cos(th)))
    tv = Vector((0, math.cos(th), math.sin(th)))

    def bcol(f, rv=rv, tv=tv):
        if f.normal.dot(tv) > 0.6:
            return 'dark'
        if f.normal.dot(rv) > 0.6:
            return 'steel'
        return 'bucket'
    box(wheel, pal, bcol, (3.0, 2.2, 1.9), HUB + rv * 7.6, rot=(math.degrees(th), 0, 0),
        taper=(0.85, 0.8), shear=(0, 0.55))

# ---------------------------------------------------------------- CounterBoom
CH = Vector((0, 10.4, 14.2))
cboom = Part('Paint_CounterBoom', CH, upper)
truss(cboom, CH, (0, 31.0, 15.6), 5.6, 3.6, 5.6, 3.6, n=5, side='truss', top='grate')
cyl(cboom, pal, 'dark', 0.9, 7.6, CH, axis='X', segs=6)
box(cboom, pal, zcol('roof', 'cw'), (9.4, 8.6, 6.6), (0, 35.0, 14.6))
box(cboom, pal, 'hazard', (9.6, 8.8, 1.0), (0, 35.0, 10.8))
box(cboom, pal, zcol('roof', 'house'), (3.6, 5.0, 3.0), (0, 24.0, 18.6))                   # winch house
truss(cboom, (0, 13.5, 16.0), (0, 19.0, 31.0), 3.8, 2.2, 2.6, 1.6, n=4, side='truss_w')    # rear mast
box(cboom, pal, 'steel', (3.4, 2.2, 1.2), (0, 19.1, 31.4))
for sx in (-1, 1):
    bar(cboom, (sx * 1.4, 1.5, TOP), (sx * 1.2, 19.1, 31.4), 0.4)
    bar(cboom, (sx * 1.2, 19.1, 31.4), (sx * 3.4, 34.0, 17.9), 0.4)
Part('Slot_Plate', (0, 39.3, 14.6), cboom)

# ---------------------------------------------------------------- Bridge (discharge)
DP = Vector((-5.6, 7.5, 11.9))
DE = Vector((-17.0, 40.0, 17.0))
bridge = Part('Paint_Bridge', DP, upper)
truss(bridge, DP + Vector((0, 0, 0.9)), DE, 2.6, 1.9, 2.0, 1.5, n=9, side='truss', top='beltflat')
box(bridge, pal, 'steel', (3.0, 3.0, 0.6), DP + Vector((0, 0, 0.3)))
dd = (DE - DP).normalized()
box(bridge, pal, 'rust', (2.4, 2.4, 3.2), DE + dd * 0.6 + Vector((0, 0, -1.1)), taper=(0.6, 0.6))
for t in (0.4, 0.75):
    p = (DP + Vector((0, 0, 0.9))).lerp(DE, t) + Vector((0, 0, 0.8))
    bar(bridge, (-1.6, 4.0, 26.0), p, 0.35)
# loading unit under the far end: its own pair of crawlers and a portal carrying the bridge (it follows the bridge)
LU = Vector((DE.x, DE.y + 1.0, 0))
lunit = Part('LoadingUnit', LU, bridge)
for sx in (-1, 1):
    h = 4.5
    profile(lunit, pal, 'tread', [(-h + 1.0, 0), (h - 1.0, 0), (h, 1.0), (h, 1.8), (h - 0.7, 2.4), (-h + 0.7, 2.4),
                                  (-h, 1.8), (-h, 1.0)], 2.0, loc=(LU.x + sx * 3.2, LU.y, 0), side_color='rubber')
box(lunit, pal, zcol('roof', 'grey_d'), (8.4, 5.0, 1.4), (LU.x, LU.y, 3.1))
for sx in (-1, 1):
    truss(lunit, (LU.x + sx * 3.0, LU.y, 3.6), (LU.x + sx * 1.2, LU.y - 1.0, DE.z - 1.4), 1.0, 1.0, n=2, side='truss')
box(lunit, pal, zcol('roof', 'house'), (3.0, 3.0, 2.4), (LU.x + 3.0, LU.y + 2.5, 5.0))

# ---------------------------------------------------------------- Stays (tower top to the wheel boom; two ropes each)
rope('Stay_Tip', upper, (0, -1.4, TOP), wboom, (0, -31.0, 12.2), t=0.32, pair=1.7)
rope('Stay_Mid', upper, (0, -1.4, TOP), wboom, (0, -19.5, 14.2), t=0.32, pair=1.7)

# ---------------------------------------------------------------- Clips
SPIN = -1          # bucket mouths (dark faces) lead up the front face, as on the Bucket-Wheel
SLEW = 12
BITE = 2
LIFT = -7
animate('idle', 6.0, {
    'BucketWheel': [(0.0, {'rot': (0, 0, 0)}), (1.0, {'rot': (SPIN * 120, 0, 0)})],
}, linear=('BucketWheel',))
animate('dig', 9.0, {
    'BucketWheel': [(0.0, {'rot': (0, 0, 0)}), (1.0, {'rot': (SPIN * 720, 0, 0)})],
    'Paint_Upper': [(0.00, {'rot': (0, 0, 0)}), (0.07, {'rot': (0, 0, 0)}), (0.30, {'rot': (0, 0, SLEW)}),
                    (0.37, {'rot': (0, 0, SLEW)}), (0.60, {'rot': (0, 0, -SLEW)}), (0.67, {'rot': (0, 0, -SLEW)}),
                    (0.93, {'rot': (0, 0, 0)}), (1.00, {'rot': (0, 0, 0)})],
    'Paint_WheelBoom': [(0.00, {'rot': (0, 0, 0)}), (0.07, {'rot': (BITE, 0, 0)}), (0.30, {'rot': (BITE, 0, 0)}),
                        (0.37, {'rot': (LIFT, 0, 0)}), (0.60, {'rot': (LIFT, 0, 0)}), (0.67, {'rot': (BITE, 0, 0)}),
                        (0.93, {'rot': (BITE, 0, 0)}), (1.00, {'rot': (0, 0, 0)})],
}, linear=('BucketWheel',))

finish_and_export(pal, None, os.path.join(ROOT, 'public/models/tools/bagger_293.glb'), PREVIEW)
