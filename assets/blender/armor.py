"""Builds the whole suit of armour, an original design, and exports it. Repeatable, no window needed:

    blender -b --factory-startup -P assets/blender/armor.py -- --out .build/armor/armor.glb [--render .build/armor] [--fine 1]

Then: gltfpack -cc -kn -km -i .build/armor/armor.glb -o web/public/scene/armor.glb

Everything is a distance field cut into plates, so seams and bevels are the same everywhere and plates always fit.
Coordinates are the web page's: x right, y up, z towards the viewer. The head is 2 high with its middle at 0; the soles are at
FLOOR. Only x >= 0 is described. `--fine 2` doubles the size of the voxels, for a quick look.
Vertex colour: r = how much sky a point sees, g = how exposed it is (0.5 flat, 1 a sharp edge, 0 a crease),
b = distance to the edge of its plate / RIM. The web page paints wear, dirt and trim from these three.
"""
import argparse
import sys

import bpy
import numpy as np
import openvdb

args = argparse.ArgumentParser()
args.add_argument('--out', required=True)
args.add_argument('--render')
args.add_argument('--fine', type=float, default=1)
args.add_argument('--samples', type=int, default=32)
args = args.parse_args(sys.argv[sys.argv.index('--') + 1:])
FLOOR, RIM = -14.2, 0.25


# ------------------------------------------------------------------ tools
def smax(a, b, k):
    h = np.clip(0.5 - 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h + k * h * (1 - h)


def smin(a, b, k):
    return -smax(-a, -b, k)


def step(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def curve(at, ys, vs):
    """Smooth line through points (monotone cubic, so it never swings past them)."""
    ys, vs = np.array(ys, float), np.array(vs, float)
    if ys[0] > ys[-1]:
        ys, vs = ys[::-1], vs[::-1]
    d = np.diff(vs) / np.diff(ys)
    m = np.concatenate([[d[0]], np.where(d[:-1] * d[1:] > 0, 2 * d[:-1] * d[1:] / (d[:-1] + d[1:] + 1e-12), 0), [d[-1]]])
    i = np.clip(np.searchsorted(ys, at) - 1, 0, len(ys) - 2)
    h = ys[i + 1] - ys[i]
    t = np.clip((at - ys[i]) / h, 0, 1)
    return ((2 * t**3 - 3 * t**2 + 1) * vs[i] + (t**3 - 2 * t**2 + t) * h * m[i] + (3 * t**2 - 2 * t**3) * vs[i + 1] + (t**3 - t**2) * h * m[i + 1]).astype(np.float32)


def poly(p, q, pts):
    """Signed distance to a polygon, negative inside."""
    pts = np.array(pts, np.float32)
    shape = np.broadcast(p, q).shape
    d, s = np.full(shape, 1e9, np.float32), np.ones(shape, np.float32)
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


def notch(d, wide, deep):
    """What to add to a surface to cut a V-shaped line into it, `d` away from the middle of the line."""
    return deep * np.clip(1 - d / wide, 0, 1)


def studs(u, v, every, r):
    """Round rivet heads along the line v = 0, one `every` so far in u."""
    q = ((u / every) % 1 - 0.5) * every
    return 0.62 * np.sqrt(np.clip(r * r - q * q - v * v, 0, None))


class Space:
    """A box of voxels and the parts that are cut out of it."""

    def __init__(self, x, y, z, h, half=False):
        self.h = h = h * args.fine
        self.X = np.arange(-4 * h if half else x[0], x[1], h, dtype=np.float32)
        self.Y, self.Z = np.arange(*y, h, dtype=np.float32), np.arange(*z, h, dtype=np.float32)
        self.x, self.y, self.z = self.X[:, None, None], self.Y[None, :, None], self.Z[None, None, :]
        self.ax, self.half, self.parts = np.abs(self.x), half, {}

    def cone(self, a, b, ra, rb, flat=1.0):
        """A limb: thick at one end, thin at the other. Also returns how far along it we are. `flat` squeezes it in z."""
        a, b = np.array(a, np.float32), np.array(b, np.float32)
        e = b - a
        px, py, pz = self.ax - a[0], self.y - a[1], self.z - a[2]
        t = (px * e[0] + py * e[1] + pz * e[2]) / (e @ e)
        c = np.clip(t, 0, 1)
        return np.sqrt((px - c * e[0]) ** 2 + (py - c * e[1]) ** 2 + ((pz - c * e[2]) / flat) ** 2) - (ra + (rb - ra) * c), t

    def ball(self, c, r):
        q = np.sqrt(((self.ax - c[0]) / r[0]) ** 2 + ((self.y - c[1]) / r[1]) ** 2 + ((self.z - c[2]) / r[2]) ** 2)
        return (q - 1) * min(r)

    def plane(self, n, p):
        n = np.array(n, np.float32) / np.linalg.norm(n)
        return (self.ax - p[0]) * n[0] + (self.y - p[1]) * n[1] + (self.z - p[2]) * n[2]

    def true(self, g, least=0.6):
        """Make a field that is only zero in the right place measure distance as well."""
        gx, gy, gz = np.gradient(g, self.h)
        return (g / np.maximum(np.sqrt(gx * gx + gy * gy + gz * gz), least)).astype(np.float32)

    def sections(self, ys, w, f, b, n):
        """A body from its cross-sections: half width, front, back, and how square."""
        w, f, b, n = (curve(self.Y, ys, v)[None, :, None] for v in (w, f, b, n))
        return self.true(((self.ax / w) ** n + (np.abs(self.z) / np.where(self.z > 0, f, b)) ** n) ** (1 / n) - 1)

    def plate(self, name, surface, cuts, look, faces, thick=0.07, gap=0.012, bevel=0.03, seams=None, sided=False, holes=None):
        """`surface` as a shell, kept where every cut is negative. `seams`: further edges that get a trim but are not cut."""
        d = smax(surface, -(surface + thick), 0.012)
        edge = np.full((1, 1, 1), -9.0, np.float32)
        for c in cuts:
            d = smax(d, c + gap, bevel)
            edge = np.maximum(edge, c + gap)
        if seams is not None:
            edge = np.maximum(edge, seams)
        if holes is not None:
            d = smax(d, -holes, bevel * 0.5)
        self.parts[name] = (np.broadcast_to(d, self.shape).astype(np.float32), np.broadcast_to(-edge, self.shape).astype(np.float32), look, faces, sided)

    def solid(self, name, d, look, faces, sided=False):
        self.parts[name] = (np.broadcast_to(d, self.shape).astype(np.float32), None, look, faces, sided)

    @property
    def shape(self):
        return len(self.X), len(self.Y), len(self.Z)


def lames(t, ends, drop, soft=0.055):
    """Overlapping strips: rising towards the lower edge of each, then falling back over `soft`, which the voxels can still
    follow. Returns (lift, distance to that edge)."""
    lift, near = 0, np.float32(9)
    for a, b in zip(ends, ends[1:]):
        k = (t - a) / (b - a)
        lift = np.where((k >= 0) & (k < 1), drop * np.minimum(k * (b - a) / (b - a - soft), (1 - k) * (b - a) / soft), lift)
        near = np.where((k >= 0) & (k < 1), b - t, near)
    return lift, near


# ------------------------------------------------------------------ the head
def head():
    """A diver's helm with the bow of a ship: a keel down the middle, a heavy brow, long lenses that fall away outwards."""
    s = Space((0, 0.92), (-1.16, 1.22), (-1.12, 1.0), 0.0062, True)
    x, y, z, ax = s.x, s.y, s.z, s.ax
    ys = [-1.12, -0.95, -0.80, -0.55, -0.25, 0.05, 0.25]
    w, f, b, n = (curve(s.Y, ys, v)[None, :, None] for v in (
        [0.31, 0.36, 0.42, 0.535, 0.620, 0.655, 0.655], [0.42, 0.50, 0.56, 0.62, 0.66, 0.68, 0.68], [0.60, 0.66, 0.70, 0.75, 0.80, 0.84, 0.85], [2.3, 2.3, 2.3, 2.25, 2.2, 2.15, 2.15]))
    t = np.clip((y - 0.25) / 0.72, 0, None)
    S = s.true(((ax / w) ** n + (np.abs(z) / np.where(z > 0, f, b)) ** n + t ** 2.2) ** (1 / n) - 1)
    # The bow: two flat cheeks that meet in the middle and lean forward towards the chin.
    bow = s.plane((0.60, -0.10, 0.80), (0.0, -0.25, 0.80))
    front = step(0.0, 0.25, z)
    S = smin(S, smax(smax(bow, S - 0.16, 0.05), np.maximum(y - 0.36, 0.05 - z), 0.08), 0.03)
    S = smax(S, s.plane((0.0, -0.75, 0.66), (0, -0.90, 0.62)), 0.04)
    S = smax(S, -1.02 - y + 0.12 * (0.5 - z), 0.04)
    # The nape flares out like the brim of a sallet.
    S = S - 0.13 * step(-0.45, -1.0, y) * step(0.05, -0.5, z)
    X2, Y2 = s.X[:, None], s.Y[None, :]
    flat = lambda a: a[:, :, None]
    a2 = np.abs(X2)
    EYE = [(0.070, 0.052), (0.080, 0.086), (0.250, 0.086), (0.430, 0.036), (0.572, -0.052), (0.550, -0.082), (0.400, -0.010), (0.235, 0.040)]
    eye = flat(poly(a2, Y2, EYE))
    socket = flat(poly(a2, Y2, [(-0.05, 0.005), (-0.05, 0.150), (0.250, 0.142), (0.450, 0.085), (0.600, -0.020), (0.590, -0.140), (0.400, -0.090), (0.235, -0.030)]))
    S = S + front * 0.050 * step(0.004, -0.045, socket)
    over = y - (0.165 - 0.05 * ax - 0.42 * ax * ax)                                    # above this line: the brow
    S = S - front * 0.045 * step(-0.012, 0.012, over) * step(0.30, 0.02, over)
    # Gills: slanted slots in both cheeks.
    gills = np.full((1, 1, 1), 9.0, np.float32)
    for i in range(5):
        u = 0.150 + i * 0.062
        gills = np.minimum(gills, flat(line(a2, Y2, [(u, -0.285 - i * 0.012), (u + 0.030, -0.520 + i * 0.030)])) - 0.0135)
    gills = np.where(z > 0.1, gills, 9)
    S = S + front * notch(np.abs(flat(poly(a2, Y2, [(0.105, -0.235), (0.445, -0.290), (0.455, -0.420), (0.140, -0.575)]))), 0.012, 0.013)
    crest = 0.115 * step(0.050, 0.018, ax) * step(0.10, 0.45, y) * step(0.62, 0.25, z)
    crest = crest + 0.035 * step(0.022, 0.0, np.abs(ax - (0.235 - 0.10 * np.clip(-z, 0, 1)))) * step(0.30, 0.50, y)
    FACE = [(-0.05, 0.158), (0.300, 0.108), (0.480, 0.040), (0.640, -0.060), (0.640, -0.200), (0.520, -0.330), (0.500, -0.470), (0.330, -0.590), (0.160, -0.660), (-0.05, -0.690)]
    BROW = [(-0.05, 0.158), (0.300, 0.108), (0.480, 0.040), (0.640, -0.060), (0.690, 0.060), (0.560, 0.260), (0.300, 0.420), (-0.05, 0.480)]
    JAW = [(-0.05, -0.690), (0.160, -0.660), (0.330, -0.590), (0.500, -0.470), (0.520, -0.600), (0.430, -0.880), (0.360, -1.2), (-0.05, -1.2)]
    face, brow, jaw = (flat(poly(a2, Y2, p)) for p in (FACE, BROW, JAW))
    visor = smin(face, brow, 0.01)
    face, jaw, visor = (np.maximum(p, 0.04 - z) for p in (face, jaw, visor))
    away = np.minimum(visor, jaw)
    disc = np.sqrt((y + 0.10) ** 2 + (z + 0.06) ** 2)
    turn = np.arctan2(y + 0.10, z + 0.06) / (2 * np.pi)
    rear = z + 0.38 + 0.12 * y
    top = 0.30 - y - 0.10 * step(0.0, -0.8, z)
    lift, near = lames(-y, [0.10, 0.42, 0.70, 1.2], 0.035, 0.020)
    kw = dict(thick=0.05, gap=0.0055, bevel=0.012)
    s.plate('face', S - 0.012, [visor], 'paint', 34000, holes=np.minimum(np.where(z > 0.1, eye, 9), gills), **kw)
    s.plate('jaw', S - 0.004 + notch(np.abs(ax - 0.10 - 0.25 * (y + 1.0)), 0.010, 0.012) * front, [jaw], 'deep', 9000, **kw)
    around = np.arctan2(ax, z)
    s.plate('crown', S - crest - studs(around * 0.7 + 0.055, y - 0.372 - 0.10 * step(0.0, -0.8, z), 0.125, 0.022), [-away, top], 'paint', 30000, **kw)
    s.plate('back', S - lift, [-away, -top, rear], 'paint', 14000, seams=-near, **kw)
    s.plate('side', S + notch(np.abs(disc - 0.262), 0.012, 0.012), [-away, -top, -rear, 0.215 - disc], 'deep', 8000, sided=True, **kw)
    # The ear is a shell, wound up.
    coil = np.abs((disc / 0.052 - turn) % 1 - 0.5)
    wall = 0.700 - 0.55 * disc ** 2 - 0.020 * step(0.30, 0.5, coil)
    ear = smax(smax(disc - 0.206, ax - wall, 0.022), 0.50 - ax, 0.01)
    s.solid('ear', np.where(x > 0, ear, 9), 'brass', 6000, True)
    s.solid('eyes', smax(smax(eye - 0.012, S + 0.030, 0.006), smax(-(S + 0.046), 0.1 - z, 0.006), 0.006), 'eyes', 1600)
    inner = smax(S + 0.060, -(S + 0.105), 0.01)
    mouth = np.maximum(flat(poly(a2, Y2, [(-0.05, 0.42), (0.28, 0.38), (0.50, 0.24), (0.56, 0.0), (0.46, -0.42), (0.30, -0.60), (-0.05, -0.66)])), 0.05 - z)
    s.solid('inner', smax(inner, -mouth, 0.02), 'under', 4000)
    return s


# ------------------------------------------------------------------ the trunk
SHOULDER, ELBOW, WRIST = (2.02, -2.50, -0.08), (2.50, -5.00, -0.16), (2.80, -7.05, 0.34)
HIP, KNEE, ANKLE = (0.76, -7.05, 0.0), (0.98, -10.40, 0.06), (1.10, -13.25, -0.16)


def trunk():
    s = Space((0, 2.35), (-9.3, -0.75), (-1.75, 1.85), 0.0195, True)
    x, y, z, ax = s.x, s.y, s.z, s.ax
    ys = [-1.55, -1.95, -2.45, -3.20, -4.10, -5.20, -6.00, -6.80, -7.50]
    T = s.sections(ys, [0.72, 1.20, 1.55, 1.62, 1.42, 1.08, 1.16, 1.30, 1.10], [0.56, 0.74, 0.96, 1.08, 0.96, 0.74, 0.78, 0.80, 0.66],
                   [0.62, 0.86, 1.00, 1.00, 0.86, 0.70, 0.78, 0.90, 0.74], [2.2, 2.3, 2.5, 2.6, 2.5, 2.3, 2.3, 2.4, 2.3])
    T = smax(T, np.maximum(y + 1.5, -7.6 - y), 0.15)
    neck, _ = s.cone((0, -2.1, -0.08), (0, -0.7, -0.02), 0.56, 0.47)
    thigh, _ = s.cone(HIP, KNEE, 0.78, 0.45)
    arm, _ = s.cone(SHOULDER, ELBOW, 0.48, 0.37)
    base = smin(smin(T, neck, 0.15), thigh, 0.12)
    ribs = 0.022 * np.abs(np.sin(y * 19)) * np.where((y > -2) | ((y < -4.2) & (y > -6.3)), 1, 0.3)
    s.solid('under', np.maximum(smax(base + ribs, -9.0 - y, 0.05), 0), 'under', 26000)
    s.parts['under'] = (smax(base + ribs, -9.0 - y, 0.05).astype(np.float32), None, 'under', 26000, False)

    # Breastplate: a bow again, with a second, heavier plate laid over the upper half.
    chest = T - 0.13
    keel = s.plane((0.42, 0.10, 0.90), (0, -3.25, 1.36))
    chest = smin(chest, smax(keel, np.maximum(chest - 0.22, 0.2 - z), 0.12), 0.10)
    chest = smax(chest, s.plane((0.30, -0.62, 0.72), (0.6, -3.85, 1.16)), 0.10)
    low = y + 3.55 + 0.34 * ax - 0.10 * ax * ax
    yoke = step(-0.022, 0.022, low)
    chest = chest - 0.085 * yoke * step(-0.2, 0.2, z)
    chest = chest + np.where(z > 0, notch(np.abs(ax - 0.62 - 0.25 * (y + 3.6)) + 9 * (low < 0.12), 0.035, 0.035), 0)
    chest = chest + np.where(z > 0, notch(np.abs(low + 0.36), 0.030, 0.03) + notch(np.abs(low + 0.52), 0.030, 0.03), 0)
    spine = 0.09 * step(0.16, 0.10, ax) * step(-0.1, -0.4, z)
    blade = 0.07 * step(0.03, -0.03, s.ball((0.85, -3.05, -1.0), (0.62, 0.85, 0.9)))
    chest = chest - spine - np.where(z < 0, blade, 0)
    hole = 1.02 - np.sqrt((ax - 2.25) ** 2 + ((y + 2.55) / 1.15) ** 2 + (z * 0.70) ** 2)
    neckline = np.maximum(0.98 - np.sqrt((ax * 0.92) ** 2 + ((y + 1.62) * 1.25) ** 2 + ((z - 0.12) * 0.92) ** 2), y + 1.80 + 0.30 * np.clip(ax - 0.7, 0, 2) - 0.10 * (z < 0))
    waist = -4.62 - y - 0.30 * ax * ax + 0.22 * step(0.5, 0.0, ax) * step(0, 0.5, z) * -1
    cut = -0.10 - z
    arc = np.arctan2(ax, z) * 1.45
    chest = chest - studs(arc, y + 4.50 + 0.30 * ax * ax, 0.30, 0.042) - np.where(z > 0, studs(ax + 0.12, low - 0.13, 0.24, 0.036), 0)
    seam = np.where(z > 0, np.abs(low), 9)
    s.plate('chest', chest, [hole, neckline, waist, cut], 'paint', 44000, seams=-seam)
    s.plate('spine', chest, [hole, neckline, waist, -cut], 'paint', 18000)

    # Collar: three rings rising towards the head, open in front.
    r = np.sqrt((ax * 0.97) ** 2 + (z + 0.02) ** 2)
    lift, near = lames(-y + 0.22 * z, [1.02, 1.27, 1.52, 1.95], 0.07)
    ring = r - (0.66 + 0.34 * step(-1.05, -1.85, y) ** 1.5) - lift
    s.plate('collar', ring, [y + 1.05 - 0.22 * z, -1.90 - y + 0.22 * z], 'deep', 24000, seams=-near)

    # Belly: strips that slide over each other.
    lift, near = lames(-y - 0.10 * ax * ax, [4.40, 4.85, 5.30, 5.75, 6.25], 0.085)
    s.plate('belly', T - 0.035 - lift, [y + 4.48, -6.22 - y], 'deep', 22000, seams=-near)

    # Belt, a long plate in front and behind, and one over each hip.
    hips = smin(T, thigh, 0.25)
    belt = hips - 0.15 - 0.05 * step(0.24, 0.20, np.abs(y + 6.32)) + notch(np.abs(np.abs(y + 6.32) - 0.12), 0.03, 0.03)
    belt = belt - studs(np.arctan2(ax, z) * 1.5 + 0.17, y + 6.32, 0.34, 0.075)
    s.plate('belt', belt, [np.abs(y + 6.32) - 0.27], 'brass', 9000)
    apron = T - 0.20 - 0.22 * np.clip(-6.5 - y, 0, 3) * 0.55
    apron = np.where(y < -7.3, np.maximum(apron, 0) * 0 + (np.abs(z) - (1.02 + 0.10 * (-7.3 - y)) + 0.55 * ax * ax), apron)
    lift, near = lames(-y + 0.25 * ax, [6.45, 7.10, 7.70, 9.2], 0.05)
    s.plate('apron', apron - lift - studs(ax + 0.11, near - 0.12, 0.22, 0.034) * (y > -7.8), [ax - 0.46 + 0.10 * (-6.5 - y), y + 6.5, -8.55 - y + 0.75 * ax], 'paint', 12000, seams=-near)
    lift, near = lames(-y - 0.18 * ax, [6.35, 6.95, 7.55, 8.9], 0.075)
    guard = hips - 0.19 - 0.05 * np.clip(-6.5 - y, 0, 2) - lift
    guard = guard - studs(np.arctan2(ax, z) * 1.7, near - 0.13, 0.36, 0.036)
    s.plate('tasset', guard, [0.52 - ax + 0.05 * (-6.5 - y), y + 6.5 , -8.15 - y - 0.45 * (ax - 1.2), -0.62 - z], 'paint', 18000, seams=-near, sided=True)
    s.around = np.minimum(arm, 9)
    return s


# ------------------------------------------------------------------ an arm
def limb():
    s = Space((0.95, 3.75), (-9.15, -1.15), (-1.35, 1.45), 0.0175)
    x, y, z, ax = s.x, s.y, s.z, s.ax
    upper, tu = s.cone(SHOULDER, ELBOW, 0.47, 0.36)
    fore, tf = s.cone(ELBOW, WRIST, 0.38, 0.24)
    base = smin(upper, fore, 0.08)

    # The hand hangs half closed.
    palm = s.ball((2.86, -7.62, 0.46), (0.20, 0.44, 0.36))
    hand = palm
    knuckles = np.float32(9)
    for i in range(4):
        zz = 0.74 - i * 0.185
        L = [0.92, 1.0, 0.95, 0.80][i]
        a, b, c, e = (2.90, -7.92, zz), (2.93, -8.30 * 1 + 0.30 * (1 - L), zz + 0.02), (2.78, -8.58 + 0.45 * (1 - L), zz + 0.03), (2.58, -8.66 + 0.5 * (1 - L), zz + 0.03)
        f = np.minimum(np.minimum(s.cone(a, b, 0.098, 0.090)[0], s.cone(b, c, 0.090, 0.082)[0]), s.cone(c, e, 0.080, 0.070)[0])
        hand = smin(hand, f, 0.02)
        g1, t1 = s.cone(a, b, 0.128, 0.115)
        g2, t2 = s.cone(b, c, 0.118, 0.104)
        shell = np.minimum(np.where((t1 > 0.02) & (t1 < 0.90), g1, 9), np.where((t2 > 0.12) & (t2 < 0.92), g2, 9))
        knuckles = np.minimum(knuckles, smax(shell, -(ax - 0.02 - (2.90 + (np.clip(-y, 7.9, 8.7) - 7.9) * -0.10)), 0.03))
    thumb = np.minimum(s.cone((2.78, -7.45, 0.76), (2.66, -7.85, 0.98), 0.115, 0.10)[0], s.cone((2.66, -7.85, 0.98), (2.56, -8.18, 0.96), 0.098, 0.078)[0])
    hand = smin(hand, thumb, 0.05)
    ribs = 0.018 * np.abs(np.sin(y * 24))
    under = smin(base + ribs, hand, 0.06)
    s.solid('armunder', under, 'under', 15000, True)
    s.solid('fingers', smax(knuckles, -(hand + 0.02), 0.01), 'steel', 9000, True)
    lift, near = lames(-y, [7.20, 7.42, 7.66, 8.05], 0.035)
    s.plate('hand', palm - 0.045 - lift, [2.80 - ax, y + 7.24, -7.98 - y], 'deep', 5000, sided=True, thick=0.05, bevel=0.02, seams=-near)

    # Shoulder: a big shell and three strips below it, like the tail of a crayfish.
    c = (1.98, -2.52, -0.05)
    shell = s.ball(c, (0.98, 0.92, 1.02))
    down = np.arctan2(ax - c[0] + 0.55, y - c[1] + 0.25)                              # 0 on top, grows outwards and down
    lift, near = lames(down, [-1.2, 1.18, 1.52, 1.86, 2.25], 0.10)
    lift = np.where(down < 1.18, 0.10 * step(0.3, 1.18, down), lift)
    drop = np.where(y < c[1], np.sqrt(((ax - c[0]) / 0.98) ** 2 + ((z - c[2]) / 1.02) ** 2 + 1e-6) - 1 + 0.12 * (c[1] - y), 9)
    shell = np.where(y < c[1], np.maximum(drop * 0.98, shell * 0.0 + drop * 0.98), shell)
    ridge = 0.10 * step(0.085, 0.03, np.abs(z + 0.05)) * step(1.12, 0.95, down)
    shell = shell - studs(np.arctan2(z + 0.05, 1.0) * 1.05, np.where(down < 1.2, down - 1.06, down - 9), 0.24, 0.040)
    collar = -(ax - 1.18 - 0.30 * step(-2.0, -3.2, y))
    s.plate('pauldron', shell - lift - ridge, [down - 2.22, collar, 0.72 - ax * 0 - 9 - y * 0, -3.72 - y], 'paint', 30000, sided=True, seams=-np.minimum(near, np.abs(down - 1.18)))

    band = notch(np.abs(tu - 0.70), 0.012, 0.03) * 1.0
    s.plate('upperarm', upper - 0.085 + band, [0.36 - tu, tu - 0.80], 'deep', 7000, sided=True)
    cop = s.ball((ELBOW[0] + 0.05, ELBOW[1], ELBOW[2] - 0.10), (0.54, 0.50, 0.56))
    cop = cop - 0.07 * step(0.07, 0.02, np.abs(y - ELBOW[1]))
    s.plate('elbow', cop, [z - 0.16 - 0.35 * (ax - 2.5)], 'brass', 7000, sided=True)
    # Gauntlet: flares towards the elbow; a blade-like ridge runs down the outside.
    flare = 0.10 + 0.13 * step(0.55, 0.0, tf) + 0.05 * step(0.85, 1.0, tf)
    out = s.plane((0.86, 0.0, -0.10), (2.6, -6, 0.1))
    fin = 0.13 * step(0.10, 0.02, np.abs(z - (ELBOW[2] + (WRIST[2] - ELBOW[2]) * tf))) * step(0, 0.2, out) * step(0.10, 0.25, tf) * step(0.98, 0.7, tf)
    groove = notch(np.abs(tf - 0.72), 0.014, 0.03) + notch(np.abs(tf - 0.78), 0.014, 0.03)
    s.plate('forearm', fore - flare - fin + groove - studs(np.arctan2(z - ELBOW[2] - 0.5 * tf, ax - 2.55) * 0.55, (tf - 0.90) * 2.1, 0.22, 0.030), [0.13 - tf - 0.16 * step(-0.3, 0.3, z) * 0, tf - 1.0], 'paint', 15000, sided=True)
    s.around = np.float32(9)
    return s


# ------------------------------------------------------------------ a leg
def leg():
    s = Space((-0.02, 2.05), (FLOOR - 0.08, -7.1), (-1.25, 1.65), 0.0185)
    x, y, z, ax = s.x, s.y, s.z, s.ax
    thigh, tt = s.cone(HIP, KNEE, 0.78, 0.45)
    shin, ts = s.cone(KNEE, ANKLE, 0.46, 0.31)
    calf = s.ball((1.03, -11.45, -0.22), (0.47, 0.95, 0.50))
    low = smin(shin, calf, 0.22)
    base = smin(thigh, low, 0.10)
    ribs = 0.020 * np.abs(np.sin(y * 21))
    s.solid('legunder', smax(smax(base + ribs, y + 7.6, 0.05), -13.7 - y, 0.05), 'under', 14000, True)

    plate = thigh - 0.10 - 0.05 * step(0.35, 0.05, np.abs(tt - 0.45))
    plate = smin(plate, smax(s.plane((0.25, 0.0, 0.97), (0.86, -8.6, 0.93)), plate - 0.10, 0.06), 0.06)
    plate = plate - studs(np.arctan2(ax - 0.9, z) * 0.7, (tt - 0.84) * 3.3, 0.24, 0.034)
    plate = plate + np.where(z > 0, notch(np.abs(ax - 1.28 + 0.10 * (y + 8.5)), 0.03, 0.03), 0) + notch(np.abs(tt - 0.80), 0.012, 0.03)
    s.plate('thigh', plate, [0.17 - tt, tt - 0.885 - 0.05 * step(0.2, -0.3, z)], 'paint', 16000, sided=True)
    # Knee: a small bow, with a strip above and below.
    cop = s.ball((KNEE[0], KNEE[1] + 0.02, KNEE[2] + 0.10), (0.60, 0.62, 0.66))
    cop = smin(cop, smax(np.abs(ax - KNEE[0]) * 0.62 + (z - 0.98) * 0.78 + np.abs(y - KNEE[1]) * 0.25, cop - 0.20, 0.05), 0.05)
    s.plate('knee', cop, [0.02 - z, np.abs(y - KNEE[1]) - 0.52], 'brass', 10000, sided=True)
    lift, near = lames(np.abs(y - KNEE[1]), [0.30, 0.55, 0.80], -0.05)
    s.plate('kneestrip', base - 0.13 - lift, [-0.12 - z, np.abs(y - KNEE[1]) - 0.76], 'steel', 7000, sided=True)
    # Greave: closed around the calf, a keel along the bone.
    g = low - 0.10 - 0.05 * step(0.35, 0.10, ts) - 0.05 * step(0.88, 1.0, ts)
    g = smin(g, smax((np.abs(ax - (KNEE[0] + (ANKLE[0] - KNEE[0]) * ts)) * 0.60 + (z - (0.80 - 0.32 * ts)) * 0.80), g - 0.18, 0.05), 0.05)
    g = g + np.where(z > -0.1, notch(np.abs(np.abs(ax - 1.04) - 0.27 + 0.05 * ts), 0.028, 0.026) * step(0.15, 0.2, ts) * step(0.85, 0.8, ts), 0) + notch(np.abs(z + 0.16), 0.022, 0.03)
    s.plate('shin', g, [0.17 - ts - 0.05 * step(-0.2, 0.4, z) * -1, ts - 0.94], 'paint', 20000, sided=True)
    # Foot: strips over the instep, a cap on the toes, a thick sole.
    px, pz = ax - 1.14 - 0.10 * np.clip(z, 0, 2), z
    wide = 0.415 + 0.10 * step(-0.4, 0.6, pz) - 0.14 * step(0.95, 1.5, pz)
    tall = curve(s.Z, [-0.80, -0.50, 0.0, 0.55, 1.1, 1.55], [0.70, 1.12, 1.16, 0.80, 0.50, 0.34])[None, None, :]
    shape = ((np.abs(px) / wide) ** 2.5 + (np.clip(y - FLOOR, 0, None) / tall) ** 2.5) ** (1 / 2.5) - 1
    foot = s.true(shape, 1.2)
    foot = smax(foot, np.sqrt(np.clip(pz - 0.92, 0, None) ** 2 + (px * 0.7) ** 2) - 0.64, 0.08)
    foot = smax(foot, -0.74 - pz, 0.12)
    lift, near = lames(pz + 0.25 * (y - FLOOR), [0.22, 0.50, 0.78, 1.06, 2.0], -0.05)
    s.plate('foot', foot - 0.03 - lift, [FLOOR + 0.17 - y], 'deep', 15000, sided=True, seams=-near)
    s.solid('sole', smax(smax(foot - 0.055, y - FLOOR - 0.17, 0.02), FLOOR - y, 0.02), 'under', 4000, True)
    s.around = np.float32(9)
    return s


# ------------------------------------------------------------------ meshes
def sample(s, f, lo, p):
    q = np.clip((p - lo) / s.h, 0, np.array(f.shape) - 1.001)
    i = q.astype(int)
    t = q - i
    out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                out = out + np.where(a, t[:, 0], 1 - t[:, 0]) * np.where(b, t[:, 1], 1 - t[:, 1]) * np.where(c, t[:, 2], 1 - t[:, 2]) * f[i[:, 0] + a, i[:, 1] + b, i[:, 2] + c]
    return out


bpy.ops.wm.read_factory_settings(use_empty=True)
COLOURS = {'paint': (0.62, 0.57, 0.46, 0.2, 0.5), 'deep': (0.025, 0.10, 0.115, 0.3, 0.45), 'brass': (0.42, 0.26, 0.11, 1, 0.38), 'steel': (0.30, 0.31, 0.32, 1, 0.4), 'under': (0.02, 0.022, 0.025, 0.2, 0.7), 'eyes': (0.8, 0.95, 1, 0, 0.4)}
LOOKS = {}
for key, (r, g, b, metal, rough) in COLOURS.items():
    m = LOOKS[key] = bpy.data.materials.new(key)
    m.use_nodes = True
    n = m.node_tree.nodes['Principled BSDF']
    n.inputs['Base Color'].default_value, n.inputs['Metallic'].default_value, n.inputs['Roughness'].default_value = (r, g, b, 1), metal, rough
    if key == 'eyes':
        n.inputs['Emission Color'].default_value, n.inputs['Emission Strength'].default_value = (0.7, 0.93, 1, 1), 6
to_blender = lambda p: np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)


def build(s, name, flip, solid, lo_solid):
    d, edge, look, faces, _ = s.parts[name[:-2] if name[-2:] in ('_l', '_r') else name]
    lo = np.array([s.X[0], s.Y[0], s.Z[0]])
    if s.half and not s.parts.get(name[:-2], [0] * 5)[4]:                             # the middle parts: mirror the half that was worked out
        whole = lambda f: None if f is None else np.concatenate([f[4:][:0:-1], f[4:]])
        d, edge = whole(d), whole(edge)
        lo = np.array([-s.X[-1], s.Y[0], s.Z[0]])
    grid = openvdb.FloatGrid(1.0)
    grid.copyFromArray(np.clip(d / s.h, -4, 4).astype(np.float32))
    pts, tris, quads = grid.convertToPolygons(isovalue=0.0, adaptivity=0.0)
    pts = pts * s.h + lo
    me = bpy.data.meshes.new(name)
    me.from_pydata(to_blender(pts).tolist(), [], [list(map(int, q)) for q in tris] + [list(map(int, q)) for q in quads])
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    m = ob.modifiers.new('less', 'DECIMATE')
    m.ratio = min(1, faces / max(1, sum(len(p.vertices) - 2 for p in me.polygons)))
    bpy.ops.object.modifier_apply(modifier='less')
    me = ob.data
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    p = np.stack([co[:, 0], co[:, 2], -co[:, 1]], 1)
    e = np.eye(3) * s.h * 0.75
    n = np.stack([sample(s, d, lo, p + e[k]) - sample(s, d, lo, p - e[k]) for k in range(3)], 1)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    u = s.h / 0.0062                                                                 # the body is seen from further away than the head
    see = np.ones(len(p))
    for r in (0.02 * u, 0.045 * u, 0.09 * u, 0.16 * u):
        see *= np.clip(0.35 + 0.65 * sample(s, solid, lo_solid, p + n * r) / r, 0.25, 1)
    side = np.cross(n, np.where(np.abs(n[:, 1:2]) < 0.8, [[0, 1, 0]], [[1, 0, 0]]))
    side /= np.linalg.norm(side, axis=1, keepdims=True)
    up = np.cross(n, side)
    bare = np.zeros(len(p))
    for r in (2.2 * s.h, 4.5 * s.h):
        for k in range(8):
            a = k * np.pi / 4
            bare += sample(s, d, lo, p + (side * np.cos(a) + up * np.sin(a)) * r) / r / 16
    bare = np.clip(0.5 + bare * 1.1, 0, 1)
    rim = np.ones(len(p)) if edge is None else np.clip(sample(s, edge, lo, p) / RIM * (1 if s.h > 0.01 * args.fine else 3), 0, 1)
    if flip:
        p, n = p * [-1, 1, 1], n * [-1, 1, 1]
        me.vertices.foreach_set('co', to_blender(p).ravel())
    nb = to_blender(n)
    me.update()
    if sum(float(np.dot(nb[f.vertices[0]], f.normal)) > 0 for f in me.polygons) < len(me.polygons) / 2:
        me.flip_normals()
    col = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    col.data.foreach_set('color', np.stack([see, bare, rim, np.ones(len(p))], 1).ravel())
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    me.normals_split_custom_set_from_vertices(nb.tolist())
    me.materials.append(LOOKS[look])
    print(f'{name}: {len(me.vertices)} points, {len(me.polygons)} faces', flush=True)


for make in (head, trunk, limb, leg):
    s = make()
    every = np.minimum.reduce([d for d, *_ in s.parts.values()])
    if hasattr(s, 'around'):
        every = np.minimum(every, s.around)
    lo = np.array([s.X[0], s.Y[0], s.Z[0]])
    both, lo_both = (np.concatenate([every[4:][:0:-1], every[4:]]), np.array([-s.X[-1], lo[1], lo[2]])) if s.half else (every, lo)
    for name, part in list(s.parts.items()):
        if part[4]:
            build(s, name + '_r', False, both, lo_both)
            build(s, name + '_l', True, both, lo_both)
        else:
            build(s, name, False, both, lo_both)
    del s, every, both

bpy.ops.export_scene.gltf(filepath=bpy.path.abspath(args.out), export_format='GLB', export_yup=True, export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_animations=False)

# ------------------------------------------------------------------ a look at it
if args.render:
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples, sc.cycles.use_denoising = args.samples, True
    sc.view_settings.view_transform = 'AgX'
    w = sc.world = bpy.data.worlds.new('w')
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (0.10, 0.12, 0.15, 1)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    aim = bpy.data.objects.new('aim', None)
    for o in (cam, aim):
        sc.collection.objects.link(o)
    cam.data.lens, sc.camera = 85, cam

    def look_at(o):
        c = o.constraints.new('TRACK_TO')
        c.target, c.track_axis, c.up_axis = aim, 'TRACK_NEGATIVE_Z', 'UP_Y'

    look_at(cam)
    for at, size, power, colour in [((-14, -18, 9), 8, 9000, (1, 0.95, 0.88)), ((16, -8, 2), 5, 4000, (0.8, 0.9, 1)), ((4, 16, 8), 8, 7000, (0.7, 0.85, 1))]:
        l = bpy.data.lights.new('l', 'AREA')
        l.size, l.energy, l.color = size, power, colour
        o = bpy.data.objects.new('l', l)
        o.location = at
        sc.collection.objects.link(o)
        look_at(o)
    shots = {'body-front': ((0, -46, -6), (0, 0, -6.6), (620, 1100)), 'body-three': ((-28, -36, -4), (0, 0, -6.6), (620, 1100)), 'body-back': ((20, 40, -4), (0, 0, -6.6), (620, 1100)),
             'head-front': ((0, -7.6, 0), (0, 0, 0), (700, 800)), 'head-three': ((-4.6, -6, 0.9), (0, 0, 0), (700, 800)), 'head-side': ((7.6, -0.6, 0.2), (0, 0, 0), (700, 800))}
    for name, (at, to, size) in shots.items():
        cam.location, aim.location = at, to
        sc.render.resolution_x, sc.render.resolution_y = size
        sc.render.filepath = f'{args.render}/{name}.png'
        bpy.ops.render.render(write_still=True)
