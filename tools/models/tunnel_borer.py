"""Tunnel boring machine on its crawler carrier (tier 12). Front is -Y, ground z=0, centred on x=0.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python tools/models/tunnel_borer.py [-- --preview PATH]

Parts: Tracks (root: the carriers and the cradle) > Paint_Shield (the shield; thrusts and noses down) > CutterHead
(spins), Slot_Ornament ; Tracks > Paint_Gantry (the backup train: gantries, conveyor, vent duct, control cabin) > Seat,
Slot_Plate, Slot_Pet.
Paint_* parts take the paint jobs (CFG.paints); Slot_* are empty markers for attachments, unrotated, so their axes are
the machine's: Slot_Plate on the back of the last gantry, Slot_Ornament on top of the shield's front, Slot_Pet on the
operator platform beside the seat.
Clips: 'idle' (only the cutter head turns, slowly), 'dig' (the head turns two full turns while the shield thrusts
forward and noses down into the ground, then draws back; registered last, starts and ends on the rest pose). The game
should loop 'dig' (loopClip), as it does for the Bucket-Wheel."""
import sys, os
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from lowpoly import *

ROOT = os.path.dirname(os.path.dirname(HERE))
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PREVIEW = argv[argv.index('--preview') + 1] if '--preview' in argv else os.path.join(ROOT, 'previews/tunnel_borer.png')
reset()
pal = Palette('tunnel_borer')

TEAL = (0.10, 0.46, 0.43)
TEAL_D = (0.06, 0.30, 0.28)
WHITE = (0.86, 0.86, 0.82)
YEL = (0.93, 0.68, 0.08)
DARK = (0.11, 0.12, 0.14)
STEEL = (0.32, 0.33, 0.36)
STEEL_L = (0.55, 0.56, 0.58)
DIRT = (0.36, 0.27, 0.17)
GLASS = (0.10, 0.16, 0.24)

pal.color('teal', TEAL, grime=0.3)
pal.color('teal_d', TEAL_D, grime=0.3)
pal.color('white', WHITE, grime=0.3)
pal.color('yellow', YEL, grime=0.25)
pal.color('steel', STEEL, noise=0.1, grime=0.4)
pal.color('steel_l', STEEL_L, noise=0.08, grime=0.3)
pal.color('dark', DARK, noise=0.1)
pal.color('roof', (0.42, 0.44, 0.46), noise=0.08)
pal.color('seat', (0.55, 0.12, 0.08), noise=0.06)
pal.color('rubber', (0.07, 0.07, 0.08), noise=0.15)
pal.color('cutter', (0.70, 0.70, 0.68), noise=0.06, grime=0.3)
pal.stripes('tread', (0.10, 0.10, 0.11), (0.27, 0.25, 0.23), width=2, diagonal=False)
pal.stripes('hazard', (0.95, 0.75, 0.05), (0.08, 0.08, 0.08), width=4)
pal.stripes('stairs', (0.50, 0.52, 0.55), (0.14, 0.14, 0.16), width=2, diagonal=False)


def _shield(x, y):    # plated shield: panel seams, a rivet row, a white band, grime underneath
    if y <= 1:
        return DIRT
    if 10 <= y <= 11:
        return WHITE
    if x % 8 == 0 or y == 6:
        return TEAL_D
    if y == 13 and x % 2 == 0:
        return STEEL_L
    return TEAL


pal.pattern('shield', _shield)


def _face(x, y):      # the cutter face seen head on: six spoke slots with muck openings, a hub
    dx, dy = x - 7.5, y - 7.5
    r = math.hypot(dx, dy)
    if r < 1.8:
        return YEL
    if r > 7.0:
        return STEEL
    a = (math.degrees(math.atan2(dy, dx)) + 360) % 60
    if a < 9 or a > 51:
        return YEL
    if 4.5 < r < 6.5 and 22 < a < 38:
        return (0.05, 0.05, 0.06)                    # muck bucket opening
    return (0.40, 0.40, 0.42) if (x + y) % 3 else (0.34, 0.34, 0.36)


pal.pattern('face', _face)


def _gauge(x, y):     # the rim of the head: teeth
    if y >= 12:
        return STEEL_L if x % 4 < 2 else DARK
    return YEL if y > 3 else (0.45, 0.42, 0.38)


pal.pattern('gauge', _gauge)


def _bogies(x, y):
    if y >= 13 or y <= 1:
        return (0.10, 0.10, 0.11)
    cx = (x % 5) - 2
    if cx * cx + (y - 5) * (y - 5) <= 5:
        return (0.42, 0.42, 0.45)
    if 9 <= y <= 11:
        return YEL
    return (0.17, 0.17, 0.19)


pal.pattern('bogies', _bogies)


def _gantry(x, y):    # gantry frame side: white girders with teal bracing
    if y <= 1 or y >= 14 or x <= 1 or x >= 14:
        return WHITE
    if abs(x - y) <= 1:
        return TEAL
    return DARK


pal.pattern('gantry', _gantry)


def _container(x, y):  # equipment containers: ribbed, a door, a label strip
    if y >= 14 or y <= 0:
        return (0.30, 0.30, 0.32)
    if 10 <= x <= 13 and 2 <= y <= 11:
        return (0.62, 0.62, 0.60) if x != 12 or y != 6 else DARK
    if y in (11, 12) and 2 <= x <= 7:
        return YEL
    return WHITE if x % 2 else (0.74, 0.74, 0.71)


pal.pattern('container', _container)


def _cabin(x, y):
    if y <= 2:
        return TEAL_D
    if y >= 14:
        return DARK
    if 6 <= y <= 12 and x % 5 != 0:
        return GLASS
    return WHITE


pal.pattern('cabin', _cabin)


def _belt(x, y):
    if x <= 2 or x >= 13:
        return WHITE
    if y % 4 == 0:
        return (0.22, 0.22, 0.24)
    return DIRT if (x + y) % 3 else (0.08, 0.08, 0.09)


pal.pattern('belt', _belt)


def _grate(x, y):
    return (0.3, 0.31, 0.33) if (x % 4 == 0 or y % 4 == 0) else (0.16, 0.16, 0.18)


pal.pattern('grate', _grate)


def _duct(x, y):      # ventilation duct: yellow fabric with hoops
    return (0.78, 0.56, 0.06) if x % 5 == 0 else YEL


pal.pattern('duct', _duct)


def truss(part, a, b, w0, h0, w1=None, h1=None, n=1, side='gantry', top=None, bot=None):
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


def zcol(top, side):
    return lambda f: top if f.normal.z > 0.7 else side


# ---------------------------------------------------------------- Tracks (root): carriers and cradle
tracks = Part('Tracks', (0, 0, 0))


def crawler(x, yc, L=14.0, W=2.6, H=3.2):
    h = L / 2
    pts = [(-h + 1.4, 0), (h - 1.4, 0), (h, 1.1), (h, 2.3), (h - 0.9, H), (-h + 0.9, H), (-h, 2.3), (-h, 1.1)]
    profile(tracks, pal, 'tread', pts, W, loc=(x, yc, 0), side_color='rubber')
    box(tracks, pal, 'bogies', (W + 0.3, L - 2.8, 2.3), (x, yc, 1.6))


R = 13.5                    # shield radius
AX = 15.2                   # shield axis height
for x in (-8.5, 8.5):
    crawler(x, -1.0, L=20.0, W=3.0, H=3.4)
for y in (28.5, 54.5):         # one pair under each gantry
    for x in (-5.0, 5.0):
        crawler(x, y, L=21.0, W=2.2, H=2.8)
# cradle under the shield: a frame across the front carrier with two curved saddle blocks
box(tracks, pal, zcol('steel_l', 'yellow'), (20.0, 15.0, 1.6), (0, -1.0, 4.2))
for sx in (-1, 1):
    box(tracks, pal, 'yellow', (4.4, 13.0, 3.6), (sx * 6.0, -1.0, 6.7), taper=(0.55, 1), shear=(sx * -1.2, 0))
box(tracks, pal, 'yellow', (6.0, 4.0, 2.0), (0, 9.0, 4.0))                                  # thrust frame foot

# ---------------------------------------------------------------- Shield (thrusts forward, noses down)
PIV = Vector((0, 10.0, 5.0))
shield = Part('Paint_Shield', PIV, tracks)
SY0, SY1 = -12.0, 9.0       # front, back of the shield proper
cyl(shield, pal, 'shield', R, SY1 - SY0, (0, (SY0 + SY1) / 2, AX), axis='Y', segs=16, cap_color='teal_d')
cyl(shield, pal, 'teal_d', R - 0.6, 5.0, (0, SY1 + 2.0, AX), axis='Y', segs=16, cap_color='dark')   # tail skin
cyl(shield, pal, 'hazard', R + 0.15, 0.9, (0, SY0 + 1.0, AX), axis='Y', segs=16, cap_color='teal_d')
for sx in (-1, 1):          # thrust cylinder housings along the flanks
    box(shield, pal, 'steel', (0.9, 10.0, 0.9), (sx * (R - 0.2), 3.0, AX - 1.0))
# erector/back-up hatch on top, and a lamp
box(shield, pal, zcol('roof', 'teal_d'), (4.0, 6.0, 1.2), (0, 3.0, AX + R + 0.3))
box(shield, pal, 'hazard', (0.6, 0.6, 0.9), (0, -1.0, AX + R + 0.4))
Part('Slot_Ornament', (0, -9.0, AX + R), shield)

# ---------------------------------------------------------------- CutterHead
FACE = Vector((0, SY0 - 0.8, AX))
head = Part('CutterHead', FACE, shield)
cyl(head, pal, 'gauge', R + 0.3, 1.6, FACE, axis='Y', segs=16, cap_color='face')
cyl(head, pal, 'yellow', 2.2, 3.0, FACE + Vector((0, -1.6, 0)), axis='Y', segs=8, radius2=0.9, cap_color='steel')   # nose
for k in range(6):          # spokes standing proud of the face, three disc cutters along each
    th = math.radians(k * 60 + 30)
    rv = Vector((math.cos(th), 0, math.sin(th)))
    box(head, pal, 'yellow', (1.0, 0.8, R - 2.4), FACE + Vector((0, -1.15, 0)) + rv * (R / 2 + 0.9),
        rot=(0, 90 - k * 60 - 30, 0))
    for d in (4.5, 8.0, 10.8):
        box(head, pal, 'cutter', (0.9, 0.7, 0.5), FACE + Vector((0, -1.85, 0)) + rv * d, rot=(0, 90 - k * 60 - 30, 0))

# ---------------------------------------------------------------- Gantry (backup train)
gantry = Part('Paint_Gantry', (0, 20.0, 0), tracks)
GZ = 7.5                    # main deck height
for i, (y0, y1) in enumerate(((17.0, 40.0), (43.0, 66.0))):
    yc, L = (y0 + y1) / 2, y1 - y0
    box(gantry, pal, zcol('grate', 'gantry'), (12.0, L, 0.9), (0, yc, GZ))                       # deck
    for sx in (-1, 1):
        for y in (y0 + 1.0, y1 - 1.0):
            box(gantry, pal, 'white', (0.9, 0.9, GZ - 2.8), (sx * 5.0, y, (GZ + 2.8) / 2))   # legs onto the carrier
        box(gantry, pal, 'gantry', (0.5, L, 5.0), (sx * 5.8, yc, GZ + 3.0))                    # side frames
    box(gantry, pal, zcol('roof', 'white'), (12.2, L, 0.6), (0, yc, GZ + 5.7))                  # upper deck
    box(gantry, pal, zcol('roof', 'container'), (4.4, L * 0.45, 3.2), (-3.0, yc - L * 0.2, GZ + 7.6))   # containers
    box(gantry, pal, zcol('roof', 'container'), (4.4, L * 0.3, 3.2), (-3.0, yc + L * 0.3, GZ + 7.6))
# conveyor from behind the shield along the top of the train, tipping off the back over a chute
truss(gantry, (0, 13.0, 9.0), (0, 69.0, GZ + 9.0), 2.2, 1.0, n=4, side='steel', top='belt')
box(gantry, pal, 'steel', (2.6, 3.0, 3.0), (0, 70.0, GZ + 7.6), taper=(0.6, 0.6))
# vent duct from the back to the shield, along the right of the upper deck
cyl(gantry, pal, 'duct', 1.0, 50.0, (3.4, 42.0, GZ + 7.0), axis='Y', segs=6, cap_color='dark')
truss(gantry, (3.4, 17.0, GZ + 7.0), (3.4, 12.0, AX + 3.0), 1.8, 1.8, n=1, side='duct')
# stair from the ground to the main deck
truss(gantry, (6.8, 50.0, 0.2), (6.8, 41.0, GZ), 1.4, 0.4, n=1, side='white', top='stairs', bot='steel')
# operator platform and control cabin on the first gantry, left (+X) side up front
SX, SY, SZ = 4.2, 19.0, GZ + 6.0
box(gantry, pal, zcol('cabin', 'cabin'), (4.0, 5.0, 3.2), (3.4, 24.0, GZ + 7.6))              # control cabin
box(gantry, pal, 'seat', (0.6, 0.55, 0.45), (SX, SY + 0.03, SZ + 0.225))
box(gantry, pal, 'seat', (0.6, 0.14, 0.75), (SX, SY + 0.38, SZ + 0.8))
box(gantry, pal, 'dark', (1.0, 0.35, 0.9), (SX, SY - 1.1, SZ + 0.45))                         # console
box(gantry, pal, 'yellow', (0.1, 4.0, 1.0), (SX + 1.6, SY, SZ + 0.5))                         # guard rail
box(gantry, pal, 'yellow', (3.4, 0.1, 1.0), (SX, SY - 2.0, SZ + 0.5))
Part('Seat', (SX, SY, SZ), gantry)
Part('Slot_Pet', (1.6, 18.6, SZ), gantry)
Part('Slot_Plate', (0, 66.1, GZ + 2.6), gantry)

# ---------------------------------------------------------------- Clips
TURN = 360          # degrees per half loop; six spokes, so any multiple of 60 loops seamlessly
animate('idle', 6.0, {
    'CutterHead': [(0.0, {'rot': (0, 0, 0)}), (1.0, {'rot': (0, 120, 0)})],
}, linear=('CutterHead',))
# dig: two full turns of the head; the shield pushes 2 m forward and tips its nose 3 degrees down so the bottom of
# the head bites the ground, holds, then draws back.
animate('dig', 6.0, {
    'CutterHead': [(0.0, {'rot': (0, 0, 0)}), (1.0, {'rot': (0, 2 * TURN, 0)})],
    'Paint_Shield': [(0.00, {'rot': (0, 0, 0), 'loc': (0, 0, 0)}), (0.40, {'rot': (3, 0, 0), 'loc': (0, -2.0, 0)}),
                     (0.60, {'rot': (3, 0, 0), 'loc': (0, -2.0, 0)}), (1.00, {'rot': (0, 0, 0), 'loc': (0, 0, 0)})],
}, linear=('CutterHead',))

finish_and_export(pal, None, os.path.join(ROOT, 'public/models/tools/tunnel_borer.glb'), PREVIEW)
