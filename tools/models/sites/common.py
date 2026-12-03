"""Shared helpers for the K4 art scripts (vote props, site kit, landmarks). Runs inside Blender only.

Every script here is run headless and takes its options after `--`:
    Blender -b --factory-startup -P <script> -- [--out DIR] [--previews DIR|none] [--only a,b]
--out      where the GLBs and their JSON sidecars go (default: the tracked folder the script names)
--previews where the 4-view preview sheets go (default: <repo>/previews, which git ignores; `none` skips them)
--only     build only these ids

Frames. Models are authored like every other script in tools/models: metres, Blender Z up, the FRONT faces -Y,
origin at the base centre on the ground. The GLB is exported Y up, so in the game (three.js / glTF frame) x is
to the model's right, y is up and the front faces +Z. Every number written to a sidecar is in that game frame.
"""
import sys, os, json
sys.dont_write_bytecode = True   # keep __pycache__ out of the tree
HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.dirname(HERE)
TOOLS = os.path.dirname(MODELS)
ROOT = os.path.dirname(TOOLS)
sys.path.insert(0, TOOLS)
from lowpoly import *          # noqa: E402,F401  (re-exported for the scripts)
from lowpoly import poly       # noqa: E402
import bpy                     # noqa: E402

FRAME = 'metres; y up; x to the right; the front faces +z; origin at the base centre on the ground'


def args(default_out):
    a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    o = {'out': default_out, 'previews': os.path.join(ROOT, 'previews'), 'only': None}
    i = 0
    while i < len(a):
        k = a[i]
        if k in ('--out', '--previews', '--only') and i + 1 < len(a):
            o[k[2:]] = a[i + 1]
            i += 2
        else:
            raise SystemExit('unknown argument ' + k)
    o['out'] = os.path.abspath(o['out'])
    if o['previews'] == 'none':
        o['previews'] = None
    if o['only']:
        o['only'] = set(o['only'].split(','))
    return o


def wanted(opts, name):
    return not opts['only'] or name in opts['only']


def to_game(v):
    """Blender (x, y, z) -> game (x, y, z)."""
    return (v[0], v[2], -v[1])


def r3(v):
    return [round(float(c), 3) for c in v]


def foot(x0, x1, y0, y1, h):
    """A solid block standing on the ground, given in Blender x/y; returned in game frame as [x0, x1, z0, z1, h]."""
    return [round(x0, 3), round(x1, 3), round(-y1, 3), round(-y0, 3), round(h, 3)]


MAX_COLOURS = 64


def limit_colours(pal, n=MAX_COLOURS):
    """Reduce the palette texture to at most n distinct colours (after lowpoly's 15-bit rounding), so the texture
    really holds <= 64 colours as well as <= 64 swatches. Weighted k-means over the distinct colours, seeded with the
    most frequent ones; each result is snapped to the 15-bit grid. Rewrites the material's packed image in place."""
    import numpy as np
    px = np.round(pal.px[..., :3] * 31) / 31
    flat = px.reshape(-1, 3)
    uniq, inv, counts = np.unique(flat, axis=0, return_inverse=True, return_counts=True)
    inv = inv.reshape(-1)
    if len(uniq) > n:
        w = counts.astype(np.float64)
        cent = uniq[np.argsort(-counts, kind='stable')[:n]].copy()
        for _ in range(12):
            lab = np.argmin(((uniq[:, None, :] - cent[None, :, :]) ** 2).sum(-1), axis=1)
            for k in range(n):
                m = lab == k
                if m.any():
                    cent[k] = (uniq[m] * w[m, None]).sum(0) / w[m].sum()
        lab = np.argmin(((uniq[:, None, :] - cent[None, :, :]) ** 2).sum(-1), axis=1)
        flat = (np.round(cent * 31) / 31)[lab][inv]
    out = pal.px.copy()
    out[..., :3] = flat.reshape(px.shape)
    pal.px[...] = out
    tex = next(nd for nd in pal.material().node_tree.nodes if nd.type == 'TEX_IMAGE')
    old = tex.image
    img = bpy.data.images.new(old.name + '_q', old.size[0], old.size[1], alpha=False)
    img.pixels.foreach_set(out.reshape(-1))
    img.filepath_raw = os.path.join(bpy.app.tempdir, pal.name + '_tex_q.png')
    img.file_format = 'PNG'
    img.save()
    img.pack()
    tex.image = img
    bpy.data.images.remove(old)
    img.name = pal.name + '_tex'
    return len(np.unique(flat, axis=0))


def export(opts, name, pal, sidecar, scale_figure=True):
    """Join, export <out>/<name>.glb and write <out>/<name>.json (the sidecar plus measured numbers)."""
    glb = os.path.join(opts['out'], name + '.glb')
    png = os.path.join(opts['previews'], name + '.png') if opts['previews'] else None
    colours = limit_colours(pal)
    info = finish_and_export(pal, None, glb, png, scale_figure=scale_figure)
    lo, hi = info['min'], info['max']
    meta = {'id': name}
    meta.update(sidecar)
    meta.update({
        'frame': FRAME,
        'tris': info['tris'],
        'kb': info['kb'],
        'swatches': len(pal.cells),
        'colours': colours,
        'min': r3((lo[0], lo[2], -hi[1])),
        'max': r3((hi[0], hi[2], -lo[1])),
        'nodes': sorted(p.name for p in Part.all),
        'built': {'script': os.path.relpath(os.path.abspath(sys.argv[sys.argv.index('-P') + 1]) if '-P' in sys.argv else __file__, ROOT),
                  'blender': bpy.app.version_string},
    })
    with open(os.path.join(opts['out'], name + '.json'), 'w') as f:
        f.write(dumps(meta) + '\n')
    print('BUILT', name, meta['tris'], 'tris', meta['kb'], 'KB', meta['swatches'], 'swatches', colours, 'colours')
    return meta


def dumps(o, ind=0):
    """JSON with short lists kept on one line, so stand/footprint tables stay readable."""
    pad = '  ' * (ind + 1)
    if isinstance(o, dict):
        if not o:
            return '{}'
        return '{\n' + ',\n'.join(pad + json.dumps(k) + ': ' + dumps(v, ind + 1) for k, v in o.items()) + '\n' + '  ' * ind + '}'
    if isinstance(o, list):
        one = json.dumps(o)
        if len(one) <= 100:
            return one
        return '[\n' + ',\n'.join(pad + dumps(v, ind + 1) for v in o) + '\n' + '  ' * ind + ']'
    return json.dumps(o)


def stack(part, pal, color, rings, at=(0, 0), rotz=0, bottom=False, top=False, apex=None):
    """Four-sided lofted shell through rings [(z, size_x, size_y, (off_x, off_y))] (as in tools/models/props.py)."""
    verts, faces = [], []
    for r in rings:
        z, a, b = r[0], r[1], r[2]
        ox, oy = r[3] if len(r) > 3 else (0, 0)
        verts += [(ox - a / 2, oy - b / 2, z), (ox + a / 2, oy - b / 2, z), (ox + a / 2, oy + b / 2, z), (ox - a / 2, oy + b / 2, z)]
    n = len(rings)
    for i in range(n - 1):
        for k in range(4):
            faces.append((4 * i + k, 4 * i + (k + 1) % 4, 4 * i + 4 + (k + 1) % 4, 4 * i + 4 + k))
    if bottom:
        faces.append((3, 2, 1, 0))
    if top:
        faces.append(tuple(4 * (n - 1) + k for k in range(4)))
    if apex:
        verts.append((apex[1], apex[2], apex[0]))
        for k in range(4):
            faces.append((4 * (n - 1) + k, 4 * (n - 1) + (k + 1) % 4, len(verts) - 1))
    return poly(part, pal, color, verts, faces, loc=(at[0], at[1], 0), rot=(0, 0, rotz))


def ring(part, pal, color, cx, cy, rings, segs, phase=0.5, top=False, bottom=False, apex=None, sx=1.0, sy=1.0):
    """Round loft about a vertical axis: rings = [(z, r)], optional flat caps or an apex z. sx/sy squash it."""
    verts, faces = [], []
    for z, r in rings:
        for i in range(segs):
            a = math.radians((i + phase) * 360 / segs)
            verts.append((cx + math.cos(a) * r * sx, cy + math.sin(a) * r * sy, z))
    n = len(rings)
    for k in range(n - 1):
        for i in range(segs):
            a, b = k * segs + i, k * segs + (i + 1) % segs
            faces.append((a, b, b + segs, a + segs))
    if bottom:
        faces.append(tuple(reversed(range(segs))))
    if top:
        faces.append(tuple((n - 1) * segs + i for i in range(segs)))
    if apex is not None:
        verts.append((cx, cy, apex))
        base = (n - 1) * segs
        for i in range(segs):
            faces.append((base + i, base + (i + 1) % segs, len(verts) - 1))
    return poly(part, pal, color, verts, faces)


def beam(part, pal, color, a, b, w, h=None, segs=4):
    """A straight square (or segs-sided) bar from point a to point b, w wide (h tall)."""
    A, B = Vector(a), Vector(b)
    d = B - A
    L = d.length
    q = d.normalized().to_track_quat('Z', 'Y')
    M = Matrix.Translation((A + B) / 2) @ q.to_matrix().to_4x4()
    if segs == 4:
        hh = (h or w) / 2
        ww = w / 2
        vs = [(x, y, z) for z in (-L / 2, L / 2) for x, y in ((-ww, -hh), (ww, -hh), (ww, hh), (-ww, hh))]
    else:
        vs = [(math.cos(2 * math.pi * i / segs) * w / 2, math.sin(2 * math.pi * i / segs) * w / 2, z)
              for z in (-L / 2, L / 2) for i in range(segs)]
    n = 4 if segs == 4 else segs
    faces = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    faces += [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
    verts = [tuple(M @ Vector(v)) for v in vs]
    return poly(part, pal, color, verts, faces)


def shade(rgb, k):
    return tuple(min(1.0, max(0.0, c * k)) for c in rgb)


# 5 x 7 capitals for painted lettering (rows top to bottom).
GLYPHS = {
    'A': ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
    'C': ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
    'D': ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
    'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
    'L': ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
    'M': ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
    'N': ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
    'O': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
    'P': ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
    'S': ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
    'T': ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
    'U': ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
    'V': ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
    'W': ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
    'B': ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
    'I': ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
    'R': ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
    'Y': ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
    'K': ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
    'H': ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
    'G': ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
}


def letter(ch, ink, ground, disc=None):
    """Swatch fn: a capital drawn 2x (10 x 14 px) on `ground`; with disc=rgb the swatch gets a rim of that colour."""
    g = GLYPHS[ch]

    def fn(x, y):
        gx, gy = (x - 3) // 2, (14 - y) // 2   # 2x scale, 3 px margin; y is up in a swatch
        if 0 <= gx < 5 and 0 <= gy < 7 and 1 <= y <= 14 and g[gy][gx] == '1':
            return ink
        if disc is not None and (x - 7.5) ** 2 + (y - 7.5) ** 2 > 6.4 ** 2:
            return disc                       # a coloured rim round the disc
        return ground
    return fn
