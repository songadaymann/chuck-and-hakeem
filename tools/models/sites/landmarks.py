"""Landmarks for the opening sites (w-home, w-kit): one GLB each in public/models/sites/, with a JSON sidecar.

    ny_bridge  NEW YORK      a Brooklyn Bridge tower: twin pointed arches, the deck ramping down both ways, four cables
    pa_mill    PENNSYLVANIA  a steel works in the Braddock style: blast furnace, three stoves, stacks, cast house, skip incline
    nv_sign    NEVADA        a roadside WELCOME sign: diamond board on two posts, lettered discs, bulbs and a star

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/models/sites/landmarks.py -- \
        [--out DIR] [--previews DIR|none] [--only ny_bridge]

Budget: <= 4,000 triangles and one 128 x 128 palette (<= 64 swatches) each; tools/models/sites/check.py enforces it.
Nodes: 'Landmark' (everything that is lit normally) and, where there is one, 'Glow' (bulbs, furnace light, neon):
the client may draw 'Glow' with an unlit material. Sidecar `footprint` lists solid blocks on the ground as
[x0, x1, z0, z1, h] in the game frame so a site def can keep mounds, spawn and the pile clear of them.
"""
import sys, os
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *   # noqa: E402,F403

OPTS = args(os.path.join(ROOT, 'public/models/sites'))


def landmark(name, site, title, pal, footprint, glow=False):
    export(OPTS, name, pal, {'class': 'landmark', 'site': site, 'title': title, 'footprint': footprint,
                              'glow': ['Glow'] if glow else []}, scale_figure=False)


def blocks(base, course=4, bond=8, mortar=0.78, seed=0):
    """Swatch fn: dressed stone in courses."""
    def fn(x, y):
        if y % course == course - 1:
            return shade(base, mortar)
        off = (y // course) % 2 * (bond // 2)
        if (x + off) % bond == 0:
            return shade(base, mortar + 0.08)
        return shade(base, 0.92 + 0.08 * (((x + off) // bond * 7 + y // course * 3 + seed) % 3) / 2)
    return fn


# ============================================================================ NY: Brooklyn Bridge tower
if wanted(OPTS, 'ny_bridge'):
    reset()
    pal = Palette('ny_bridge', seed=31)
    STONE = (0.66, 0.60, 0.50)                         # weathered granite and limestone
    pal.pattern('stone', blocks(STONE))
    pal.pattern('stone_d', blocks(shade(STONE, 0.8), seed=1))
    pal.color('stone_top', shade(STONE, 1.05), noise=0.04)
    pal.pattern('arch_in', blocks(shade(STONE, 0.55), seed=2))
    pal.pattern('panel', lambda x, y: shade(STONE, 0.5) if 5 <= x <= 10 and 2 <= y <= 13 else blocks(STONE)(x, y))   # tall recessed panel
    pal.color('cable', (0.22, 0.24, 0.26), noise=0.05)
    pal.color('wire', (0.38, 0.40, 0.42), noise=0.04)
    pal.pattern('truss', lambda x, y: (0.30, 0.33, 0.34) if (x + y) % 8 < 2 or (x - y) % 8 < 2 or y in (0, 15) else (0.16, 0.17, 0.18))
    pal.color('road', (0.26, 0.26, 0.27), noise=0.06)
    pal.color('walk', (0.55, 0.42, 0.30), noise=0.06)  # the timber promenade
    root = Part('Landmark', (0, 0, 0))
    W, D = 21.0, 7.0                                   # tower half-width (x) and half-depth (y)
    ZD, ZS, ZT, ZC = 20.0, 36.0, 48.0, 58.0            # deck, arch spring, arch-head top, cornice
    box(root, pal, lambda f: 'stone_top' if f.normal.z > 0.7 else 'stone_d', (2 * W + 4, 2 * D + 4, 4), (0, 0, 2))   # footing
    box(root, pal, lambda f: 'stone_top' if f.normal.z > 0.7 else 'stone', (2 * W, 2 * D, ZD - 4), (0, 0, 4 + (ZD - 4) / 2), taper=(0.97, 0.97))
    piers = [(-W, -13.0), (-4.0, 4.0), (13.0, W)]
    for x0, x1 in piers:                                # piers between the arches, with tall panels front and back
        box(root, pal, lambda f: 'panel' if abs(f.normal.y) > 0.7 else 'stone', (x1 - x0, 2 * D, ZS - ZD), ((x0 + x1) / 2, 0, (ZD + ZS) / 2))
    for xa, xb in ((-13.0, -4.0), (4.0, 13.0)):        # pointed arch heads: equilateral arcs, spring 36
        w = xb - xa
        pts = [(xa, ZT), (xa, ZS)]
        for i in range(1, 5):                          # left arc, centred on the right jamb
            a = math.radians(180 - 60 * i / 5)
            pts.append((xb + w * math.cos(a), ZS + w * math.sin(a)))
        pts.append(((xa + xb) / 2, ZS + w * math.sin(math.radians(60))))
        for i in range(4, 0, -1):                      # right arc, centred on the left jamb
            a = math.radians(60 * i / 5)
            pts.append((xa + w * math.cos(a), ZS + w * math.sin(a)))
        pts += [(xb, ZS), (xb, ZT)]
        profile(root, pal, lambda f: 'arch_in' if abs(f.normal.y) < 0.7 else 'stone', pts, 2 * D, plane='XZ')
    box(root, pal, 'stone', (2 * W, 2 * D, ZC - ZT), (0, 0, (ZT + ZC) / 2))    # upper wall
    box(root, pal, lambda f: 'stone_top' if f.normal.z > 0.7 else 'stone_d', (2 * W + 1.6, 2 * D + 1.6, 1.4), (0, 0, ZC + 0.7))  # cornice
    for x0, x1 in piers:                                # pier caps where the cables ride
        box(root, pal, lambda f: 'stone_top' if f.normal.z > 0.7 else 'stone', (x1 - x0 - 1.0, 2 * D - 1.0, 2.4), ((x0 + x1) / 2, 0, ZC + 2.6), taper=(0.8, 0.8))
    # the deck: through both arches, ramping to the ground 75 m out each way; trusses along both sides
    YE = 75.0
    for s in (-1, 1):
        yi, yo = s * D, s * YE
        verts = [(-13, yi, ZD + 1), (13, yi, ZD + 1), (13, yo, 1), (-13, yo, 1),
                 (-13, yi, ZD - 1.5), (13, yi, ZD - 1.5), (13, yo, 0), (-13, yo, 0)]
        faces = [(0, 1, 2, 3), (7, 6, 5, 4), (0, 3, 7, 4), (1, 5, 6, 2)]
        if s < 0:
            faces = [tuple(reversed(f)) for f in faces]
        poly(root, pal, 'road', verts, faces)
        for x in (-12.6, 12.6):                         # side trusses
            tv = [(x - 0.3, yi, ZD + 3.5), (x + 0.3, yi, ZD + 3.5), (x + 0.3, yo, 3.0), (x - 0.3, yo, 3.0),
                  (x - 0.3, yi, ZD - 1.5), (x + 0.3, yi, ZD - 1.5), (x + 0.3, yo, 0), (x - 0.3, yo, 0)]
            tf = [(0, 3, 7, 4), (1, 5, 6, 2), (0, 1, 2, 3)]
            if s < 0:
                tf = [tuple(reversed(f)) for f in tf]
            poly(root, pal, 'truss', tv, tf)
        walk = [(-2.5, yi, ZD + 3.2), (2.5, yi, ZD + 3.2), (2.5, yo, 3.0), (-2.5, yo, 3.0)]   # raised promenade in the middle
        poly(root, pal, 'walk', walk, [(0, 1, 2, 3)] if s > 0 else [(3, 2, 1, 0)])
        for x in (-2.5, 2.5):
            poly(root, pal, 'truss', [(x, yi, ZD + 1), (x, yo, 1), (x, yo, 3.0), (x, yi, ZD + 3.2)], [(0, 1, 2, 3)] if (x > 0) == (s > 0) else [(3, 2, 1, 0)])
        box(root, pal, lambda f: 'stone_top' if f.normal.z > 0.7 else 'stone_d', (34, 12, 8), (0, s * (YE + 5), 4))   # anchorage
    # four main cables from the pier caps to the anchorages, suspenders down to the deck, a few stays
    cz = ZC + 3.8
    for cx in (-17.0, -2.6, 2.6, 17.0):
        dx = 12.6 if cx > 0 else -12.6
        dx = cx if abs(cx) < 5 else dx
        for s in (-1, 1):
            a, b = (cx, s * D, cz), (dx, s * (YE + 2), 7.5)
            beam(root, pal, 'cable', a, b, 0.7, segs=6)
            for t in (0.16, 0.32, 0.48, 0.64, 0.80):
                p = Vector(a).lerp(Vector(b), t)
                yy = abs(p.y)
                zdeck = (ZD + 3.2) + (3.0 - (ZD + 3.2)) * (yy - D) / (YE - D)
                if p.z - zdeck > 1.0:
                    beam(root, pal, 'wire', (p.x, p.y, p.z), (p.x, p.y, zdeck), 0.18)
            for t in (0.25, 0.5):                       # diagonal stays from the tower top to the deck
                yy = D + (YE - D) * t
                zdeck = (ZD + 3.2) + (3.0 - (ZD + 3.2)) * t
                beam(root, pal, 'wire', (cx, s * D, cz - 0.5), (dx, s * yy, zdeck), 0.16)
    landmark('ny_bridge', 'ny', 'THE BROOKLYN BRIDGE', pal, [
        foot(-W - 2, W + 2, -D - 2, D + 2, ZC + 5), foot(-17, 17, -YE - 11, -YE + 1, 8), foot(-17, 17, YE - 1, YE + 11, 8),
        foot(-13, 13, -YE, -D, ZD + 3.5), foot(-13, 13, D, YE, ZD + 3.5)])

# ============================================================================ PA: steel works
if wanted(OPTS, 'pa_mill'):
    reset()
    pal = Palette('pa_mill', seed=32)
    RUST, IRON = (0.45, 0.24, 0.14), (0.26, 0.25, 0.25)
    pal.color('rust', RUST, noise=0.12, grime=0.3)
    pal.color('rust_d', shade(RUST, 0.7), noise=0.12)
    pal.color('iron', IRON, noise=0.1, grime=0.3)
    pal.color('iron_l', shade(IRON, 1.5), noise=0.08)
    pal.pattern('plates', lambda x, y: shade(IRON, 0.75 if y % 5 == 0 or x % 8 == 0 else 1.0 + 0.1 * ((x // 8 + y // 5) % 2)))   # riveted shell
    pal.pattern('stove', lambda x, y: shade((0.38, 0.36, 0.34), 0.75 if y % 4 == 0 else 1.0))
    pal.pattern('corrugated', lambda x, y: shade((0.42, 0.30, 0.20), 0.7 if x % 3 == 0 else (1.0 if x % 3 == 1 else 0.85)))
    pal.color('roof', (0.30, 0.22, 0.17), noise=0.1)
    pal.pattern('windows', lambda x, y: (0.95, 0.62, 0.20) if 3 <= y <= 10 and x % 4 != 0 else shade((0.42, 0.30, 0.20), 0.8 if x % 3 == 0 else 1.0))
    pal.pattern('brick', blocks((0.48, 0.22, 0.16), course=3, bond=6))
    pal.stripes('band', (0.75, 0.72, 0.66), shade(RUST, 0.8), width=8, diagonal=False)
    pal.pattern('truss', lambda x, y: (0.30, 0.18, 0.11) if (x + y) % 8 < 2 or (x - y) % 8 < 2 or y in (0, 15) or x in (0, 15) else (0.10, 0.08, 0.07))
    pal.color('glow', (1.0, 0.62, 0.18), noise=0.05)
    pal.color('glow_hot', (1.0, 0.86, 0.45), noise=0.04)
    root = Part('Landmark', (0, 0, 0))
    glow = Part('Glow', (0, 0, 0), parent=root)
    # blast furnace at the origin: hearth, bosh, stack, top, with a ring of tuyere pipe
    ring(root, pal, 'plates', 0, 0, [(0, 7.5), (6, 7.5), (11, 9.5), (14, 9.5), (32, 6.0), (35, 6.0)], 12, top=False)
    ring(root, pal, 'iron', 0, 0, [(35, 6.0), (36.5, 7.5), (37.5, 7.5), (37.5, 4.0)], 12, top=True)                 # top platform
    ring(root, pal, 'iron_l', 0, 0, [(37.5, 3.2), (42.0, 2.6)], 8, apex=44.0)                                         # charging bell housing
    for a in range(0, 360, 45):                                                                                        # bustle pipe ring
        r0, r1 = math.radians(a), math.radians(a + 45)
        beam(root, pal, 'rust', (math.cos(r0) * 11, math.sin(r0) * 11, 13), (math.cos(r1) * 11, math.sin(r1) * 11, 13), 1.4, segs=6)
    for a in (45, 135, 225, 315):                                                                                      # uptakes and the downcomer
        r0 = math.radians(a)
        beam(root, pal, 'rust', (math.cos(r0) * 5, math.sin(r0) * 5, 36), (math.cos(r0) * 2.4, math.sin(r0) * 2.4, 50), 1.6, segs=6)
    ring(root, pal, 'rust_d', 0, 0, [(48, 3.4), (52, 3.4)], 8, top=True)
    beam(root, pal, 'rust', (-1.5, 1.0, 50), (-20, 6, 26), 2.4, segs=8)
    ring(root, pal, 'plates', -22, 7, [(6, 1.0), (10, 5.5), (22, 5.5), (25, 3.0)], 10, top=True)                      # dust catcher
    for lx, ly in ((-25, 4), (-19, 4), (-25, 10), (-19, 10)):
        beam(root, pal, 'iron', (lx, ly, 0), (lx, ly, 10), 0.8)
    # three hot-blast stoves behind, joined to the bustle pipe by the hot-blast main
    for sx in (18.0, 28.0, 38.0):
        ring(root, pal, 'stove', sx, 12, [(0, 5.0), (34, 5.0)], 12)
        ring(root, pal, 'stove', sx, 12, [(34, 5.0), (37, 4.2), (39, 2.6)], 12, apex=40.0)
    beam(root, pal, 'rust', (10.5, 4, 13), (40, 4, 13), 2.2, segs=8)
    for sx in (18.0, 28.0, 38.0):
        beam(root, pal, 'rust', (sx, 4, 13), (sx, 8, 13), 1.6, segs=6)
    # stacks
    for sx, sy, h in ((50, 22, 62), (58, 8, 56), (44, 34, 58)):
        ring(root, pal, 'brick', sx, sy, [(0, 3.2), (h - 4, 2.1)], 10)
        ring(root, pal, 'band', sx, sy, [(h - 4, 2.1), (h, 2.0)], 10)
        ring(root, pal, 'iron', sx, sy, [(h, 2.0), (h, 1.6), (h - 2, 1.6)], 10)
    # cast house in front of the furnace, gable roof, the glowing pour door
    CW, CY0, CY1, CH = 15.0, -24.0, -7.0, 13.0
    box(root, pal, lambda f: 'windows' if abs(f.normal.x) > 0.7 else 'corrugated', (2 * CW, CY1 - CY0, CH), (0, (CY0 + CY1) / 2, CH / 2))
    profile(root, pal, 'roof', [(CY0 - 1, CH), (CY1 + 1, CH), ((CY0 + CY1) / 2, CH + 6)], 2 * CW + 2, loc=(0, 0, 0), plane='YZ',
            side_color='corrugated')
    box(root, pal, 'iron', (6, 6, 3), (0, (CY0 + CY1) / 2, CH + 5.5))                                                # roof monitor
    box(glow, pal, 'glow', (8.0, 0.3, 7.0), (0, CY0 - 0.2, 3.5))                                                      # the open pour door
    box(glow, pal, 'glow_hot', (3.0, 0.4, 2.5), (0, CY0 - 0.3, 1.25))
    box(glow, pal, 'glow', (1.6, 0.3, 1.2), (-9, CY0 - 0.2, 9.5))
    box(glow, pal, 'glow', (1.6, 0.3, 1.2), (9, CY0 - 0.2, 9.5))
    # skip-car incline: a truss from the stock house at the front up to the furnace top
    a, b = Vector((-6, -62, 0)), Vector((-1.5, -6, 39))
    for dx in (-2.0, 2.0):
        beam(root, pal, 'rust_d', (a.x + dx, a.y, a.z + 1.5), (b.x + dx, b.y, b.z), 0.7)
        beam(root, pal, 'rust_d', (a.x + dx, a.y, a.z), (b.x + dx, b.y, b.z - 2.5), 0.7)
    for side in (-2.3, 2.3):
        tv = [(a.x + side, a.y, a.z), (a.x + side, a.y, a.z + 1.5), (b.x + side, b.y, b.z), (b.x + side, b.y, b.z - 2.5)]
        poly(root, pal, 'truss', tv, [(0, 3, 2, 1)] if side > 0 else [(0, 1, 2, 3)])
    for t in (0.25, 0.5, 0.75):                                                                                       # trestle legs
        p = a.lerp(b, t)
        for dx in (-2.0, 2.0):
            beam(root, pal, 'iron', (p.x + dx, p.y, 0), (p.x + dx, p.y, p.z - 1.5), 0.6)
    box(root, pal, lambda f: 'roof' if f.normal.z > 0.7 else 'corrugated', (12, 10, 7), (-6, -66, 3.5))              # stock house
    landmark('pa_mill', 'pa', 'THE STEEL WORKS', pal, [
        foot(-12, 12, -12, 12, 52), foot(-28, -16, 1, 13, 25), foot(12, 44, 6, 18, 40), foot(-CW, CW, CY0, CY1, CH + 7),
        foot(47, 53, 19, 25, 62), foot(55, 61, 5, 11, 56), foot(41, 47, 31, 37, 58), foot(-12, 0, -71, -61, 7),
        foot(-9, -1, -62, -24, 40)], glow=True)

# ============================================================================ NV: WELCOME sign
if wanted(OPTS, 'nv_sign'):
    reset()
    pal = Palette('nv_sign', seed=33)
    CREAM, RED, TEAL = (0.97, 0.95, 0.86), (0.86, 0.12, 0.12), (0.16, 0.58, 0.62)
    pal.color('board', CREAM, noise=0.02)
    pal.color('board_back', (0.82, 0.82, 0.80), noise=0.04, grime=0.2)
    pal.color('edge', (0.88, 0.88, 0.90), noise=0.03)
    pal.stripes('post', (0.92, 0.92, 0.92), (0.80, 0.80, 0.82), width=3, diagonal=False, noise=0.02)
    pal.color('concrete', (0.66, 0.63, 0.58), noise=0.06, grime=0.3)
    pal.color('sand', (0.82, 0.70, 0.52), noise=0.08)
    pal.pattern('bulbs', lambda x, y: (1.0, 0.92, 0.55) if x % 4 in (1, 2) and y % 16 in range(5, 11) else (0.35, 0.30, 0.25))
    pal.color('star', RED, noise=0.03)
    pal.color('star_rim', (1.0, 0.85, 0.40), noise=0.03)
    pal.color('teal', TEAL, noise=0.03)
    for ch in 'WELCOM':
        pal.pattern('disc_' + ch, letter(ch, RED, (1.0, 1.0, 1.0), disc=TEAL))
    for ch in 'NEVADTO':
        if 'big_' + ch not in pal.cells:
            pal.pattern('big_' + ch, letter(ch, RED, CREAM))
    root = Part('Landmark', (0, 0, 0))
    glow = Part('Glow', (0, 0, 0), parent=root)
    S = 1.6                                                                    # board scale: the board is 25.6 m wide
    OUT = [(-8, 11), (-5, 15), (5, 15), (8, 11), (5, 7), (-5, 7)]
    OUT = [(x * S, (z - 11) * S + 15.0) for x, z in OUT]                        # centre 15 m up, from 8.6 to 21.4
    TH = 0.9
    profile(root, pal, lambda f: 'board_back' if f.normal.y > 0.7 else ('board' if f.normal.y < -0.7 else 'edge'), OUT, TH, plane='XZ')
    for x in (-4.6 * S, 4.6 * S):                                               # two posts
        box(root, pal, 'post', (1.1, 0.9, 9.0), (x, 0.9, 4.5))
    box(root, pal, lambda f: 'sand' if f.normal.z > 0.7 else 'concrete', (24, 7, 0.4), (0, 0.5, 0.2))                 # pad
    yf = -TH / 2 - 0.04                                                         # just in front of the board face
    # WELCOME on seven discs across the top
    for i, ch in enumerate('WELCOME'):
        cx, cz, r = (i - 3) * 1.75 * S, 18.6, 0.78 * S
        n = 12
        vs = [(cx + math.cos(2 * math.pi * k / n) * r, yf, cz + math.sin(2 * math.pi * k / n) * r) for k in range(n)]
        poly(root, pal, 'disc_' + ch, vs, [tuple(range(n))])
    # TO, then NEVADA in big letters
    def tiles(word, z, w, h, gap):
        x0 = -(len(word) * w + (len(word) - 1) * gap) / 2
        for i, ch in enumerate(word):
            x = x0 + i * (w + gap)
            poly(root, pal, 'big_' + ch, [(x, yf, z), (x + w, yf, z), (x + w, yf, z + h), (x, yf, z + h)], [(0, 3, 2, 1)])
    tiles('TO', 15.6, 1.1, 1.5, 0.1)
    tiles('NEVADA', 11.0, 2.1, 3.6, 0.25)
    # bulb border round the board, and a red star above it on a mast
    for i in range(len(OUT)):
        (ax, az), (bx, bz) = OUT[i], OUT[(i + 1) % len(OUT)]
        cx, cz = sum(p[0] for p in OUT) / len(OUT), sum(p[1] for p in OUT) / len(OUT)
        k = 0.94                                                                # pulled in a little from the edge
        beam(glow, pal, 'bulbs', (cx + (ax - cx) * k, yf - 0.05, cz + (az - cz) * k), (cx + (bx - cx) * k, yf - 0.05, cz + (bz - cz) * k), 0.45, 0.12)
    box(root, pal, 'post', (0.4, 0.4, 3.2), (-4.2 * S, 0, 21.4 + 1.4))
    star = []
    for k in range(16):
        a = math.radians(90 + k * 22.5)
        rr = 2.4 if k % 2 == 0 else 1.0
        star.append((-4.2 * S + math.cos(a) * rr, 24.6 + math.sin(a) * rr))
    profile(glow, pal, 'star_rim', star, 0.5, loc=(0, -0.4, 0), plane='XZ', side_color='star')
    landmark('nv_sign', 'nv', 'THE WELCOME SIGN', pal, [foot(-12, 12, -3, 4, 25)], glow=True)
