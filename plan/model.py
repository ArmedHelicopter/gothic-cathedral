# -*- coding: utf-8 -*-
"""The building: one plan drawing whose every shape is also a piece of architecture.

Units are metres. x is right and z is down on the poster, y is up. Seen from straight above, the caps of
the walls draw the poster; every vertex is y * rise, so rise = 0 is the drawing and rise = 1 the building.

Rooms sit on one rising axis. (a, b) are coordinates along and across that axis:
  grove     literature: standing columns are taken questions, hollow dots are open ones
  circle    propose: an open rotunda under the sky
  square    execute: thick walls; the locked criterion stands behind a grille in the wall
  triangle  audit: one hall, two doors
  viaduct   a failed claim walks back to the start: the loop
"""
import math

import numpy as np

PAPER, IVORY, NAVY, GOLD, SLATE, VAULT, WHITE = range(7)
PALETTE = ['#efe7d6', '#e8dfcc', '#1b3157', '#c8952f', '#93a3b8', '#7c8698', '#f8f4ea']
EMISSIVE = {GOLD: (1.0, 0.62, 0.22)}

TILT = math.radians(14)
D = np.array([math.cos(TILT), -math.sin(TILT)])
N = np.array([math.sin(TILT), math.cos(TILT)])
ORIGIN = np.array([0.5, -1.5])

CIRCLE_A, CIRCLE_R, CIRCLE_T = -14.4, 4.95, 0.7
SQUARE_IN, SQUARE_OUT = 4.0, 5.0
TRI_BASE, TRI_APEX, TRI_HALF = 9.2, 21.4, 6.3
DOOR_H = 2.7
TO_SUN = np.array([-0.55, 0.75, 0.35]) / np.linalg.norm([-0.55, 0.75, 0.35])


# how far (a, b) a sun ray travels sideways for each metre it falls
SUN_DRIFT = np.array([-(TO_SUN[[0, 2]] @ D), -(TO_SUN[[0, 2]] @ N)]) / TO_SUN[1]
SLIT, SLIT_HALF = (0.13, -1.0), (0.35, 1.6)


def L(a, b=0.0):
    """Axis coordinates to world (x, z)."""
    return ORIGIN + a * D + b * N


def srgb_to_linear(hex_color):
    c = np.array([int(hex_color[i:i + 2], 16) for i in (1, 3, 5)]) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


class Model:
    def __init__(self):
        self.pos, self.nrm, self.uv, self.mat, self.layer, self.phase = [], [], [], [], [], []
        self.tri, self.chart_of_tri, self.charts = [], [], []
        self.now = dict(phase=0.0, layer=0)

    def at(self, phase=None, layer=None):
        if phase is not None:
            self.now['phase'] = phase
        if layer is not None:
            self.now['layer'] = layer
        return self

    def _vertex(self, p, n, uv, mat, phase):
        self.pos.append(p)
        self.nrm.append(n)
        self.uv.append(uv)
        self.mat.append(mat)
        self.layer.append(self.now['layer'])
        self.phase.append(phase)
        return len(self.pos) - 1

    def ribbon(self, A, B, mat, hint, smooth=False, phases=None):
        """Quads between two 3D polylines, facing `hint` (one vector, or one per segment)."""
        A, B = np.asarray(A, float), np.asarray(B, float)
        k = len(A) - 1
        hint = np.broadcast_to(np.asarray(hint, float), (k, 3))
        mid = (A + B) / 2
        step = np.maximum(np.linalg.norm(np.diff(A, axis=0), axis=1), np.linalg.norm(np.diff(B, axis=0), axis=1))
        step = np.maximum(step, np.linalg.norm(np.diff(mid, axis=0), axis=1))
        u = np.concatenate([[0], np.cumsum(step)])
        width = np.linalg.norm(B - A, axis=1)
        height = width.max()
        if u[-1] < 1e-6 or height < 1e-6:
            return
        normals = []
        for i in range(k):
            n = np.cross(A[i + 1] - A[i] + B[i + 1] - B[i], (B[i] - A[i]) + (B[i + 1] - A[i + 1]))
            n = n / (np.linalg.norm(n) + 1e-12)
            normals.append(n if n @ hint[i] >= 0 else -n)
        normals = np.array(normals)
        chart = len(self.charts)
        self.charts.append((u[-1], height))
        for i in range(k):
            if smooth:
                n0 = normals[max(i - 1, 0)] + normals[i]
                n1 = normals[i] + normals[min(i + 1, k - 1)]
                n0, n1 = n0 / np.linalg.norm(n0), n1 / np.linalg.norm(n1)
            else:
                n0 = n1 = normals[i]
            ph0, ph1 = (phases[i], phases[i + 1]) if phases is not None else (self.now['phase'],) * 2
            a0 = self._vertex(A[i], n0, (u[i], 0), mat, ph0)
            a1 = self._vertex(A[i + 1], n1, (u[i + 1], 0), mat, ph1)
            b1 = self._vertex(B[i + 1], n1, (u[i + 1], width[i + 1]), mat, ph1)
            b0 = self._vertex(B[i], n0, (u[i], width[i]), mat, ph0)
            geo = np.cross(A[i + 1] - A[i] + B[i + 1] - B[i], (B[i] - A[i]) + (B[i + 1] - A[i + 1]))
            quad = [(a0, a1, b1), (a0, b1, b0)] if geo @ normals[i] > 0 else [(a0, b1, a1), (a0, b0, b1)]
            self.tri += quad
            self.chart_of_tri += [chart, chart]

    def flat(self, pts, y, mat, up=True):
        """A convex horizontal polygon."""
        pts = np.asarray(pts, float)
        lo, hi = pts.min(0), pts.max(0)
        chart = len(self.charts)
        self.charts.append(tuple(hi - lo))
        n = (0, 1, 0) if up else (0, -1, 0)
        ids = [self._vertex((p[0], y, p[1]), n, tuple(p - lo), mat, self.now['phase']) for p in pts]
        area = sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1]
                   for i in range(len(pts)))
        for i in range(1, len(ids) - 1):
            t = (ids[0], ids[i], ids[i + 1])
            self.tri.append(t if (area < 0) == up else t[::-1])
            self.chart_of_tri.append(chart)

    def prism(self, pts, y0, y1, side, cap, bottom=False):
        pts = np.asarray(pts, float)
        centre = pts.mean(0)
        for p, q in zip(pts, np.roll(pts, -1, axis=0)):
            out = (p + q) / 2 - centre
            e = q - p
            normal = np.array([e[1], 0, -e[0]])
            hint = normal if normal @ [out[0], 0, out[1]] > 0 else -normal
            self.ribbon([(p[0], y0, p[1]), (q[0], y0, q[1])], [(p[0], y1, p[1]), (q[0], y1, q[1])], side, hint)
        self.flat(pts, y1, cap)
        if bottom:
            self.flat(pts, y0, side, up=False)

    def wall(self, point, length, half, top, side, cap, openings=(), steps=1, closed=False, inner=None):
        """A wall along a path. point(s, off) -> (x, z); top(s) -> height; openings (s0, s1, sill, head)."""
        inner = side if inner is None else inner
        cuts = [0.0]
        for s0, s1, _, _ in sorted(openings):
            cuts += [s0, s1]
        cuts.append(length)

        def line(s0, s1, off, height):
            ss = np.linspace(s0, s1, max(2, int(math.ceil(steps * (s1 - s0) / length)) + 1))
            return [(*point(s, off), height(s)) for s in ss], ss

        def xyz(rows):
            return [(x, y, z) for x, z, y in rows]

        def outward(ss, sign):
            hints = []
            for s0, s1 in zip(ss, ss[1:]):
                m = (s0 + s1) / 2
                d = point(m, sign * half) - point(m, 0)
                hints.append((d[0], 0, d[1]))
            return hints

        def panel(s0, s1, low, high):
            for sign, mat in ((-1, inner), (1, side)):
                a, ss = line(s0, s1, sign * half, low)
                b, _ = line(s0, s1, sign * half, high)
                self.ribbon(xyz(a), xyz(b), mat, outward(ss, sign), smooth=steps > 1)

        def level(s0, s1, height, mat, up):
            a, _ = line(s0, s1, -half, height)
            b, _ = line(s0, s1, half, height)
            self.ribbon(xyz(a), xyz(b), mat, (0, 1 if up else -1, 0))

        def end(s, low, high, direction):
            p, q = point(s, -half), point(s, half)
            t = point(s + 1e-3, 0) - point(s - 1e-3, 0)
            hint = (t[0] * direction, 0, t[1] * direction)
            self.ribbon([(p[0], low, p[1]), (q[0], low, q[1])], [(p[0], high, p[1]), (q[0], high, q[1])], side, hint)

        for i in range(0, len(cuts), 2):
            if cuts[i + 1] - cuts[i] > 1e-6:
                panel(cuts[i], cuts[i + 1], lambda s: 0.0, top)
        for s0, s1, sill, head in openings:
            panel(s0, s1, lambda s, h=head: h, top)
            level(s0, s1, lambda s, h=head: h, side, False)
            if sill > 0:
                layer = self.now['layer']
                self.at(layer=2)  # flat on the sheet a sill lies under the wall's cap
                panel(s0, s1, lambda s: 0.0, lambda s, h=sill: h)
                level(s0, s1, lambda s, h=sill: h, side, True)
                self.at(layer=layer)
            end(s0, sill, head, 1)
            end(s1, sill, head, -1)
        level(0, length, top, cap, True)
        if not closed:
            end(0, 0, top(0), -1)
            end(length, 0, top(length), 1)


def straight(p, q):
    p, q = np.asarray(p, float), np.asarray(q, float)
    length = np.linalg.norm(q - p)
    t = (q - p) / length
    side = np.array([t[1], -t[0]])
    return (lambda s, off: p + t * s + side * off), length


def round_path(centre, r, start=0.0):
    return (lambda s, off: centre + (r + off) * np.array([math.cos(start + s / r), math.sin(start + s / r)])), 2 * math.pi * r


def smooth_curve(points, spacing=0.3):
    """Centripetal-ish Catmull-Rom through points, resampled evenly."""
    P = np.asarray(points, float)
    P = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    out = []
    for i in range(1, len(P) - 2):
        for t in np.linspace(0, 1, 40, endpoint=False):
            out.append(0.5 * ((2 * P[i]) + (P[i + 1] - P[i - 1]) * t + (2 * P[i - 1] - 5 * P[i] + 4 * P[i + 1] - P[i + 2]) * t ** 2
                              + (3 * P[i] - P[i - 1] - 3 * P[i + 1] + P[i + 2]) * t ** 3))
    out.append(P[-2])
    out = np.array(out)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(out, axis=0), axis=1))])
    even = np.linspace(0, s[-1], int(s[-1] / spacing) + 1)
    return np.stack([np.interp(even, s, out[:, k]) for k in range(out.shape[1])], 1)


# ---- the gold line: where she walks, and where the loop runs -------------------------------------------------
CIRCLE_C = L(CIRCLE_A)
GROVE_DOT = np.array([-18.7, -8.4])
FORK = L(14.2)
FAIL_DOOR = L(15.6, 3.0)
PASS_DOOR = L(15.6, -3.0)

LOOP_POINTS = [L(16.3, 4.4), (20.2, 3.6), (18.6, 8.6), (12.0, 11.0), (2.0, 11.7), (-7.0, 11.6), (-12.4, 10.6), (-13.6, 8.4)]
DECK_H, DECK_W = 3.0, 2.0


def deck_height(s, length):
    up = np.clip(s / 7.5, 0, 1)
    down = np.clip((length - s) / 7.0, 0, 1)
    ease = lambda t: t * t * (3 - 2 * t)
    return DECK_H * ease(up) * ease(down)


def walk_path():
    """Her whole walk as (x, y, z) samples, plus the arc length at each named spot."""
    first = smooth_curve([GROVE_DOT, (-17.4, -5.6), CIRCLE_C + 0.62 * (np.array([-16.0, -3.0]) - CIRCLE_C), CIRCLE_C], 0.15)
    axis = np.linspace(CIRCLE_C, FORK, int(np.linalg.norm(FORK - CIRCLE_C) / 0.15))
    turn = smooth_curve([FORK, L(15.1, 1.6), FAIL_DOOR, LOOP_POINTS[0]], 0.15)
    loop = smooth_curve(LOOP_POINTS, 0.15)
    home = smooth_curve([LOOP_POINTS[-1], (-13.7, 6.4), CIRCLE_C], 0.15)
    parts, marks, total = [], {}, 0.0
    for name, part in (('circle', first), ('fork', axis), ('bridge', turn), ('landing', loop), ('home', home)):
        seg = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(part, axis=0), axis=1))])
        y = deck_height(seg, seg[-1]) if name == 'landing' else np.zeros(len(part))
        parts.append(np.column_stack([part[:, 0], y, part[:, 1]])[0 if not parts else 1:])
        total += seg[-1]
        marks[name] = total
    d = marks['circle'] - CIRCLE_A
    marks['lock_in'], marks['lock_out'] = d - SQUARE_OUT, d + SQUARE_OUT
    marks['cell'], marks['audit_in'] = d, d + TRI_BASE
    return np.vstack(parts), marks


def build():
    m = Model()
    lens = lambda pts: [(p[0], p[1]) for p in pts]

    # ground, one lit chart under the whole drawing
    m.at(phase=0, layer=0)
    m.flat([(-34, -23), (34, -23), (34, 23), (-34, 23)], 0.0, PAPER)

    # ---- grove ----
    rng = np.random.default_rng(7)
    open_dots = {(2, 1), (4, 0), (5, 2), (1, 3)}
    dots = []
    for i in range(7):
        for j in range(4):
            c = np.array([-22.1 + i * 1.7, -11.8 + j * 1.7])
            hollow = (i, j) in open_dots
            dots.append((float(c[0]), float(c[1]), hollow))
            if np.allclose(c, GROVE_DOT):  # the question this walk is about: a gold dot where the line begins
                m.at(phase=0, layer=6)
                m.flat([c + 0.42 * np.array([math.cos(t), math.sin(t)]) for t in np.linspace(0, 2 * math.pi, 32, endpoint=False)], 0.03, GOLD)
                continue
            if hollow:
                continue
            m.at(phase=0.02 + 0.10 * rng.random(), layer=3)
            r, h = 0.30, 1.6 + 3.4 * rng.random()
            ring = [c + r * np.array([math.cos(t), math.sin(t)]) for t in np.linspace(0, 2 * math.pi, 17)]
            hints = [(p[0] + q[0] - 2 * c[0], 0, p[1] + q[1] - 2 * c[1]) for p, q in zip(ring, ring[1:])]
            m.ribbon([(p[0], 0, p[1]) for p in ring], [(p[0], h, p[1]) for p in ring], IVORY, hints, smooth=True)
            m.flat(ring[:-1], h, NAVY)

    # ---- circle: rotunda ----
    C = CIRCLE_C
    entry = np.array([-16.0, -3.0]) - C
    ang_entry = math.atan2(entry[1], entry[0])
    ang_axis = math.atan2(D[1], D[0])
    ang_home = math.atan2(6.4 - C[1], -13.7 - C[0])
    m.at(phase=0.10, layer=1)
    circle_pts = lambda r, n=72: [C + r * np.array([math.cos(t), math.sin(t)]) for t in np.linspace(0, 2 * math.pi, n, endpoint=False)]
    m.flat(circle_pts(CIRCLE_R - CIRCLE_T / 2 + 0.05), 0.015, WHITE)
    start = ang_axis + 0.9
    path, length = round_path(C, CIRCLE_R, start)

    def door(angle, width):
        s = ((angle - start) % (2 * math.pi)) * CIRCLE_R
        return (s - width / 2, s + width / 2, 0.0, DOOR_H)

    m.at(phase=0.12, layer=8)
    slits = [door(ang_home + k * 0.36, 0.32) for k in (1.9, 2.6, 3.3, 4.0)]
    slits = [(s0, s1, 0.9, 4.2) for s0, s1, _, _ in slits]
    m.wall(path, length, CIRCLE_T / 2, lambda s: 5.2, IVORY, NAVY,
           [door(ang_entry, 1.7), door(ang_axis, 1.7), door(ang_home, 1.7), *slits], steps=96, closed=True)
    # amphitheatre steps on the west side
    for k, (r0, r1, h, mat) in enumerate([(5.32, 6.05, 0.75, SLATE), (6.05, 6.8, 0.5, IVORY), (6.8, 7.55, 0.25, SLATE)]):
        m.at(phase=0.07, layer=4 - k)
        t0, t1 = ang_home + 0.36, ang_entry + 2 * math.pi - 0.36
        arc, arc_len = round_path(C, (r0 + r1) / 2, t0)
        m.wall(arc, (t1 - t0) * (r0 + r1) / 2, (r1 - r0) / 2, lambda s, h=h: h, IVORY, mat, steps=48)
    # rib dome with an open eye
    m.at(phase=0.22, layer=10)
    eye, spring, crown = 1.35, 5.2, 8.0
    for k in range(16):
        t = 2 * math.pi * k / 16 + ang_axis + math.pi / 16
        radial, across = np.array([math.cos(t), math.sin(t)]), np.array([-math.sin(t), math.cos(t)]) * 0.07
        prof = [(eye + (CIRCLE_R - eye) * math.cos(q), spring + (crown - spring) * math.sin(q)) for q in np.linspace(0, math.pi / 2, 11)]
        P3 = lambda r, y, side: (*(C + radial * r + across * side)[[0]], y, (C + radial * r + across * side)[1])
        for side in (-1, 1):
            m.ribbon([P3(r, y, side) for r, y in prof], [P3(r, y + 0.3, side) for r, y in prof], IVORY, (across[0] * side, 0, across[1] * side))
        m.ribbon([P3(r, y + 0.3, -1) for r, y in prof], [P3(r, y + 0.3, 1) for r, y in prof], NAVY, (0, 1, 0))
        m.ribbon([P3(r, y, -1) for r, y in prof], [P3(r, y, 1) for r, y in prof], IVORY, (0, -1, 0))
    ring_path, ring_len = round_path(C, eye, 0)
    for sign in (-1, 1):
        ss = np.linspace(0, ring_len, 49)
        pts = [ring_path(s, 0.14 * sign) for s in ss]
        hints = [((p - C)[0] * sign, 0, (p - C)[1] * sign) for p in pts[:-1]]
        m.ribbon([(p[0], crown, p[1]) for p in pts], [(p[0], crown + 0.42, p[1]) for p in pts], IVORY, hints, smooth=True)
    for y, up, mat in ((crown + 0.42, 1, NAVY), (crown, -1, IVORY)):
        ss = np.linspace(0, ring_len, 49)
        m.ribbon([(ring_path(s, -0.14)[0], y, ring_path(s, -0.14)[1]) for s in ss],
                 [(ring_path(s, 0.14)[0], y, ring_path(s, 0.14)[1]) for s in ss], mat, (0, up, 0))
    # the hypothesis: a gold disc under the eye
    m.at(phase=0.10, layer=6)
    m.flat(circle_pts(0.75, 40), 0.03, GOLD)

    # ---- square: the locked room ----
    I, O = SQUARE_IN, SQUARE_OUT
    mid, half, height = (I + O) / 2, (O - I) / 2, 6.4
    m.at(phase=0.34, layer=1)
    m.flat([L(-O, -O), L(O, -O), L(O, O), L(-O, O)], 0.012, VAULT)
    m.at(layer=8)
    top = lambda s: height
    # each wall runs corner to corner so that `off` > 0 is outside
    west, wl = straight(L(-mid, -I), L(-mid, I))
    east, el = straight(L(mid, I), L(mid, -I))
    north, nl = straight(L(O, -mid), L(-O, -mid))
    south, sl = straight(L(-O, mid), L(O, mid))
    fix = lambda f, centre: (lambda s, off: f(s, off if (f(s, 1) - f(s, 0)) @ (f(s, 0) - centre) > 0 else -off))
    centre = L(0)
    niche = (I + 1.7, I + 2.9, 0.75, 3.1)  # seen from both rooms, reached from neither
    m.wall(fix(west, centre), wl, half, top, NAVY, NAVY, [(I - 0.85, I + 0.85, 0, DOOR_H)], inner=VAULT)
    m.wall(fix(east, centre), el, half, top, NAVY, NAVY, [(I - 0.85, I + 0.85, 0, DOOR_H), niche], inner=VAULT)
    m.wall(fix(north, centre), nl, half, top, NAVY, NAVY, inner=VAULT)
    m.wall(fix(south, centre), sl, half, top, NAVY, NAVY, inner=VAULT)
    # roof slab with one slit, cut parallel to the sun so that a blade of light falls on the criterion
    m.at(phase=0.36, layer=9)
    slab = 0.8
    (sa, sb), (sw, sh) = SLIT, SLIT_HALF
    shift = SUN_DRIFT * slab
    for y, up, mat, (ca, cb) in ((height, True, NAVY, (sa, sb)), (height - slab, False, VAULT, (sa + shift[0], sb + shift[1]))):
        for a0, a1, b0, b1 in ((-I, ca - sw, -I, I), (ca + sw, I, -I, I), (ca - sw, ca + sw, -I, cb - sh), (ca - sw, ca + sw, cb + sh, I)):
            m.flat([L(a0, b0), L(a1, b0), L(a1, b1), L(a0, b1)], y, mat, up=up)
    m.at(layer=0)  # and the slit's own faces lie under the floor
    for (a0, b0), (a1, b1), inward in (((-sw, -sh), (-sw, sh), D), ((sw, -sh), (sw, sh), -D), ((-sw, -sh), (sw, -sh), N), ((-sw, sh), (sw, sh), -N)):
        low = [L(sa + shift[0] + a, sb + shift[1] + b) for a, b in ((a0, b0), (a1, b1))]
        high = [L(sa + a, sb + b) for a, b in ((a0, b0), (a1, b1))]
        m.ribbon([(p[0], height - slab, p[1]) for p in low], [(p[0], height, p[1]) for p in high], IVORY, (inward[0], 0, inward[1]))
    # a drawn square on the roof, broken where the slit is
    m.at(phase=0.36, layer=10)
    for a0, a1, b0, b1 in ((-3.1, -2.95, -3.1, 3.1), (2.95, 3.1, -3.1, 3.1), (-2.95, 2.95, -3.1, -2.95), (-2.95, 2.95, 2.95, 3.1)):
        m.prism([L(a0, b0), L(a1, b0), L(a1, b1), L(a0, b1)], height, height + 0.18, IVORY, IVORY)
    # the criterion and its grille
    m.at(phase=0.36, layer=7)
    nb = -(niche[0] + niche[1]) / 2 + I
    m.prism([L(mid - 0.16, nb - 0.28), L(mid + 0.16, nb - 0.28), L(mid + 0.16, nb + 0.28), L(mid - 0.16, nb + 0.28)], 0.75, 2.6, GOLD, GOLD)
    for face in (I + 0.07, O - 0.07):
        for k in range(6):
            b = nb - 0.5 + k * 0.2
            m.prism([L(face - 0.025, b - 0.025), L(face + 0.025, b - 0.025), L(face + 0.025, b + 0.025), L(face - 0.025, b + 0.025)],
                    0.75, 3.1, NAVY, NAVY)

    # ---- triangle: the audit hall ----
    P, Q, A = L(TRI_BASE, -TRI_HALF), L(TRI_BASE, TRI_HALF), L(TRI_APEX, 0)
    hall = L((2 * TRI_BASE + TRI_APEX) / 3)
    m.at(phase=0.55, layer=1)
    base = L(TRI_BASE)
    m.flat([P, base, A], 0.012, WHITE)
    m.flat([base, Q, A], 0.012, SLATE)
    m.at(phase=0.58, layer=8)
    half = 0.3
    bw, bl = straight(P, Q)
    m.wall(fix(bw, hall), bl, half, lambda s: 3.4, IVORY, NAVY, [(bl / 2 - 0.95, bl / 2 + 0.95, 0, DOOR_H)])
    for corner, door_at in ((P, PASS_DOOR), (Q, FAIL_DOOR)):
        f, fl = straight(corner, A)
        t = (A - corner) / fl
        s = float((door_at - corner) @ t)
        rise = lambda s, fl=fl: 3.4 + 6.4 * (s / fl) ** 1.5
        slits = [(s + 1.5 + k * 0.75, s + 1.72 + k * 0.75, 0.8, 3.2 + 0.55 * k) for k in range(4)]
        m.wall(fix(f, hall), fl, half, rise, IVORY, NAVY, [(s - 0.9, s + 0.9, 0, DOOR_H), *slits], steps=16)
    # beams across the hall, closer together toward the point
    m.at(phase=0.64, layer=10)
    for k in range(9):
        a = TRI_BASE + 1.3 + 9.4 * (k / 8) ** 0.85
        w = TRI_HALF * (TRI_APEX - a) / (TRI_APEX - TRI_BASE)
        frac = (a - TRI_BASE) / (TRI_APEX - TRI_BASE)
        y = 3.4 + 6.4 * frac ** 1.5 - 0.45
        quad = [L(a - 0.07, -w), L(a + 0.07, -w), L(a + 0.07, w), L(a - 0.07, w)]
        m.prism(quad, y, y + 0.32, IVORY, NAVY, bottom=True)

    # ---- viaduct: the way back ----
    fine = smooth_curve(LOOP_POINTS, 0.02)
    fine_s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(fine, axis=0), axis=1))])
    total = fine_s[-1]
    bays, pier = round(total / 2.5), 0.55
    bay = total / bays
    edges = (np.arange(bays)[:, None] * bay + np.array([pier / 2 - 0.003, pier / 2 + 0.003, bay - pier / 2 - 0.003, bay - pier / 2 + 0.003])).ravel()
    arch = (np.arange(bays)[:, None] * bay + pier / 2 + (bay - pier) * (1 - np.cos(np.linspace(0, np.pi, 17)[1:-1])) / 2).ravel()
    s = np.unique(np.concatenate([[0, total], edges, arch]))
    loop = np.stack([np.interp(s, fine_s, fine[:, k]) for k in (0, 1)], 1)
    tangent = np.stack([np.interp(s, fine_s, np.gradient(fine[:, k])) for k in (0, 1)], 1)
    tangent /= np.linalg.norm(tangent, axis=1)[:, None]
    normal = np.column_stack([tangent[:, 1], -tangent[:, 0]])
    h = deck_height(s, total) + 0.02
    ph = 0.62 + 0.38 * s / total
    w = DECK_W / 2
    local = (s % bay) - bay / 2
    span = (bay - pier) / 2
    crown = np.maximum(h - 0.42, 0)
    under = np.where(np.abs(local) < span, np.maximum(crown - span + np.sqrt(np.maximum(span ** 2 - local ** 2, 0)), 0), 0)
    under = np.where(h > 1.0, under, 0)
    row = lambda off, y: [(p[0] + n[0] * off, yy, p[1] + n[1] * off) for p, n, yy in zip(loop, normal, y)]
    m.at(layer=5)
    for sign in (-1, 1):
        hint = [(n[0] * sign, 0, n[1] * sign) for n in normal[:-1]]
        m.ribbon(row(sign * w, under), row(sign * w, h + 0.45), IVORY, hint, smooth=True, phases=ph)
        m.ribbon(row(sign * (w - 0.16), h), row(sign * (w - 0.16), h + 0.45), IVORY, [(-a, 0, -c) for a, _, c in hint], smooth=True, phases=ph)
        m.ribbon(row(sign * (w - 0.16), h + 0.45), row(sign * w, h + 0.45), NAVY, (0, 1, 0), phases=ph)
    for sign in (-1, 1):  # a thread of gold along each flank, so the arches read at night
        m.ribbon(row(sign * (w + 0.012), np.maximum(h - 0.07, 0)), row(sign * (w + 0.012), h + 0.02), GOLD,
                 [(n[0] * sign, 0, n[1] * sign) for n in normal[:-1]], smooth=True, phases=ph)
    m.ribbon(row(-w + 0.16, h), row(w - 0.16, h), NAVY, (0, 1, 0), phases=ph)
    m.ribbon(row(-w, under), row(w, under), IVORY, (0, -1, 0), phases=ph)

    # ---- the gold line ----
    walk, marks = walk_path()
    y = walk[:, 1] + 0.045
    tan = np.gradient(walk[:, [0, 2]], axis=0)
    tan /= np.linalg.norm(tan, axis=1)[:, None] + 1e-9
    nor = np.column_stack([tan[:, 1], -tan[:, 0]])
    arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(walk, axis=0), axis=1))])
    on_loop = (arc > marks['bridge']) & (arc < marks['landing'])
    f = np.clip((arc - marks['bridge']) / (marks['landing'] - marks['bridge']), 0, 1)
    m.at(layer=7)
    side = lambda off: [(p[0] + n[0] * off, yy, p[2] + n[1] * off) for p, n, yy in zip(walk, nor, y)]
    every = 2
    m.ribbon(side(-0.15)[::every], side(0.15)[::every], GOLD, (0, 1, 0), phases=np.where(on_loop, 0.62 + 0.38 * f, 0.0)[::every])
    # the road not taken: the claim that held walks off the sheet
    out = smooth_curve([FORK, L(15.1, -1.6), PASS_DOOR, L(16.6, -5.2), L(18.4, -8.0)], 0.2)
    t2 = np.gradient(out, axis=0)
    t2 /= np.linalg.norm(t2, axis=1)[:, None]
    n2 = np.column_stack([t2[:, 1], -t2[:, 0]])
    m.at(phase=0)
    m.ribbon([(p[0] - 0.07 * n[0], 0.04, p[1] - 0.07 * n[1]) for p, n in zip(out, n2)],
             [(p[0] + 0.07 * n[0], 0.04, p[1] + 0.07 * n[1]) for p, n in zip(out, n2)], GOLD, (0, 1, 0))
    return m, dots, walk, marks
