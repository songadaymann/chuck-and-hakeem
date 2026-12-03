"""Vote props (v-props): the thing a vote pile is dug off (or buried on). One GLB each in public/models/events/,
with a JSON sidecar beside it. Release one has four: bill, chair, gavel, can. (pen and receipt are K8, later.)
There is no ballot box, and there never will be one (DECISIONS 1).

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/models/vote_props.py -- \
        [--out DIR] [--previews DIR|none] [--only bill,can]

Size: metres at pile L = 1; the client scales the whole prop by the pile's L. Each prop is built on the solid shape
its sidecar calls `stand`, which must equal PROP_SHAPES[id].parts in shared/props.js (the dirt floor the server
and every browser use). tools/models/sites/check.py checks that, and that the mesh really sits on that shape.
Nodes: 'Prop' (all the geometry) and an empty 'Title' at the centre of the painted label, facing +z (game frame):
the client paints the event title there (sidecar `title_spot`, w x h metres at L = 1).
Frames as in tools/models/sites/common.py: authored Z up with the front at -Y; the game sees y up, front +z.
"""
import sys, os
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'sites'))
from common import *   # noqa: E402,F403

OPTS = args(os.path.join(ROOT, 'public/models/events'))


def stand_box(x0, x1, z0, z1, h):
    return {'box': [x0, x1, z0, z1], 'h': h}


def title_spot(bx, by, bz, w, h):
    """A label centred at Blender (bx, by, bz) on a face looking toward -Y (the front)."""
    return {'at': r3(to_game((bx, by, bz))), 'normal': [0, 0, 1], 'w': w, 'h': h}


def prop(name, title, pal, stand, spot):
    if not wanted(OPTS, name):
        return
    export(OPTS, name, pal, {'class': 'prop', 'title': title, 'stand': stand, 'title_spot': spot,
                              'scale': 'multiply by the pile L'})


def paper_edge(x, y):
    """Page edges: fine horizontal lines, the odd darker leaf."""
    k = 0.94 if y % 2 else 0.86
    if (x * 5 + y * 3) % 11 == 0:
        k *= 0.9
    return shade((0.95, 0.93, 0.86), k)


# ===================================================================== bill: a bound bill tied in red tape
if wanted(OPTS, 'bill'):
    reset()
    pal = Palette('bill', seed=21)
    pal.color('cover', (0.13, 0.22, 0.40), noise=0.05, grime=0.25)       # navy board
    pal.color('cover_edge', (0.09, 0.15, 0.28), noise=0.05)
    pal.color('spine', (0.42, 0.10, 0.10), noise=0.06, grime=0.2)         # oxblood cloth spine
    pal.pattern('pages', paper_edge)
    pal.color('page_top', (0.93, 0.91, 0.84), noise=0.03)
    pal.color('tape', (0.80, 0.08, 0.10), noise=0.05)
    pal.pattern('label', lambda x, y: (0.97, 0.95, 0.88) if 1 <= x <= 14 and 1 <= y <= 14 else (0.72, 0.62, 0.30))
    pal.color('gold', (0.86, 0.68, 0.22), noise=0.05)
    pal.color('tab_y', (0.98, 0.84, 0.18), noise=0.03)
    pal.color('tab_p', (0.95, 0.45, 0.62), noise=0.03)
    pal.color('tab_g', (0.40, 0.80, 0.42), noise=0.03)
    root = Part('Prop', (0, 0, 0))
    H = 30.0
    side = lambda key: (lambda f: 'cover_edge' if abs(f.normal.y) < 0.7 else key)
    box(root, pal, side('cover'), (21.5, 0.4, H), (0.25, -2.8, H / 2))             # front board  y -3 .. -2.6
    box(root, pal, side('cover'), (21.5, 0.4, H), (0.25, 2.8, H / 2))              # back board
    box(root, pal, 'spine', (0.6, 6.0, H), (-10.7, 0, H / 2))                      # spine  x -11 .. -10.4
    box(root, pal, lambda f: 'page_top' if abs(f.normal.z) > 0.7 else 'pages', (21.1, 5.2, H - 0.4), (0.15, 0, (H - 0.4) / 2))
    for z in (7.0, 23.0):                                                          # gilt bands on the spine
        box(root, pal, 'gold', (0.7, 6.04, 0.5), (-10.7, 0, z))
    box(root, pal, 'tape', (22.3, 6.3, 1.6), (0, 0, 12.5))                         # red tape round the middle
    box(root, pal, 'tape', (1.6, 6.3, H + 0.3), (9.0, 0, (H + 0.3) / 2))           # and over the top
    poly(root, pal, 'tape', [(7.5, -3.15, 12.5), (9.0, -3.45, 13.3), (10.5, -3.15, 12.5), (9.0, -3.45, 11.7)],
         [(0, 3, 2, 1)])                                                            # the knot
    for (x0, z0, key) in ((-6.0, 30.5, 'tab_y'), (-1.0, 30.3, 'tab_p'), (8.0, 30.4, 'tab_g')):   # sticky tabs out of the top
        box(root, pal, key, (1.6, 0.12, z0 - 28.6), (x0, -1.2 + (x0 % 3) * 0.4, (z0 + 28.6) / 2))
    box(root, pal, 'label', (14.0, 0.1, 8.0), (0.5, -3.04, 21.0))                  # the title label
    t = Part('Title', (0.5, -3.1, 21.0), parent=root)
    prop('bill', 'THE BILL', pal, [stand_box(-11, 11, -3, 3, 30)], title_spot(0.5, -3.1, 21.0, 13, 7))

# ===================================================================== chair: the nominee's empty chair
if wanted(OPTS, 'chair'):
    reset()
    pal = Palette('chair', seed=22)
    WOOD = (0.34, 0.18, 0.09)
    pal.pattern('wood', lambda x, y: shade(WOOD, 0.85 + 0.15 * ((x * 3 + y) % 4 == 0) - 0.1 * (x % 5 == 2)))
    pal.color('wood_d', shade(WOOD, 0.7), noise=0.06)
    LEATHER = (0.30, 0.06, 0.07)                                                   # oxblood leather

    def tufted(x, y):
        if (x % 8, y % 8) in ((4, 4), (0, 0)):
            return shade(LEATHER, 0.45)                                            # buttons
        d = min(abs((x % 8) - 4) + abs((y % 8) - 4), abs(x % 8) + abs(y % 8))
        return shade(LEATHER, 0.8 + 0.06 * d)

    pal.pattern('tufted', tufted)
    pal.color('leather', LEATHER, noise=0.05)
    pal.pattern('studs', lambda x, y: (0.80, 0.64, 0.25) if (y in (1, 14) and x % 3 == 0) or (x in (1, 14) and y % 3 == 0) else shade(LEATHER, 0.9))
    pal.pattern('label', lambda x, y: (0.86, 0.70, 0.30) if x in (0, 15) or y in (0, 15) else shade(LEATHER, 0.62))
    root = Part('Prop', (0, 0, 0))
    # stand: seat x +-9, game z -6..9 (Blender y -9..6) up to 15; back x +-9, game z -9..-6 (Blender y 6..9) up to 34
    for lx, ly in ((-7.6, -7.6), (7.6, -7.6)):                                     # front legs, turned
        ring(root, pal, 'wood', lx, ly, [(0, 0.8), (3.0, 1.05), (6.0, 0.75), (11.2, 1.0)], 8, top=True)
    for lx in (-8.2, 8.2):                                                         # rear legs run up into the back posts
        stack(root, pal, 'wood', [(0, 1.4, 2.4, (lx, 7.8)), (34.0, 1.6, 3.0, (lx, 7.5))], top=True)
    box(root, pal, 'wood_d', (18.0, 15.0, 1.6), (0, -1.5, 11.6))                   # seat apron
    box(root, pal, lambda f: 'tufted' if f.normal.z > 0.7 else 'studs', (18.0, 15.0, 2.6), (0, -1.5, 13.7), taper=(0.97, 0.97))
    box(root, pal, lambda f: 'tufted' if f.normal.y < -0.7 else 'leather', (14.8, 2.4, 17.5), (0, 7.4, 23.75))   # back cushion
    box(root, pal, 'wood', (18.0, 3.0, 1.6), (0, 7.5, 33.2))                       # top rail, up to 34
    box(root, pal, 'wood_d', (16.4, 2.6, 1.0), (0, 7.5, 15.5))                     # back seat rail
    box(root, pal, 'label', (8.0, 0.12, 2.4), (0, 6.15, 29.5))                     # name plate on the back
    Part('Title', (0, 6.1, 29.5), parent=root)
    prop('chair', 'THE EMPTY CHAIR', pal, [stand_box(-9, 9, -6, 9, 15), stand_box(-9, 9, -9, -6, 34)],
         title_spot(0, 6.1, 29.5, 7.5, 2.2))

# ===================================================================== gavel: lying on its side
if wanted(OPTS, 'gavel'):
    reset()
    pal = Palette('gavel', seed=23)
    WAL = (0.36, 0.20, 0.10)                                                       # walnut
    pal.pattern('grain', lambda x, y: shade(WAL, 0.82 + 0.18 * (((y * 3 + (x // 4)) % 7) < 3)))
    pal.pattern('endgrain', lambda x, y: shade(WAL, 0.7 + 0.12 * (int(((x - 7.5) ** 2 + (y - 7.5) ** 2) ** 0.5) % 3 == 0)))
    pal.color('brass', (0.84, 0.66, 0.24), noise=0.05)
    pal.pattern('label', lambda x, y: (0.84, 0.66, 0.24) if x in (0, 15) or y in (0, 15) else shade(WAL, 0.62))
    root = Part('Prop', (0, 0, 0))

    def octo(a, h, c):
        """Chamfered rectangle half-widths (a, h), corner cut c, as (u, v) points round the centre."""
        return [(a, h - c), (a - c, h), (-a + c, h), (-a, h - c), (-a, -h + c), (-a + c, -h), (a - c, -h), (a, -h + c)]

    # handle: stand x -16..4, game z +-1.6, top 3.2 (an octagon of apothem 1.6 on the ground), with a knob
    rnd = [(v, w + 1.6) for v, w in octo(1.6, 1.6, 0.66)]
    profile(root, pal, lambda f: 'endgrain' if abs(f.normal.x) > 0.9 else 'grain', rnd, 20.0, loc=(-6.0, 0, 0), plane='YZ')
    for x in (-13.6, -12.6):                                                       # turned grooves
        profile(root, pal, 'brass', [(v * 1.03, (w - 1.6) * 1.03 + 1.6) for v, w in rnd], 0.4, loc=(x, 0, 0), plane='YZ')
    # head: stand x 4..13, game z +-5, top 10; its axis runs front to back, so the faces you strike look +-z
    hd = [(u + 8.5, v + 5.0) for u, v in octo(4.5, 5.0, 0.9)]
    profile(root, pal, 'grain', hd, 7.0, loc=(0, 0, 0), plane='XZ', side_color='endgrain')
    for y in (-4.25, 4.25):                                                        # brass ferrules at both ends
        profile(root, pal, 'brass', [(u * 0.985 + 8.5 * 0.015, v * 0.985 + 5 * 0.015) for u, v in hd], 1.5, loc=(0, y, 0),
                plane='XZ', side_color='endgrain')
    box(root, pal, 'label', (6.0, 0.1, 3.4), (8.5, -5.04, 5.0))                    # plate on the front face
    Part('Title', (8.5, -5.1, 5.0), parent=root)
    prop('gavel', 'THE GAVEL', pal, [stand_box(-16, 4, -1.6, 1.6, 3.2), stand_box(4, 13, -5, 5, 10)],
         title_spot(8.5, -5.1, 5.0, 5.6, 3.0))

# ===================================================================== can: kicked down the road
if wanted(OPTS, 'can'):
    reset()
    pal = Palette('can', seed=24)
    TIN = (0.70, 0.71, 0.72)
    pal.color('tin', TIN, noise=0.06, grime=0.3)
    pal.color('tin_top', shade(TIN, 1.06), noise=0.04)
    pal.color('tin_dark', shade(TIN, 0.6), noise=0.06)
    RED, CREAM = (0.72, 0.12, 0.12), (0.93, 0.89, 0.76)

    def label(lo, hi):
        """One band of the paper label; the label runs over several rings of faces, so each band is its own swatch."""
        def fn(x, y):
            if (lo and y <= 3) or (hi and y >= 12):
                return RED
            if (lo and y == 4) or (hi and y == 11):
                return (0.85, 0.70, 0.30)
            return shade(CREAM, 0.95 + 0.05 * ((x * 7 + y) % 3 == 0))
        return fn

    pal.pattern('label_lo', label(True, False))
    pal.pattern('label', label(False, False))
    pal.pattern('label_hi', label(False, True))
    pal.pattern('scuffed', lambda x, y: shade(CREAM, 0.7) if (x + 2 * y) % 9 < 3 else shade(CREAM, 0.92))   # where the boot hit
    root = Part('Prop', (0, 0, 0))
    SEG, R = 16, 7.5
    import math as _m

    def rad(i, z):
        """The dent: two segments on the left side pushed in through the middle of the can."""
        d = 0.0
        if i in (6, 7):
            d = 1.1 * max(0.0, 1 - abs(z - 11.0) / 7.0)
        return R - d

    zs = [0.0, 0.8, 2.2, 6.0, 11.0, 16.0, 22.8, 24.0, 25.0]
    rs = [6.7, 7.5, 7.5, None, None, None, 7.5, 7.4, 6.9]                     # None: follow the dent
    verts, faces = [], []
    for k, z in enumerate(zs):
        for i in range(SEG):
            a = _m.radians((i + 0.5) * 360 / SEG)
            r = rs[k] if rs[k] is not None else rad(i, z)
            verts.append((_m.cos(a) * r, _m.sin(a) * r, z))
    for k in range(len(zs) - 1):
        for i in range(SEG):
            a, b = k * SEG + i, k * SEG + (i + 1) % SEG
            faces.append((a, b, b + SEG, a + SEG))
    faces.append(tuple(reversed(range(SEG))))

    def can_col(f):
        z = f.calc_center_median().z
        if z < 2.2 or z > 22.8:
            return 'tin'
        c = f.calc_center_median()
        if z < 6:
            return 'label_lo'
        if z > 16:
            return 'label_hi'
        if c.x < -5.5 and abs(c.y) < 3.5:
            return 'scuffed'
        return 'label'

    poly(root, pal, can_col, verts, faces)
    # the lid, sunk 0.5 inside the rim, and the pull tab
    ring(root, pal, 'tin_top', 0, 0, [(24.5, 6.9)], SEG, top=True)
    ring(root, pal, 'tin_dark', 0, 0, [(24.5, 6.9), (25.0, 6.9)], SEG)            # inner wall of the rim
    poly(root, pal, 'tin_dark', [(-1.0, -1.2, 24.55), (1.0, -1.2, 24.55), (1.0, 3.4, 24.55), (-1.0, 3.4, 24.55)], [(0, 1, 2, 3)])
    poly(root, pal, 'tin', [(-1.0, -1.2, 24.62), (1.0, -1.2, 24.62), (1.0, 3.4, 24.62), (-1.0, 3.4, 24.62),
                            (-1.0, -1.2, 24.72), (1.0, -1.2, 24.72), (1.0, 3.4, 24.72), (-1.0, 3.4, 24.72)],
         [(4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)])
    Part('Title', (0, -7.55, 12.5), parent=root)
    prop('can', 'THE CAN', pal, [{'cyl': [0, 0, 7.5], 'h': 25}], title_spot(0, -7.55, 12.5, 9.0, 7.0))
