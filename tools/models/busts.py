"""The real busts: public/models/world/<id>.glb, one per head file in tools/models/heads/, each from a Meshy scan.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python-exit-code 1 --python tools/models/busts.py -- [options]
    tools/models/busts_all.sh does all of it (every head, variants, contact sheet) into a scratch folder.

    --all                 every head file (the default)
    --only a,b            just these heads (ids = head file names)
    --heads DIR           another folder of head files (default tools/models/heads)
    --variants            also build each head file's variants, as <id>~<variant>.glb (+ sidecar, face); never installed
    --no-extras           skip <id>_far.glb and <id>_bobble.glb
    --no-face             skip <id>_face.png (it is rendered by tools/models/contact.py)
    --no-arms             leave out Arm_L / Arm_R (src/plugins/giants.js copes without them)
    --tex 256             side of the square texture in pixels (256; 512 is the most the look allows)
    --tris-head N / --tris-torso N   override the triangle budgets in the head files
    --src-<id> PATH       another scan for that head (default: its "src", else assets-src/meshy/<id>_source.glb)
    --out DIR             where everything goes (default: public/models/world; tests and trials use a scratch folder)
    --debug DIR           also write the texture atlas as <id>_atlas.png and a few numbers there
    --set key=number      try another value for one of the numbers in the head file (repeatable), e.g. --set head_scale=1.3

PER HEAD, written to --out:
  <id>.glb          the bust (contract below)
  <id>.json         sidecar (tracked): sha256 and rev of the GLB, Blender version, triangles and points per node, box,
                    head pivot/width/crown and allowed nod, jaw/nose/eye heights, shoulder width, the standing map against
                    the server's surfaces, the neck check (`neck.outside` must be 0 for a new head), and the extras below
  <id>_far.glb      far LOD (170 to 600 m): one mesh, under 500 triangles, its own 64-pixel texture
  <id>_face.png     96x96 portrait, straight on (map, boards, sign)
  <id>_bobble.glb   bobblehead: the body at half size on a round base, the full-size head as 'Head' (springs on its pivot)
For chuck and hakeem the run also checks the rebuilt GLB against private-assets.json (sha256; failing that, the same
triangle and point counts and a box within 1 mm) and exits 1 if it differs.

VARIANTS (the clothing and hair the first two men do not have; keys in the head file, tried on Hakeem's scan in
heads/hakeem.json): outfit.tie=false paints the tie out (open collar, blouse); outfit.jacket=[r,g,b] recolours the suit
(sweater, hoodie, no jacket); hair.colour recolours the hair above a hairline; face_low keeps triangles on the lower face
(beards); nod narrows the nod the game should allow. Keys are listed and checked in KEYS below.

SENATOR SCANS (the six of 2026-12-03; keys off when absent, so chuck and hakeem build byte-identical):
  scan_scale the scan is scaled up about its origin before anything else, so a full-body scan (brown-oh, his head half
             the size of a bust scan's) matches the scan-unit numbers built into this file (stub, swatches, tolerances).
  crop       the scan is cut down before anything else (its cut-down copy is cached under its own name). Half-spaces
             [px,py,pz, nx,ny,nz] keep the side the normal points to; {"box": [...]} drops what is inside. Only the
             biggest piece left is kept. A crop under the chest makes the scan's bottom rim, and step 7 builds the
             rest as a plain jacket: crossed arms (kelly-az, blumenthal-ct) and a full body leaning on a block
             (brown-oh) are cut off this way. The colours are then traced on the cropped scan, so nothing removed can
             colour what is left. For a tilted crop raise rim_tol.
  keep       hair or a beard that hangs below the neck cut stays on the head: triangles under the cut inside a box
             (and, with "at", close in colour to the scan there, within "tol") join the head if they touch it. The
             torso keeps a hole there, capped. The head's bottom edge is then not flat: raise ring_tol (0.12 to 0.25)
             so it is still taken as the neck ring; its pivot is worked out from the part of the edge on the cut.
             A goatee or short beard usually needs no keep: tilt neck_n more steeply (fetterman-pa) so the cut passes
             under it at the front and over the collar at the back.
  env_lid    while the head is wrapped (envelope), its neck is closed with a lid on the cut, so rays from below stop
             there instead of reaching the inside of the neck; without it the wrapped head's edge rode up to 0.12 above
             the cut on every new scan and no neck ring was found. Every new head file sets it.
  collar_at  the colour the cut clips on the head's lowest edge (tucked in and painted as neck): default shirt_at;
             set it on a jacket's standing collar or a blouse when there is no shirt collar (cortezmasto-nv).
  A woman's jacket with an open neck and no tie: vee null, tie_tip null (the front below the scan then carries the
  rim's own colours straight down: her top between the open jacket's edges), collar_at on her collar.
  head_scale: choose it so the build's layout line says the body slid up about 1 m against the collar (Head pivot near
  y=25): a bigger head puts the pivot lower, the collar sinks into the body and the shoulders rise into horns.

Sources (git-ignored): assets-src/meshy/chuck_source.glb  = "Meshy_AI_Capitol_Address"  (1.47 M triangles, microphone)
                       assets-src/meshy/hakeem_source.glb = "Meshy_AI_Statesman_in_Blue" (377 k triangles)
The old box-built placeholders are still made by tools/models/giants.py, which now writes to assets-src/placeholder/.

WHAT COMES OUT (the contract with the game: shared/config.js `giant`, shared/grid.js floorAt, src/main.js, src/plugins/giants.js)
  glTF, metres, Y up, front faces +Z, standing on y=0, 36 m to the top of the head.
  Root node 'Chuck' / 'Hakeem' = torso mesh. Children: 'Head' (origin at the base of the neck, on the root's vertical axis:
  the game turns and nods it), 'Arm_L' (+X) and 'Arm_R' (-X) (origin at the ELBOW: the game swings them about X, so the
  forearms paddle; the upper arms are the scan's own, or the jacket's sides).
  The server lets players stand on a circle r 4.5 at y=35.5 (the head) and an ellipse 11 x 4.5 at y=24 (the shoulders),
  so the head is laid out about 10 m wide with its crown at exactly 36, and the shoulders 22 m across with their ridge
  just over 24. The build prints a map of how the mesh sits against those surfaces.
  One 8-bit palette PNG, one material (metal 0, rough 1, single sided), no normal or metal maps; about 4,200 triangles
  and 160 KB a man. The game swaps the material for a Lambert one with nearest-neighbour filtering (src/ps1.js).

HOW (everything runs in the scan's own space until `layout`; Blender axes: X = his left, -Y = front, Z = up)
  1 load      import, weld, drop loose shells (Chuck's microphone is a separate shell: deleting it leaves a clean tie).
  2 mid       collapse to ~100 k triangles once (cached in assets-src/meshy/cache/) so the cutting is quick.
  3 split     cut the head off along a tilted plane just above the shirt collar; drop the scan's flat underside.
  4 low       wrap the head in one clean skin (`envelope`: spectacle frames and stray hair become ridges on it), iron
              the hair flat, then collapse head and torso to their budgets with a vertex weight that keeps triangles
              on the face and on the collar, tie and lapels.
  5 seal      the neck goes on down inside the collar as a funnel to a point under the pivot (so the head can turn a
              full radian and tip back 0.6 with no gap and no edge showing); holes are capped.
  6 layout    to game metres. The head, neck and shirt collar are scaled up together about the neck (head_scale) and
              blend into shoulders of natural size. The body far from the collar is squared to the front, squashed a
              little front to back, and slid so the shoulders' ridge sits on y=24 under the root's axis (in effect he
              shrugs and stands straighter). The skull is brought over the neck; its dome keeps its own shape except
              where it falls more than stand_gap under the server's flat standing circle (see layout).
  7 extend    the scan stops at the chest or waist: its bottom rim is extruded to y=0 as a tapering jacket.
  8 arms      forearm, cuff and fist per side, hinged at the elbow.
  9 unwrap    fresh UVs (minimum-stretch): head front, head back, torso front, torso back, the rest; the face gets
              most of the pixels.
 10 bake      every texel is traced back to the ORIGINAL scan (through the position it had before step 6) and takes the
              scan's base colour there; made-up surfaces are smeared from the nearest rim of the scan (the jacket:
              with the shirt's V closed and the tie brought to a point) or painted (neck, arms, caps, Chuck's eyes).
 11 write     palette PNG + GLB by hand (no exporter involved), then the report. Normals are written to suit the game's
              light, which has almost nothing coming from below: the head is smooth with nothing pointing far down,
              and the neck's funnel and the hole it stands in are shaded as the neck's wall.

AFTER A REBUILD raise bust.v in shared/piles.js (and the ?v= on the model's address in the client; the files are cached
for a day) when the sidecar's glb.rev changed, and look at him in the game: buried, dug out, head turned and tipped back (the build prints how the neck holds at the extremes).
"""
import bpy, bmesh, sys, os, math, json, struct, zlib, time
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SRC_DIR = os.path.join(ROOT, 'assets-src', 'meshy')
OUT_DIR = os.path.join(ROOT, 'public', 'models', 'world')

# The game's numbers (shared/config.js `giant`). Do not change them here: the live server uses the same ones.
G = dict(height=36.0, shoulderY=24.0, torsoRX=11.0, torsoRZ=4.5, headR=4.5)
HEAD_CREASE = 180  # degrees: edges on the head sharper than this are shaded as creases. 180 = none: the folds beside the nostrils, shaded hard, drew a black gash under the nose
RIDGE_OVER = 0.5   # the shoulders' ridge is put this far above y=24: shoulders slope, so the ridge sinks players to the ankle and the slopes float them less

HEADS_DIR = os.path.join(HERE, 'heads')

# The keys of a head file (tools/models/heads/<id>.json), one per bust. Lengths marked (scan) are in the scan's own units
# (the busts are about 1.9 wide); the rest are game metres. A key not listed here is refused, so a typo cannot pass
# silently. 'req' = every head file must have it.
KEYS = {
    # who
    'id': 'req: the bust id = the file name = the output name (<id>.glb); shared/piles.js bust.id points at it',
    'node': 'req: name of the root node (the torso)',
    'src': 'the scan, relative to the repo (default assets-src/meshy/<id>_source.glb; git-ignored)',
    'scan': 'free text: which Meshy take this is', 'notes': 'free text',
    # 1-3 load and cut
    'drop_loose': 'req: drop every loose shell but the biggest (a microphone, a lapel pin)',
    'mid_tris': 'req: triangles of the one-off cut-down copy the cutting works on',
    'envelope': 'wrap the head in one skin before cutting it down (glasses and stray hair become ridges on it)',
    'env_lid': 'close the neck with a lid on the cut while wrapping (thrown away after), so the skin ends on the cut and not up inside the neck (every new head wants it)',
    'neck_p': 'req (scan): a point on the neck cut', 'neck_n': 'req (scan): the cut\'s normal (tilted: collars sit higher at the back)',
    'scan_scale': 'multiply the scan\'s coordinates by this first (a full-body scan, whose head is half the size of a bust\'s): every (scan) number in the file, crop included, is then in the scaled units',
    'crop': '(scan) cut the scan down before anything else: a list of [px,py,pz, nx,ny,nz] (keep the side the normal points to) and {"box": [x0,x1,y0,y1,z0,z1]} (drop what is inside); crossed arms, a full body, a block he leans on',
    'keep': '(scan) below the neck cut but still the head\'s: a list of {"box": [x0,x1,y0,y1,z0,z1], "at": [x,y,z], "tol": 0.15}; triangles in the box (and, with "at", of the colour found there) join the head (long hair, a full beard)',
    'ring_tol': '(scan) how far the head\'s bottom edge may stray from the neck cut and still be the neck ring (0.06; raise it with keep)',
    'rim_tol': '(scan) how far above the lowest point the torso\'s bottom rim may reach (0.08; raise it for a tilted crop)',
    'collar_at': '(scan) a point on what the neck cut clips (default shirt_at): a jacket\'s standing collar, a blouse',
    # 4 budgets and where they go
    'tris_head': 'req', 'tris_torso': 'req',
    'face_bias': 'how hard the face keeps its triangles against the back of the head (0.02)',
    'face_low': '0..1: also favour the lower face (beards, moustaches, open mouths); 0 = off',
    'chest_bias': 'how hard collar, tie and lapels keep theirs (0.02)',
    'ear_line': '(scan) where the head\'s front chart ends (0.03)',
    'collar_tuck': 'scraps of collar on the head\'s lowest edge are pulled in this far toward the neck (0.86)',
    'stub': '(scan) how deep the neck\'s funnel goes below the pivot (0.14)', 'stub_r': 'its bottom ring against the neck (0.15)', 'stub_back': '(scan) its bottom set back (0.05)',
    # 6 layout
    'head_scale': 'req: head + neck + collar against the shoulders',
    'blend': 'req (scan): distance from the neck over which the scaled-up collar fades into the natural body',
    'depth': 'req: front-to-back squash of the body (the server\'s shoulders are only 9 m deep)',
    'shoulder_at': 'req: metres behind the root\'s axis where the shoulders\' ridge is put',
    'flat_top': 'req: 0..1, lift the whole dome toward the server\'s flat standing circle (see layout)',
    'stand_gap': 'req: lift the scalp only where it is more than this far under that circle',
    'shoulder_band': 'req (scan, |x| from the body\'s middle): the stretch of shoulder that must sit at y=24',
    'untwist': 'share of the shoulders\' twist that is squared to the front (1)',
    # 7 extend, 8 arms
    'jacket': 'req: rings below the scan\'s rim: [height as a fraction of the rim\'s, x scale, depth scale]',
    'jacket_sides': 'points round each of those rings (24)',
    'vee': 'req (null = none): where the shirt\'s V closes, as a fraction of the rim\'s height',
    'tie_tip': 'req (null = none): where the tie ends, the same way',
    'elbow': 'req: metres (x, depth (+ = back), height) of the left elbow',
    # 10 colours
    'tie_at': '(scan) a point on the tie, for a dark tie (deep red, navy) that is nearer the suit than the shirt: the jacket below the scan then still finds it, closes the V and brings it to a point',
    'head_roll': 'radians: roll the head (and its neck) about the front-to-back axis through the pivot before the skull is centred, for a scan with the head tilted to one side (+ = top of the head toward his left)',
    'skin_at': 'req (scan): a point on his skin', 'suit_at': 'req (scan): on the jacket', 'shirt_at': 'req (scan): on the shirt (it colours the cuffs)',
    'hair_at': '(scan) a point in the hair: the hair is ironed flat before the head is cut down, and hair.colour needs it',
    'lenses': '(scan: x, height, half width, half height) the inside of each lens of a pair of glasses: calmed toward skin',
    'eyes': '(scan: x, height) where to paint eyes behind them',
    # variants: new code paths for the senators (see VARIANTS in the module text); off when absent
    'outfit': '{"tie": false} paints the tie out (open collar); {"jacket": [r,g,b]} recolours the suit (sweater, hoodie, no jacket)',
    'hair': '{"colour": [r,g,b], "from": z} recolours the hair above scan height z (default hair_at\'s height - 0.2; needs hair_at)',
    'nod': '[lowest, highest] head nod in radians the game should allow (default [-0.6, 0.3]); written to the sidecar',
    'variants': '{name: {key: value, ...}}: other takes on the same scan, built only with --variants, as <id>~<name>.glb',
}
REQUIRED = [k for k, d in KEYS.items() if d.startswith('req')]
NOD = (-0.6, 0.3)   # what src/plugins/giants.js does today: the look up at his sign plus a flinch, and the nod down


def load_head(path):
    """One head file -> its settings (lists stay lists: numpy takes them as it took the tuples MEN held)."""
    with open(path) as fh: cfg = json.load(fh)
    stem = os.path.splitext(os.path.basename(path))[0]
    bad = sorted(set(cfg) - set(KEYS))
    if bad: raise SystemExit('%s: unknown key(s) %s (see KEYS in tools/models/busts.py)' % (path, ', '.join(bad)))
    miss = [k for k in REQUIRED if k not in cfg]
    if miss: raise SystemExit('%s: missing %s' % (path, ', '.join(miss)))
    if cfg['id'] != stem: raise SystemExit('%s: id %r must equal the file name' % (path, cfg['id']))
    for name, over in (cfg.get('variants') or {}).items():
        bad = sorted(set(over) - set(KEYS) | ({'id', 'variants'} & set(over)))
        if bad: raise SystemExit('%s: variant %s: key(s) %s not allowed' % (path, name, ', '.join(bad)))
    return cfg


def load_heads(heads_dir=HEADS_DIR):
    """Every head file, by id, in file-name order."""
    out = {}
    for f in sorted(os.listdir(heads_dir)):
        if f.endswith('.json'):
            c = load_head(os.path.join(heads_dir, f)); out[c['id']] = c
    if not out: raise SystemExit('no head files in ' + heads_dir)
    return out

SCAN, STUB, EXT, DARK, SLEEVE, CUFF, HAND, THROAT = range(8)                    # what a triangle is, for the texture
R_HEAD_F, R_HEAD_B, R_STUB, R_TORSO_F, R_TORSO_B, R_CAP, R_EXT, R_BOTTOM, R_ARM = range(9)   # which UV chart it belongs to
# How many pixels each chart gets, relative to the face (linear).
TEXEL = {R_HEAD_F: 1.0, R_HEAD_B: 0.5, R_STUB: 0.12, R_TORSO_F: 0.5, R_TORSO_B: 0.26, R_CAP: 0.06, R_EXT: 0.2, R_BOTTOM: 0.05, R_ARM: 0.28}

T0 = time.time()


def log(*a):
    print('[busts %6.1fs]' % (time.time() - T0), *a, flush=True)


def smooth(a, b, x):
    t = np.clip((np.asarray(x, dtype=np.float64) - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------ Blender <-> numpy
def mesh_arrays(me):
    me.calc_loop_triangles()
    v = np.empty(len(me.vertices) * 3, np.float64); me.vertices.foreach_get('co', v)
    t = np.empty(len(me.loop_triangles) * 3, np.int32); me.loop_triangles.foreach_get('vertices', t)
    return v.reshape(-1, 3), t.reshape(-1, 3)


def make_mesh(v, t, name='m'):
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(v)); me.vertices.foreach_set('co', np.asarray(v, np.float32).ravel())
    me.loops.add(len(t) * 3); me.loops.foreach_set('vertex_index', np.asarray(t, np.int32).ravel())
    me.polygons.add(len(t)); me.polygons.foreach_set('loop_start', np.arange(len(t), dtype=np.int32) * 3)
    me.update(calc_edges=True)
    return me


def make_object(v, t, name='m'):
    ob = bpy.data.objects.new(name, make_mesh(v, t, name))
    bpy.context.scene.collection.objects.link(ob)
    return ob


def decimate(v, t, target, weights=None, factor=0.0):
    """Edge-collapse to about `target` triangles. weights: per vertex, 0 = keep detail here .. 1 = spend nothing here
    (Blender locks a vertex of weight 0 outright, so the scale is squeezed into 0.05..1; factor 0.02 moves about a fifth
    of the triangles toward the kept places, 0.2 starves the rest)."""
    if len(t) <= target:
        return v, t
    ob = make_object(v, t, 'dec')
    m = ob.modifiers.new('d', 'DECIMATE'); m.decimate_type = 'COLLAPSE'; m.ratio = target / len(t); m.use_collapse_triangulate = True
    if weights is not None and factor > 0:
        vg = ob.vertex_groups.new(name='w')
        q = np.round((0.05 + 0.95 * np.clip(weights, 0, 1)) * 20).astype(int)
        for k in range(21):
            idx = np.nonzero(q == k)[0]
            if len(idx): vg.add(idx.tolist(), k / 20, 'REPLACE')
        m.vertex_group = 'w'; m.vertex_group_factor = factor
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    me = bpy.data.meshes.new_from_object(ev)
    out = mesh_arrays(me)
    bpy.data.meshes.remove(me); me0 = ob.data; bpy.data.objects.remove(ob); bpy.data.meshes.remove(me0)
    return out


def compact(v, t, *per_vertex):
    used = np.unique(t)
    remap = -np.ones(len(v), np.int64); remap[used] = np.arange(len(used))
    return (v[used], remap[t].astype(np.int32)) + tuple(a[used] for a in per_vertex)


def components(t, nv):
    """Label triangles by connected piece (shared vertices)."""
    parent = np.arange(nv)
    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a
    for a, b, c in t:
        ra, rb, rc = find(a), find(b), find(c)
        if rb != ra: parent[rb] = ra
        if rc != ra: parent[find(rc)] = ra
    roots = np.array([find(a) for a in t[:, 0]])
    _, lab = np.unique(roots, return_inverse=True)
    return lab


def drop_crumbs(v, t, keep=24):
    lab = components(t, len(v))
    n = np.bincount(lab)
    return compact(v, t[n[lab] >= min(keep, n.max())])


def boundary_loops(t):
    """Open edges chained into loops of vertex indices, each in the direction the faces run along it."""
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    seen = {}
    for a, b in e.tolist():
        seen[(a, b)] = seen.get((a, b), 0) + 1
    nxt = {}
    for (a, b) in seen:
        if (b, a) not in seen:
            nxt.setdefault(a, []).append(b)
    loops = []
    while nxt:
        a0 = next(iter(nxt)); loop = [a0]; a = a0
        while True:
            outs = nxt.get(a)
            if not outs: break
            b = outs.pop()
            if not outs: del nxt[a]
            if b == a0: break
            loop.append(b); a = b
        if len(loop) >= 3: loops.append(loop)
    return loops


def vertex_normals(v, t):
    fn = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    n = np.zeros_like(v)
    for k in range(3): np.add.at(n, t[:, k], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


class Mesh:
    """Triangles in numpy. v = where the points are now; src / srcn = where on the scan each point takes its colour from."""

    def __init__(self, v, t, kind=SCAN, region=0):
        self.v = np.array(v, np.float64); self.t = np.array(t, np.int32).reshape(-1, 3)
        self.src = self.v.copy(); self.srcn = vertex_normals(self.v, self.t) if len(self.t) else np.zeros_like(self.v)
        self.kind = np.full(len(self.t), kind, np.int32); self.region = np.full(len(self.t), region, np.int32)
        self.seam = set()   # extra UV seams, as (vertex, vertex) pairs

    def add(self, v, t, kind, region, src=None, srcn=None):
        """Append points and triangles (t indexes old points below len(self.v), new ones from there on). Returns the index of the first new point."""
        n0 = len(self.v); v = np.asarray(v, np.float64).reshape(-1, 3)
        self.v = np.vstack([self.v, v])
        self.src = np.vstack([self.src, v if src is None else np.asarray(src, np.float64).reshape(-1, 3)])
        self.srcn = np.vstack([self.srcn, np.zeros_like(v) if srcn is None else np.asarray(srcn, np.float64).reshape(-1, 3)])
        t = np.asarray(t, np.int32).reshape(-1, 3)
        self.t = np.vstack([self.t, t]); self.kind = np.concatenate([self.kind, np.full(len(t), kind, np.int32)])
        self.region = np.concatenate([self.region, np.full(len(t), region, np.int32)])
        return n0

    def cap(self, loop, kind, region, src=None, sink=0.0):
        """Close a hole with a fan (its middle pushed `sink` down, so it is a shallow funnel and not a lid)."""
        c = self.v[loop].mean(0) - np.array([0, 0, sink])
        k = self.add([c], [], kind, region, src=None if src is None else [src], srcn=[self.srcn[loop].mean(0)])
        self.add([], [(b, a, k) for a, b in zip(loop, loop[1:] + loop[:1])], kind, region)

    def cap_flat(self, loop, kind, region, normal):
        """Close a hole that is not star-shaped about its middle (a fan from the middle folds over itself there): ear
        clipping in the plane across `normal`, no new points, wound the way cap()'s fan is."""
        n = np.asarray(normal, np.float64); n = n / np.linalg.norm(n)
        a = np.cross(n, [1.0, 0, 0] if abs(n[0]) < 0.9 else [0, 1.0, 0]); a /= np.linalg.norm(a); b = np.cross(n, a)
        q = self.v[loop]; xy = np.column_stack([q @ a, q @ b])
        area = 0.5 * np.sum(xy[:, 0] * np.roll(xy[:, 1], -1) - np.roll(xy[:, 0], -1) * xy[:, 1]); sg = 1.0 if area > 0 else -1.0
        cr = lambda o, p, r: (p[0] - o[0]) * (r[1] - o[1]) - (p[1] - o[1]) * (r[0] - o[0])
        idx = list(range(len(loop))); tris = []; guard = 0
        while len(idx) > 3 and guard < 10 * len(loop):
            guard += 1; best = None
            for j in range(len(idx)):
                i0, i1, i2 = idx[j - 1], idx[j], idx[(j + 1) % len(idx)]
                if cr(xy[i0], xy[i1], xy[i2]) * sg <= 1e-12: continue
                tri = (xy[i0], xy[i1], xy[i2]); inside = False
                for o in idx:
                    if o in (i0, i1, i2): continue
                    if all(cr(tri[e], tri[(e + 1) % 3], xy[o]) * sg >= 0 for e in range(3)): inside = True; break
                if inside: continue
                # the fattest ear first: fewer slivers
                e = [np.linalg.norm(tri[1] - tri[0]), np.linalg.norm(tri[2] - tri[1]), np.linalg.norm(tri[0] - tri[2])]
                qual = abs(cr(*tri)) / max(max(e) ** 2, 1e-12)
                if best is None or qual > best[0]: best = (qual, j, (i0, i1, i2))
            if best is None: break
            tris.append(best[2]); idx.pop(best[1])
        if len(idx) == 3: tris.append(tuple(idx))
        elif len(idx) > 3:      # a self-crossing outline: fan the rest
            tris += [(idx[0], idx[j], idx[j + 1]) for j in range(1, len(idx) - 1)]
        self.add([], [(loop[r], loop[q_], loop[p_]) for p_, q_, r in tris], kind, region)
        return len(tris)


def tidy(m, a, b, least=60):
    """Charts a and b were split by a rule per triangle: hand any stray patch smaller than `least` triangles to the other."""
    t = m.t; edge = {}
    for f in range(len(t)):
        for k in range(3):
            edge.setdefault((min(t[f, k], t[f, (k + 1) % 3]), max(t[f, k], t[f, (k + 1) % 3])), []).append(f)
    nb = [[] for _ in range(len(t))]
    for fs in edge.values():
        if len(fs) == 2: nb[fs[0]].append(fs[1]); nb[fs[1]].append(fs[0])
    for _ in range(3):
        seen = np.zeros(len(t), bool)
        for f0 in range(len(t)):
            if seen[f0] or m.region[f0] not in (a, b): continue
            comp = [f0]; seen[f0] = True; i = 0
            while i < len(comp):
                for g in nb[comp[i]]:
                    if not seen[g] and m.region[g] == m.region[f0]: seen[g] = True; comp.append(g)
                i += 1
            if len(comp) < least: m.region[comp] = b if m.region[f0] == a else a


def thin(m, loop, count):
    """Positions in a loop of `count` points spread evenly along its length."""
    p = m.v[loop]; seg = np.linalg.norm(np.roll(p, -1, 0) - p, axis=1); at = np.concatenate([[0], np.cumsum(seg)[:-1]])
    return sorted(set(int(np.argmin(np.abs(at - x))) for x in np.linspace(0, seg.sum(), count, endpoint=False)))


def zipper(m, fine, where, coarse, kind, region):
    """Join a loop of many points to a ring of few. coarse[k] hangs under fine[where[k]]."""
    L = len(fine); M = len(coarse); tri = []
    for k in range(M):
        j0 = where[k]; n = (where[(k + 1) % M] - j0) % L or L; s = (n + 1) // 2
        for e in range(n):
            tri.append((fine[(j0 + e + 1) % L], fine[(j0 + e) % L], coarse[k] if e < s else coarse[(k + 1) % M]))
        tri.append((fine[(j0 + s) % L], coarse[k], coarse[(k + 1) % M]))
    m.add([], tri, kind, region)


# ------------------------------------------------------------------ 1 load
class Scan:
    def __init__(self, path, drop_loose):
        bpy.ops.import_scene.gltf(filepath=path)
        obs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
        for o in obs: o.select_set(True)
        ob = obs[0]; bpy.context.view_layer.objects.active = ob
        if len(obs) > 1: bpy.ops.object.join()
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=1e-6)
        if drop_loose: bpy.ops.mesh.separate(type='LOOSE')
        bpy.ops.object.mode_set(mode='OBJECT')
        parts = sorted([o for o in bpy.context.scene.objects if o.type == 'MESH'], key=lambda o: -len(o.data.polygons))
        for o in parts[1:]:
            log('  dropped a loose shell of', len(o.data.polygons), 'triangles (the microphone)')
            bpy.data.objects.remove(o)
        self.ob = ob = parts[0]; me = ob.data
        img = None
        for nd in me.materials[0].node_tree.nodes:
            if nd.type == 'BSDF_PRINCIPLED' and nd.inputs['Base Color'].links: img = nd.inputs['Base Color'].links[0].from_node.image
        w, h = img.size
        px = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(px)
        px = px.reshape(h, w, 4)[..., :3]
        while px.shape[0] > 1024:   # the atlas we bake to is far smaller: average 2x2 so each sample sees a fair patch
            px = (px[0::2, 0::2] + px[1::2, 0::2] + px[0::2, 1::2] + px[1::2, 1::2]) * 0.25
        self.px = px
        self.v, _ = mesh_arrays(me)
        n = len(me.polygons)
        ls = np.empty(n, np.int32); me.polygons.foreach_get('loop_start', ls)
        lv = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', lv)
        uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers[0].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
        idx = ls[:, None] + np.arange(3)[None]
        self.t = lv[idx]; self.uv = uv[idx]
        bpy.context.view_layer.update()
        log('  scan:', len(self.t), 'triangles, texture', img.size[:], 'bbox', np.round(self.v.min(0), 3), np.round(self.v.max(0), 3))

    def crop(self, spec, scale=None):
        """Scale the scan, drop the triangles outside the crop (see scan_scale and crop in KEYS) and trace colours on
        what is left from now on."""
        if scale: self.v = self.v * float(scale)
        c = self.v[self.t].mean(1); keep = np.ones(len(self.t), bool)
        for s in spec or []:
            if isinstance(s, dict):
                x0, x1, y0, y1, z0, z1 = s['box']
                keep &= ~((c[:, 0] > x0) & (c[:, 0] < x1) & (c[:, 1] > y0) & (c[:, 1] < y1) & (c[:, 2] > z0) & (c[:, 2] < z1))
            else:
                keep &= (c - np.asarray(s[:3])) @ np.asarray(s[3:6], np.float64) > 0
        self.uv = self.uv[keep]; self.v, self.t = compact(self.v, self.t[keep])
        me = self.ob.data; bpy.data.objects.remove(self.ob); bpy.data.meshes.remove(me)
        self.ob = make_object(self.v, self.t, 'scan'); bpy.context.view_layer.update()
        log('  cropped to', len(self.t), 'triangles')

    def colour_at(self, face, loc):
        """Base colour (sRGB 0..1) at points `loc` lying on triangles `face`."""
        a, b, c = (self.v[self.t[face, k]] for k in range(3))
        v0, v1, v2 = b - a, c - a, loc - a
        d00 = (v0 * v0).sum(1); d01 = (v0 * v1).sum(1); d11 = (v1 * v1).sum(1); d20 = (v2 * v0).sum(1); d21 = (v2 * v1).sum(1)
        den = np.maximum(d00 * d11 - d01 * d01, 1e-20)
        bv = np.clip((d11 * d20 - d01 * d21) / den, 0, 1); bw = np.clip((d00 * d21 - d01 * d20) / den, 0, 1)
        uv = self.uv[face, 0] * (1 - bv - bw)[:, None] + self.uv[face, 1] * bv[:, None] + self.uv[face, 2] * bw[:, None]
        h, w = self.px.shape[:2]
        x = np.clip(uv[:, 0] * w - 0.5, 0, w - 1.001); y = np.clip(uv[:, 1] * h - 0.5, 0, h - 1.001)
        x0 = x.astype(int); y0 = y.astype(int); fx = (x - x0)[:, None]; fy = (y - y0)[:, None]
        p = self.px
        return (p[y0, x0] * (1 - fx) + p[y0, x0 + 1] * fx) * (1 - fy) + (p[y0 + 1, x0] * (1 - fx) + p[y0 + 1, x0 + 1] * fx) * fy

    def sample(self, pos, nrm, out=0.03, back=0.05):
        """Colour of the scan seen from each point: look in along the normal from just outside; where that finds nothing
        near (or something much farther than the nearest surface: another part of him in the way), take the nearest surface."""
        n = len(pos); face = np.zeros(n, np.int64); loc = np.zeros((n, 3))
        ray, near = self.ob.ray_cast, self.ob.closest_point_on_mesh
        for k in range(n):
            p = Vector(pos[k]); d = Vector(nrm[k])
            ok2, l2, _, f2 = near(p)
            use = False
            if d.length_squared > 0.25:
                ok, l1, _, f1 = ray(p + d * out, -d, distance=out + back)
                if ok and (l1 - p).length <= max(2.5 * (l2 - p).length, 0.012): use = True
            if use: face[k] = f1; loc[k] = l1
            else: face[k] = f2; loc[k] = l2
        return self.colour_at(face, loc)

    def swatch(self, at, r=0.02):
        """Median colour of the scan's surface around a point."""
        rng = np.random.default_rng(1)
        pts = np.asarray(at)[None] + rng.normal(0, r, (60, 3))
        return np.median(self.sample(pts, np.zeros_like(pts)), axis=0)


# ------------------------------------------------------------------ 2 mid
def mid_mesh(scan, src_path, target, cache_dir, tag=''):
    st = os.stat(src_path)
    f = os.path.join(cache_dir, '%s_mid_%d_%d_%d%s.npz' % (os.path.splitext(os.path.basename(src_path))[0], st.st_size, int(st.st_mtime), target, tag))
    if os.path.exists(f):
        d = np.load(f); return d['v'], d['t']
    v, t = decimate(scan.v, scan.t, target)
    os.makedirs(cache_dir, exist_ok=True)
    np.savez(f, v=v, t=t)
    return v, t


# ------------------------------------------------------------------ 3 split
def split(v, t, P, N, keep=None, scan=None):
    """Cut along the neck plane. Returns (head v, t), (torso v, t); the torso comes back without the scan's flat underside.
    keep: boxes under the cut whose triangles (of a colour, if given) go with the head all the same (see KEYS)."""
    me = make_mesh(v, t)
    bm = bmesh.new(); bm.from_mesh(me); bpy.data.meshes.remove(me)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-7, plane_co=Vector(P), plane_no=Vector(N), clear_inner=False, clear_outer=False)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.verts.ensure_lookup_table(); bm.faces.ensure_lookup_table(); bm.faces.index_update(); bm.verts.index_update()
    Pv, Nv = Vector(P), Vector(N)
    above = [(f.calc_center_median() - Pv).dot(Nv) > 0 for f in bm.faces]
    if keep:
        fc = np.array([f.calc_center_median()[:] for f in bm.faces]); extra = np.zeros(len(fc), bool)
        for kp in keep:
            x0, x1, y0, y1, z0, z1 = kp['box']
            inb = np.nonzero(~np.array(above) & (fc[:, 0] > x0) & (fc[:, 0] < x1) & (fc[:, 1] > y0) & (fc[:, 1] < y1) & (fc[:, 2] > z0) & (fc[:, 2] < z1))[0]
            if kp.get('at') is not None and len(inb):
                like = scan.swatch(kp['at'])
                inb = inb[np.linalg.norm(scan.sample(fc[inb], np.zeros((len(inb), 3))) - like, axis=1) < kp.get('tol', 0.15)]
            extra[inb] = True
            log('    keep', kp['box'], ':', len(inb), 'triangles under the cut go with the head')
        above = [a or bool(x) for a, x in zip(above, extra)]
    start = max((f for f in bm.faces if above[f.index]), key=lambda f: f.calc_center_median().z)
    head = {start.index}; todo = [start]
    while todo:
        f = todo.pop()
        for e in f.edges:
            for g in e.link_faces:
                if above[g.index] and g.index not in head:
                    head.add(g.index); todo.append(g)
    vv = np.array([p.co[:] for p in bm.verts]); tt = np.array([[p.index for p in f.verts] for f in bm.faces], np.int32)
    bm.free()
    is_head = np.zeros(len(tt), bool); is_head[list(head)] = True
    zmin = vv[:, 2].min()
    fn = np.cross(vv[tt[:, 1]] - vv[tt[:, 0]], vv[tt[:, 2]] - vv[tt[:, 0]]); fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-20)
    flat = (vv[tt][:, :, 2].max(1) < zmin + 0.03) & (fn[:, 2] < -0.7)      # the scan's flat underside: the jacket goes on from its rim instead
    return compact(vv, tt[is_head]), compact(vv, tt[~is_head & ~flat])


# ------------------------------------------------------------------ 4, 5 low + seal
def envelope(v, t, level=6, lid=None):
    """Shrink-wrap: a fine sphere pulled in onto the head from outside, toward its middle. What comes back is the head's
    outer skin in one clean piece: free-standing spectacle frames and loose strands of hair become ridges ON the head,
    which is the only form in which they survive being cut down to a few thousand triangles. The neck stays open
    (looking up through it you see the inside of the skull, and that is thrown away).
    lid = (P, N): first close each open edge (the neck, on the cut) with a fan, so a ray coming up from below stops on it instead
    of reaching the inside of the neck or the back of the hair (which put the skin's edge far up inside the neck);
    triangles wholly on the lid are dropped afterwards, so the skin's edge lies on the cut."""
    n_scan = len(t)
    if lid is not None:
        P, N = lid; v = np.array(v, np.float64); t = np.array(t, np.int32); add_v = []; add_t = []
        for loop in boundary_loops(t):
            if len(loop) < 6: continue
            k = len(v) + len(add_v); add_v.append(v[loop].mean(0))
            add_t += [(b, a, k) for a, b in zip(loop, loop[1:] + loop[:1])]
        if add_v: v = np.vstack([v, add_v]); t = np.vstack([t, np.array(add_t, np.int32)])
    ob = make_object(v, t, 'env'); bpy.context.view_layer.update()
    C = Vector((v.min(0) + v.max(0)) / 2); R = float(np.linalg.norm(v.max(0) - v.min(0)))
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=level, radius=1.0)
    bm.verts.index_update()
    d = [p.co.normalized() for p in bm.verts]; f = np.array([[p.index for p in q.verts] for q in bm.faces], np.int32)
    bm.free()
    out = np.zeros((len(d), 3)); ok = np.zeros(len(d), bool); on_lid = np.zeros(len(d), bool)
    for i, di in enumerate(d):
        hit, loc, nrm, fi = ob.ray_cast(C + di * R, -di, distance=R)
        if hit and lid is not None and fi >= n_scan: out[i] = loc; ok[i] = True; on_lid[i] = True
        elif hit and nrm.dot(di) >= 0: out[i] = loc; ok[i] = True
    me = ob.data; bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)
    keep = ok[f].all(1)
    if lid is not None: keep &= ~on_lid[f].all(1)
    return drop_crumbs(*compact(out, f[keep]))


def calm(v, t, strength, rounds=12):
    """Smooth the surface where strength (per point, 0..1) says so: averages each point with its neighbours."""
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]); e = np.concatenate([e, e[:, ::-1]])
    cnt = np.bincount(e[:, 0], minlength=len(v)).astype(np.float64)[:, None]
    s = strength[:, None]
    for _ in range(rounds):
        acc = np.zeros_like(v); np.add.at(acc, e[:, 0], v[e[:, 1]])
        v = v + s * (acc / np.maximum(cnt, 1) - v)
    return v


def build_head(v, t, cfg, P, N, scan):
    if cfg.get('envelope'):
        v, t = envelope(v, t, lid=(P, N) if cfg.get('env_lid') else None)
        if cfg.get('hair_at'):
            # strands of hair cost triangles the face needs: iron the hair flat first (hair = the colour found at hair_at)
            col = scan.sample(v, np.zeros_like(v)); hair = scan.swatch(cfg['hair_at'])
            v = calm(v, t, 1 - smooth(0.08, 0.16, np.linalg.norm(col - hair, axis=1)))
    c = (v.min(0) + v.max(0)) / 2
    d = v - c; d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9)
    w = 1 - smooth(-0.25, 0.35, -d[:, 1])                       # the face keeps its triangles, the back of the head pays
    if cfg.get('face_low'):                                     # beards and moustaches: the face below the middle of the head keeps more again
        w = w * (1 - cfg['face_low'] * smooth(0.0, 0.3, -d[:, 2]) * smooth(0.0, 0.4, -d[:, 1]))
    v, t = decimate(v, t, cfg['tris_head'], w, cfg.get('face_bias', 0.02))
    v, t = drop_crumbs(v, t)
    m = Mesh(v, t, SCAN, R_HEAD_F)
    c = (v.min(0) + v.max(0)) / 2
    fc = v[t].mean(1)
    m.region[:] = np.where(fc[:, 1] < c[1] + cfg.get('ear_line', 0.03), R_HEAD_F, R_HEAD_B)
    tidy(m, R_HEAD_F, R_HEAD_B)
    h = (m.v - P) @ N
    loops = sorted(boundary_loops(m.t), key=len, reverse=True)
    for li, loop in enumerate(loops):
        log('    head hole:', len(loop), 'points, off the neck plane', np.round(np.abs(h[loop]).max(), 3))
        ring = li == 0 and np.abs(h[loop]).max() < cfg.get('ring_tol', 0.06) and len(loop) >= 6
        if not ring:
            m.cap(loop, SCAN, m.region[0]); continue
        # the neck goes on down inside the collar as a funnel: from the cut to a small ring under the pivot. The game
        # throws the head back half a radian (the look up at his sign) and turns it a full radian: a stub as wide as
        # the neck swings its bottom edge out over the shirt; a funnel has no edge to show, only more neck.
        ctr = m.v[loop].mean(0)
        if cfg.get('keep'):      # the edge strays below the cut where kept hair or beard hangs: centre on the part on the cut
            on = [i for i in loop if abs(h[i]) < 0.04]
            if len(on) >= 6: ctr = m.v[on].mean(0)
        # the cut clips the top of the shirt's collar here and there: those scraps of collar on the head's lowest edge are
        # pulled in toward the neck (they hide inside the body's collar) and are painted as skin in the bake
        low = np.nonzero((h < 0.05) & (h > -0.03))[0] if cfg.get('keep') else np.nonzero(h < 0.05)[0]
        c_low = scan.sample(m.v[low], m.srcn[low]); skin = scan.swatch(cfg['skin_at']); shirt = scan.swatch(cfg.get('collar_at') or cfg['shirt_at'])
        scrap = low[np.linalg.norm(c_low - shirt, axis=1) < np.linalg.norm(c_low - skin, axis=1)]
        m.v[scrap, :2] = ctr[:2] + (m.v[scrap, :2] - ctr[:2]) * cfg.get('collar_tuck', 0.86)
        log('    tucked', len(scrap), 'collar-coloured points on the edge of the head in toward the neck')
        rv = m.v[loop]
        zpiv = P[2] + (-(N[0] * (ctr[0] - P[0]) + N[1] * (ctr[1] - P[1])) / N[2])      # the cut plane's height at the ring's middle = the pivot
        zend = zpiv - cfg.get('stub', 0.14); sr = cfg.get('stub_r', 0.15); yb = ctr[1] + cfg.get('stub_back', 0.05)   # a little behind the axis: it swings forward when he looks up
        up = m.v[loop] + N * 0.012
        hn = m.srcn[loop].copy(); hn[:, 2] = 0; hn /= np.maximum(np.linalg.norm(hn, axis=1, keepdims=True), 1e-9)
        where = thin(m, loop, 12); L = len(where)
        low = np.column_stack([ctr[0] + (rv[where, 0] - ctr[0]) * sr, yb + (rv[where, 1] - ctr[1]) * sr, np.full(L, zend)])
        n0 = m.add(low, [], STUB, R_STUB, src=up[where], srcn=hn[where])
        zipper(m, loop, where, [n0 + i for i in range(L)], STUB, R_STUB)
        k = m.add([[ctr[0], yb, zend]], [], STUB, R_STUB, src=[up.mean(0)], srcn=[[0, 0, 0]])
        m.add([], [(n0 + (i + 1) % L, n0 + i, k) for i in range(L)], STUB, R_STUB)
        m.stub_tip = k; m.stub_low = list(range(n0, n0 + L)) + [k]
        m.pivot_src = np.array([ctr[0], ctr[1], zpiv])
        m.src[loop] = up     # the rim itself sits in the crease: take its colour from a hair higher too
    return m


def build_torso(v, t, cfg, P, N):
    n = vertex_normals(v, t)
    cx = (v[:, 0].min() + v[:, 0].max()) / 2
    # where the shoulders' tops are on the scan: the highest points along the stretch players walk on, both sides
    a, b = cfg['shoulder_band']; ax = np.abs(v[:, 0] - cx); tops = {-1: [], 1: []}
    for lo in np.linspace(a, b, 9)[:-1]:
        for side in (-1, 1):
            sel = np.nonzero((ax >= lo) & (ax < lo + (b - a) / 8) & (np.sign(v[:, 0] - cx) == side))[0]
            if len(sel): tops[side].append(v[sel[np.argmax(v[sel, 2])]])
    ridge = {k: np.mean(q, axis=0) for k, q in tops.items()}     # middle of each shoulder's ridge
    w = 1 - smooth(0.2, 0.7, -n[:, 1]) * (1 - smooth(0.35, 0.6, np.abs(v[:, 0] - cx)))   # collar, tie and lapels keep theirs
    v, t = decimate(v, t, cfg['tris_torso'], w, cfg.get('chest_bias', 0.02))
    v, t = drop_crumbs(v, t)
    m = Mesh(v, t, SCAN, R_TORSO_F)
    fn = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    m.region[:] = np.where(fn[:, 1] < 0, R_TORSO_F, R_TORSO_B)
    tidy(m, R_TORSO_F, R_TORSO_B)
    zmin = v[:, 2].min(); h = (m.v - P) @ N
    m.rim = None; m.ridge = ridge; m.cx = cx
    for loop in sorted(boundary_loops(m.t), key=len, reverse=True):
        log('    torso hole:', len(loop), 'points, z', np.round(m.v[loop][:, 2].min(), 3), np.round(m.v[loop][:, 2].max(), 3), 'off the neck plane', np.round(np.abs(h[loop]).max(), 3))
        if m.rim is None and m.v[loop][:, 2].max() < zmin + cfg.get('rim_tol', 0.08): m.rim = loop
        elif np.abs(h[loop]).max() < 0.03: m.cap(loop, THROAT, R_CAP, sink=0.12)   # the hole the neck stands in: shadowed skin, well below the collar's edge
        elif cfg.get('keep') and np.mean(np.abs(h[loop]) < 0.03) > 0.4:
            # with kept hair the hole is ragged where it left the body: a fan from its middle folded over itself there
            log('    throat hole closed flat across the cut:', m.cap_flat(loop, THROAT, R_CAP, N), 'triangles')
        else: m.cap(loop, SCAN, R_TORSO_B)
    return m


# ------------------------------------------------------------------ 6 layout
def layout(head, torso, cfg):
    """Scan space -> game metres (still Blender axes: x, depth (front negative), height). Returns the head's pivot."""
    P = head.pivot_src; S = cfg['head_scale']; r0, r1 = cfg['blend']; kz = cfg['depth']
    tv = torso.v
    U = 2 * G['torsoRX'] / (tv[:, 0].max() - tv[:, 0].min()); cx = torso.cx
    # the head: crown on 36, neck on the root's axis, and the dome of the skull brought over that axis too (a slight
    # straightening of the neck): the server's standing circle is centred there, and a dome that is centred on the
    # pivot still covers it when the head turns
    hv = (head.v - P) * (S * U)
    roll = cfg.get('head_roll', 0.0)
    if roll:        # about the front-to-back axis through the pivot: the neck ring tilts with it, inside the collar
        c_, s_ = math.cos(roll), math.sin(roll)
        hv = np.column_stack([hv[:, 0] * c_ + hv[:, 2] * s_, hv[:, 1], -hv[:, 0] * s_ + hv[:, 2] * c_])
    top = hv[:, 2].max()
    dome = hv[hv[:, 2] > top - 3.0]
    off = -(dome[:, :2].min(0) + dome[:, :2].max(0)) / 2
    hv[:, :2] += off * smooth(0.12 * top, 0.55 * top, hv[:, 2])[:, None]
    piv = np.array([0.0, 0.0, G['height'] - top])
    head.v = hv + piv; head.pivot = piv
    # the body far from the collar: shoulders squared to the front, their ridge at y=24 and at `shoulder_at` behind the axis
    L, R = torso.ridge[-1], torso.ridge[1]
    twist = math.atan2(R[1] - L[1], R[0] - L[0]) * cfg.get('untwist', 1.0)
    mid = (L + R) / 2
    c, s_ = math.cos(-twist), math.sin(-twist)
    dx, dy = tv[:, 0] - cx, tv[:, 1] - mid[1]
    far = np.column_stack([(dx * c - dy * s_) * U, (dx * s_ + dy * c) * kz * U + cfg['shoulder_at'], (tv[:, 2] - mid[2]) * U + G['shoulderY'] + RIDGE_OVER])
    # the collar: scaled with the head about the neck, and it goes where the head goes
    v = tv - P
    near = v * (S * U) + piv
    w = (1 - smooth(r0, r1, np.linalg.norm(v, axis=1)))[:, None]
    torso.v = w * near + (1 - w) * far
    torso.U = U
    slide = (np.array([P[0] - cx, (P[1] - mid[1]) * kz, P[2] - mid[2]]) * U + np.array([0, cfg['shoulder_at'], G['shoulderY'] + RIDGE_OVER])) - piv
    # the top of the head: the server's standing circle is flat (y=35.5 out to 4.5 m) and a skull is a dome, so players
    # near the circle's edge stand in the air over the scalp. Two knobs, both judged by eye in the game:
    #   stand_gap  lift the scalp only where it is more than this many metres under a shallow lid over the circle
    #              (the crown and the hairline keep their own shape; only the low shoulders of the dome come up)
    #   flat_top   0..1: lift the whole dome that far toward the lid. It closes the gap best, but past about 0.3 the head
    #              is a block seen from the front and the hair is foreshortened to a rim: both men read as bald.
    k = cfg.get('flat_top', 0.0); gap = cfg.get('stand_gap')
    if k > 0 or gap is not None:
        hn = vertex_normals(head.v, head.t)
        r = np.hypot(head.v[:, 0], head.v[:, 1]); z = head.v[:, 2]
        lid = np.where(r < 4.75, 35.25 + 0.75 * (1 - (r / 4.75) ** 2), 0.0)
        up = smooth(0.0, 0.5, hn[:, 2]) * smooth(31.0, 33.0, z) * (1 - smooth(4.75, 5.2, r))
        z = z + k * up * np.maximum(0, lid - z)
        if gap is not None: z = z + up * np.maximum(0, lid - gap - z)
        head.v[:, 2] = np.minimum(G['height'], z)
    return piv, dict(U=U, slide=slide, pivot=piv, twist=math.degrees(twist), straighten=off)


# ------------------------------------------------------------------ 7 extend
def extend(torso, cfg):
    """Jacket from the scan's bottom rim down to z=0. Coloured by smearing the rim's colours straight down."""
    loop = torso.rim; L = len(loop)
    rv = torso.v[loop]; zr = float(rv[:, 2].mean())
    cx, cy = (rv[:, 0].min() + rv[:, 0].max()) / 2, (rv[:, 1].min() + rv[:, 1].max()) / 2
    src = torso.src[loop] + np.array([0, 0, 0.03]); sn = torso.srcn[loop].copy(); sn[:, 2] = 0
    sn /= np.maximum(np.linalg.norm(sn, axis=1, keepdims=True), 1e-9)
    torso.src[loop] = src
    where = thin(torso, loop, cfg.get('jacket_sides', 24)); M = len(where)
    seams = (int(np.argmin(rv[where, 0])), int(np.argmax(rv[where, 0])))   # UV seams down both sides: a front and a back panel pack better than one long strip
    prev = None
    for (f, sx, sy) in cfg['jacket']:
        ring = np.column_stack([cx + (rv[where, 0] - cx) * sx, cy + (rv[where, 1] - cy) * sy, np.full(M, zr * f)])
        n0 = torso.add(ring, [], EXT, R_EXT, src=src[where], srcn=sn[where])
        cur = [n0 + i for i in range(M)]
        if prev is None:
            zipper(torso, loop, where, cur, EXT, R_EXT)
            for q in seams: torso.seam.add((loop[where[q]], cur[q]))
        else:
            tri = []
            for i in range(M):
                a, b, a2, b2 = prev[i], prev[(i + 1) % M], cur[i], cur[(i + 1) % M]
                tri += [(b, a, a2), (b, a2, b2)]
            torso.add([], tri, EXT, R_EXT)
            for q in seams: torso.seam.add((prev[q], cur[q]))
        prev = cur
    torso.cap(prev, DARK, R_BOTTOM)
    torso.rim_z = zr; torso.rim_c = (cx, cy)


# ------------------------------------------------------------------ 8 arms
def prism(m, rings, kind, cap_first=True, cap_last=True):
    """Loft a tube through rings of points (each (n,3), same n, wound anticlockwise seen from the last ring looking back)."""
    idx = []
    for r in rings:
        n0 = m.add(r, [], kind, R_ARM); idx.append([n0 + i for i in range(len(r))])
    n = len(rings[0])
    for A, B in zip(idx, idx[1:]):
        tri = []
        for i in range(n):
            a, b, a2, b2 = A[i], A[(i + 1) % n], B[i], B[(i + 1) % n]
            tri += [(a, b, b2), (a, b2, a2)]
        m.add([], tri, kind, R_ARM)
    if cap_first: m.add([], [(idx[0][0], idx[0][i + 1], idx[0][i]) for i in range(1, n - 1)], kind, R_ARM)
    if cap_last: m.add([], [(idx[-1][0], idx[-1][i], idx[-1][i + 1]) for i in range(1, n - 1)], kind, R_ARM)


def ngon(c, rx, rz, n=6, rot=0.0):
    """Ring in the X-Z plane at depth c[1], facing -Y (forward)."""
    a = rot + np.arange(n) * 2 * math.pi / n
    return np.column_stack([c[0] - np.cos(a) * rx, np.full(n, c[1]), c[2] + np.sin(a) * rz])


def build_arm(side, cfg):
    """Forearm reaching forward from the elbow, shirt cuff, fist. side = +1 for his left (+X)."""
    ex, ey, ez = cfg['elbow']; ex *= side
    m = Mesh(np.zeros((0, 3)), np.zeros((0, 3), np.int32))
    drop = -0.12                                         # the forearm slopes down a little toward the hand
    at = lambda d, dx=0.0, dz=0.0: (ex + dx, ey - d, ez + d * drop + dz)
    rot = math.pi / 6
    prism(m, [ngon(at(-2.2), 1.9, 2.0, rot=rot), ngon(at(1.5), 1.85, 1.95, rot=rot), ngon(at(7.6), 1.45, 1.5, rot=rot)], SLEEVE, cap_last=False)
    prism(m, [ngon(at(7.3), 1.62, 1.68, rot=rot), ngon(at(8.5), 1.62, 1.68, rot=rot)], CUFF)
    # fist: a chamfered block, knuckles forward, thumb on the inside
    hx, hz = 2.0, 1.5
    ring = lambda d, k: np.array([at(d, -hx * k * 0.8, hz * k), at(d, -hx * k, hz * k * 0.5), at(d, -hx * k, -hz * k * 0.6), at(d, -hx * k * 0.75, -hz * k),
                                  at(d, hx * k * 0.75, -hz * k), at(d, hx * k, -hz * k * 0.6), at(d, hx * k, hz * k * 0.5), at(d, hx * k * 0.8, hz * k)])
    prism(m, [ring(8.4, 0.72), ring(9.0, 0.98), ring(11.2, 1.0), ring(11.9, 0.8)], HAND)
    tx = -side * (hx + 0.35)
    tr = lambda d, k: np.array([at(d, tx - 0.6 * k, 0.9 * k - 0.1), at(d, tx - 0.6 * k, -0.7 * k - 0.1), at(d, tx + 0.6 * k, -0.7 * k - 0.1), at(d, tx + 0.6 * k, 0.9 * k - 0.1)])
    prism(m, [tr(9.0, 0.9), tr(10.6, 1.0), tr(11.5, 0.7)], HAND)
    # make every face look outwards whichever side this is
    c = m.v.mean(0); fc = m.v[m.t].mean(1)
    fn = np.cross(m.v[m.t[:, 1]] - m.v[m.t[:, 0]], m.v[m.t[:, 2]] - m.v[m.t[:, 0]])
    axis = np.column_stack([fc[:, 0] - ex, np.zeros(len(fc)), fc[:, 2] - (ez + (ey - fc[:, 1]) * drop)])
    lead = fc[:, 1:2] * 0 + np.column_stack([np.zeros(len(fc)), -np.sign(ey - 4.0 - fc[:, 1]), np.zeros(len(fc))])
    out = np.where((np.abs(fn[:, 1]) > 3 * np.hypot(fn[:, 0], fn[:, 2]))[:, None], lead, axis)
    flip = (fn * out).sum(1) < 0
    m.t[flip] = m.t[flip][:, ::-1]
    m.src = m.v.copy(); m.srcn = vertex_normals(m.v, m.t)
    return m, np.array([ex, ey, ez])


# ------------------------------------------------------------------ 9 unwrap
def unwrap(parts):
    """One UV set for all parts. Returns per-part (triangles, 3, 2) arrays, Blender's convention (v up)."""
    V = []; T = []; region = []; off = 0; seams = set(); owner = []
    for pi, m in enumerate(parts):
        V.append(m.v); T.append(m.t + off); region.append(m.region); owner += [pi] * len(m.t)
        seams |= {(a + off, b + off) for a, b in m.seam} | {(b + off, a + off) for a, b in m.seam}
        off += len(m.v)
    V = np.vstack(V); T = np.vstack(T); region = np.concatenate(region); owner = np.array(owner)
    ob = make_object(V, T, 'uv'); me = ob.data
    me.uv_layers.new(name='UVMap')
    bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
    for e in bm.edges:
        fs = e.link_faces
        e.seam = bool(len(fs) != 2 or region[fs[0].index] != region[fs[1].index] or owner[fs[0].index] != owner[fs[1].index] or (e.verts[0].index, e.verts[1].index) in seams)
    odd = np.bincount([owner[e.link_faces[0].index] for e in bm.edges if len(e.link_faces) > 2], minlength=len(parts))
    if odd.any(): log('    edges shared by more than two triangles, per part:', odd.tolist())
    bm.to_mesh(me); bm.free()
    for o in bpy.context.scene.objects: o.select_set(False)
    ob.select_set(True); bpy.context.view_layer.objects.active = ob
    arm = region == R_ARM
    def select(mask):
        bpy.ops.object.mode_set(mode='OBJECT')
        me.polygons.foreach_set('select', mask.astype(bool)); me.update()
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_mode(type='FACE')
    select(~arm)
    bpy.ops.uv.unwrap(method='MINIMUM_STRETCH', fill_holes=True, correct_aspect=True, margin=0.0)   # the one that keeps area as well as angle: the middle of the face is not squeezed
    # a chart the unwrapper could not flatten comes back with no area: those, and the arms, are projected from a few sides instead
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.empty(len(me.loops) * 2, np.float64); me.uv_layers[0].data.foreach_get('uv', uv); uv = uv.reshape(-1, 3, 2)
    e1 = uv[:, 1] - uv[:, 0]; e2 = uv[:, 2] - uv[:, 0]; area = np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0])
    bad = arm | (area < 1e-12)
    for r in np.unique(region[bad & ~arm]): log('    chart', int(r), ':', int((bad & ~arm & (region == r)).sum()), 'of', int((region == r).sum()), 'triangles would not unwrap flat: projected instead')
    if bad.any():
        select(bad)
        bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.0, correct_aspect=True, scale_to_bounds=False)
    select(np.ones(len(T), bool))
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.empty(len(me.loops) * 2, np.float64); me.uv_layers[0].data.foreach_get('uv', uv); uv = uv.reshape(-1, 3, 2)
    # islands (faces joined through a shared point with the same UV), then each scaled by what its chart is worth
    key = {}; parent = np.arange(len(T))
    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a
    q = np.round(uv * 1e5).astype(np.int64)
    for f in range(len(T)):
        for k in range(3):
            kk = (int(T[f, k]), int(q[f, k, 0]), int(q[f, k, 1]))
            if kk in key: parent[find(f)] = find(key[kk])
            else: key[kk] = f
    isl = np.array([find(f) for f in range(len(T))])
    for i in np.unique(isl):
        sel = isl == i
        c = uv[sel].reshape(-1, 2).mean(0)
        uv[sel] = c + (uv[sel] - c) * TEXEL[int(region[sel][0])]
    # pack. How tightly Blender packs swings widely with tiny changes to the islands (40% to 75% of the square used),
    # so pack a few ways and keep the tightest.
    loose = uv.copy(); best = None
    for shape, turn, gap in [(a, b, c) for c in (0.012, 0.010, 0.014) for a in ('CONCAVE', 'CONVEX') for b in ('CARDINAL', 'ANY')]:
        me.uv_layers[0].data.foreach_set('uv', loose.ravel()); me.update()
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT')
        bpy.ops.uv.pack_islands(rotate=True, rotate_method=turn, shape_method=shape, margin=gap)
        bpy.ops.object.mode_set(mode='OBJECT')
        uv = np.empty(len(me.loops) * 2, np.float64); me.uv_layers[0].data.foreach_get('uv', uv); uv = uv.reshape(-1, 3, 2)
        e1 = uv[:, 1] - uv[:, 0]; e2 = uv[:, 2] - uv[:, 0]; used = float(np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum() / 2)
        if uv.min() < -1e-6 or uv.max() > 1 + 1e-6: continue
        if best is None or used > best[0]: best = (used, uv, shape, turn)
    used, uv, shape, turn = best
    # the packer fills the square one way and often leaves a strip empty the other: stretch the lot to fill both
    lo = uv.reshape(-1, 2).min(0); hi = uv.reshape(-1, 2).max(0); edge = 0.004
    uv = edge + (uv - lo) / (hi - lo) * (1 - 2 * edge)
    log('  packed (%s, %s): %.0f%% of the square, stretched %.2f x %.2f to fill it' % (shape.lower(), turn.lower(), used * 100, 1 / (hi[0] - lo[0]), 1 / (hi[1] - lo[1])))
    bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)
    out = []; a = 0
    for m in parts:
        out.append(uv[a:a + len(m.t)].copy()); a += len(m.t)
    log('  unwrapped:', len(np.unique(isl)), 'islands')
    return out


# ------------------------------------------------------------------ 10 bake
def rasterise(uv, W):
    """Which triangle owns each texel (row 0 = v 0) and where in it. uv: (F,3,2)."""
    fid = -np.ones((W, W), np.int32); bary = np.zeros((W, W, 3), np.float32)
    p = uv * W
    for f in range(len(p)):
        (ax, ay), (bx, by), (cx, cy) = p[f]
        den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(den) < 1e-12: continue
        x0 = max(0, int(math.floor(min(ax, bx, cx) - 0.5))); x1 = min(W - 1, int(math.ceil(max(ax, bx, cx) - 0.5)))
        y0 = max(0, int(math.floor(min(ay, by, cy) - 0.5))); y1 = min(W - 1, int(math.ceil(max(ay, by, cy) - 0.5)))
        if x1 < x0 or y1 < y0: continue
        xs = np.arange(x0, x1 + 1) + 0.5; ys = np.arange(y0, y1 + 1) + 0.5
        X, Y = np.meshgrid(xs, ys)
        l0 = ((by - cy) * (X - cx) + (cx - bx) * (Y - cy)) / den
        l1 = ((cy - ay) * (X - cx) + (ax - cx) * (Y - cy)) / den
        l2 = 1 - l0 - l1
        inside = (l0 >= -1e-4) & (l1 >= -1e-4) & (l2 >= -1e-4)
        if not inside.any(): continue
        sub = fid[y0:y1 + 1, x0:x1 + 1]; sb = bary[y0:y1 + 1, x0:x1 + 1]
        sub[inside] = f; sb[inside] = np.stack([l0, l1, l2], -1)[inside]
    return fid, bary


def spread(img, mask, rounds):
    """Grow colours outwards into unowned texels so nearest-neighbour sampling never lands on nothing."""
    img = img.copy(); mask = mask.copy()
    for _ in range(rounds):
        if mask.all(): break
        acc = np.zeros_like(img); cnt = np.zeros(mask.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            sm = np.roll(mask, (dy, dx), (0, 1)); si = np.roll(img, (dy, dx), (0, 1))
            if dy == 1: sm[0] = False
            if dy == -1: sm[-1] = False
            if dx == 1: sm[:, 0] = False
            if dx == -1: sm[:, -1] = False
            acc += si * sm[..., None]; cnt += sm
        new = ~mask & (cnt > 0)
        img[new] = acc[new] / cnt[new][:, None]; mask |= new
    return img, mask


def bake(scan, parts, uvs, cfg, W, name, debug):
    """Colour every texel. Returns (W, W, 3) sRGB floats, row 0 = top (PNG order)."""
    SS = 2; WB = W * SS
    V = np.vstack([m.v for m in parts]); SRC = np.vstack([m.src for m in parts]); SN = np.vstack([m.srcn for m in parts])
    off = np.cumsum([0] + [len(m.v) for m in parts])
    T = np.vstack([m.t + off[i] for i, m in enumerate(parts)]); kind = np.concatenate([m.kind for m in parts])
    owner = np.concatenate([np.full(len(m.t), i) for i, m in enumerate(parts)])
    uv = np.vstack(uvs)
    fid, bary = rasterise(uv, WB)
    ys, xs = np.nonzero(fid >= 0); f = fid[ys, xs]; b = bary[ys, xs].astype(np.float64)
    pos = (V[T[f]] * b[:, :, None]).sum(1); src = (SRC[T[f]] * b[:, :, None]).sum(1); sn = (SN[T[f]] * b[:, :, None]).sum(1)
    ln = np.linalg.norm(sn, axis=1, keepdims=True); sn = np.where(ln > 1e-6, sn / np.maximum(ln, 1e-9), 0)
    k = kind[f]
    col = np.zeros((len(f), 3))
    rng = np.random.default_rng(7)
    skin, suit, shirt = scan.swatch(cfg['skin_at']), scan.swatch(cfg['suit_at']), scan.swatch(cfg['shirt_at'])
    log('  colours: skin', np.round(skin, 2), 'suit', np.round(suit, 2), 'shirt', np.round(shirt, 2))
    if np.linalg.norm(shirt - skin) < 0.15: log('  WARNING: the shirt swatch is skin-coloured: move shirt_at onto the shirt (it colours the cuffs)')
    traced = (k == SCAN) | (k == STUB) | (k == EXT)
    col[traced] = scan.sample(src[traced], sn[traced])
    log('  traced', int(traced.sum()), 'texels back to the scan')
    # the neck inside the collar: one plain tone, the middle colour of the skin round the cut, a little darker the
    # deeper it goes (smearing the cut's own colours down it drew the crease under the chin and the hairline as dark
    # stripes, which show when the head turns or tips back)
    st = k == STUB; neck = skin * 0.9
    if st.any():
        like = st & (np.linalg.norm(col - skin, axis=1) < 0.25)
        if like.sum() > 50: neck = np.median(col[like], axis=0)
        head = parts[1]; d = np.clip((head.pivot[2] + 1.0 - pos[st, 2]) / 4.0, 0, 1)[:, None]
        col[st] = neck * (1.0 - 0.14 * d)
        # and the lowest edge of the head itself, where the cut clipped the top of the shirt's collar: skin, not shirt
        P = np.array(cfg['neck_p'], np.float64); N = np.array(cfg['neck_n'], np.float64); N /= np.linalg.norm(N)
        collar = scan.swatch(cfg['collar_at']) if cfg.get('collar_at') else shirt
        edge = (owner[f] == 1) & (k == SCAN) & ((src - P) @ N < 0.04) & (np.linalg.norm(col - collar, axis=1) < np.linalg.norm(col - neck, axis=1))
        if cfg.get('keep'): edge &= (src - P) @ N > -0.03     # not the kept hair or beard under the cut
        col[edge] = neck
        # the body keeps a strip of his neck too (the scan's skin just under the cut, below the chin, deep in shadow
        # in the scan): the same plain tone, so that it is one neck with the funnel when the head tips back
        like = (col * skin).sum(1) / np.maximum(np.linalg.norm(col, axis=1) * np.linalg.norm(skin), 1e-6)       # same hue as his skin, however dark
        d = src - P; strip = (owner[f] == 0) & (k == SCAN) & (d @ N > -0.10) & (np.linalg.norm(d, axis=1) < 0.36) & (like > 0.985)
        col[strip] = neck * 0.96
        log('  neck strip on the body:', int(strip.sum()), 'texels')
    log('  neck', np.round(neck, 2))
    # small repairs to the face, at the size the game shows it (places are the scan's own, seen from the front: x, height)
    face = (owner[f] == 1) & (k == SCAN) & (sn[:, 1] < -0.2); lum = col.mean(1)
    for ex, ez, rx, rz in cfg.get('lenses', []):   # spectacle lenses: the scan's are a mottle of reflections; calm them toward plain skin (the frames are left alone)
        glass = face & (((src[:, 0] - ex) / rx) ** 2 + ((src[:, 2] - ez) / rz) ** 2 < 1) & (lum > 0.36)
        col[glass] = 0.4 * col[glass] + 0.6 * skin * 0.92
    for ex, ez in cfg.get('eyes', []):             # and no eyes show behind them: paint a simple pair
        dx = src[:, 0] - ex; dz = src[:, 2] - ez; clear = face & (lum > 0.36)
        col[clear & ((dx / 0.036) ** 2 + (dz / 0.016) ** 2 < 1)] = skin * 0.4 + 0.5
        col[clear & (dx ** 2 + dz ** 2 < 0.015 ** 2)] = np.array([0.17, 0.12, 0.10])
    grain = lambda n, s: 1 + rng.normal(0, s, (n, 1))
    # the jacket below the scan: the rim's colours run straight down; the shirt's V closes and the tie comes to a point
    e = k == EXT
    if e.any():
        torso = parts[0]; zr = torso.rim_z
        ce = col[e]; ze = pos[e, 2]; xe = src[e, 0]; front = sn[e, 1] < -0.2
        lum = ce.mean(1); d_suit = np.linalg.norm(ce - suit, axis=1); d_shirt = np.linalg.norm(ce - shirt, axis=1)
        cloth = d_suit < d_shirt * 0.9
        dark_tie = None
        if cfg.get('tie_at') is not None:      # a dark tie: by its own colour, not as "not suit"
            tie = scan.swatch(cfg['tie_at'])
            dark_tie = np.linalg.norm(ce - tie, axis=1) < np.minimum(d_suit, d_shirt) * 0.8
            cloth &= ~dark_tie
        plain = suit * grain(len(ce), 0.035)
        if cfg.get('vee') is not None:
            opening = ~cloth & front
            if opening.any():
                xo = xe[opening]; x_l, x_r = np.percentile(xo, 2), np.percentile(xo, 98); x_c = (x_l + x_r) / 2; half = (x_r - x_l) / 2
                zv = zr * cfg['vee']
                t_ = np.clip((zr - ze) / (zr - zv), 0, 1.5)
                inside_v = np.abs(xe - x_c) < half * (1 - t_)
                is_tie = opening & (np.linalg.norm(ce - shirt, axis=1) > 0.22)
                if dark_tie is not None: is_tie = opening & dark_tie
                if is_tie.any():
                    xt = xe[is_tie]; t_l, t_r = np.percentile(xt, 3), np.percentile(xt, 97); t_c = (t_l + t_r) / 2; t_h = (t_r - t_l) / 2
                    zt = zr * cfg['tie_tip']
                    tip = np.clip((ze - zt) / (zr * 0.07), 0, 1)       # the last stretch narrows to a point
                    on_tie = (np.abs(xe - t_c) < t_h * tip) & (ze > zt)
                    ce = np.where((is_tie & ~on_tie)[:, None], shirt * grain(len(ce), 0.015), ce)
                edge = np.abs(np.abs(xe - x_c) - half * (1 - t_)) < half * 0.05
                ce = np.where((~inside_v & front)[:, None], plain, ce)
                ce = np.where((edge & front & (t_ < 1))[:, None], suit * 0.72, ce)
                # one button under the V, and the jacket's front edge below it
                zb = zv - zr * 0.07
                ce = np.where((front & (np.abs(xe - x_c) < half * 0.035) & (ze < zv))[:, None], suit * 0.72, ce)
                ce = np.where((front & (np.hypot((xe - x_c - half * 0.16) * torso.U, ze - zb) < 0.55))[:, None], suit * 0.45, ce)
        ce = np.where((~front & ~cloth)[:, None], plain, ce)
        col[e] = ce
    # underneath (seen from the ground when he floats off): it faces straight down, where the game's light is dim and has
    # little blue in it, so the suit's own colour comes out black there. Paint it much lighter than the suit.
    col[k == DARK] = np.clip(suit * (0.75 / max(float(suit.max()), 1e-3)), 0, 1) * grain(int((k == DARK).sum()), 0.03)
    col[k == THROAT] = neck * 0.86    # the hole the neck stands in: it shows under the neck's funnel when the head tips back, and must read as more neck
    col[k == SLEEVE] = suit * grain(int((k == SLEEVE).sum()), 0.045)
    col[k == CUFF] = shirt * grain(int((k == CUFF).sum()), 0.015)
    hmask = k == HAND
    if hmask.any():
        # finger grooves across the front of the fist
        ex = abs(cfg['elbow'][0]); hx = np.abs(pos[hmask, 0]) - ex; d = cfg['elbow'][1] - pos[hmask, 1]
        groove = (d > 10.6) & (np.abs(((hx + 2.0) / 1.0) % 1.0 - 0.5) > 0.4) & (np.abs(hx) < 1.9)
        col[hmask] = np.where(groove[:, None], skin * 0.7, skin * grain(int(hmask.sum()), 0.02))
    col = variant_colours(col, scan, cfg, owner[f], k, src, sn, skin, suit, shirt, grain)
    big = np.zeros((WB, WB, 3)); big[ys, xs] = np.clip(col, 0, 1)
    own = fid >= 0
    # 2x2 box down to the final size, counting only owned samples
    a = big.reshape(W, SS, W, SS, 3).sum((1, 3)); c = own.reshape(W, SS, W, SS).sum((1, 3))
    img = a / np.maximum(c, 1)[..., None]; mask = c > 0
    img, _ = spread(img, mask, 64)
    cover = mask.mean()
    if debug:   # which chart owns each texel (one flat colour per chart; black = nothing)
        hue = np.array([[230, 60, 60], [60, 200, 60], [250, 220, 40], [60, 100, 240], [240, 130, 30], [160, 60, 200], [60, 200, 220], [240, 120, 190], [150, 150, 150]], np.uint8)
        region = np.concatenate([m.region for m in parts]); chart = np.where(fid >= 0, region[np.maximum(fid, 0)], -1)[::SS, ::SS][::-1]
        idx = (chart + 1).astype(np.uint8); pal = np.vstack([np.zeros((1, 3), np.uint8), hue])
        open(os.path.join(debug, name + '_charts.png'), 'wb').write(png(idx, pal))
    log('  atlas %dx%d, %.0f%% used' % (W, W, cover * 100))
    if cover < 0.55: log('  WARNING: the texture packed badly (under 55% used): nudge a number (stub, stub_r, flat_top) and build again')
    return img[::-1].copy(), dict(cover=float(cover))


def variant_colours(col, scan, cfg, owner, k, src, sn, skin, suit, shirt, grain):
    """The clothing and hair variants (outfit, hair in the head file). Each keeps the scan's own light and shade: a
    texel is moved by the ratio of its brightness to the colour it is taken for. With neither key set, nothing changes."""
    outfit = cfg.get('outfit') or {}; hair = cfg.get('hair') or {}
    if not outfit and not hair: return col
    col = col.copy(); lum = lambda c: np.maximum(np.asarray(c, np.float64).mean(-1), 1e-3)
    P = np.array(cfg['neck_p'], np.float64); N = np.array(cfg['neck_n'], np.float64); N /= np.linalg.norm(N)
    body = (owner == 0) & ((k == SCAN) | (k == EXT))
    d = lambda c, ref: np.linalg.norm(c - np.asarray(ref), axis=1)
    if outfit.get('tie') is False:
        # the tie: on the chest's front, near the middle, below the cut, the colour that is none of skin, suit and shirt
        strip = body & (sn[:, 1] < -0.2) & (np.abs(src[:, 0] - P[0]) < 0.16) & ((src - P) @ N < 0)
        odd = strip & (d(col, skin) > 0.2) & (d(col, suit) > 0.2) & (d(col, shirt) > 0.2)
        if odd.sum() > 20:
            tie = np.median(col[odd], axis=0)
            on = strip & (d(col, tie) < np.minimum(d(col, shirt), d(col, suit))) & (d(col, tie) < 0.3)
            col[on] = shirt * grain(int(on.sum()), 0.015)
            log('  variant: tie', np.round(tie, 2), 'painted out on', int(on.sum()), 'texels')
        else: log('  variant: no tie found to paint out')
    if outfit.get('jacket') is not None:
        to = np.asarray(outfit['jacket'], np.float64)
        cloth = (((owner == 0) & ((k == SCAN) | (k == EXT)) & (d(col, suit) < np.minimum(d(col, shirt), d(col, skin)))) | (k == SLEEVE) | (k == DARK))
        col[cloth] = np.clip(to * (lum(col[cloth]) / lum(suit))[:, None], 0, 1)
        log('  variant: jacket', np.round(suit, 2), '->', np.round(to, 2), 'on', int(cloth.sum()), 'texels')
    if hair.get('colour') is not None:
        if not cfg.get('hair_at'): raise SystemExit('hair.colour needs hair_at')
        to = np.asarray(hair['colour'], np.float64); h0 = scan.swatch(cfg['hair_at'])
        top = hair.get('from', cfg['hair_at'][2] - 0.2)          # (scan height) the hairline: brows and lashes below it keep their colour
        on = (owner == 1) & (k == SCAN) & (src[:, 2] > top) & (d(col, h0) < np.minimum(0.25, d(col, skin)))
        col[on] = np.clip(to * (lum(col[on]) / lum(h0))[:, None], 0, 1)
        log('  variant: hair', np.round(h0, 2), '->', np.round(to, 2), 'on', int(on.sum()), 'texels')
    return col


# ------------------------------------------------------------------ 11 write
def quantise(img, colours=256, rounds=10):
    """sRGB floats -> (indices, palette) by k-means, seeded on a coarse histogram."""
    px = np.clip(img.reshape(-1, 3), 0, 1).astype(np.float32)
    q = (px * 31).astype(np.int32); code = q[:, 0] * 1024 + q[:, 1] * 32 + q[:, 2]
    u, cnt = np.unique(code, return_counts=True)
    top = u[np.argsort(-cnt)[:colours]]
    pal = np.column_stack([top // 1024, (top // 32) % 32, top % 32]).astype(np.float32) / 31
    def nearest(p):
        out = np.empty(len(p), np.int32)
        for i in range(0, len(p), 16384):
            c = p[i:i + 16384]
            out[i:i + 16384] = ((c[:, None, :] - pal[None]) ** 2).sum(2).argmin(1)
        return out
    for _ in range(rounds):
        idx = nearest(px)
        for j in range(len(pal)):
            s = idx == j
            if s.any(): pal[j] = px[s].mean(0)
    idx = nearest(px)
    return idx.reshape(img.shape[:2]).astype(np.uint8), np.clip(np.round(pal * 255), 0, 255).astype(np.uint8)


def png(idx, pal):
    h, w = idx.shape
    raw = b''.join(b'\x00' + idx[r].tobytes() for r in range(h))
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 3, 0, 0, 0)) + chunk(b'PLTE', pal.tobytes())
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def corner_normals(v, t, limit=math.radians(62)):
    """Smooth normals, except across edges sharper than `limit`."""
    me = make_mesh(v, t)
    me.polygons.foreach_set('use_smooth', np.ones(len(t), bool))
    me.set_sharp_from_angle(angle=limit)
    me.update()
    n = np.empty(len(me.loops) * 3, np.float32); me.corner_normals.foreach_get('vector', n)
    bpy.data.meshes.remove(me)
    return n.reshape(-1, 3, 3)


def shade_undersides(cn, tris, least=-0.25):
    """Corner normals (triangles, 3, 3; Blender axes) of the chosen triangles that point further down than `least`
    are turned outwards until they point down only that far."""
    sel = cn[tris]; down = sel[:, :, 2] < least
    hz = sel[:, :, :2].copy(); ln = np.linalg.norm(hz, axis=2, keepdims=True)
    hz = np.where(ln > 1e-4, hz / np.maximum(ln, 1e-9), np.array([0.0, -1.0]))      # (straight down: turn it to the front)
    sel[down] = np.concatenate([hz * math.sqrt(1 - least ** 2), np.full(hz.shape[:2] + (1,), least)], axis=2)[down]
    cn[tris] = sel


def write_glb(path, name, parts, names, pivots, uvs, png_bytes):
    """parts[0] is the root's mesh; the others become its children at their pivots. Blender axes in, glTF axes out."""
    to_gl = lambda a: np.column_stack([a[:, 0], a[:, 2], -a[:, 1]])
    bins = []; views = []; accs = []; meshes = []; nodes = []
    def view(data, target=None):
        off = sum(len(b) for b in bins); pad = (-len(data)) % 4
        bins.append(data + b'\x00' * pad)
        v = {'buffer': 0, 'byteOffset': off, 'byteLength': len(data)}
        if target: v['target'] = target
        views.append(v); return len(views) - 1
    stats = []
    for m, nm, piv, uv in zip(parts, names, pivots, uvs):
        cn = corner_normals(m.v, m.t, math.radians(HEAD_CREASE) if nm == 'Head' else math.radians(62))
        # The game's light has next to nothing coming from below, so whatever faces down goes nearly black: the underside
        # of the nose came out as a black bar, and the strip of neck the body keeps under the cut (the flesh under his
        # chin, which shows when the head tips back) as a dark block on the collar. Normals that point down, on the head
        # and round the neck hole, are bent up to a shallow angle: those places are then in shade, not in the dark.
        if nm == 'Head': shade_undersides(cn, np.ones(len(m.t), bool))
        elif nm == names[0] and len(pivots) > 1 and names[1] == 'Head':
            c = m.v[m.t].mean(1) - pivots[1]
            shade_undersides(cn, (np.hypot(c[:, 0], c[:, 1]) < 6.0) & (c[:, 2] > -4.0) & (m.kind == SCAN))
        th = np.nonzero(m.kind == THROAT)[0]
        if len(th): cn[th] = np.array([0.0, -0.7071, 0.7071])   # the hole the neck stands in is lit like the front of the neck (see the bake)
        if getattr(m, 'stub_tip', None) is not None:
            # the neck's funnel is shaded as the neck's wall (level, outwards), not as an underside: the game lights
            # anything that faces down nearly black, and this is what shows under his chin when he looks up
            st = np.nonzero(m.kind == STUB)[0]; tip = m.v[m.stub_tip]
            o = m.v[m.t[st]] - tip; o[:, :, 2] = 0
            ln = np.linalg.norm(o, axis=2, keepdims=True)
            o = np.where(ln > 1e-6, o / np.maximum(ln, 1e-9), np.array([0.0, -1.0, 0.0])) + np.array([0.0, 0.0, -0.3])   # tipped down a little: the underside of the jaw it meets is in shade
            cn[st] = o / np.linalg.norm(o, axis=2, keepdims=True)
        key = np.column_stack([m.t.reshape(-1, 1).astype(np.float64), np.round(uv.reshape(-1, 2) * 16384), np.round(cn.reshape(-1, 3) * 64)])
        _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        inv = inv.reshape(-1)
        vi = m.t.reshape(-1)[first]
        pos = to_gl(m.v[vi] - piv).astype(np.float32); nrm = to_gl(cn.reshape(-1, 3)[first]).astype(np.float32)
        nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-9)
        tex = uv.reshape(-1, 2)[first].copy(); tex[:, 1] = 1 - tex[:, 1]; tex = tex.astype(np.float32)
        ind = inv.astype(np.uint16 if len(first) < 65536 else np.uint32)
        a0 = len(accs)
        accs.append({'bufferView': view(pos.tobytes(), 34962), 'componentType': 5126, 'count': len(pos), 'type': 'VEC3', 'min': pos.min(0).tolist(), 'max': pos.max(0).tolist()})
        accs.append({'bufferView': view(nrm.tobytes(), 34962), 'componentType': 5126, 'count': len(nrm), 'type': 'VEC3'})
        accs.append({'bufferView': view(tex.tobytes(), 34962), 'componentType': 5126, 'count': len(tex), 'type': 'VEC2'})
        accs.append({'bufferView': view(ind.tobytes(), 34963), 'componentType': 5123 if ind.dtype == np.uint16 else 5125, 'count': len(ind), 'type': 'SCALAR'})
        meshes.append({'name': nm, 'primitives': [{'attributes': {'POSITION': a0, 'NORMAL': a0 + 1, 'TEXCOORD_0': a0 + 2}, 'indices': a0 + 3, 'material': 0}]})
        gp = to_gl(np.asarray(piv, np.float64)[None])[0]
        node = {'name': nm, 'mesh': len(meshes) - 1}
        if np.abs(gp).max() > 0: node['translation'] = [round(float(x), 4) for x in gp]
        nodes.append(node)
        stats.append((nm, len(m.t), len(pos)))
    if len(nodes) > 1: nodes[0]['children'] = list(range(1, len(nodes)))
    iv = view(png_bytes)
    gltf = {'asset': {'version': '2.0', 'generator': 'tools/models/busts.py'}, 'scene': 0, 'scenes': [{'name': name, 'nodes': [0]}], 'nodes': nodes, 'meshes': meshes,
            'materials': [{'name': name.lower(), 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0, 'roughnessFactor': 1}}],
            'textures': [{'sampler': 0, 'source': 0}], 'samplers': [{'magFilter': 9728, 'minFilter': 9728}], 'images': [{'bufferView': iv, 'mimeType': 'image/png'}],
            'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': sum(len(b) for b in bins)}]}
    js = json.dumps(gltf, separators=(',', ':')).encode(); js += b' ' * ((-len(js)) % 4)
    bn = b''.join(bins)
    with open(path, 'wb') as fh:
        fh.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(bn)))
        fh.write(struct.pack('<II', len(js), 0x4E4F534A) + js)
        fh.write(struct.pack('<II', len(bn), 0x004E4942) + bn)
    return stats


def standing(parts):
    """How the mesh sits against the server's standing surfaces: the top of the head (y=35.5 inside r 4.5) and the
    shoulders (y=24 inside the ellipse). Returns a one-line summary and a map (rows back to front, one cell per metre:
    the mesh's top minus the server's floor, in metres; '.' = within half a metre, '#' = nothing there at all)."""
    from mathutils.bvhtree import BVHTree
    V = np.vstack([m.v for m in parts[:2]]); off = len(parts[0].v)
    T = np.vstack([parts[0].t, parts[1].t + off])
    bvh = BVHTree.FromPolygons(V.tolist(), T.tolist())
    head = []; sh = []; miss = 0; rows = []
    for y in np.arange(5.5, -5.6, -1.0):
        row = ''
        for x in np.arange(-11.5, 11.6, 1.0):
            inh = x * x + y * y < G['headR'] ** 2; ins = (x / G['torsoRX']) ** 2 + (y / G['torsoRZ']) ** 2 < 1
            hit = bvh.ray_cast(Vector((x, y, 60)), Vector((0, 0, -1)))
            z = hit[0].z if hit[0] is not None else 0.0
            if not (inh or ins): row += ' ' if z < 20 else 'o'; continue
            d = z - (G['height'] - 0.5 if inh else G['shoulderY'])
            (head if inh else sh).append(d); miss += z < 12
            row += '#' if z < 12 else '.' if abs(d) < 0.5 else ('+' if d > 0 else '-') if abs(d) < 1.5 else str(min(9, int(abs(d)))) if d > 0 else chr(ord('a') + min(25, int(abs(d))) - 1)
        rows.append(row)
    head = np.array(head); sh = np.array(sh)
    data = dict(head=dict(mean=round(float(head.mean()), 2), lowest=round(float(head.min()), 2)),
                shoulders=dict(mean=round(float(sh.mean()), 2), lowest=round(float(sh.min()), 2), highest=round(float(sh.max()), 2)),
                spots=int(len(sh) + len(head)), uncovered=int(miss), map=rows)
    return ('head top vs 35.5: mean %+.1f, lowest %+.1f | shoulders vs 24: mean %+.1f, lowest %+.1f, highest %+.1f, %d of %d spots have nothing under them'
            % (head.mean(), head.min(), sh.mean(), sh.min(), sh.max(), miss, len(sh) + len(head))), rows, data


def neck_check(head, torso, piv, nod=NOD):
    """The game turns the head about its pivot by up to 1.05 rad and nods it between about -0.6 (the look up at his
    sign, plus a flinch) and +0.3. For each extreme: how many of the points round the bottom of the neck's funnel have
    come out of the body, and how far. Returns one line."""
    from mathutils.bvhtree import BVHTree
    bvh = BVHTree.FromPolygons(torso.v.tolist(), torso.t.tolist())
    p = head.v[head.stub_low] - piv
    q = np.column_stack([p[:, 0], p[:, 2], -p[:, 1]])           # the game's axes: x, up, front
    out = []; data = []
    lo, hi = nod
    for yaw, nod in ((0, 0), (0, lo), (0, hi), (1.1, 0), (-1.1, 0), (1.1, lo), (-1.1, lo), (1.1, hi), (-1.1, hi)):
        cy, sy, cx, sx = math.cos(yaw), math.sin(yaw), math.cos(nod), math.sin(nod)
        a = np.column_stack([q[:, 0] * cy + q[:, 2] * sy, q[:, 1], -q[:, 0] * sy + q[:, 2] * cy])          # three.js: turn (Y) first, then nod (X)
        b = np.column_stack([a[:, 0], a[:, 1] * cx - a[:, 2] * sx, a[:, 1] * sx + a[:, 2] * cx])
        w = np.column_stack([b[:, 0], -b[:, 2], b[:, 1]]) + piv
        n = 0; far = 0.0
        for pt in w:
            loc, nrm, _, dist = bvh.find_nearest(Vector(pt))
            if (Vector(pt) - loc).dot(nrm) > 0: n += 1; far = max(far, dist)
        out.append('%+.1f/%+.1f: %d (%.1f m)' % (yaw, nod, n, far) if n else '%+.1f/%+.1f: 0' % (yaw, nod))
        data.append([yaw, nod, n, round(far, 2)])
    return 'neck, turn/nod: points of %d outside the body: ' % len(p) + ', '.join(out), data


# ------------------------------------------------------------------ 12 extras: far LOD, bobblehead, sidecar, check
FAR_TRIS = 440        # the far bust (170 to 600 m) must stay under 500 triangles
FAR_TEX = 64          # and gets a 64-pixel copy of the texture
BOBBLE_BODY = 0.5     # the bobblehead: the body at half size under the full-size head


def far_lod(parts, uvs, img, path, node):
    """One mesh, everything in place, cut down to under 500 triangles. Cutting down tears a packed atlas apart, so the
    far mesh gets fresh UVs of its own and a 64-pixel texture baked from the full bust: each texel takes the colour of
    the nearest point on the bust."""
    from mathutils.bvhtree import BVHTree
    off = np.cumsum([0] + [len(m.v) for m in parts])
    V = np.vstack([m.v for m in parts]); T = np.vstack([m.t + off[i] for i, m in enumerate(parts)]); UV = np.vstack(uvs)
    target = FAR_TRIS
    for _ in range(6):
        v, t = decimate(V, T, target)
        if len(t) < 500: break
        target = int(target * 0.9)
    ob = make_object(v, t, 'far'); me = ob.data; me.uv_layers.new(name='UVMap')
    for o in bpy.context.scene.objects: o.select_set(False)
    ob.select_set(True); bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.03, correct_aspect=True, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.empty(len(me.loops) * 2, np.float64); me.uv_layers[0].data.foreach_get('uv', uv); uv = uv.reshape(-1, 3, 2)
    bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)
    W = FAR_TEX; SS = 4
    fid, bary = rasterise(uv, W * SS)
    ys, xs = np.nonzero(fid >= 0); f = fid[ys, xs]; b = bary[ys, xs].astype(np.float64)
    pos = (v[t[f]] * b[:, :, None]).sum(1)
    bvh = BVHTree.FromPolygons(V.tolist(), T.tolist())
    h, w = img.shape[:2]; col = np.zeros((len(f), 3))
    for i in range(len(f)):
        loc, _, fi, _ = bvh.find_nearest(Vector(pos[i]))
        if loc is None: continue
        a_, b_, c_ = V[T[fi]]; p = np.array(loc)
        v0, v1, v2 = b_ - a_, c_ - a_, p - a_
        d00, d01, d11, d20, d21 = v0 @ v0, v0 @ v1, v1 @ v1, v2 @ v0, v2 @ v1
        den = max(d00 * d11 - d01 * d01, 1e-20); bv = (d11 * d20 - d01 * d21) / den; bw = (d00 * d21 - d01 * d20) / den
        q = UV[fi, 0] * (1 - bv - bw) + UV[fi, 1] * bv + UV[fi, 2] * bw
        col[i] = img[int(np.clip((1 - q[1]) * h, 0, h - 1)), int(np.clip(q[0] * w, 0, w - 1))]
    big = np.zeros((W * SS, W * SS, 3)); big[ys, xs] = col; own = fid >= 0
    a2 = big.reshape(W, SS, W, SS, 3).sum((1, 3)); c2 = own.reshape(W, SS, W, SS).sum((1, 3))
    small, _ = spread(a2 / np.maximum(c2, 1)[..., None], c2 > 0, 16)
    idx, pal = quantise(small[::-1].copy(), colours=64)
    low = Mesh(v, t, SCAN, R_TORSO_F)
    write_glb(path, node, [low], [node], [np.zeros(3)], [uv], png(idx, pal))
    return dict(file=os.path.basename(path), tris=int(len(t)), bytes=os.path.getsize(path), tex=W)


def bobble(parts, names, uvs, piv, data, path, node):
    """Desk-toy bobblehead: the body at BOBBLE_BODY scale on a round base, the full-size head on top as 'Head' (the
    game springs it about its pivot). Same texture as the bust. Arms left off."""
    import copy
    torso, head = parts[0], parts[1]
    k = BOBBLE_BODY
    tb = copy.copy(torso); tb.v = torso.v * k
    pb = piv * k
    hb = copy.copy(head); hb.v = head.v - piv + pb
    # the base: a 16-sided disc under him, coloured from his jacket's underside (one point of the atlas)
    r = 0.6 * (torso.v[:, 0].max() - torso.v[:, 0].min()) * k; hgt = 1.2; n = 16
    a = np.arange(n) * 2 * math.pi / n
    ring = lambda z: np.column_stack([np.cos(a) * r, np.sin(a) * r, np.full(n, z)])
    bv = np.vstack([ring(0.0), ring(-hgt), [[0, 0, 0.0]], [[0, 0, -hgt]]])
    tri = []
    for i in range(n):
        j = (i + 1) % n
        tri += [(i, j, n + j), (i, n + j, n + i), (2 * n, j, i), (2 * n + 1, n + i, n + j)]
    base = Mesh(bv, tri, DARK, R_BOTTOM)
    dark = np.nonzero(torso.kind == DARK)[0]
    spot = uvs[0][dark].reshape(-1, 2).mean(0) if len(dark) else uvs[0][0, 0]
    buv = np.tile(spot, (len(base.t), 3, 1))
    stats = write_glb(path, node, [tb, hb, base], [node, 'Head', 'Base'], [np.zeros(3), pb, np.zeros(3)], [uvs[0], uvs[1], buv], data)
    return dict(file=os.path.basename(path), tris=int(sum(s[1] for s in stats)), bytes=os.path.getsize(path),
                height=round(float(hb.v[:, 2].max() + hgt), 2), pivot=[round(float(x), 3) for x in (pb[0], pb[2], -pb[1])])


def sha256(path):
    import hashlib
    with open(path, 'rb') as fh: return hashlib.sha256(fh.read()).hexdigest()


def glb_summary(path):
    """Triangles and points per mesh and the whole model's box (glTF axes, root space) read straight from a GLB."""
    with open(path, 'rb') as fh: b = fh.read()
    n = struct.unpack('<I', b[12:16])[0]; js = json.loads(b[20:20 + n])
    lo = np.full(3, np.inf); hi = np.full(3, -np.inf); tris = {}; verts = {}
    def walk(i, at):
        nd = js['nodes'][i]; at = at + np.array(nd.get('translation', [0, 0, 0]))
        if 'mesh' in nd:
            pr = js['meshes'][nd['mesh']]['primitives'][0]; a = js['accessors'][pr['attributes']['POSITION']]
            nonlocal lo, hi
            lo = np.minimum(lo, at + a['min']); hi = np.maximum(hi, at + a['max'])
            tris[nd['name']] = js['accessors'][pr['indices']]['count'] // 3; verts[nd['name']] = a['count']
        for c in nd.get('children', []): walk(c, at)
    for r in js['scenes'][0]['nodes']: walk(r, np.zeros(3))
    return dict(tris=tris, verts=verts, lo=lo, hi=hi)


def compare(built, id_):
    """The rebuilt bust against the shipped one: sha256 against private-assets.json; failing that, the same triangle and
    point counts and a box within 1 mm of the shipped file's (if that file is here). Returns (ok, line)."""
    rel = 'public/models/world/%s.glb' % id_
    try:
        with open(os.path.join(ROOT, 'private-assets.json')) as fh: rec = json.load(fh)['files'].get(rel)
    except (OSError, ValueError, KeyError): rec = None
    if rec is None: return None, '%s is not in private-assets.json: nothing to compare with' % rel
    got = sha256(built)
    if got == rec['sha256']: return True, '%s: sha256 matches private-assets.json (byte-identical)' % id_
    ship = os.path.join(ROOT, rel)
    if not os.path.exists(ship) or sha256(ship) != rec['sha256']:
        return False, '%s: sha256 differs from private-assets.json and the shipped file is not here to compare shape with' % id_
    a, b = glb_summary(built), glb_summary(ship)
    d = max(np.abs(a['lo'] - b['lo']).max(), np.abs(a['hi'] - b['hi']).max())
    ok = a['tris'] == b['tris'] and a['verts'] == b['verts'] and d <= 0.001
    return ok, '%s: sha256 differs; triangles %s, points %s, box within %.4f m (Blender %s): %s' % (
        id_, 'equal' if a['tris'] == b['tris'] else '%s vs %s' % (a['tris'], b['tris']),
        'equal' if a['verts'] == b['verts'] else '%s vs %s' % (a['verts'], b['verts']), d, bpy.app.version_string, 'SAME SHAPE' if ok else 'DIFFERENT')


# ------------------------------------------------------------------ one man
def build(name, cfg, opts, extras=True):
    """name = the head's id, or id~variant. Writes <name>.glb and <name>.json to --out (plus the extras)."""
    cfg = dict(cfg); cfg.pop('variants', None)
    man = name
    for k in ('tris_head', 'tris_torso'):
        if opts.get(k): cfg[k] = int(opts[k])
    for kv in opts.get('set', []):          # --set head_scale=1.3 --set neck_n=[0,-0.5,1] : try a value from the head file without editing it
        k, val = kv.split('=', 1)
        if k not in KEYS: raise SystemExit('--set %s: unknown key (see KEYS)' % k)
        cfg[k] = json.loads(val)
    src = opts.get('src_' + cfg['id']) or os.path.join(ROOT, cfg.get('src') or os.path.join('assets-src', 'meshy', cfg['id'] + '_source.glb'))
    log(man.upper(), '<-', src)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scan = Scan(src, cfg['drop_loose'])
    tag = ''
    if cfg.get('crop') or cfg.get('scan_scale'):
        import hashlib
        scan.crop(cfg.get('crop'), cfg.get('scan_scale'))
        tag = '_crop' + hashlib.sha1(json.dumps([cfg.get('crop'), cfg.get('scan_scale')]).encode()).hexdigest()[:8]
    v, t = mid_mesh(scan, src, cfg['mid_tris'], os.path.join(os.path.dirname(src), 'cache'), tag)
    if cfg.get('crop'):      # only the biggest piece: a crop can leave a hand or the corner of a block on its own
        lab = components(t, len(v)); v, t = compact(v, t[lab == np.argmax(np.bincount(lab))])
    log('  mid:', len(t), 'triangles')
    P = np.array(cfg['neck_p'], np.float64); N = np.array(cfg['neck_n'], np.float64); N /= np.linalg.norm(N)
    (hv, ht), (tv, tt) = split(v, t, P, N, cfg.get('keep'), scan)
    log('  split: head', len(ht), 'torso', len(tt))
    if opts.get('debug'): np.savez(os.path.join(opts['debug'], man + '_split.npz'), hv=hv, ht=ht, tv=tv, tt=tt)
    head = build_head(hv, ht, cfg, P, N, scan); torso = build_torso(tv, tt, cfg, P, N)
    if opts.get('debug'): np.savez(os.path.join(opts['debug'], man + '_low.npz'), hv=head.v, ht=head.t, tv=torso.v, tt=torso.t)
    if torso.rim is None: raise SystemExit('no bottom rim found on the torso')
    if getattr(head, 'stub_low', None) is None: raise SystemExit('the head has no neck ring on the cut: move neck_p/neck_n')
    piv, info = layout(head, torso, cfg)
    extend(torso, cfg)
    parts = [torso, head]; names = [cfg['node'], 'Head']; pivots = [np.zeros(3), piv]
    if not opts.get('no_arms'):
        for nm, side in (('Arm_L', 1), ('Arm_R', -1)):
            m, p = build_arm(side, cfg); parts.append(m); names.append(nm); pivots.append(p)
    log('  layout: 1 scan unit = %.2f m; Head pivot (x, back, up) %s; body turned %+.1f deg and slid (x, back, up) %s m against the collar; skull moved (x, back) %s m over the neck' % (info['U'], np.round(piv, 2), -info['twist'], np.round(info['slide'], 2), np.round(info['straighten'], 2)))
    line, rows, stand = standing(parts)
    log('  ' + line)
    nod = tuple(cfg.get('nod') or NOD)
    nline, ndata = neck_check(head, torso, piv, nod)
    log('  ' + nline)
    if opts.get('debug'):
        print('\n'.join('      ' + r for r in rows), flush=True)
        for nm, m in zip(names, parts): print('      %-6s x %.1f..%.1f  depth %.1f..%.1f  height %.1f..%.1f' % ((nm,) + tuple(np.round(np.column_stack([m.v.min(0), m.v.max(0)]).ravel(), 1))), flush=True)
    uvs = unwrap(parts)
    W = int(opts.get('tex') or 256)
    img, binfo = bake(scan, parts, uvs, cfg, W, man, opts.get('debug'))
    idx, pal = quantise(img)
    data = png(idx, pal)
    outdir = opts.get('out') or OUT_DIR
    out = os.path.join(outdir, man + '.glb')
    stats = write_glb(out, cfg['node'], parts, names, pivots, uvs, data)
    if opts.get('debug'):
        os.makedirs(opts['debug'], exist_ok=True)
        open(os.path.join(opts['debug'], man + '_atlas.png'), 'wb').write(data)
    total = sum(s[1] for s in stats)
    allv = np.vstack([m.v for m in parts])
    log('  %s: %d triangles (%s), texture %dx%d %d-colour PNG %.1f KB, file %.1f KB' % (os.path.relpath(out, ROOT), total, ', '.join('%s %d' % (s[0], s[1]) for s in stats), W, W, len(pal), len(data) / 1024, os.path.getsize(out) / 1024))
    log('  size (m): x %.1f..%.1f, depth %.1f..%.1f (front is negative), height %.1f..%.1f; head %.1f wide' % (allv[:, 0].min(), allv[:, 0].max(), allv[:, 1].min(), allv[:, 1].max(), allv[:, 2].min(), allv[:, 2].max(), np.ptp(head.v[:, 0])))
    hv = head.v[np.unique(head.t[head.kind == SCAN])]; nose = hv[np.argmin(hv[:, 1])]
    mid = hv[(np.abs(hv[:, 0] - nose[0]) < 1.0) & (hv[:, 1] < nose[1] + 3.5) & (hv[:, 2] < nose[2])]     # the face's middle strip, below the nose
    log('  for src/plugins/giants.js (JAW, CHIN): underside of the chin at y=%.1f, nose tip at y=%.1f (%.1f m in front of the axis)' % (mid[:, 2].min(), nose[2], -nose[1]))
    # ---- extras (after the bust is written, so nothing here can change its bytes)
    r3 = lambda a: [round(float(x), 3) for x in a]
    gl = lambda a: r3((a[0], a[2], -a[1]))                       # Blender axes -> glTF (x, up, front = +z)
    side = dict(
        id=cfg['id'], name=man, variant=man.split('~')[1] if '~' in man else None, node=cfg['node'],
        about='Written by tools/models/busts.py from tools/models/heads/%s.json. glTF axes, metres: x = his left, y = up from the ground he stands on (the game adds CFG.giant.baseY), z = toward his front.' % cfg['id'],
        built=dict(blender=bpy.app.version_string, script='tools/models/busts.py', tex=W),
        glb=dict(file=man + '.glb', sha256=sha256(out), rev=sha256(out)[:8], bytes=os.path.getsize(out), tris=int(total),
                 nodes={s[0]: dict(tris=int(s[1]), verts=int(s[2])) for s in stats}),
        box=dict(min=r3((allv[:, 0].min(), allv[:, 2].min(), -allv[:, 1].max())), max=r3((allv[:, 0].max(), allv[:, 2].max(), -allv[:, 1].min()))),
        head=dict(pivot=gl(piv), width=round(float(np.ptp(head.v[:, 0])), 2), crown=round(float(head.v[:, 2].max()), 2), nod=list(nod), turn=1.05),
        face=dict(jaw=round(float(mid[:, 2].min()), 2), nose=round(float(nose[2]), 2), noseFwd=round(float(-nose[1]), 2),
                  eye=round(float(nose[2] + 0.4 * (head.v[:, 2].max() - nose[2])), 2), eyeIs='estimate: 40% of the way from the nose tip to the crown'),
        shoulders=dict(width=round(float(np.ptp(torso.v[:, 0])), 2), ridge=G['shoulderY'] + RIDGE_OVER),
        standing=stand,
        neck=dict(outside=int(sum(c[2] for c in ndata)), checks=ndata, note='[turn, nod, points of the funnel outside the body, how far]; 0 outside is the bar for a new head'),
        atlas=dict(cover=round(binfo['cover'], 3), colours=int(len(pal))),
    )
    if extras:
        side['far'] = far_lod(parts, uvs, img, os.path.join(outdir, man + '_far.glb'), cfg['node'])
        log('  far: %(file)s %(tris)d triangles, %(bytes)d bytes' % side['far'])
        side['bobble'] = bobble(parts, names, uvs, piv, data, os.path.join(outdir, man + '_bobble.glb'), cfg['node'])
        log('  bobble: %(file)s %(tris)d triangles, %(height).1f m high' % side['bobble'])
    if not opts.get('no_face'):
        sys.path.insert(0, HERE)
        import contact
        fp = contact.portrait(out, os.path.join(outdir, man + '_face.png'), 96)
        side['facePng'] = dict(file=os.path.basename(fp), size=96)
        log('  face:', os.path.relpath(fp, ROOT))
    if '~' not in man:
        ok, cl = compare(out, cfg['id']); side['matchesShipped'] = ok
        log('  check:', cl)
    with open(os.path.join(outdir, man + '.json'), 'w') as fh: json.dump(side, fh, indent=1); fh.write('\n')
    return out, side


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    opts = {}; i = 0
    while i < len(argv):
        k = argv[i].lstrip('-').replace('-', '_')
        if k in ('no_arms', 'all', 'variants', 'no_extras', 'no_face'): opts[k] = True; i += 1
        elif k == 'set': opts.setdefault('set', []).append(argv[i + 1]); i += 2
        else: opts[k] = argv[i + 1]; i += 2
    heads = load_heads(opts.get('heads') or HEADS_DIR)
    ids = opts['only'].split(',') if opts.get('only') else list(heads)
    for h in ids:
        if h not in heads: raise SystemExit('no head file for %r in %s' % (h, opts.get('heads') or HEADS_DIR))
    if opts.get('out'): os.makedirs(opts['out'], exist_ok=True)
    summary = []
    for h in ids:
        _, side = build(h, heads[h], opts, extras=not opts.get('no_extras'))
        summary.append(side)
        if opts.get('variants'):
            for vn, over in sorted((heads[h].get('variants') or {}).items()):
                cfg = dict(heads[h]); cfg.update(over)
                _, s2 = build(h + '~' + vn, cfg, opts, extras=False); summary.append(s2)
    log('done: ' + ', '.join('%s %d tris%s' % (s['name'], s['glb']['tris'], '' if s.get('matchesShipped') is None else (' MATCH' if s['matchesShipped'] else ' NO MATCH')) for s in summary))
    if any(s.get('matchesShipped') is False for s in summary): sys.exit(1)


if __name__ == '__main__':   # (so that importing this file to probe a scan does not rebuild the shipped models)
    main()
