"""Builds the red and gold helmet and exports it. Repeatable, no window needed:

    blender -b --factory-startup -P assets/blender/helmet.py -- --out .build/helmet/helmet.glb [--render .build/helmet] [--voxel 0.0055]

Everything is one distance field, cut into plates, so seams and bevels are the same everywhere and plates always fit.
Coordinates below are the web page's: x right, y up, z towards the viewer; the head is 2 high. Only x >= 0 is described.
Nodes: face jaw crown side_l side_r back ear_l ear_r eyes inner. Vertex colour r = how much sky a point sees.
"""
import argparse
import sys

import bpy
import numpy as np
import openvdb

args = argparse.ArgumentParser()
args.add_argument('--out', required=True)
args.add_argument('--render')
args.add_argument('--voxel', type=float, default=0.0055)
args.add_argument('--samples', type=int, default=48)
args = args.parse_args(sys.argv[sys.argv.index('--') + 1:])

H = args.voxel
X = np.arange(-4 * H, 0.84, H, dtype=np.float32)
Y = np.arange(-1.12, 1.12, H, dtype=np.float32)
Z = np.arange(-1.0, 0.92, H, dtype=np.float32)
x, y, z = X[:, None, None], Y[None, :, None], Z[None, None, :]
ax = np.abs(x)


# ------------------------------------------------------------------ tools
def smax(a, b, k):
    h = np.clip(0.5 - 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h + k * h * (1 - h)


def smin(a, b, k):
    return -smax(-a, -b, k)


def curve(at, ys, vs):
    """Smooth line through points (monotone cubic, so it never swings past them)."""
    ys, vs = np.array(ys, float), np.array(vs, float)
    d = np.diff(vs) / np.diff(ys)
    m = np.concatenate([[d[0]], np.where(d[:-1] * d[1:] > 0, 2 * d[:-1] * d[1:] / (d[:-1] + d[1:] + 1e-12), 0), [d[-1]]])
    i = np.clip(np.searchsorted(ys, at) - 1, 0, len(ys) - 2)
    h = ys[i + 1] - ys[i]
    t = np.clip((at - ys[i]) / h, 0, 1)
    return ((2 * t**3 - 3 * t**2 + 1) * vs[i] + (t**3 - 2 * t**2 + t) * h * m[i] + (3 * t**2 - 2 * t**3) * vs[i + 1] + (t**3 - t**2) * h * m[i + 1]).astype(np.float32)


def poly(p, q, pts):
    """Signed distance to a polygon, negative inside."""
    pts = np.array(pts, np.float32)
    d, s = np.full(np.broadcast(p, q).shape, 1e9, np.float32), np.ones(np.broadcast(p, q).shape, np.float32)
    for i in range(len(pts)):
        a, b = pts[i], pts[i - 1]
        ex, ey = b - a
        wx, wy = p - a[0], q - a[1]
        t = np.clip((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1)
        d = np.minimum(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2)
        c1, c2, c3 = q >= a[1], q < b[1], ex * wy > ey * wx
        s = np.where((c1 & c2 & c3) | (~c1 & ~c2 & ~c3), -s, s)
    return s * np.sqrt(d)


def line(p, q, pts):
    d = np.full(np.broadcast(p, q).shape, 1e9, np.float32)
    for a, b in zip(pts, pts[1:]):
        ex, ey = b[0] - a[0], b[1] - a[1]
        t = np.clip(((p - a[0]) * ex + (q - a[1]) * ey) / (ex * ex + ey * ey), 0, 1)
        d = np.minimum(d, (p - a[0] - ex * t) ** 2 + (q - a[1] - ey * t) ** 2)
    return np.sqrt(d)


def mirrored(pts):
    """Close a half outline, given from the top centre down to the bottom centre."""
    return pts + [(-a, b) for a, b in reversed(pts) if a > 1e-6]


# ------------------------------------------------------------------ the head
def body():
    """Cross-sections: half width, front and back, and how square they are. Above the eyes they close into one dome."""
    N, up_ = 2.45, 0.28
    ys = [-1.10, -0.95, -0.85, -0.65, -0.45, -0.20, 0.05, 0.28]
    w = curve(Y, ys, [0.36, 0.405, 0.445, 0.520, 0.575, 0.620, 0.645, 0.650])
    f = curve(Y, ys, [0.54, 0.600, 0.640, 0.665, 0.675, 0.690, 0.705, 0.705])
    b = curve(Y, ys, [0.36, 0.440, 0.500, 0.600, 0.690, 0.770, 0.820, 0.835])
    n = curve(Y, ys, [3.0, 3.0, 3.0, 2.9, 2.75, 2.6, 2.5, N])
    w, f, b, n = (v[None, :, None] for v in (w, f, b, n))
    t = np.clip((y - up_) / (0.985 - up_), 0, None)
    g = (((ax / w) ** n + (np.abs(z) / np.where(z > 0, f, b)) ** n + t ** 2.15) ** (1 / n)).astype(np.float32) - 1
    gx, gy, gz = np.gradient(g, H)
    d = g / np.maximum(np.sqrt(gx * gx + gy * gy + gz * gz), 0.6)
    return smax(d, -0.955 - y + 0.10 * (0.55 - z), 0.05)


def plane(nx, ny, nz, px, py, pz):
    l = (nx * nx + ny * ny + nz * nz) ** 0.5
    return ((ax - px) * nx + (y - py) * ny + (z - pz) * nz) / l


S = body()
# Flat cuts give the face its folded-metal look: cheeks fall away from a central block, the jaw tucks in.
S = smax(S, plane(0.60, -0.02, 0.80, 0.300, -0.10, 0.620), 0.030)
S = smax(S, plane(0.50, -0.34, 0.80, 0.255, -0.60, 0.600), 0.026)
S = smax(S, plane(0.00, 0.44, 0.90, 0.0, 0.42, 0.655), 0.05)
S = smax(S, plane(0.52, 0.40, 0.76, 0.330, 0.42, 0.560), 0.035)
S = smax(S, plane(0.00, -0.62, 0.78, 0.0, -0.86, 0.600), 0.03)

px, py = X[:, None], Y[None, :]
apx = np.abs(px)
up = lambda a: a[:, :, None]                 # an (x, y) picture pushed through in z

EYE = [(0.130, 0.018), (0.142, 0.084), (0.270, 0.112), (0.412, 0.128), (0.436, 0.098), (0.388, 0.034), (0.255, 0.000)]
eye = poly(apx, py, EYE)
front = z > 0.1
# Under the brow the metal steps back, and climbs out again towards the cheek.
socket = poly(apx, py, [(0.090, -0.030), (0.105, 0.098), (0.270, 0.138), (0.436, 0.156), (0.484, 0.095), (0.418, -0.010), (0.255, -0.070)])
slope = np.clip((0.15 + 0.10 * apx - py) / 0.21, 0, 1)
S = S + np.where(front, up(np.clip(-socket / 0.022, 0, 1) * 0.052 * (1 - slope) ** 0.7), 0)
# The brow itself stands proud.
brow = np.clip(1 - np.abs(py - (0.165 + 0.09 * apx)) / 0.06, 0, 1) * np.clip((0.50 - apx) / 0.10, 0, 1)
S = S - np.where(front, up(0.014 * brow * brow * (3 - 2 * brow)), 0)


def groove(s, d, wide, deep):
    return s + np.where(front, up(deep * np.clip(1 - d / wide, 0, 1)), 0)


S = groove(S, line(apx, py, [(0.158, -0.085), (0.178, -0.300), (0.250, -0.470)]), 0.014, 0.016)      # beside the muzzle
S = groove(S, line(apx, py, [(0.0, 0.385), (0.150, 0.385), (0.245, 0.300), (0.440, 0.330)]), 0.012, 0.012)   # above the brow
mouth = poly(apx, py, mirrored([(0, -0.506), (0.185, -0.506), (0.234, -0.500), (0.236, -0.518), (0.190, -0.530), (0, -0.530)]))
S = S + np.where(front, up(0.055 * np.clip(-mouth / 0.006 + 0.5, 0, 1)), 0)
S = groove(S, line(apx, py, [(0.215, -0.600), (0.170, -0.700), (0.170, -0.960)]), 0.012, 0.012)                         # chin

# ------------------------------------------------------------------ plates
FACE = mirrored([(0, 0.640), (0.215, 0.640), (0.285, 0.520), (0.400, 0.465), (0.478, 0.330), (0.512, 0.130), (0.522, -0.060), (0.468, -0.150), (0.462, -0.300),
                 (0.462, -0.430), (0.345, -0.492), (0.235, -0.5120), (0.190, -0.5185), (0, -0.5185)])
JAW = mirrored([(0, -0.5185), (0.190, -0.5185), (0.235, -0.5120), (0.345, -0.492), (0.462, -0.430), (0.462, -0.560), (0.405, -0.760), (0.320, -0.880), (0.300, -1.10), (0, -1.10)])
OPEN = FACE[:10] + JAW[5:10]                # both together, without the seam
OPEN = mirrored(OPEN)
gold = up(poly(px, py, FACE))
jaw = up(poly(px, py, JAW))
nz = np.float32(0.02)
gold, jaw = smax(gold, nz - z, 0.02), smax(jaw, nz - z, 0.02)
zy = lambda pts: poly(Z[None, :], Y[:, None], pts)[None]          # the same from the side
top = zy([(1.2, 0.300), (0.440, 0.300), (0.260, 0.360), (-0.180, 0.360), (-0.330, 0.250), (-1.2, 0.250), (-1.2, 1.3), (1.2, 1.3)])
rear = zy([(-0.330, 1.3), (-0.330, 0.250), (-0.260, -0.180), (-0.330, -1.3), (-1.3, -1.3), (-1.3, 1.3)])
disc = np.sqrt((y + 0.03) ** 2 + (z + 0.02) ** 2)
EAR = 0.200

away = np.minimum(gold, jaw)
side = Z[None, :]
hinge = np.minimum(line(side, Y[:, None], [(0.60, -0.330), (0.300, -0.330), (0.180, -0.480), (-0.262, -0.480)]), line(side, Y[:, None], [(0.60, 0.120), (0.330, 0.120), (0.255, 0.050)]))[None]
S = S + np.where(z < 0.56, 0.010 * np.clip(1 - hinge / 0.010, 0, 1) * np.clip(away / 0.02 - 1, 0, 1), 0)
band = line(side, Y[:, None], [(-0.330, -0.250), (-1.0, -0.330)])[None]
S = S + 0.010 * np.clip(1 - band / 0.010, 0, 1)
GAP, THICK, BEVEL = 0.0050, 0.050, 0.013


def plate(*cuts, lift=0.0):
    d = smax(S - lift, -(S + THICK), 0.012)
    for c in cuts:
        d = smax(d, c + GAP, BEVEL)
    return d


ridge = 0.012 * np.clip((0.150 - np.abs(x)) / 0.012, 0, 1)            # the raised band over the crown
holes = np.where(front, up(eye), 1.0)
parts = {
    'face': smax(plate(gold, lift=0.010), -(holes + 0.002), 0.008),
    'jaw': plate(jaw, lift=0.006),
    'crown': plate(-away, top, lift=ridge),
    'back': plate(-away, -top, rear),
    'side': plate(-away, -top, -rear, EAR - disc),
}
ring = np.abs(disc - 0.150) - 0.014
wall = 0.655 - 0.10 * np.clip(disc, 0, 0.3) ** 2
puck = smax(smax(disc - EAR + GAP, x - wall, 0.018), 0.52 - x, 0.01)
puck = smax(puck, -smax(ring, wall - 0.018 - x, 0.008), 0.008)
parts['ear'] = smax(puck, -smax(disc - 0.066, wall - 0.030 - x, 0.01), 0.01)
parts['eyes'] = smax(smax(up(eye) - 0.012, S + 0.026, 0.006), smax(-(S + 0.040), 0.1 - z, 0.006), 0.006)
parts['inner'] = smax(S + THICK + 0.008, -(S + THICK + 0.045), 0.01)
parts['inner'] = smax(parts['inner'], -np.maximum(up(poly(px, py, OPEN)) + 0.04, -z + 0.05), 0.02)       # open behind the visor, from brow to chin

SIDED, BUDGET = {'side', 'ear'}, {'face': 24000, 'jaw': 9000, 'crown': 10000, 'back': 6000, 'side': 7000, 'ear': 3200, 'eyes': 1200, 'inner': 3000}


def whole(d, half):
    """Mirror to the other side; `half` keeps only x > 0."""
    if half:
        return d, X[0]
    keep = d[4:]                                             # X[4] is 0
    return np.concatenate([keep[:0:-1], keep]), -X[-1]


solid = whole(np.minimum.reduce([parts[k] for k in ('face', 'jaw', 'crown', 'back', 'side', 'ear', 'inner')]), False)


def sample(f, x0, p):
    q = (p - np.array([x0, Y[0], Z[0]])) / H
    q = np.clip(q, 0, np.array(f.shape) - 1.001)
    i = q.astype(int)
    t = q - i
    out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                k = np.where(a, t[:, 0], 1 - t[:, 0]) * np.where(b, t[:, 1], 1 - t[:, 1]) * np.where(c, t[:, 2], 1 - t[:, 2])
                out = out + k * f[i[:, 0] + a, i[:, 1] + b, i[:, 2] + c]
    return out


def slopes(f, x0, p):
    e = H * 0.75
    g = np.stack([sample(f, x0, p + np.eye(3)[k] * e) - sample(f, x0, p - np.eye(3)[k] * e) for k in range(3)], 1)
    return g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)


# ------------------------------------------------------------------ meshes
bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, colour, metal, rough, emit=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*colour, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    b.inputs['Coat Weight'].default_value = 0.0 if emit else 0.6
    b.inputs['Coat Roughness'].default_value = 0.12
    if emit:
        b.inputs['Emission Color'].default_value = (0.75, 0.93, 1, 1)
        b.inputs['Emission Strength'].default_value = emit
    return m


RED, GOLD = material('red', (0.36, 0.012, 0.010), 0.85, 0.30), material('gold', (0.86, 0.50, 0.16), 1.0, 0.27)
DARK, LIGHT = material('dark', (0.03, 0.032, 0.036), 0.8, 0.5), material('light', (0.8, 0.95, 1), 0, 0.4, 6)
LOOK = {'face': GOLD, 'jaw': GOLD, 'crown': RED, 'back': RED, 'side': RED, 'ear': RED, 'eyes': LIGHT, 'inner': DARK}


def build(kind, name, d, x0, flip=False):
    grid = openvdb.FloatGrid(1.0)
    grid.copyFromArray(np.clip(d / H, -4, 4).astype(np.float32))
    pts, tris, quads = grid.convertToPolygons(isovalue=0.0, adaptivity=0.0)
    pts = pts * H + np.array([x0, Y[0], Z[0]])
    to_blender = lambda p: np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)
    me = bpy.data.meshes.new(name)
    me.from_pydata(to_blender(pts).tolist(), [], [list(map(int, q)) for q in tris] + [list(map(int, q)) for q in quads])
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    m = ob.modifiers.new('less', 'DECIMATE')
    m.ratio = min(1, BUDGET[kind] / max(1, sum(len(p.vertices) - 2 for p in me.polygons)))
    bpy.ops.object.modifier_apply(modifier='less')
    me = ob.data
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    p = np.stack([co[:, 0], co[:, 2], -co[:, 1]], 1)
    n = slopes(d, x0, p)
    see = np.ones(len(p))
    for r in (0.02, 0.045, 0.09, 0.16):
        see *= np.clip(0.35 + 0.65 * sample(*solid, p + n * r) / r, 0.25, 1)
    if flip:
        p, n = p * [-1, 1, 1], n * [-1, 1, 1]
        me.vertices.foreach_set('co', to_blender(p).ravel())
    # Make every face point outwards, whatever order the mesher used.
    nb = to_blender(n)
    me.update()
    out = sum(float(np.dot(nb[f.vertices[0]], f.normal)) > 0 for f in me.polygons)
    if out < len(me.polygons) / 2:
        me.flip_normals()
    col = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    col.data.foreach_set('color', np.stack([see, see, see, np.ones(len(see))], 1).ravel())
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    me.normals_split_custom_set_from_vertices(nb.tolist())
    me.materials.append(LOOK[kind])
    print(f'{name}: {len(me.vertices)} points, {len(me.polygons)} faces')


for kind, d in parts.items():
    d = np.broadcast_to(d, S.shape)
    if kind in SIDED:
        build(kind, kind + '_r', d, X[0])
        build(kind, kind + '_l', d, X[0], True)
    else:
        build(kind, kind, *whole(d, False))

bpy.ops.export_scene.gltf(filepath=bpy.path.abspath(args.out), export_format='GLB', export_yup=True, export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_animations=False)

# ------------------------------------------------------------------ a look at it
if args.render:
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = args.samples
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = 760, 860
    sc.view_settings.view_transform = 'AgX'
    w = sc.world = bpy.data.worlds.new('w')
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (0.05, 0.06, 0.08, 1)

    def lamp(at, size, power, colour=(1, 1, 1)):
        l = bpy.data.lights.new('l', 'AREA')
        l.size, l.energy, l.color = size, power, colour
        o = bpy.data.objects.new('l', l)
        o.location = at
        c = o.constraints.new('TRACK_TO')
        c.target, c.track_axis, c.up_axis = aim, 'TRACK_NEGATIVE_Z', 'UP_Y'
        sc.collection.objects.link(o)

    aim = bpy.data.objects.new('aim', None)
    sc.collection.objects.link(aim)
    lamp((-3, -4, 3.5), 2.5, 420), lamp((4, -2.5, 1), 1.6, 180, (0.8, 0.9, 1)), lamp((0, 3.5, 3), 2, 300, (0.7, 0.85, 1)), lamp((0, -5, -2), 3, 60)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.lens = 85
    sc.collection.objects.link(cam)
    c = cam.constraints.new('TRACK_TO')
    c.target, c.track_axis, c.up_axis = aim, 'TRACK_NEGATIVE_Z', 'UP_Y'
    sc.camera = cam
    for name, at in {'front': (0, -7, 0.1), 'three': (-4.2, -5.4, 0.9), 'side': (7, -0.6, 0.2)}.items():
        cam.location = at
        sc.render.filepath = f'{args.render}/{name}.png'
        bpy.ops.render.render(write_still=True)
