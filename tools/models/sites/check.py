#!/usr/bin/env python3
"""Check the K4 art: vote props (public/models/events/) and site landmarks and kit (public/models/sites/).

    python3 tools/models/sites/check.py [--dir public/models] [--sites ny,pa,nv]

Plain Python 3 (standard library only) plus `node` to read shared/props.js and shared/piles.js. It reads each GLB
itself, so it checks what the game will load, not what the build script meant to write. Exit 0 when all pass.

Per file (every *.glb in events/ and sites/ needs a <id>.json sidecar beside it):
  - budgets: landmark <= 4,000 triangles; prop and kit <= 1,500; one texture <= 128 x 128 and one material;
    "<= 64 colours" is read both ways and both must hold: <= 64 swatches (palette entries: the 16 px cells of the
    8 x 8 palette texture that the UVs use) and <= 64 distinct texel colours in the texture itself
  - the sidecar's id, class, tris, swatches, colours and node list agree with the GLB
  - nothing called a ballot box anywhere (DECISIONS 1): file names, node names, sidecar text
props (events/):
  - the id is in PROP_SHAPES; sidecar `stand` and `title` equal PROP_SHAPES[id].parts / .title exactly
  - the mesh sits on that stand: nowhere does the mesh rise more than 0.6 m above the stand (0.6 m of slack at the
    stand's edges), at least 85% of each part's top is within 0.6 m (or 5% of its height) of the mesh top, nothing
    stands outside it, and the mesh fills its bounding box (all at L = 1)
  - `title_spot.at` is where the 'Title' node is
landmarks (sites/, class landmark): `site` is a site id in shared/piles.js; every ground-level vertex (y < 3 m) lies
  inside a `footprint` block (1 m slack); the opening sites (--sites, default ny,pa,nv) each have one
kit (sites/, class kit): `use` lists site ids or '*'; title_spot (if any) is where the 'Title' node is
and the release-one set exists: props bill chair gavel can, and the kit pieces listed in KIT below.
"""
import json, struct, sys, os, math, subprocess, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
BUDGET = {'landmark': 4000, 'prop': 1500, 'kit': 1500}
MAX_SWATCHES, MAX_TEX = 64, 128
PROPS_R1 = ['bill', 'chair', 'gavel', 'can']
KIT = ['pine', 'saguaro', 'joshua_tree', 'desert_rock', 'scrub', 'fence', 'site_sign', 'bus_stop', 'phone_booth', 'site_trailer']
TOL, EDGE, COVER = 0.6, 0.6, 0.85


# ------------------------------------------------------------------------------------------------- GLB reading
COMP = {5120: ('b', 1), 5121: ('B', 1), 5122: ('h', 2), 5123: ('H', 2), 5125: ('I', 4), 5126: ('f', 4)}
NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def read_glb(path):
    data = open(path, 'rb').read()
    magic, ver, length = struct.unpack_from('<4sII', data, 0)
    if magic != b'glTF' or ver != 2:
        raise ValueError('not a glTF 2 binary')
    off, js, bin_ = 12, None, b''
    while off < length:
        n, kind = struct.unpack_from('<II', data, off)
        chunk = data[off + 8:off + 8 + n]
        if kind == 0x4E4F534A:
            js = json.loads(chunk)
        elif kind == 0x004E4942:
            bin_ = chunk
        off += 8 + n
    return js, bin_


def accessor(js, bin_, i):
    a = js['accessors'][i]
    bv = js['bufferViews'][a['bufferView']]
    fmt, size = COMP[a['componentType']]
    nc = NCOMP[a['type']]
    stride = bv.get('byteStride') or size * nc
    base = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    out = []
    for k in range(a['count']):
        v = struct.unpack_from('<' + fmt * nc, bin_, base + k * stride)
        if a.get('normalized'):
            m = {5121: 255.0, 5123: 65535.0, 5120: 127.0, 5122: 32767.0}[a['componentType']]
            v = tuple(c / m for c in v)
        out.append(v if nc > 1 else v[0])
    return out


def mat_mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]


def node_matrix(n):
    if 'matrix' in n:
        m = n['matrix']
        return [[m[c * 4 + r] for c in range(4)] for r in range(4)]
    tx, ty, tz = n.get('translation', (0, 0, 0))
    x, y, z, w = n.get('rotation', (0, 0, 0, 1))
    sx, sy, sz = n.get('scale', (1, 1, 1))
    R = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
         [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
         [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
    return [[R[0][0] * sx, R[0][1] * sy, R[0][2] * sz, tx], [R[1][0] * sx, R[1][1] * sy, R[1][2] * sz, ty],
            [R[2][0] * sx, R[2][1] * sy, R[2][2] * sz, tz], [0, 0, 0, 1]]


def png_info(b):
    """(width, height, distinct colours) of an 8-bit RGB/RGBA non-interlaced PNG."""
    if b[:8] != b'\x89PNG\r\n\x1a\n':
        return None
    off, idat, w = 8, b'', 0
    while off < len(b):
        n, = struct.unpack_from('>I', b, off)
        kind = b[off + 4:off + 8]
        body = b[off + 8:off + 8 + n]
        if kind == b'IHDR':
            w, h, depth, ctype, _, _, inter = struct.unpack('>IIBBBBB', body)
        elif kind == b'IDAT':
            idat += body
        off += 12 + n
    bpp = {2: 3, 6: 4}.get(ctype)
    if depth != 8 or not bpp or inter:
        return w, h, None
    raw, rows, prev, p = zlib.decompress(idat), [], bytearray(w * bpp), 0
    for _ in range(h):
        f, line = raw[p], bytearray(raw[p + 1:p + 1 + w * bpp])
        p += 1 + w * bpp
        for i in range(len(line)):
            a = line[i - bpp] if i >= bpp else 0
            c = prev[i - bpp] if i >= bpp else 0
            u = prev[i]
            if f == 1:
                line[i] = (line[i] + a) & 255
            elif f == 2:
                line[i] = (line[i] + u) & 255
            elif f == 3:
                line[i] = (line[i] + (a + u) // 2) & 255
            elif f == 4:
                pa, pb, pc = abs(u - c), abs(a - c), abs(a + u - 2 * c)
                line[i] = (line[i] + (a if pa <= pb and pa <= pc else (u if pb <= pc else c))) & 255
        rows.append(bytes(line))
        prev = line
    cols = {r[i:i + 3] for r in rows for i in range(0, len(r), bpp)}
    return w, h, len(cols)


def load(path):
    js, bin_ = read_glb(path)
    nodes = js.get('nodes', [])
    world = {}

    def walk(i, M):
        W = mat_mul(M, node_matrix(nodes[i]))
        world[i] = W
        for c in nodes[i].get('children', []):
            walk(c, W)
    I4 = [[1 if r == c else 0 for c in range(4)] for r in range(4)]
    for root in js['scenes'][js.get('scene', 0)]['nodes']:
        walk(root, I4)
    tris, cells = [], set()
    for i, n in enumerate(nodes):
        if 'mesh' not in n or i not in world:
            continue
        W = world[i]
        for prim in js['meshes'][n['mesh']]['primitives']:
            if prim.get('mode', 4) != 4:
                raise ValueError('non-triangle primitive')
            pos = [tuple(sum(W[r][k] * v[k] for k in range(3)) + W[r][3] for r in range(3))
                   for v in accessor(js, bin_, prim['attributes']['POSITION'])]
            idx = accessor(js, bin_, prim['indices']) if 'indices' in prim else list(range(len(pos)))
            tris += [(pos[idx[k]], pos[idx[k + 1]], pos[idx[k + 2]]) for k in range(0, len(idx), 3)]
            if 'TEXCOORD_0' in prim['attributes']:
                uv = accessor(js, bin_, prim['attributes']['TEXCOORD_0'])
                for k in range(0, len(idx), 3):   # a face's swatch is the cell its UV centre falls in
                    u = sum(uv[idx[k + j]][0] for j in range(3)) / 3
                    v = sum(uv[idx[k + j]][1] for j in range(3)) / 3
                    cells.add((int(u * 8), int(v * 8)))
    images = []
    for im in js.get('images', []):
        bv = js['bufferViews'][im['bufferView']]
        images.append(png_info(bin_[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']]))
    named = {n.get('name'): tuple(world[i][r][3] for r in range(3)) for i, n in enumerate(nodes) if i in world}
    return {'tris': tris, 'cells': cells, 'images': images, 'materials': len(js.get('materials', [])), 'nodes': named}


# ------------------------------------------------------------------------------------------------- stand geometry
def part_top(p, x, z):
    if 'box' in p:
        x0, x1, z0, z1 = p['box']
        return p['h'] if x0 <= x <= x1 and z0 <= z <= z1 else -math.inf
    cx, cz, r = p['cyl']
    return p['h'] if (x - cx) ** 2 + (z - cz) ** 2 < r * r else -math.inf


def stand_top(parts, x, z):   # = propTop(id, x, z, 1) in shared/props.js
    return max([part_top(p, x, z) for p in parts] + [-math.inf])


def inside_inset(p, x, z, m):
    if 'box' in p:
        x0, x1, z0, z1 = p['box']
        return x0 + m <= x <= x1 - m and z0 + m <= z <= z1 - m
    cx, cz, r = p['cyl']
    return (x - cx) ** 2 + (z - cz) ** 2 < (r - m) ** 2


class Heights:
    """Highest mesh point straight above (x, z), from a 2 m bucket grid of triangles (game frame: y up)."""

    def __init__(self, tris):
        self.b = {}
        for t in tris:
            xs, zs = [p[0] for p in t], [p[2] for p in t]
            for i in range(math.floor(min(xs) / 2), math.floor(max(xs) / 2) + 1):
                for k in range(math.floor(min(zs) / 2), math.floor(max(zs) / 2) + 1):
                    self.b.setdefault((i, k), []).append(t)

    def top(self, x, z):
        best = -math.inf
        for a, b, c in self.b.get((math.floor(x / 2), math.floor(z / 2)), ()):
            d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2])
            if abs(d) < 1e-12:
                continue
            l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d
            l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d
            l3 = 1 - l1 - l2
            if min(l1, l2, l3) < -1e-9:
                continue
            best = max(best, l1 * a[1] + l2 * b[1] + l3 * c[1])
        return best


def check_stand(m, parts, errs, info):
    H = Heights(m['tris'])
    xs = [p[0] for t in m['tris'] for p in t]
    ys = [p[1] for t in m['tris'] for p in t]
    zs = [p[2] for t in m['tris'] for p in t]
    sx0 = min(p['box'][0] if 'box' in p else p['cyl'][0] - p['cyl'][2] for p in parts)
    sx1 = max(p['box'][1] if 'box' in p else p['cyl'][0] + p['cyl'][2] for p in parts)
    sz0 = min(p['box'][2] if 'box' in p else p['cyl'][1] - p['cyl'][2] for p in parts)
    sz1 = max(p['box'][3] if 'box' in p else p['cyl'][1] + p['cyl'][2] for p in parts)
    hmax = max(p['h'] for p in parts)
    for name, got, want in (('min x', min(xs), sx0), ('max x', max(xs), sx1), ('min z', min(zs), sz0), ('max z', max(zs), sz1)):
        if abs(got - want) > 0.75:
            errs.append(f'mesh {name} {got:.2f} vs stand {want:.2f} (more than 0.75 m apart)')
    if max(ys) > hmax + TOL:
        errs.append(f'mesh top {max(ys):.2f} above the stand top {hmax}')
    if min(ys) < -0.1:
        errs.append(f'mesh goes {min(ys):.2f} m below the ground')
    step, over, worst = 0.5, 0, (0, None)
    hits = [[0, 0] for _ in parts]
    x = math.floor(sx0) - 2
    while x <= sx1 + 2:
        z = math.floor(sz0) - 2
        while z <= sz1 + 2:
            t = H.top(x, z)
            near = max(stand_top(parts, x + dx, z + dz) for dx in (-EDGE, 0, EDGE) for dz in (-EDGE, 0, EDGE))
            limit = (near if near > -math.inf else 0.0) + TOL
            if t > limit:
                over += 1
                if t - limit > worst[0]:
                    worst = (t - limit, (x, z))
            top = stand_top(parts, x, z)
            for i, p in enumerate(parts):
                if inside_inset(p, x, z, EDGE) and top == p['h']:
                    hits[i][1] += 1
                    if t >= p['h'] - max(TOL, 0.05 * p['h']):
                        hits[i][0] += 1
            z += step
        x += step
    if over:
        errs.append(f'mesh rises above the stand at {over} sample points (worst {worst[0]:.2f} m too high at x,z={worst[1]})')
    cov = []
    for p, (good, n) in zip(parts, hits):
        f = good / n if n else 0.0
        cov.append(round(f, 3))
        if f < COVER:
            errs.append(f'stand part {json.dumps(p)}: mesh covers only {f:.0%} of its top (need {COVER:.0%})')
    info['cover'] = cov


# ------------------------------------------------------------------------------------------------- main
def shared():
    code = ("const p = await import(process.argv[1]); const s = await import(process.argv[2]);"
            "console.log(JSON.stringify({ props: p.PROP_SHAPES, sites: s.SITES.map((x) => x.id) }));")
    url = lambda f: 'file://' + os.path.join(ROOT, f)
    out = subprocess.run(['node', '--input-type=module', '-e', code, url('shared/props.js'), url('shared/piles.js')],
                         capture_output=True, text=True, cwd=ROOT)
    if out.returncode:
        raise SystemExit('could not read shared/props.js / shared/piles.js:\n' + out.stderr)
    return json.loads(out.stdout)


def same(a, b):
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(a - b) < 1e-9
    return a == b


def near3(a, b, tol=0.02):
    return all(abs(x - y) <= tol for x, y in zip(a, b))


def main(argv):
    d, sites_open = os.path.join(ROOT, 'public/models'), ['ny', 'pa', 'nv']
    i = 0
    while i < len(argv):
        if argv[i] == '--dir':
            d = os.path.abspath(argv[i + 1]); i += 2
        elif argv[i] == '--sites':
            sites_open = [s for s in argv[i + 1].split(',') if s]; i += 2
        else:
            raise SystemExit(__doc__)
    sh = shared()
    shapes, site_ids = sh['props'], set(sh['sites'])
    failures, seen, rows = 0, {}, []
    for sub, classes in (('events', {'prop'}), ('sites', {'landmark', 'kit'})):
        folder = os.path.join(d, sub)
        names = sorted(os.listdir(folder)) if os.path.isdir(folder) else []
        for f in names:
            stem, ext = os.path.splitext(f)
            errs, info = [], {}
            if 'ballot' in f.lower():
                errs.append('a ballot box is cut (DECISIONS 1)')
            if ext == '.json':
                if not os.path.exists(os.path.join(folder, stem + '.glb')):
                    errs.append('sidecar with no GLB')
                if errs:
                    rows.append((sub + '/' + f, '-', errs, info))
                    failures += 1
                continue
            if ext != '.glb':
                continue
            side_path = os.path.join(folder, stem + '.json')
            if not os.path.exists(side_path):
                rows.append((sub + '/' + f, '-', ['no sidecar ' + stem + '.json'], info))
                failures += 1
                continue
            sc_text = open(side_path).read()
            sc = json.loads(sc_text)
            m = load(os.path.join(folder, f))
            cls = sc.get('class')
            seen.setdefault(cls, {})[stem] = sc
            if ('ballot' in sc_text.lower() or any('ballot' in (n or '').lower() for n in m['nodes'])) and not errs:
                errs.append('a ballot box is cut (DECISIONS 1)')
            if sc.get('id') != stem:
                errs.append(f'sidecar id {sc.get("id")!r} is not the file name')
            if cls not in classes:
                errs.append(f'class {cls!r} does not belong in {sub}/')
            n = len(m['tris'])
            info.update(tris=n, swatches=len(m['cells']))
            if cls in BUDGET and n > BUDGET[cls]:
                errs.append(f'{n} triangles, budget {BUDGET[cls]}')
            if sc.get('tris') != n:
                errs.append(f'sidecar says {sc.get("tris")} triangles, the GLB has {n}')
            if len(m['cells']) > MAX_SWATCHES:
                errs.append(f'{len(m["cells"])} swatches used, budget {MAX_SWATCHES}')
            if len(m['cells']) > sc.get('swatches', 0):
                errs.append(f'uses {len(m["cells"])} swatches but the sidecar declares {sc.get("swatches")}')
            if len(m['images']) != 1 or m['materials'] != 1:
                errs.append(f'{len(m["images"])} textures and {m["materials"]} materials (want one of each)')
            for im in m['images']:
                if not im or im[0] > MAX_TEX or im[1] > MAX_TEX:
                    errs.append(f'texture {im and im[:2]} is over {MAX_TEX} x {MAX_TEX} or not a PNG')
                elif im[2] is None:
                    errs.append('texture is not an 8-bit RGB/RGBA PNG, so its colours cannot be counted')
                else:
                    info['colours'] = im[2]
                    if im[2] > MAX_SWATCHES:
                        errs.append(f'texture holds {im[2]} colours, budget {MAX_SWATCHES}')
                    if sc.get('colours') != im[2]:
                        errs.append(f'sidecar says {sc.get("colours")} colours, the texture has {im[2]}')
            if sorted(k for k in m['nodes'] if k) != sorted(sc.get('nodes', [])):
                errs.append(f'nodes {sorted(k for k in m["nodes"] if k)} differ from the sidecar {sc.get("nodes")}')
            spot = sc.get('title_spot')
            if spot:
                at = m['nodes'].get('Title')
                if at is None or not near3(at, spot['at']):
                    errs.append(f'title_spot {spot["at"]} is not at the Title node {at}')
            if cls == 'prop':
                s = shapes.get(stem)
                if not s:
                    errs.append(f'{stem!r} is not in PROP_SHAPES (shared/props.js)')
                else:
                    if not same(sc.get('stand'), s['parts']):
                        errs.append(f'sidecar stand {json.dumps(sc.get("stand"))} != PROP_SHAPES.{stem}.parts {json.dumps(s["parts"])}')
                    if sc.get('title') != s['title']:
                        errs.append(f'title {sc.get("title")!r} != PROP_SHAPES.{stem}.title {s["title"]!r}')
                    if not spot:
                        errs.append('no title_spot')
                    check_stand(m, s['parts'], errs, info)
            elif cls == 'landmark':
                if sc.get('site') not in site_ids:
                    errs.append(f'site {sc.get("site")!r} is not in SITES (shared/piles.js)')
                fp = sc.get('footprint') or []
                if not fp or any(len(b) != 5 for b in fp):
                    errs.append('footprint must be a list of [x0, x1, z0, z1, h]')
                else:
                    loose = [p for t in m['tris'] for p in t if p[1] < 3.0 and not any(
                        b[0] - 1 <= p[0] <= b[1] + 1 and b[2] - 1 <= p[2] <= b[3] + 1 for b in fp)]
                    if loose:
                        errs.append(f'{len(loose)} ground-level vertices outside the footprint, e.g. {tuple(round(c, 2) for c in loose[0])}')
            elif cls == 'kit':
                use = sc.get('use')
                if not isinstance(use, list) or not use or any(u != '*' and u not in site_ids for u in use):
                    errs.append(f'use {use!r} must list site ids or "*"')
            failures += bool(errs)
            rows.append((sub + '/' + f, cls, errs, info))
    missing = [('events/' + p + '.glb', 'a release-one vote prop') for p in PROPS_R1 if p not in seen.get('prop', {})]
    missing += [('sites/' + k + '.glb', 'a site kit piece') for k in KIT if k not in seen.get('kit', {})]
    have = {sc.get('site') for sc in seen.get('landmark', {}).values()}
    missing += [('sites/<' + s + ' landmark>', f'a landmark for the opening site {s}') for s in sites_open if s not in have]
    for path, cls, errs, info in rows:
        status = 'FAIL' if errs else 'ok  '
        extra = ' '.join(f'{k}={v}' for k, v in info.items())
        print(f'{status} {path:34} {cls or "-":9} {extra}')
        for e in errs:
            print('       - ' + e)
    for path, why in missing:
        print(f'FAIL {path:34} missing: {why}')
    failures += len(missing)
    print(f'\n{len(rows)} files, {failures} failing' + ('' if failures else ': all K4 art checks pass'))
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
