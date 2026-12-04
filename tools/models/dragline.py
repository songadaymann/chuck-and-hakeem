"""Walking dragline (tier 10, after Big Muskie). Front is -Y, ground z=0, slew axis at x=0,y=0.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python tools/models/dragline.py [-- --preview PATH]

Parts: Tub (root, the round base it sits on) > Paint_House (house, boom, mast and cab; slews) > Shoe_L, Shoe_R
(walking shoes), Bucket, Rope_Hoist, Rope_Drag, Seat, Slot_*.
Paint_* parts take the paint jobs (CFG.paints); Slot_* are empty markers for attachments, unrotated, so their axes
are the machine's (Slot_Plate sits on the back face, facing back; Slot_Ornament on the house roof, front edge;
Slot_Pet on the deck beside the cab).
Ropes are single bars that are re-aimed and stretched (node scale along their own Z) every frame, so they stay
attached however far the bucket travels; a telescoping ram() pair could only cover a 2:1 range.
Clips: 'walk' (the shoes step: lift, reach, plant, push), 'dig' (drag the bucket in, hoist, swing, dump, swing back
and cast). 'dig' is registered last and starts and ends on the rest pose (the kit exports the last pose evaluated)."""
import sys, os
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from lowpoly import *
import lowpoly as LP
import bpy

ROOT = os.path.dirname(os.path.dirname(HERE))
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PREVIEW = argv[argv.index('--preview') + 1] if '--preview' in argv else os.path.join(ROOT, 'previews/dragline.png')
reset()
pal = Palette('dragline')

CREAM = (0.86, 0.83, 0.74)
ORANGE = (0.88, 0.36, 0.08)
ORANGE_D = (0.62, 0.24, 0.06)
DARK = (0.12, 0.12, 0.14)
STEEL = (0.32, 0.33, 0.36)
BLACK = (0.07, 0.07, 0.08)
DIRT = (0.36, 0.27, 0.17)

pal.color('cream', CREAM, grime=0.3)
pal.color('orange', ORANGE, grime=0.3)
pal.color('orange_d', ORANGE_D, grime=0.3)
pal.color('steel', STEEL, noise=0.1, grime=0.4)
pal.color('dark', DARK, noise=0.1)
pal.color('rope', BLACK, noise=0.03)
pal.color('roof', (0.44, 0.45, 0.46), noise=0.08)
pal.color('seat', (0.55, 0.12, 0.08), noise=0.06)
pal.color('bucket', (0.33, 0.30, 0.27), noise=0.14, grime=0.5)
pal.color('cavity', (0.22, 0.17, 0.13), noise=0.18, grime=0.5)
pal.color('tooth', (0.76, 0.75, 0.70), noise=0.08, grime=0.3)
pal.color('shoe', (0.24, 0.23, 0.22), noise=0.12, grime=0.5)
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


pal.pattern('truss', _truss(ORANGE))
pal.pattern('truss_c', _truss(CREAM))


def _house(x, y):     # cream walls, an orange band, a row of dark windows, louvres low down
    if y <= 1:
        return (0.40, 0.33, 0.24)
    if y >= 14:
        return ORANGE_D
    if 11 <= y <= 13:
        return ORANGE
    if 7 <= y <= 9 and x % 4 in (1, 2):
        return (0.08, 0.12, 0.18)
    if 2 <= y <= 4 and x % 2 == 0:
        return (0.30, 0.30, 0.31)
    return CREAM


pal.pattern('house', _house)


def _back(x, y):      # rear wall: big painted DL letters' worth of stripe, and a door
    if y <= 1:
        return (0.40, 0.33, 0.24)
    if 6 <= x <= 9 and 2 <= y <= 8:
        return STEEL if not (x == 9 and y == 5) else (0.8, 0.8, 0.8)
    if 11 <= y <= 13:
        return ORANGE
    return CREAM


pal.pattern('back', _back)


def _deck(x, y):
    if y >= 12:
        return (0.9, 0.9, 0.85) if x % 4 < 2 else (0.75, 0.1, 0.08)
    if y <= 2:
        return (0.2, 0.2, 0.22)
    return ORANGE if (x % 8) else ORANGE_D


pal.pattern('deck', _deck)


def _tub(x, y):       # the base: heavy plate, a weld seam, dirt round the foot
    if y <= 3:
        return DIRT if (x + y) % 3 else (0.28, 0.21, 0.14)
    if y == 9:
        return DARK
    return (0.30, 0.31, 0.33) if (x * 5 + y) % 7 else (0.24, 0.25, 0.27)


pal.pattern('tub', _tub)


def _tubtop(x, y):
    d = math.hypot(x - 7.5, y - 7.5)
    if d > 6.5:
        return (0.24, 0.25, 0.27)
    return (0.36, 0.37, 0.39) if (x + y) % 2 else (0.32, 0.33, 0.35)


pal.pattern('tubtop', _tubtop)


def _grate(x, y):
    return (0.3, 0.31, 0.33) if (x % 4 == 0 or y % 4 == 0) else (0.16, 0.16, 0.18)


pal.pattern('grate', _grate)


def _sheave(x, y):
    d = math.hypot(x - 7.5, y - 7.5)
    if d < 2:
        return ORANGE
    if d > 6.3:
        return DARK
    return STEEL if (int(math.degrees(math.atan2(y - 7.5, x - 7.5))) // 45) % 2 else (0.22, 0.22, 0.24)


pal.pattern('sheave', _sheave)


def _cab(x, y):
    if y >= 13:
        return DARK
    if y <= 2:
        return (0.08, 0.08, 0.08) if (x + y) % 8 < 4 else (0.92, 0.72, 0.08)
    return CREAM


pal.pattern('cab_panel', _cab)


def _bucket_side(x, y):
    if y >= 13:
        return (0.62, 0.62, 0.58) if x % 4 else (0.40, 0.40, 0.40)
    if x % 5 == 0:
        return (0.24, 0.18, 0.15)
    if y <= 3:
        return DIRT
    return (0.42, 0.33, 0.26) if (x * 7 + y * 3) % 5 else (0.50, 0.30, 0.18)


pal.pattern('bucket_side', _bucket_side)


def _shoe_side(x, y):
    if y <= 2:
        return DIRT
    if x % 5 == 0:
        return DARK
    return (0.30, 0.29, 0.28)


pal.pattern('shoe_side', _shoe_side)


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

# ---------------------------------------------------------------- Tub (root)
tub = Part('Tub', (0, 0, 0))
cyl(tub, pal, 'tub', 9.0, 2.2, (0, 0, 1.1), segs=12, cap_color='tubtop')
cyl(tub, pal, 'ringteeth', 7.4, 0.7, (0, 0, 2.55), segs=10, cap_color='steel')

# ---------------------------------------------------------------- House (slews on the tub)
house = Part('Paint_House', (0, 0, 2.9), tub)
box(house, pal, zcol('grate', 'deck'), (19.0, 27.0, 1.2), (0, 2.5, 3.5))            # revolving frame / deck
HZ0, HZ1 = 4.1, 13.1


def house_col(f):
    n = f.normal
    if n.z > 0.9:
        return 'roof'
    if n.y > 0.9:
        return 'back'
    return 'house'


box(house, pal, house_col, (15.0, 19.0, HZ1 - HZ0), (0, 5.5, (HZ0 + HZ1) / 2))       # machinery house
box(house, pal, house_col, (10.0, 9.0, 3.2), (0, 9.0, HZ1 + 1.6))                    # hoist room on top
box(house, pal, lambda f: 'hazard' if f.normal.y > 0.9 else 'steel', (17.0, 3.0, 5.0), (0, 16.4, 6.6))   # counterweight
for x in (-4.0, 3.5):                                                                # exhaust stacks / vents
    box(house, pal, zcol('dark', 'steel'), (1.4, 1.4, 2.2), (x, 2.0, HZ1 + 1.1))
# railings along the deck edges
for sx in (-1, 1):
    box(house, pal, 'steel', (0.12, 26.0, 0.12), (sx * 9.35, 2.5, 5.2))
    for y in (-10.0, -3.0, 4.0, 11.0):
        box(house, pal, 'steel', (0.12, 0.12, 1.1), (sx * 9.35, y, 4.65))
# stair from the deck to the roof up the right side
truss(house, (-8.4, -4.0, 4.1), (-8.4, 6.0, HZ1), 1.4, 0.4, n=1, side='orange_d', top='stairs', bot='steel')

# boom foot cheeks and the fairlead the drag rope runs out through
FOOT = Vector((0, -10.5, 5.0))
for sx in (-1, 1):
    box(house, pal, 'steel', (0.8, 3.4, 3.4), (sx * 3.2, -9.6, 5.2))
FAIR = Vector((0, -12.3, 4.3))
box(house, pal, lambda f: 'dark' if f.normal.y < -0.9 else 'steel', (3.0, 1.6, 1.8), (0, -11.6, 4.3))

# boom: a long tapering lattice reaching forward and up, sheaves at the tip
TIP = Vector((0, -58.0, 30.0))
truss(house, FOOT, TIP, 5.4, 4.2, 2.6, 2.0, n=6, side='truss', top='truss', bot='orange_d')
cyl(house, pal, 'dark', 0.6, 7.2, FOOT, axis='X', segs=6)                              # foot pin
cyl(house, pal, 'orange', 1.9, 1.4, TIP + Vector((0, -0.6, 0)), axis='X', segs=10, cap_color='sheave')
box(house, pal, 'steel', (3.2, 2.4, 1.0), TIP + Vector((0, 0.6, 1.0)))                 # point frame

# mast leaning out over the boom foot, pendants out to the boom, backstays to the counterweight
MT = Vector((0, -14.0, 31.0))
for sx in (-1, 1):
    truss(house, (sx * 3.6, -5.5, HZ1), MT + Vector((sx * 0.9, 0, 0)), 1.8, 1.2, 1.2, 0.9, n=3, side='truss_c')
box(house, pal, zcol('orange', 'cream'), (3.6, 2.0, 1.5), MT + Vector((0, 0, 0.5)))     # mast head
box(house, pal, 'hazard', (0.5, 0.5, 0.9), MT + Vector((0, 0, 1.7)))                  # mast light
MID = FOOT.lerp(TIP, 0.55) + Vector((0, 0, 1.0))
for sx in (-1, 1):
    bar(house, MT + Vector((sx * 0.9, 0, 0)), MID + Vector((sx * 1.3, 0, 0)), 0.28)
    bar(house, MT + Vector((sx * 0.9, 0, 0)), TIP + Vector((sx * 1.0, 0.8, 1.2)), 0.28)
    bar(house, MT + Vector((sx * 0.9, 0, 0)), (sx * 6.5, 15.5, 9.1), 0.32)

# operator cab on the front left (+X) corner, open fronted, beside the boom foot
SX, SY, SZ = 6.6, -10.6, 4.1
Part('Seat', (SX, SY, SZ), house)
CX0, CX1, CY0, CY1 = 5.1, 8.1, -12.2, -8.6
box(house, pal, zcol('grate', 'orange_d'), (CX1 - CX0, CY1 - CY0, 0.2), ((CX0 + CX1) / 2, (CY0 + CY1) / 2, SZ - 0.1))
box(house, pal, lambda f: 'cream' if abs(f.normal.z) < 0.5 else 'roof', (CX1 - CX0 + 0.3, CY1 - CY0 + 0.3, 0.25),
    ((CX0 + CX1) / 2, (CY0 + CY1) / 2, SZ + 2.35))
for x in (CX0 + 0.08, CX1 - 0.08):
    box(house, pal, 'steel', (0.16, 0.16, 2.25), (x, CY0 + 0.08, SZ + 1.12))
    box(house, pal, 'cab_panel', (0.1, CY1 - CY0, 0.6), (x, (CY0 + CY1) / 2, SZ + 0.3))
box(house, pal, 'cab_panel', (CX1 - CX0, 0.1, 0.5), ((CX0 + CX1) / 2, CY0 + 0.05, SZ + 0.25))
box(house, pal, 'seat', (0.6, 0.55, 0.45), (SX, SY + 0.03, SZ + 0.225))
box(house, pal, 'seat', (0.6, 0.14, 0.75), (SX, SY + 0.38, SZ + 0.8))
box(house, pal, 'dark', (1.0, 0.35, 0.9), (SX, SY - 1.1, SZ + 0.45))                     # console

# attachment points (empties)
Part('Slot_Plate', (0, 17.95, 6.6), house)
Part('Slot_Ornament', (0, -3.9, HZ1), house)
Part('Slot_Pet', (-6.5, -9.5, 4.1), house)

# ---------------------------------------------------------------- walking shoes (hang from cams on the house sides)
for sx, tag in ((1, 'L'), (-1, 'R')):
    cam = Vector((sx * 10.6, 3.0, 7.5))
    shoe = Part('Shoe_' + tag, cam, house)
    cyl(shoe, pal, 'orange', 1.6, 1.2, cam, axis='X', segs=8, cap_color='sheave')
    truss(shoe, cam + Vector((sx * 0.4, 0, 0)), (sx * 11.0, 3.0, 1.2), 1.0, 2.6, n=1, side='orange_d')
    box(shoe, pal, lambda f: 'shoe' if abs(f.normal.z) > 0.9 else 'shoe_side', (4.2, 17.0, 1.0), (sx * 11.0, 3.0, 0.9))

# ---------------------------------------------------------------- Bucket (hangs from the hoist, dragged back to the house)
BAIL = Vector((0, -55.0, 7.4))              # bucket pivot: top of the hoist chains
bucket = Part('Bucket', BAIL, house)
BY0, BY1 = -59.0, -51.8                     # back wall .. mouth (the mouth faces the machine, +Y)
BC = Vector((0, (BY0 + BY1) / 2, 2.2))


def bcol(f):
    v = BC - f.calc_center_median()
    if v.length > 0 and f.normal.dot(v.normalized()) > 0.5:
        return 'cavity'
    return 'bucket_side' if abs(f.normal.z) < 0.5 else 'bucket'


box(bucket, pal, bcol, (6.2, BY1 - BY0, 0.4), (0, (BY0 + BY1) / 2, 0.4))                  # floor
for sx in (-1, 1):
    box(bucket, pal, bcol, (0.4, BY1 - BY0, 3.4), (sx * 2.9, (BY0 + BY1) / 2, 2.1), taper=(1, 0.88), shear=(0, -0.4))
box(bucket, pal, bcol, (6.2, 0.4, 3.6), (0, BY0 + 0.2, 2.2), shear=(0, -0.3))             # back wall
box(bucket, pal, 'steel', (6.8, 0.6, 0.6), (0, BY1 - 0.4, 3.9))                           # arch over the mouth
for i in range(5):
    box(bucket, pal, 'tooth', (0.6, 1.1, 0.45), (-2.4 + i * 1.2, BY1 + 0.4, 0.4), taper=(0.4, 0.4))
for sx in (-1, 1):                                                                         # hoist chains
    bar(bucket, (sx * 3.1, -56.0, 3.2), BAIL, 0.22, 'dark')
    bar(bucket, (sx * 3.1, BY1 + 0.2, 0.9), (0, BY1 + 3.0, 1.6), 0.22, 'dark')            # drag chains
DRAG = Vector((0, BY1 + 3.0, 1.6))
box(bucket, pal, 'steel', (0.8, 0.8, 0.8), DRAG)

# ---------------------------------------------------------------- ropes
rope('Rope_Hoist', house, TIP + Vector((0, -1.9, -0.6)), bucket, BAIL, t=0.5)
rope('Rope_Drag', house, FAIR, bucket, DRAG, t=0.5)

# ---------------------------------------------------------------- Clips
# walk: the shoes go round their cams (lift, reach forward, plant, push back). The game slides the machine along
# the ground meanwhile. Not used by the avatar today (it plays 'dig'); for the garage and later.
animate('walk', 3.0, {
    'Shoe_L': [(0.0, {'loc': (0, 0, 0)}), (0.2, {'loc': (0, -2.5, 1.0)}), (0.4, {'loc': (0, -3.0, -0.4)}),
               (0.8, {'loc': (0, 2.5, -0.4)}), (1.0, {'loc': (0, 0, 0)})],
    'Shoe_R': [(0.0, {'loc': (0, 0, 0)}), (0.2, {'loc': (0, -2.5, 1.0)}), (0.4, {'loc': (0, -3.0, -0.4)}),
               (0.8, {'loc': (0, 2.5, -0.4)}), (1.0, {'loc': (0, 0, 0)})],
})
# dig: the bucket starts out on the ground under the boom tip; drag it in toward the house (the bite, about
# t 0.1 to 0.3), hoist it, swing to the side, dump (drag rope pays out, bucket tips mouth down), swing back while
# the bucket is cast back out, lower it to the ground.
SWING = 90
animate('dig', 8.0, {
    'Paint_House': [(0.00, {'rot': (0, 0, 0)}), (0.40, {'rot': (0, 0, 0)}), (0.58, {'rot': (0, 0, SWING)}),
                    (0.72, {'rot': (0, 0, SWING)}), (0.90, {'rot': (0, 0, 0)}), (1.00, {'rot': (0, 0, 0)})],
    'Bucket': [(0.00, {'loc': (0, 0, 0), 'rot': (0, 0, 0)}),
               (0.06, {'loc': (0, 2.0, -0.2), 'rot': (-6, 0, 0)}),
               (0.30, {'loc': (0, 22.0, -0.2), 'rot': (-6, 0, 0)}),
               (0.40, {'loc': (0, 15.0, 9.0), 'rot': (6, 0, 0)}),
               (0.60, {'loc': (0, 12.0, 10.0), 'rot': (6, 0, 0)}),
               (0.67, {'loc': (0, 6.0, 10.0), 'rot': (-80, 0, 0)}),
               (0.72, {'loc': (0, 5.0, 10.0), 'rot': (-80, 0, 0)}),
               (0.88, {'loc': (0, -1.0, 4.0), 'rot': (-15, 0, 0)}),
               (1.00, {'loc': (0, 0, 0), 'rot': (0, 0, 0)})],
})

finish_and_export(pal, None, os.path.join(ROOT, 'public/models/tools/dragline.glb'), PREVIEW)
