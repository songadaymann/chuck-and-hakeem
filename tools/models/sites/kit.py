"""Site kit (w-kit): small pieces every site picks from, one GLB each in public/models/sites/, with a JSON sidecar.

    pine          a tall pine, for ny, pa, ct, oh            saguaro       a saguaro cactus, for az
    joshua_tree   a Joshua tree, for nv                      desert_rock   a sandstone boulder, for nv, az
    scrub         a low sagebrush clump, for nv, az          fence         a construction fence panel, 3.5 m, tiles along x
    site_sign     the dig-site board (title painted by the client, see title_spot)
    bus_stop      the bus stop (w-bus) at every site         phone_booth   the phone booth (f-booth) at every site
    site_trailer  the site office trailer

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/models/sites/kit.py -- \
        [--out DIR] [--previews DIR|none] [--only pine,fence]

Budget: <= 1,500 triangles and <= 64 swatches each (tools/models/sites/check.py). One node per model, named
after it in TitleCase ('Pine', 'BusStop', ...), plus an empty 'Title' where the client paints a name.
Frames as in common.py: the game sees y up, the front facing +z, origin at the base centre on the ground.
"""
import sys, os, random
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *   # noqa: E402,F403

OPTS = args(os.path.join(ROOT, 'public/models/sites'))


def kit(name, title, pal, use, extra=None, scale_figure=True):
    meta = {'class': 'kit', 'title': title, 'use': use}
    meta.update(extra or {})
    export(OPTS, name, pal, meta, scale_figure=scale_figure)


def lump(part, pal, color, cx, cy, rings, apex, segs, seed, jit=0.15):
    """Lumpy closed blob: rings = [(z, r)] from the ground up, apex z."""
    rnd = random.Random(seed)
    verts, faces = [], []
    for z, r in rings:
        for i in range(segs):
            a = 2 * math.pi * (i + 0.5) / segs
            rr = r * (1 + rnd.uniform(-jit, jit))
            verts.append((cx + math.cos(a) * rr, cy + math.sin(a) * rr, z + (rnd.uniform(-0.1, 0.1) * r if z > 0 else 0)))
    for k in range(len(rings) - 1):
        for i in range(segs):
            a, b = k * segs + i, k * segs + (i + 1) % segs
            faces.append((a, b, b + segs, a + segs))
    verts.append((cx + rnd.uniform(-0.1, 0.1) * rings[-1][1], cy, apex))
    base = (len(rings) - 1) * segs
    for i in range(segs):
        faces.append((base + i, base + (i + 1) % segs, len(verts) - 1))
    return poly(part, pal, color, verts, faces)


def grain(base, seed):
    rng = random.Random(seed)
    cells = [[rng.uniform(0.85, 1.1) for _ in range(16)] for _ in range(16)]
    return lambda x, y: shade(base, cells[y][x])


# ======================================================================== pine
if wanted(OPTS, 'pine'):
    reset()
    pal = Palette('pine', seed=41)
    pal.pattern('bark', lambda x, y: shade((0.30, 0.20, 0.14), 0.75 if x % 4 == 1 else 1.0))
    pal.pattern('needles', grain((0.13, 0.30, 0.16), 1))
    pal.pattern('needles_lo', grain((0.08, 0.20, 0.11), 2))
    t = Part('Pine', (0, 0, 0))
    ring(t, pal, 'bark', 0, 0, [(0, 0.45), (5.0, 0.25)], 6)
    nd = lambda f: 'needles_lo' if f.normal.z < -0.2 else 'needles'
    for i, (z0, r, h) in enumerate(((2.6, 3.4, 5.0), (5.4, 2.7, 4.4), (8.0, 2.0, 3.8), (10.4, 1.3, 3.6))):
        ring(t, pal, nd, 0, 0, [(z0, r * 0.5), (z0 + 0.6, r)], 7, phase=i * 0.37, apex=z0 + h)
    kit('pine', 'PINE', pal, ['ny', 'pa', 'ct', 'oh'])

# ======================================================================== saguaro
if wanted(OPTS, 'saguaro'):
    reset()
    pal = Palette('saguaro', seed=42)
    G = (0.30, 0.46, 0.24)
    pal.pattern('ribs', lambda x, y: shade(G, 0.72 if x % 4 == 0 else (1.08 if x % 4 == 2 else 0.95)))
    pal.color('tip', shade(G, 1.2), noise=0.05)
    t = Part('Saguaro', (0, 0, 0))
    ring(t, pal, 'ribs', 0, 0, [(0, 0.42), (7.6, 0.40), (8.3, 0.30)], 8, apex=8.6)
    for sgn, z0, out, up in ((-1, 3.0, 1.2, 3.6), (1, 4.2, 1.0, 2.6)):   # two arms: out, then up
        x1 = sgn * (0.3 + out)
        beam(t, pal, 'ribs', (sgn * 0.2, 0, z0), (x1, 0, z0 + 0.5), 0.55, segs=8)
        beam(t, pal, 'ribs', (x1, 0, z0 + 0.2), (x1, 0, z0 + up), 0.5, segs=8)
        ring(t, pal, 'tip', x1, 0, [(z0 + up, 0.25)], 8, apex=z0 + up + 0.3)
    kit('saguaro', 'SAGUARO', pal, ['az'])

# ======================================================================== joshua tree
if wanted(OPTS, 'joshua_tree'):
    reset()
    pal = Palette('joshua_tree', seed=43)
    pal.pattern('shag', lambda x, y: shade((0.42, 0.36, 0.26), 0.7 if (x + 3 * y) % 5 == 0 else 1.0))   # dead-leaf thatch
    pal.pattern('spikes', grain((0.36, 0.48, 0.22), 3))
    pal.color('spikes_d', (0.24, 0.34, 0.16), noise=0.08)
    t = Part('JoshuaTree', (0, 0, 0))
    ring(t, pal, 'shag', 0, 0, [(0, 0.45), (2.6, 0.32)], 6, top=True)
    tips = [((0, 0, 2.4), (-1.6, 0.3, 4.4)), ((0, 0, 2.4), (1.2, -0.4, 4.0)), ((0, 0, 2.4), (0.3, 0.6, 5.2)),
            ((1.2, -0.4, 4.0), (2.2, -0.2, 4.9)), ((-1.6, 0.3, 4.4), (-2.0, -0.6, 5.3))]
    for a, b in tips:
        beam(t, pal, 'shag', a, b, 0.42, segs=6)
    for a, b in tips:
        if b in [x for x, _ in tips]:
            continue
        ring(t, pal, 'spikes_d', b[0], b[1], [(b[2] - 0.5, 0.2), (b[2] - 0.1, 0.75)], 7)   # skirt of drooping leaves
        ring(t, pal, 'spikes', b[0], b[1], [(b[2] - 0.1, 0.75)], 7, phase=0.0, apex=b[2] + 0.8)
    kit('joshua_tree', 'JOSHUA TREE', pal, ['nv'])

# ======================================================================== desert rock
if wanted(OPTS, 'desert_rock'):
    reset()
    pal = Palette('desert_rock', seed=44)
    pal.pattern('sandstone', lambda x, y: shade((0.72, 0.45, 0.28), (0.82 if y % 5 == 0 else 1.0) * (0.95 + 0.05 * ((x * 7 + y) % 3))))
    pal.pattern('sandstone_top', grain((0.80, 0.56, 0.36), 4))
    t = Part('Rock', (0, 0, 0))
    lump(t, pal, lambda f: 'sandstone_top' if f.normal.z > 0.6 else 'sandstone', 0, 0, [(0, 2.6), (1.4, 2.8), (2.6, 2.0)], 3.2, 9, seed=7)
    lump(t, pal, lambda f: 'sandstone_top' if f.normal.z > 0.6 else 'sandstone', 2.4, -1.2, [(0, 1.3), (0.9, 1.1)], 1.5, 7, seed=8)
    kit('desert_rock', 'ROCK', pal, ['nv', 'az'])

# ======================================================================== scrub
if wanted(OPTS, 'scrub'):
    reset()
    pal = Palette('scrub', seed=45)
    pal.pattern('sage', grain((0.52, 0.58, 0.44), 5))
    pal.pattern('sage_d', grain((0.36, 0.40, 0.30), 6))
    t = Part('Scrub', (0, 0, 0))
    sg = lambda f: 'sage_d' if f.normal.z < 0.3 else 'sage'
    lump(t, pal, sg, 0, 0, [(0, 0.5), (0.45, 0.85)], 1.0, 7, seed=9, jit=0.25)
    lump(t, pal, sg, 0.8, 0.4, [(0, 0.35), (0.3, 0.55)], 0.7, 6, seed=10, jit=0.25)
    kit('scrub', 'SAGEBRUSH', pal, ['nv', 'az'])

# ======================================================================== fence
if wanted(OPTS, 'fence'):
    reset()
    pal = Palette('fence', seed=46)

    def mesh(x, y):
        if (x + y) % 4 == 0 or (x - y) % 4 == 0:
            return (0.62, 0.64, 0.66)
        return (0.20, 0.30, 0.18)                    # green privacy screen behind the chain link
    pal.pattern('mesh', mesh)
    pal.color('pipe', (0.70, 0.71, 0.72), noise=0.05)
    pal.color('foot', (0.75, 0.42, 0.12), noise=0.08, grime=0.3)    # orange plastic feet
    t = Part('Fence', (0, 0, 0))
    W, H = 3.5, 2.0
    poly(t, pal, 'mesh', [(-W / 2, 0, 0.2), (W / 2, 0, 0.2), (W / 2, 0, H), (-W / 2, 0, H)], [(0, 1, 2, 3)])
    for x in (-W / 2, W / 2):
        beam(t, pal, 'pipe', (x, 0, 0.12), (x, 0, H + 0.05), 0.06, segs=6)
        box(t, pal, 'foot', (0.7, 0.35, 0.16), (x, 0, 0.08), taper=(0.7, 0.7))
    beam(t, pal, 'pipe', (-W / 2, 0, H), (W / 2, 0, H), 0.05, segs=6)
    beam(t, pal, 'pipe', (-W / 2, 0, 0.2), (W / 2, 0, 0.2), 0.05, segs=6)
    kit('fence', 'FENCE', pal, ['*'], {'tile': {'axis': 'x', 'step': W}})

# ======================================================================== site sign
if wanted(OPTS, 'site_sign'):
    reset()
    pal = Palette('site_sign', seed=47)
    pal.pattern('ply', lambda x, y: (0.96, 0.95, 0.92) if 1 <= x <= 14 and 1 <= y <= 14 else (0.12, 0.25, 0.48))
    pal.pattern('ply_back', grain((0.72, 0.60, 0.42), 7))
    pal.pattern('post', lambda x, y: shade((0.55, 0.42, 0.28), 0.8 if x % 5 == 0 else 1.0))
    pal.stripes('hazard', (0.95, 0.75, 0.10), (0.10, 0.10, 0.10), width=3)
    t = Part('SiteSign', (0, 0, 0))
    BW, BH, Z0 = 7.0, 3.6, 1.8
    box(t, pal, lambda f: 'ply' if f.normal.y < -0.7 else 'ply_back', (BW, 0.12, BH), (0, 0, Z0 + BH / 2))
    box(t, pal, 'hazard', (BW, 0.14, 0.4), (0, -0.01, Z0 - 0.2))
    for x in (-2.6, 2.6):
        box(t, pal, 'post', (0.22, 0.22, Z0 + BH - 0.2), (x, 0.18, (Z0 + BH - 0.2) / 2))
    Part('Title', (0, -0.1, Z0 + BH / 2), parent=t)
    kit('site_sign', 'DIG SITE SIGN', pal, ['*'], {'title_spot': {'at': r3(to_game((0, -0.1, Z0 + BH / 2))), 'normal': [0, 0, 1],
                                                              'w': BW - 0.6, 'h': BH - 0.6}})

# ======================================================================== bus stop
if wanted(OPTS, 'bus_stop'):
    reset()
    pal = Palette('bus_stop', seed=48)
    pal.color('steel', (0.30, 0.33, 0.36), noise=0.05)
    pal.pattern('glass', lambda x, y: (0.55, 0.68, 0.74) if (x + y) % 7 else (0.80, 0.88, 0.92))
    pal.color('roof', (0.18, 0.20, 0.22), noise=0.04)
    pal.pattern('bench', lambda x, y: shade((0.50, 0.32, 0.16), 0.7 if y % 4 == 0 else 1.0))
    pal.color('sign', (0.14, 0.32, 0.62), noise=0.03)
    for ch in 'BUS':
        pal.pattern('l_' + ch, letter(ch, (1.0, 1.0, 1.0), (0.14, 0.32, 0.62)))
    t = Part('BusStop', (0, 0, 0))
    W, D, H = 4.0, 1.6, 2.6
    for x in (-W / 2, W / 2):
        for y in (-D / 2 + 0.1, D / 2):
            box(t, pal, 'steel', (0.1, 0.1, H), (x, y, H / 2))
    box(t, pal, 'roof', (W + 0.4, D + 0.4, 0.18), (0, 0, H + 0.09))
    box(t, pal, 'glass', (W, 0.05, H - 0.4), (0, D / 2, H / 2 + 0.1))                       # back pane
    box(t, pal, 'glass', (0.05, D - 0.2, H - 0.4), (W / 2, 0.05, H / 2 + 0.1))               # side pane
    box(t, pal, 'bench', (W - 0.6, 0.45, 0.08), (0, D / 2 - 0.35, 0.48))
    for x in (-1.4, 1.4):
        box(t, pal, 'steel', (0.06, 0.4, 0.46), (x, D / 2 - 0.35, 0.23))
    # sign on its own pole beside the shelter
    sx = -W / 2 - 0.9
    beam(t, pal, 'steel', (sx, 0, 0), (sx, 0, 3.4), 0.08, segs=6)
    box(t, pal, 'sign', (1.5, 0.06, 0.62), (sx, 0, 3.0))
    for i, ch in enumerate('BUS'):
        x = sx - 0.6 + i * 0.4
        poly(t, pal, 'l_' + ch, [(x, -0.04, 2.75), (x + 0.4, -0.04, 2.75), (x + 0.4, -0.04, 3.25), (x, -0.04, 3.25)], [(0, 3, 2, 1)])
    kit('bus_stop', 'BUS STOP', pal, ['*'])

# ======================================================================== phone booth
if wanted(OPTS, 'phone_booth'):
    reset()
    pal = Palette('phone_booth', seed=49)
    pal.color('alu', (0.74, 0.76, 0.78), noise=0.04, grime=0.2)
    pal.pattern('glass', lambda x, y: (0.50, 0.62, 0.68) if (x + y) % 6 else (0.78, 0.86, 0.90))
    pal.color('blue', (0.10, 0.28, 0.62), noise=0.03)
    pal.color('phone', (0.08, 0.08, 0.09), noise=0.05)
    for ch in 'PHONE':
        pal.pattern('l_' + ch, letter(ch, (1.0, 1.0, 1.0), (0.10, 0.28, 0.62)))
    t = Part('PhoneBooth', (0, 0, 0))
    S, H = 1.1, 2.3
    box(t, pal, 'alu', (S + 0.1, S + 0.1, 0.12), (0, 0, 0.06))
    for x in (-S / 2, S / 2):
        for y in (-S / 2, S / 2):
            box(t, pal, 'alu', (0.08, 0.08, H), (x, y, H / 2))
    box(t, pal, 'glass', (S, 0.04, H - 0.6), (0, S / 2, H / 2 + 0.1))                     # back
    box(t, pal, 'glass', (0.04, S, H - 0.6), (S / 2, 0, H / 2 + 0.1))                     # sides
    box(t, pal, 'glass', (0.04, S, H - 0.6), (-S / 2, 0, H / 2 + 0.1))
    box(t, pal, 'glass', (S * 0.48, 0.04, H - 0.6), (S * 0.24, -S / 2, H / 2 + 0.1))      # folding door, half open
    box(t, pal, 'glass', (S * 0.48, 0.04, H - 0.6), (-S * 0.36, -S / 2 - 0.18, H / 2 + 0.1), rot=(0, 0, -40))
    box(t, pal, 'blue', (S + 0.1, S + 0.1, 0.4), (0, 0, H + 0.2))                          # header
    box(t, pal, 'alu', (S + 0.16, S + 0.16, 0.08), (0, 0, H + 0.44))
    for i, ch in enumerate('PHONE'):
        x = -0.5 + i * 0.2
        poly(t, pal, 'l_' + ch, [(x, -S / 2 - 0.06, H + 0.05), (x + 0.2, -S / 2 - 0.06, H + 0.05),
                                 (x + 0.2, -S / 2 - 0.06, H + 0.35), (x, -S / 2 - 0.06, H + 0.35)], [(0, 3, 2, 1)])
    box(t, pal, 'phone', (0.3, 0.12, 0.45), (0, S / 2 - 0.1, 1.3))
    kit('phone_booth', 'PHONE BOOTH', pal, ['*'])

# ======================================================================== site office trailer
if wanted(OPTS, 'site_trailer'):
    reset()
    pal = Palette('site_trailer', seed=50)
    WHITE = (0.88, 0.88, 0.84)
    pal.pattern('siding', lambda x, y: shade(WHITE, 0.82 if x % 4 == 0 else 1.0))
    pal.pattern('window', lambda x, y: (0.22, 0.30, 0.36) if 3 <= x <= 12 and 5 <= y <= 12 else shade(WHITE, 0.82 if x % 4 == 0 else 1.0))
    pal.pattern('door', lambda x, y: (0.60, 0.62, 0.64) if 4 <= x <= 11 and y <= 13 else shade(WHITE, 0.82 if x % 4 == 0 else 1.0))
    pal.color('roof', (0.62, 0.62, 0.60), noise=0.05)
    pal.color('skirt', (0.30, 0.30, 0.30), noise=0.06, grime=0.4)
    pal.color('steps', (0.50, 0.50, 0.50), noise=0.06)
    pal.color('block', (0.58, 0.56, 0.52), noise=0.1)
    t = Part('SiteTrailer', (0, 0, 0))
    L, W, H, Z0 = 10.0, 3.0, 2.8, 0.6

    box(t, pal, lambda f: 'roof' if f.normal.z > 0.7 else 'siding', (L, W, H), (0, 0, Z0 + H / 2))
    for x in (-3.2, 0.4, 3.4):                                                             # windows along the front
        poly(t, pal, 'window', [(x - 0.7, -W / 2 - 0.02, Z0 + 1.0), (x + 0.7, -W / 2 - 0.02, Z0 + 1.0),
                                (x + 0.7, -W / 2 - 0.02, Z0 + 2.2), (x - 0.7, -W / 2 - 0.02, Z0 + 2.2)], [(0, 3, 2, 1)])
    poly(t, pal, 'door', [(-1.6, -W / 2 - 0.02, Z0), (-0.6, -W / 2 - 0.02, Z0), (-0.6, -W / 2 - 0.02, Z0 + 2.1),
                          (-1.6, -W / 2 - 0.02, Z0 + 2.1)], [(0, 3, 2, 1)])
    for i in range(3):                                                                     # steps to the door
        box(t, pal, 'steps', (1.4, 0.35, Z0 - i * 0.2), (-1.1, -W / 2 - 0.2 - i * 0.35, (Z0 - i * 0.2) / 2))
    box(t, pal, 'skirt', (L - 0.2, W - 0.2, Z0), (0, 0, Z0 / 2))
    for x in (-L / 2 + 0.6, L / 2 - 0.6):
        box(t, pal, 'block', (0.5, W - 0.4, 0.3), (x, 0, 0.15))
    kit('site_trailer', 'SITE OFFICE', pal, ['*'])
