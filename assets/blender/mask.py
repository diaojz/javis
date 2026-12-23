"""Builds the mask 弦面 and exports it. Repeatable, no window needed:

    blender -b --factory-startup -P assets/blender/mask.py -- --out .build/mask/mask.glb [--render .build/mask] [--samples 48]

Coordinates below are the web page's: x right, y up, z towards the viewer. Nodes:
  rib_00..rib_40   left to right, origin on the rib's centre line, extras.n = outward normal, extras.t = -1..1
  iris             the ring, origin at its centre, extras.n = the axis it faces along
  blade_0..blade_8 children of iris, origin on the hinge; turning about the axis opens and closes them
  inner            the dark translucent layer behind the ribs
Vertex colour: r = how thin the ceramic is here (light passes), g = position along the rib, b = front (1) to back (0).
"""
import argparse
import math
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

RIBS, SEG, AROUND = 41, 72, 12
HEIGHT, WIDE, DEEP = 2.6, 0.70, 0.60
IRIS_X, IRIS_Y, IRIS_R, BLADES = 0.17, 0.33, 0.2, 9

args = argparse.ArgumentParser()
args.add_argument('--out', required=True)
args.add_argument('--render')
args.add_argument('--samples', type=int, default=48)
args.add_argument('--size', type=int, default=900)
args = args.parse_args(sys.argv[sys.argv.index('--') + 1:])


def to_blender(p):
    return Vector((p[0], -p[2], p[1]))


def leaf(u):
    """Half width at u (0 top, 1 bottom): broad shoulders, long tapering foot."""
    u = min(1, max(0, u))
    # The ends stay open a little, so the staves fan out there instead of colliding in one point.
    return WIDE * (math.sin(math.pi * u ** 0.68) ** 0.95 + 0.30 * (1 - u) ** 3 + 0.085 * u ** 3)


def shell(t, u, lift=0.0):
    """A point on the curved leaf. t crosses it from -1 to 1."""
    s = math.sin(math.pi * u)
    x = t * leaf(u) * 0.93 + 0.085 * s * (1 - t * t) - 0.03 * math.sin(2 * math.pi * u)
    y = HEIGHT * (0.5 - u) + 0.05 * t * s - 0.26 * t * t * (1 - u) ** 2.5 + 0.20 * t * t * u ** 4 + 0.03 * t * (1 - u) ** 3
    z = DEEP * (math.cos(t * 1.22) - 0.36) * max(0.0, math.sin(math.pi * u ** 0.86)) ** 0.62 + 0.05 * math.sin(3.1 * u + 1.3 * t)
    return Vector((x, y, z + lift))


def flow(t, u):
    """The same, but parting around the iris the way grain parts around a knot."""
    p = shell(t, u)
    dx, dy = p.x - IRIS_X, p.y - IRIS_Y
    d = math.hypot(dx, dy) or 1e-6
    push = math.sqrt(d * d + (IRIS_R * 1.16) ** 2 * math.exp(-((d / 0.62) ** 2))) / d
    return Vector((IRIS_X + dx * push, IRIS_Y + dy * push, p.z))


def normal(t, u, e=2e-3):
    n = (shell(t + e, u) - shell(t - e, u)).cross(shell(t, max(0, u - e)) - shell(t, min(1, u + e)))
    return n.normalized() if n.length > 1e-9 else Vector((0, 0, 1))


def add(name, verts, faces, colours, origin, extras, material, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([to_blender(v - origin) for v in verts], [], faces)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    col = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    for i, c in enumerate(colours):
        col.data[i].color = (*c, 1)
    if smooth:
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    me.materials.append(material)
    ob = bpy.data.objects.new(name, me)
    ob.location = to_blender(origin)
    for k, v in extras.items():
        ob[k] = v
    bpy.context.scene.collection.objects.link(ob)
    return ob


def sweep(rings, cols):
    """Join rings of equal length into a closed tube."""
    n = len(rings[0])
    verts = [v for r in rings for v in r]
    faces = [[a * n + i, a * n + (i + 1) % n, (a + 1) * n + (i + 1) % n, (a + 1) * n + i] for a in range(len(rings) - 1) for i in range(n)]
    faces += [list(range(n))[::-1], [(len(rings) - 1) * n + i for i in range(n)]]
    return verts, faces, [c for r in cols for c in r]


def material(name, colour, rough, trans=0.0, emit=None, sss=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*colour, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Transmission Weight'].default_value = trans
    b.inputs['Subsurface Weight'].default_value = sss
    b.inputs['Subsurface Radius'].default_value = (0.09, 0.06, 0.045)
    if emit:
        b.inputs['Emission Color'].default_value = (*emit[0], 1)
        b.inputs['Emission Strength'].default_value = emit[1]
    return m


def rib(i, mat):
    t = -1 + 2 * i / (RIBS - 1)
    # Ends are staggered, so the outline reads as separate staves and not as one cut edge.
    top = 0.004 + 0.022 * ((i * 7) % 5) / 4
    end = 0.996 - 0.15 * abs(t) ** 1.8 - 0.03 * ((i * 3) % 4) / 3
    rings, cols = [], []
    for k in range(SEG + 1):
        u = top + (end - top) * k / SEG
        c, n = flow(t, u), normal(t, u)
        along = (flow(t, min(1, u + 4e-3)) - flow(t, max(0, u - 4e-3))).normalized()
        side = along.cross(n).normalized()
        n = side.cross(along).normalized()
        if n.z < 0 and abs(t) < 0.8:
            n = -n
        twist = 0.42 * t + 0.16 * math.sin(math.pi * 2 * u + t * 2)          # louvres: each stave leans a little more than the last
        side, n = side * math.cos(twist) + n * math.sin(twist), n * math.cos(twist) - side * math.sin(twist)
        # Real distance to the neighbour, so the gap stays open even where the staves crowd together.
        near = min((flow(t + s * 2 / (RIBS - 1), u) - c).length for s in (-1, 1) if abs(t + s * 2 / (RIBS - 1)) < 1.001)
        cap = min(1.0, 2.6 * math.sin(math.pi * k / SEG) ** 0.5 + 0.05)      # soft ends
        half = min(0.0098, near * 0.27) * cap
        deep = (0.036 + 0.026 * math.sin(math.pi * u) + 0.014 * abs(t)) * cap
        ring, col = [], []
        for a in range(AROUND):
            w = 2 * math.pi * a / AROUND
            sx, sy = math.copysign(abs(math.cos(w)) ** 0.62, math.cos(w)), math.copysign(abs(math.sin(w)) ** 0.8, math.sin(w))
            thin = 0.55 + 0.45 * abs(sy)                                      # knife-like front and back, fuller middle
            ring.append(c + side * (half * sx * (1.12 - 0.5 * abs(sy))) + n * (deep * sy))
            col.append((thin * (1.2 - half / 0.0098 * 0.5), (u - top) / (end - top), sy * 0.5 + 0.5))
        rings.append(ring)
        cols.append(col)
    mid = 0.42
    return add(f'rib_{i:02d}', *sweep(rings, cols), flow(t, mid), {'n': list(normal(t, mid)), 't': t}, mat)


def iris(mat, blade_mat, coral):
    axis = (normal(0.2, 0.38) + Vector((0, 0, 1.2))).normalized()
    centre = Vector((IRIS_X, IRIS_Y, max(shell(x / 10, 0.38).z for x in range(-2, 7)) + 0.012))
    ex = Vector((0, 1, 0)).cross(axis).normalized()
    ey = axis.cross(ex).normalized()

    def at(x, y, z):
        return centre + ex * x + ey * y + axis * z

    def ring(name, r, w, d, m, z=0.0, segs=96):
        rings, cols = [], []
        for a in range(segs + 1):
            f = 2 * math.pi * a / segs
            pts = [(r + w * math.cos(q) * (1 + 0.12 * math.sin(f + 0.7)), z + d * math.sin(q)) for q in (2 * math.pi * j / 10 for j in range(10))]
            rings.append([at(math.cos(f) * x, math.sin(f) * x, y) for x, y in pts])
            cols.append([(0.5, a / segs, 0.5 + 0.5 * math.sin(2 * math.pi * j / 10)) for j in range(10)])
        v, f, c = sweep(rings, cols)
        return add(name, v, f[:-2], c, centre, {'n': list(axis)}, m)

    body = ring('iris', IRIS_R, 0.024, 0.036, mat)
    lip = ring('iris_lip', IRIS_R - 0.026, 0.0045, 0.0045, coral, 0.03)
    out = [body, lip]
    for b in range(BLADES):
        # At rest a blade hugs the ring; swinging it about its hinge moves the free end across the opening.
        rings, cols, r = [], [], IRIS_R - 0.012
        for k in range(29):
            q = k / 28
            f, w = math.radians(118) * q, 0.066 * math.sin(math.pi * (0.1 + 0.9 * q) ** 0.8) ** 0.7 + 0.004
            inner, outer = r - w * 1.55, r - w * 0.05
            z = 0.012 - 0.016 * q
            rim = [(inner, z), (inner + 0.004, z + 0.003), (outer, z + 0.003), (outer, z - 0.003), (inner + 0.004, z - 0.003)]
            rings.append([at(math.cos(f) * x, math.sin(f) * x, y) for x, y in rim])
            cols.append([(1.0 if j in (0, 1, 4) else 0.5, q, 1.0 if j < 3 else 0.0) for j in range(5)])
        v, faces, c = sweep(rings, cols)
        turn = Matrix.Rotation(2 * math.pi * b / BLADES, 4, axis)
        v = [centre + turn @ (p - centre) for p in v]
        hinge = centre + turn @ (at(r, 0, 0) - centre)
        ob = add(f'blade_{b}', v, faces, c, hinge, {'n': list(axis)}, blade_mat)
        out.append(ob)
    bpy.context.view_layer.update()
    for ob in out[1:]:
        ob.parent, ob.matrix_parent_inverse = body, body.matrix_world.inverted()
    return out


def inner(mat):
    nu, nt = 48, 28
    v, c, f = [], [], []
    for a in range(nu + 1):
        u = 0.05 + 0.86 * a / nu
        for b in range(nt + 1):
            t = -0.93 + 1.86 * b / nt
            v.append(shell(t, u) - normal(t, u) * 0.15)
            c.append((0.4, a / nu, 0.0))
    for a in range(nu):
        for b in range(nt):
            p = a * (nt + 1) + b
            f.append([p, p + 1, p + nt + 2, p + nt + 1])
    return add('inner', v, f, c, Vector((0, 0, 0)), {}, mat)


def render(folder):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = args.samples
    sc.cycles.use_denoising = True
    try:
        pref = bpy.context.preferences.addons['cycles'].preferences
        pref.compute_device_type = 'METAL'
        pref.get_devices()
        for d in pref.devices:
            d.use = True
        sc.cycles.device = 'GPU'
    except Exception as e:      # noqa: BLE001 - any other machine renders on the CPU
        print('CPU render:', e)
    sc.render.resolution_x, sc.render.resolution_y = int(args.size * 0.8), args.size
    sc.view_settings.view_transform = 'AgX'
    world = bpy.data.worlds.new('w')
    sc.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.006, 0.014, 0.018, 1)

    def area(p, target, size, power, colour):
        l = bpy.data.lights.new('l', 'AREA')
        l.size, l.energy, l.color = size, power, colour
        o = bpy.data.objects.new('l', l)
        o.location = to_blender(p)
        o.rotation_euler = (to_blender(target) - o.location).to_track_quat('-Z', 'Y').to_euler()
        sc.collection.objects.link(o)

    area((-2.6, 2.4, 2.6), (0, 0, 0), 1.6, 90, (0.92, 0.97, 1.0))
    area((3.0, 0.4, -1.4), (0, 0, 0), 1.0, 70, (0.45, 0.85, 1.0))
    area((0.1, 0.1, -0.35), (0.1, 0.1, 2), 0.9, 60, (0.35, 0.9, 1.0))          # the light inside
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.lens = 70
    sc.collection.objects.link(cam)
    sc.camera = cam
    for name, yaw in (('front', 0), ('three-quarter', 38), ('side', 90)):
        a = math.radians(yaw)
        cam.location = to_blender((math.sin(a) * 6.6, 0.25, math.cos(a) * 6.6))
        cam.rotation_euler = (to_blender((0, 0, 0.1)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = f'{folder}/{name}.png'
        bpy.ops.render.render(write_still=True)


bpy.ops.wm.read_factory_settings(use_empty=True)
ceramic = material('ceramic', (0.86, 0.88, 0.86), 0.42, sss=0.35)
coral = material('coral', (0.95, 0.32, 0.22), 0.35, emit=((1.0, 0.3, 0.18), 0.8))
ink = material('ink', (0.02, 0.075, 0.085), 0.2, trans=0.55)
blade = material('blade', (0.62, 0.68, 0.67), 0.3, sss=0.2)
for i in range(RIBS):
    rib(i, ceramic)
iris(ceramic, blade, coral)
inner(ink)
bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(filepath=bpy.path.abspath(args.out) if args.out.startswith('//') else __import__('os').path.abspath(args.out),
                          export_format='GLB', export_extras=True, export_yup=True, export_vertex_color='ACTIVE', export_texcoords=False, export_animations=False)
if args.render:
    render(__import__('os').path.abspath(args.render))
print('MASK OK', len(bpy.data.objects))
