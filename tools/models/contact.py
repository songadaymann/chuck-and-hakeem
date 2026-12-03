"""Contact sheet of the busts, and the small renders busts.py writes next to each one (<id>_face.png).

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python tools/models/contact.py -- --in DIR [options]

    --in DIR       where busts.py wrote the GLBs (every <id>.glb and <id>~<variant>.glb there gets a row)
    --out PATH     the sheet (default DIR/contact.png)
    --cell N       pixels per picture (default 256)
    --only a,b     just these rows (ids, variants included as id~name)

One row per bust: front, three-quarter, side, back, from above (the standing surfaces), then the far LOD and the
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


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    o = {}; i = 0
    while i < len(argv): o[argv[i].lstrip('-')] = argv[i + 1]; i += 2
    if 'in' not in o: raise SystemExit(__doc__)
    sheet(o['in'], o.get('out') or os.path.join(o['in'], 'contact.png'), int(o.get('cell', 256)), o['only'].split(',') if o.get('only') else None)


if __name__ == '__main__':
    main()
