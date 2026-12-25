# -*- coding: utf-8 -*-
"""Bakes the light of plan/model.py into a lightmap with a small multi-threaded path tracer.

Three things are stored per texel, so the page can move freely between day and night:
  day    sky light and every bounce, including bounced sun (RGB)
  night  light from the gold line and the criterion, and its bounces (RGB)
  sun    how much of the sun's disc is visible, for soft direct shadows

    python plan/bake.py --samples 256
"""
import argparse
import math
import time
from pathlib import Path

import numpy as np
from numba import njit, prange
from PIL import Image

import model

OUT = Path(__file__).resolve().parent / 'baked'
ATLAS = 2048
PAD = 2
# On open ground sun + sky add up to exactly 1, so an unshadowed sheet of paper keeps the poster's colour.
SUN = np.array([0.80, 0.735, 0.62])
SKY = 1.0 - SUN
NIGHT_SKY = np.array([0.006, 0.011, 0.028])
GLOW = 6.5


def pack(charts, density):
    """Shelf packing, tallest first. Returns each chart's texel origin, rotation and the height used."""
    sizes = []
    for w, h in charts:
        rot = h > w
        w, h = (h, w) if rot else (w, h)
        sizes.append((max(2, math.ceil(w * density)) + 1, max(2, math.ceil(h * density)) + 1, rot))
    order = sorted(range(len(sizes)), key=lambda i: -sizes[i][1])
    placed, x, y, shelf = [None] * len(sizes), PAD, PAD, 0
    for i in order:
        w, h, rot = sizes[i]
        if x + w + PAD > ATLAS:
            x, y, shelf = PAD, y + shelf + 2 * PAD, 0
        placed[i] = (x, y, rot)
        x += w + 2 * PAD
        shelf = max(shelf, h)
        if w + 2 * PAD > ATLAS:
            return None, 1e9
    return placed, y + shelf + PAD


@njit(cache=True)
def rasterize(uv, tri, pos, nrm, mat, size):
    P = np.zeros((size, size, 3), np.float32)
    Nn = np.zeros((size, size, 3), np.float32)
    M = np.full((size, size), -1, np.int32)
    for t in range(len(tri)):
        a, b, c = uv[tri[t, 0]], uv[tri[t, 1]], uv[tri[t, 2]]
        area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(area) < 1e-9:
            continue
        for y in range(max(0, int(min(a[1], b[1], c[1])) - 1), min(size, int(max(a[1], b[1], c[1])) + 2)):
            for x in range(max(0, int(min(a[0], b[0], c[0])) - 1), min(size, int(max(a[0], b[0], c[0])) + 2)):
                px, py = x + 0.5, y + 0.5
                w1 = ((px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1])) / area
                w2 = ((b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1])) / area
                w0 = 1 - w1 - w2
                if w0 < -1e-4 or w1 < -1e-4 or w2 < -1e-4:
                    continue
                for k in range(3):
                    P[y, x, k] = w0 * pos[tri[t, 0], k] + w1 * pos[tri[t, 1], k] + w2 * pos[tri[t, 2], k]
                    Nn[y, x, k] = w0 * nrm[tri[t, 0], k] + w1 * nrm[tri[t, 1], k] + w2 * nrm[tri[t, 2], k]
                M[y, x] = mat[tri[t, 0]]
    return P, Nn, M


def build_bvh(V):
    """Median-split BVH over triangles V (n, 3, 3). Leaves hold up to 4."""
    lo, hi, cen = V.min(1), V.max(1), V.mean(1)
    order = np.arange(len(V))
    nodes_lo, nodes_hi, left, count = [], [], [], []

    def add():
        nodes_lo.append(None), nodes_hi.append(None), left.append(0), count.append(0)
        return len(left) - 1

    root = add()
    stack = [(root, 0, len(V))]
    while stack:
        node, a, b = stack.pop()
        ids = order[a:b]
        nodes_lo[node], nodes_hi[node] = lo[ids].min(0) - 1e-5, hi[ids].max(0) + 1e-5
        if b - a <= 4:
            left[node], count[node] = a, b - a
            continue
        axis = np.argmax(cen[ids].max(0) - cen[ids].min(0))
        order[a:b] = ids[np.argsort(cen[ids, axis], kind='stable')]
        l, r = add(), add()
        left[node] = l
        m = (a + b) // 2
        stack += [(l, a, m), (r, m, b)]
    return (np.array(nodes_lo, np.float32), np.array(nodes_hi, np.float32),
            np.array(left, np.int32), np.array(count, np.int32), order)


@njit(fastmath=True, cache=True)
def trace(ox, oy, oz, dx, dy, dz, blo, bhi, left, count, T, any_hit, reach=1e9):
    """Nearest triangle within reach, or the first one found when any_hit. Returns (triangle, distance)."""
    ix, iy, iz = 1 / (dx if abs(dx) > 1e-9 else 1e-9), 1 / (dy if abs(dy) > 1e-9 else 1e-9), 1 / (dz if abs(dz) > 1e-9 else 1e-9)
    best, hit = reach, -1
    stack = np.empty(48, np.int32)
    sp, stack[0] = 1, 0
    while sp:
        sp -= 1
        n = stack[sp]
        a, b = (blo[n, 0] - ox) * ix, (bhi[n, 0] - ox) * ix
        t0, t1 = min(a, b), max(a, b)
        a, b = (blo[n, 1] - oy) * iy, (bhi[n, 1] - oy) * iy
        t0, t1 = max(t0, min(a, b)), min(t1, max(a, b))
        a, b = (blo[n, 2] - oz) * iz, (bhi[n, 2] - oz) * iz
        t0, t1 = max(t0, min(a, b)), min(t1, max(a, b))
        if t1 < max(t0, 0.0) or t0 > best:
            continue
        if count[n] == 0:
            stack[sp], stack[sp + 1] = left[n], left[n] + 1
            sp += 2
            continue
        for i in range(left[n], left[n] + count[n]):
            e1x, e1y, e1z, e2x, e2y, e2z = T[i, 3], T[i, 4], T[i, 5], T[i, 6], T[i, 7], T[i, 8]
            px, py, pz = dy * e2z - dz * e2y, dz * e2x - dx * e2z, dx * e2y - dy * e2x
            det = e1x * px + e1y * py + e1z * pz
            if abs(det) < 1e-10:
                continue
            inv = 1 / det
            sx, sy, sz = ox - T[i, 0], oy - T[i, 1], oz - T[i, 2]
            u = (sx * px + sy * py + sz * pz) * inv
            if u < 0 or u > 1:
                continue
            qx, qy, qz = sy * e1z - sz * e1y, sz * e1x - sx * e1z, sx * e1y - sy * e1x
            v = (dx * qx + dy * qy + dz * qz) * inv
            if v < 0 or u + v > 1:
                continue
            t = (e2x * qx + e2y * qy + e2z * qz) * inv
            if det < 0 and t < 0.07:  # from under a floor or the gold line, both laid just above the sheet
                continue
            if 1e-4 < t < best:
                best, hit = t, i
                if any_hit:
                    return hit, best
    return hit, best


@njit(fastmath=True, cache=True)
def basis(nx, ny, nz):
    if abs(ny) < 0.9:
        l = math.sqrt(nx * nx + nz * nz)
        tx, ty, tz = nz / l, 0.0, -nx / l
    else:
        l = math.sqrt(ny * ny + nz * nz)
        tx, ty, tz = 0.0, -nz / l, ny / l
    return tx, ty, tz, ny * tz - nz * ty, nz * tx - nx * tz, nx * ty - ny * tx


@njit(parallel=True, fastmath=True, cache=True)
def bake(P, Nn, blo, bhi, left, count, T, TN, alb, emi, lamps, cdf, to_sun, sun, sky, night_sky, sun_ndl, samples, bounces):
    n = len(P)
    day, night, vis = np.zeros((n, 3), np.float32), np.zeros((n, 3), np.float32), np.zeros(n, np.float32)
    s1 = basis(to_sun[0], to_sun[1], to_sun[2])
    lamp_area = cdf[-1]
    for i in prange(n):
        nx, ny, nz = Nn[i]
        l = math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-12
        nx, ny, nz = nx / l, ny / l, nz / l
        ox, oy, oz = P[i, 0] + nx * 2e-3, P[i, 1] + ny * 2e-3, P[i, 2] + nz * 2e-3
        r1, r2 = np.random.random(), np.random.random()
        if nx * to_sun[0] + ny * to_sun[1] + nz * to_sun[2] > 0:
            for k in range(32):
                rad, ang = 0.022 * math.sqrt((k + 0.5) / 32), 2.39996 * k + 6.283 * r1
                a, b = rad * math.cos(ang), rad * math.sin(ang)
                h, _ = trace(ox, oy, oz, to_sun[0] + a * s1[0] + b * s1[3], to_sun[1] + a * s1[1] + b * s1[4],
                             to_sun[2] + a * s1[2] + b * s1[5], blo, bhi, left, count, T, True)
                if h < 0:
                    vis[i] += 1 / 32
        for k in range(samples):
            u, v = (r1 + k * 0.7548776662) % 1.0, (r2 + k * 0.5698402910) % 1.0
            px, py, pz, mx, my, mz = ox, oy, oz, nx, ny, nz
            tr, tg, tb = 1.0, 1.0, 1.0
            for depth in range(bounces):
                # aim one ray at the gold line: it is far too thin to be found by chance alone
                q = lamps[min(np.searchsorted(cdf, np.random.random() * lamp_area), len(lamps) - 1)]
                a, c = np.random.random(), np.random.random()
                if a + c > 1:
                    a, c = 1 - a, 1 - c
                dx, dy, dz = (T[q, 0] + a * T[q, 3] + c * T[q, 6] - px, T[q, 1] + a * T[q, 4] + c * T[q, 7] - py, T[q, 2] + a * T[q, 5] + c * T[q, 8] - pz)
                d2 = dx * dx + dy * dy + dz * dz + 1e-9
                dist = math.sqrt(d2)
                dx, dy, dz = dx / dist, dy / dist, dz / dist
                cs, cl = dx * mx + dy * my + dz * mz, abs(dx * TN[q, 0] + dy * TN[q, 1] + dz * TN[q, 2])
                if cs > 1e-4 and cl > 1e-4:
                    h, _ = trace(px, py, pz, dx, dy, dz, blo, bhi, left, count, T, True, dist - 2e-3)
                    if h < 0:
                        g = cs / 3.14159265 / (d2 / (lamp_area * cl) + cs / 3.14159265)  # balance heuristic, pdf divided out
                        night[i, 0] += tr * emi[q, 0] * g; night[i, 1] += tg * emi[q, 1] * g; night[i, 2] += tb * emi[q, 2] * g
                b = basis(mx, my, mz)
                r, ang = math.sqrt(u), 6.2831853 * v
                a1, a2, a3 = r * math.cos(ang), r * math.sin(ang), math.sqrt(max(0.0, 1 - u))
                dx, dy, dz = a1 * b[0] + a2 * b[3] + a3 * mx, a1 * b[1] + a2 * b[4] + a3 * my, a1 * b[2] + a2 * b[5] + a3 * mz
                h, dist = trace(px, py, pz, dx, dy, dz, blo, bhi, left, count, T, False)
                if h < 0:
                    if dy > 0:
                        day[i, 0] += tr * sky[0]; day[i, 1] += tg * sky[1]; day[i, 2] += tb * sky[2]
                        night[i, 0] += tr * night_sky[0]; night[i, 1] += tg * night_sky[1]; night[i, 2] += tb * night_sky[2]
                    break
                if emi[h, 0] > 0:
                    pb = a3 / 3.14159265
                    g = pb / (pb + dist * dist / (lamp_area * (abs(dx * TN[h, 0] + dy * TN[h, 1] + dz * TN[h, 2]) + 1e-6)))
                    night[i, 0] += tr * emi[h, 0] * g; night[i, 1] += tg * emi[h, 1] * g; night[i, 2] += tb * emi[h, 2] * g
                tr *= alb[h, 0]; tg *= alb[h, 1]; tb *= alb[h, 2]
                mx, my, mz = TN[h]
                if mx * dx + my * dy + mz * dz > 0:
                    mx, my, mz = -mx, -my, -mz
                px, py, pz = px + dx * dist + mx * 2e-3, py + dy * dist + my * 2e-3, pz + dz * dist + mz * 2e-3
                c = mx * to_sun[0] + my * to_sun[1] + mz * to_sun[2]
                if c > 0:
                    s, _ = trace(px, py, pz, to_sun[0], to_sun[1], to_sun[2], blo, bhi, left, count, T, True)
                    if s < 0:
                        c /= sun_ndl
                        day[i, 0] += tr * sun[0] * c; day[i, 1] += tg * sun[1] * c; day[i, 2] += tb * sun[2] * c
                u, v = np.random.random(), np.random.random()
        day[i] /= samples
        night[i] /= samples
    return day, night, vis


def smooth(img, mask, rounds):
    """Average each texel with its covered neighbours: kills the last of the noise, never crosses a chart."""
    for _ in range(rounds):
        total, weight = np.zeros_like(img), np.zeros(mask.shape, np.float32)
        for dy, dx, w in ((0, 0, 4), (0, 1, 2), (0, -1, 2), (1, 0, 2), (-1, 0, 2), (1, 1, 1), (1, -1, 1), (-1, 1, 1), (-1, -1, 1)):
            m = np.roll(mask, (dy, dx), (0, 1)) * w
            total += np.roll(img, (dy, dx), (0, 1)) * m[..., None]
            weight += m
        img = np.where(mask[..., None], total / np.maximum(weight, 1e-6)[..., None], img)
    return img


def dilate(img, mask, rounds=PAD + 1):
    """Grow charts outward, so filtering at their edges finds light and not black."""
    img, mask = img.copy(), mask.copy()
    for _ in range(rounds):
        total, weight = np.zeros_like(img), np.zeros(mask.shape, np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                m = np.roll(mask, (dy, dx), (0, 1))
                total += np.roll(img, (dy, dx), (0, 1)) * m[..., None]
                weight += m
        grow = ~mask & (weight > 0)
        img[grow] = total[grow] / weight[grow][:, None]
        mask |= grow
    return img


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--samples', type=int, default=256)
    ap.add_argument('--bounces', type=int, default=4)
    args = ap.parse_args()
    OUT.mkdir(exist_ok=True)
    started = time.time()
    m, dots, walk, marks = model.build()
    pos, nrm = np.array(m.pos, np.float32), np.array(m.nrm, np.float32)
    tri, mat = np.array(m.tri, np.int32), np.array(m.mat, np.int32)

    lo, hi = 2.0, 40.0
    for _ in range(18):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if pack(m.charts, mid)[1] <= ATLAS else (lo, mid)
    placed, _ = pack(m.charts, lo)
    chart = np.zeros(len(pos), np.int32)
    chart[tri.ravel()] = np.repeat(np.array(m.chart_of_tri), 3)
    uv = np.array(m.uv, np.float32) * lo
    for i in range(len(uv)):
        x, y, rot = placed[chart[i]]
        u, v = uv[i][::-1] if rot else uv[i]
        uv[i] = (x + 0.5 + u, y + 0.5 + v)
    P, Nn, M = rasterize(uv, tri, pos, nrm, mat, ATLAS)
    mask = M >= 0
    print(f'{len(tri)} triangles, {len(m.charts)} charts, {lo:.1f} texels/m, {mask.sum():,} texels')

    V = pos[tri]
    blo, bhi, left, count, order = build_bvh(V)
    V = V[order]
    T = np.concatenate([V[:, 0], V[:, 1] - V[:, 0], V[:, 2] - V[:, 0]], 1).astype(np.float32)
    TN = np.cross(V[:, 1] - V[:, 0], V[:, 2] - V[:, 0])
    TN = (TN / (np.linalg.norm(TN, axis=1)[:, None] + 1e-12)).astype(np.float32)
    colours = np.array([model.srgb_to_linear(c) for c in model.PALETTE]) * 0.9
    glow = np.zeros((len(model.PALETTE), 3))
    for k, c in model.EMISSIVE.items():
        glow[k] = np.array(c) * GLOW
    tm = mat[tri[order][:, 0]]
    to_sun = model.TO_SUN.astype(np.float64)
    lamps = np.where(np.isin(tm, list(model.EMISSIVE)))[0]
    cdf = np.cumsum(np.linalg.norm(np.cross(T[lamps, 3:6], T[lamps, 6:9]), axis=1) / 2)
    alb, emi = colours[tm].astype(np.float32), glow[tm].astype(np.float32)
    day, night, vis = bake(P[mask], Nn[mask], blo, bhi, left, count, T, TN, alb, emi, lamps, cdf,
                           to_sun, SUN, SKY, NIGHT_SKY, to_sun[1], args.samples, args.bounces)

    # light around the walker: every 8th step of the walk, chest height, averaged over six directions
    step = walk[::8]
    axes = np.concatenate([np.eye(3), -np.eye(3)]).astype(np.float32)
    at = np.repeat(step + [0, 0.8, 0], 6, axis=0).astype(np.float32)
    p_day, p_night, _ = bake(at, np.tile(axes, (len(step), 1)), blo, bhi, left, count, T, TN, alb, emi, lamps, cdf,
                             to_sun, SUN, SKY, NIGHT_SKY, to_sun[1], 1024, args.bounces)
    _, _, p_sun = bake(at[::6], np.tile(to_sun.astype(np.float32), (len(step), 1)), blo, bhi, left, count, T, TN, alb, emi, lamps, cdf,
                       to_sun, SUN, SKY, NIGHT_SKY, to_sun[1], 1, 1)
    probe = np.column_stack([p_day.reshape(-1, 6, 3).mean(1), p_night.reshape(-1, 6, 3).mean(1), p_sun])

    def image(values, channels):
        img = np.zeros((ATLAS, ATLAS, channels), np.float32)
        img[mask] = values.reshape(-1, channels)
        return img

    rounds = 1 if args.samples >= 200 else 2
    day = dilate(smooth(image(day, 3), mask, rounds), mask)
    night = dilate(smooth(image(night, 3), mask, rounds + 1), mask)
    vis = dilate(image(vis, 1), mask)
    scale = {'day': 1.6, 'night': 3.0}
    for name, img in (('day', day), ('night', night)):
        coded = np.sqrt(np.clip(img / scale[name], 0, 1))  # square-root coding keeps the dark end smooth
        Image.fromarray((coded * 255 + 0.5).astype(np.uint8)).save(OUT / f'{name}.webp', quality=90, method=6)
    Image.fromarray((np.clip(vis[..., 0], 0, 1) * 255 + 0.5).astype(np.uint8)).save(OUT / 'sun.webp', quality=88, method=6)
    np.savez_compressed(OUT / 'mesh.npz', pos=pos, nrm=nrm, uv=uv / ATLAS, tri=tri, mat=mat, layer=np.array(m.layer, np.float32),
                        phase=np.array(m.phase, np.float32), dots=np.array(dots, np.float32), walk=walk.astype(np.float32), probe=probe.astype(np.float32),
                        marks=np.array(list(marks.values()), np.float32), mark_names=np.array(list(marks)),
                        scale=np.array([scale['day'], scale['night']], np.float32), sun=SUN, sky=SKY, night_sky=NIGHT_SKY)
    sizes = ', '.join(f'{p.name} {p.stat().st_size / 1024:.0f} KB' for p in sorted(OUT.iterdir()))
    print(f'{time.time() - started:.0f} s; {sizes}')


if __name__ == '__main__':
    main()
