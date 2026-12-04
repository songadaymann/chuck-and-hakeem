"""Contact sheet of the busts, and the small renders busts.py writes next to each one (<id>_face.png).

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python tools/models/contact.py -- --in DIR [options]

    --in DIR       where busts.py wrote the GLBs (every <id>.glb and <id>~<variant>.glb there gets a row)
    --out PATH     the sheet (default DIR/contact.png)
    --cell N       pixels per picture (default 256)
    --only a,b     just these rows (ids, variants included as id~name)

    --approval 0   skip the approval pages (on by default)
    --approval_cell N / --per_page N   their cell size (440: five columns = 2200 px) and rows per page (4)

The approval pages DIR/contact-1.png, contact-2.png ...: one row per head (no variants), the source photo from
assets-src/meshy/photos/<id>.jpg (or the scan itself where there is none) beside the bust from the front,
three-quarter, side and from the ground, labelled with the sign's name and the pile id from shared/piles.js.

The detail sheet, one row per bust: front, three-quarter, side, back, from above (the standing surfaces), then the far LOD and the
bobblehead if they are there, then the 96x96 face. The row's name is drawn in the first cell. Workbench renderer
with flat light and the texture's own colours, so what you see is the palette the game gets (the game lights it
with its own Lambert material, so shading differs).

Imported by busts.py (portrait); nothing here runs on import.
"""
import bpy, sys, os, math, struct, zlib
import numpy as np
from mathutils import Vector

BG = (0.86, 0.84, 0.80)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sh = sc.display.shading
    sh.light = 'FLAT'; sh.color_type = 'TEXTURE'
    sc.display.render_aa = '8'
    sc.view_settings.view_transform = 'Standard'
    w = bpy.data.worlds.new('w'); w.color = tuple(((c + 0.055) / 1.055) ** 2.4 for c in BG); sc.world = w   # linear, so it renders as BG
    sc.render.film_transparent = False
    sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGB'
    return sc


def load(path, offset=(0.0, 0.0, 0.0)):
    """Import a GLB; returns its objects (Blender axes: front = -Y)."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    obs = [o for o in bpy.data.objects if o not in before]
    for o in obs:
        if o.parent is None: o.location = Vector(offset) + o.location
    bpy.context.view_layer.update()
    return obs


def bbox(obs):
    pts = [o.matrix_world @ Vector(c) for o in obs if o.type == 'MESH' for c in o.bound_box]
    a = np.array([p[:] for p in pts]); return a.min(0), a.max(0)


def camera(sc, target, yaw, pitch, scale, dist=200.0):
    """Orthographic camera looking at target from yaw (0 = in front of him, + = round to his left) and pitch (+ = from above)."""
    cam = bpy.data.objects.get('cam')
    if cam is None:
        cd = bpy.data.cameras.new('cam'); cd.type = 'ORTHO'; cd.clip_end = 2000
        cam = bpy.data.objects.new('cam', cd); sc.collection.objects.link(cam); sc.camera = cam
    cam.data.ortho_scale = scale
    d = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    cam.location = Vector(target) + d * dist
    cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    return cam


def shoot(sc, path, w, h=None):
    sc.render.resolution_x = w; sc.render.resolution_y = h or w; sc.render.resolution_percentage = 100
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return path


def read_png(path):
    img = bpy.data.images.load(path)
    w, h = img.size; px = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(h, w, 4)[::-1, :, :3]     # row 0 = top


def write_png(path, rgb):
    """rgb: (h, w, 3) floats 0..1, row 0 = top. 8-bit truecolour PNG."""
    a = (np.clip(rgb, 0, 1) * 255 + 0.5).astype(np.uint8); h, w = a.shape[:2]
    raw = b''.join(b'\x00' + a[r].tobytes() for r in range(h))
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    with open(path, 'wb') as fh:
        fh.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def portrait(glb, out, size=96):
    """The face: straight on, the head filling the frame (for the map, boards and the pile sign)."""
    sc = reset(); obs = load(glb)
    head = [o for o in obs if o.name.startswith('Head')]
    lo, hi = bbox(head or obs)
    c = (lo + hi) / 2; span = max(hi[0] - lo[0], hi[2] - lo[2])
    camera(sc, c, 0.0, 0.0, span * 1.08)
    return shoot(sc, out, size)


def label(sc, text, path, w, h):
    """The row's name as its own small render (Blender has a text object; nothing else here draws text)."""
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    cu = bpy.data.curves.new('t', 'FONT'); cu.body = text; cu.align_x = 'CENTER'; cu.align_y = 'CENTER'
    ob = bpy.data.objects.new('t', cu); sc.collection.objects.link(ob)
    ob.rotation_euler = (math.pi / 2, 0, 0)
    mat = bpy.data.materials.new('ink'); mat.diffuse_color = (0.05, 0.05, 0.05, 1); cu.materials.append(mat)
    sc.display.shading.color_type = 'MATERIAL'
    bpy.context.view_layer.update()
    camera(sc, (0, 0, 0), 0.0, 0.0, w / h * 1.2, dist=10)    # ortho_scale spans the wider side: the text is 1 unit high in a strip 1.2 high
    shoot(sc, path, w, h)
    sc.display.shading.color_type = 'TEXTURE'
    return path


VIEWS = [('front', 0.0, 0.08), ('3/4', 0.7, 0.12), ('side', math.pi / 2, 0.05), ('back', math.pi, 0.1), ('top', 0.0, 1.35)]


def row(glb_dir, name, cell, tmp):
    """Pictures of one bust, left to right. Returns a list of (h, w, 3) arrays."""
    pics = []
    sc = reset(); obs = load(os.path.join(glb_dir, name + '.glb'))
    lo, hi = bbox(obs); c = (lo + hi) / 2
    span = max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 1.08
    for vn, yaw, pitch in VIEWS:
        camera(sc, c, yaw, pitch, span)
        pics.append(read_png(shoot(sc, os.path.join(tmp, '%s_%s.png' % (name.replace('~', '-'), vn.replace('/', '')) ), cell)))
    for extra, yaw in (('_far', 0.5), ('_bobble', 0.6)):
        p = os.path.join(glb_dir, name + extra + '.glb')
        if not os.path.exists(p): pics.append(np.full((cell, cell, 3), BG)); continue
        sc = reset(); o2 = load(p); lo, hi = bbox(o2); c2 = (lo + hi) / 2
        camera(sc, c2, yaw, 0.12, max(hi - lo) * 1.1)
        pics.append(read_png(shoot(sc, os.path.join(tmp, '%s%s.png' % (name.replace('~', '-'), extra)), cell)))
    face = os.path.join(glb_dir, name + '_face.png')
    if os.path.exists(face):
        f = read_png(face); k = max(1, cell // f.shape[0])
        f = np.repeat(np.repeat(f, k, 0), k, 1); pad = np.full((cell, cell, 3), BG)
        y0 = (cell - f.shape[0]) // 2; x0 = (cell - f.shape[1]) // 2
        pad[y0:y0 + f.shape[0], x0:x0 + f.shape[1]] = f[:cell, :cell]; pics.append(pad)
    else:
        pics.append(np.full((cell, cell, 3), BG))
    return pics


def sheet(glb_dir, out, cell=256, only=None):
    names = sorted(f[:-4] for f in os.listdir(glb_dir) if f.endswith('.glb') and not f.endswith(('_far.glb', '_bobble.glb')))
    if only: names = [n for n in names if n in only]
    if not names: raise SystemExit('no busts in ' + glb_dir)
    tmp = os.path.join(glb_dir, '_contact'); os.makedirs(tmp, exist_ok=True)
    rows = []
    for n in names:
        pics = row(glb_dir, n, cell, tmp)
        sc = reset(); lab = read_png(label(sc, n, os.path.join(tmp, n.replace('~', '-') + '_label.png'), cell * len(pics), cell // 6))
        rows.append(np.vstack([lab, np.hstack(pics)]))
        print('[contact] row', n, flush=True)
    write_png(out, np.vstack(rows))
    titles = [v[0] for v in VIEWS] + ['far LOD', 'bobble', 'face 96']
    print('[contact] %s: %d rows (%s), columns: %s' % (out, len(rows), ', '.join(names), ', '.join(titles)), flush=True)
    return out


PHOTOS = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'assets-src', 'meshy', 'photos')
PILES = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'shared', 'piles.js')


def pile_names():
    """bust id -> (pile id, name on the sign), from shared/piles.js (a live pile wins over an archived one)."""
    import re
    out = {}
    try: txt = open(PILES).read()
    except OSError: return out
    for m in re.finditer(r"\{ id: '([^']+)'(.*?)bust: \{ id: '([^']+)'", txt, re.S):
        pid, mid, bid = m.groups()
        nm = re.search(r"name: '([^']+)'", mid)
        if bid not in out or 'archived: true' in out[bid][2]: out[bid] = (pid, nm.group(1) if nm else '', mid)
    return {k: v[:2] for k, v in out.items()}


def fit(img, cell):
    """Box-filter a picture down to fit a cell x cell square, centred on the background."""
    h, w = img.shape[:2]; k = max(1, int(math.ceil(max(h, w) / cell)))
    h2, w2 = h // k * k, w // k * k
    small = img[:h2, :w2].reshape(h2 // k, k, w2 // k, k, 3).mean((1, 3))
    pad = np.full((cell, cell, 3), BG); y0 = (cell - small.shape[0]) // 2; x0 = (cell - small.shape[1]) // 2
    pad[y0:y0 + small.shape[0], x0:x0 + small.shape[1]] = small
    return pad


def low_shot(sc, path, cell):
    """A player at 1.7 m, 25 m out and a little to his left, looking up at the head (perspective)."""
    cam = bpy.data.objects['cam']; cam.data.type = 'PERSP'; cam.data.lens = 16
    eye = Vector((9.0, -24.0, 1.7)); tgt = Vector((0, 0, 25))
    cam.location = eye; cam.rotation_euler = (tgt - eye).to_track_quat('-Z', 'Y').to_euler()
    p = read_png(shoot(sc, path, cell)); cam.data.type = 'ORTHO'
    return p


def approval(glb_dir, out_base, cell=440, per_page=4, only=None):
    """The sheet the owner approves: one row per head (no variants): the source photo (or, without one, the scan
    itself), then the game bust from the front, three-quarter, side and from the ground. Pages of per_page rows,
    written as <out_base>-1.png, -2.png ... Returns the paths."""
    names = sorted(f[:-4] for f in os.listdir(glb_dir) if f.endswith('.glb') and '~' not in f and not f.endswith(('_far.glb', '_bobble.glb')))
    if only: names = [n for n in names if n in only]
    tmp = os.path.join(glb_dir, '_contact'); os.makedirs(tmp, exist_ok=True)
    piles = pile_names(); rows = []
    for n in names:
        photo = os.path.join(PHOTOS, n + '.jpg')
        if os.path.exists(photo): src = fit(read_png(photo), cell); what = 'photo'
        else:                     # chuck, hakeem: no photo kept; show the Meshy scan they were built from
            sc = reset(); scan = os.path.join(os.path.dirname(PHOTOS), n + '_source.glb')
            if os.path.exists(scan):
                obs = load(scan); lo, hi = bbox(obs); c = (lo + hi) / 2
                camera(sc, c, 0.0, 0.05, max(hi[0] - lo[0], hi[2] - lo[2]) * 1.05)
                src = read_png(shoot(sc, os.path.join(tmp, n + '_scan.png'), cell)); what = 'scan (no photo)'
            else: src = np.full((cell, cell, 3), BG); what = 'no photo'
        sc = reset(); obs = load(os.path.join(glb_dir, n + '.glb'))
        lo, hi = bbox(obs); c = (lo + hi) / 2; span = max(hi - lo) * 1.05
        pics = [src]
        for vn, yaw, pitch in (('front', 0.0, 0.05), ('34', 0.7, 0.1), ('side', math.pi / 2, 0.03)):
            camera(sc, c, yaw, pitch, span); pics.append(read_png(shoot(sc, os.path.join(tmp, '%s_a%s.png' % (n, vn)), cell)))
        pics.append(low_shot(sc, os.path.join(tmp, n + '_alow.png'), cell))
        pid, nm = piles.get(n, (n, ''))
        text = '%s   pile %s%s     %s, front, 3/4, side, from the ground' % (nm or n.upper(), pid, '' if pid == n else ' (bust %s)' % n, what)
        sc = reset(); lab = read_png(label(sc, text, os.path.join(tmp, n + '_alabel.png'), cell * len(pics), cell // 11))
        rows.append(np.vstack([lab, np.hstack(pics)])); print('[contact] approval row', n, flush=True)
    paths = []
    for i in range(0, len(rows), per_page):
        p = '%s-%d.png' % (out_base, i // per_page + 1); write_png(p, np.vstack(rows[i:i + per_page])); paths.append(p)
    print('[contact] approval pages: %s (%d heads, %d px wide)' % (', '.join(paths), len(rows), cell * 5), flush=True)
    return paths


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    o = {}; i = 0
    while i < len(argv): o[argv[i].lstrip('-')] = argv[i + 1]; i += 2
    if 'in' not in o: raise SystemExit(__doc__)
    only = o['only'].split(',') if o.get('only') else None
    sheet(o['in'], o.get('out') or os.path.join(o['in'], 'contact.png'), int(o.get('cell', 256)), only)
    if o.get('approval', '1') != '0':
        approval(o['in'], os.path.join(o['in'], 'contact'), int(o.get('approval_cell', 440)), int(o.get('per_page', 4)), only)


if __name__ == '__main__':
    main()
