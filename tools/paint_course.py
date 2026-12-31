"""Paint a clean course picture from the aerial photo, the laser survey and the hole outlines.
Trees and shadows are taken out of the ground (the app draws real 3D trees on top).
usage: paint_course.py scratchdir appdatadir      (run after build_data.py)"""
import sys, os, json
import numpy as np, cv2
import frame as F

src, out = sys.argv[1:3]
img = cv2.imread(os.path.join(src, "mosaic.png"))
h, w = img.shape[:2]
res = F.WIDTH / w
D = json.load(open(os.path.join(out, "course.json")))
g = np.load(os.path.join(src, "grids.npz"))
rng = np.random.default_rng(4)


def blur(a, m):                                        # m = metres
    s = m / res
    if s > 12:                                         # wide blurs on a small copy: same look, much faster
        k = int(s // 5)
        sm = cv2.resize(a, (w // k, h // k), interpolation=cv2.INTER_AREA)
        return cv2.resize(cv2.GaussianBlur(sm, (0, 0), s / k), (w, h), interpolation=cv2.INTER_LINEAR)
    return cv2.GaussianBlur(a, (0, 0), s)


def disc(m):
    n = int(2 * m / res) | 1
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (n, n))


def px(p):
    return np.round(np.array(p, float) / res * 8).astype(np.int32)


def local(p, pad):                                      # window around some points
    p = np.array(p, float)
    x0, y0 = np.maximum(((p.min(0) - pad) / res).astype(int), 0); x1, y1 = ((p.max(0) + pad) / res).astype(int)
    return np.s_[y0:min(y1, h), x0:min(x1, w)]


def poly(p, sl):
    y, x = sl
    m = np.zeros((y.stop - y.start, x.stop - x.start), np.uint8)
    cv2.fillPoly(m, [px(np.array(p, float) - [x.start * res, y.start * res])], 255, cv2.LINE_AA, 3)
    return m


height = cv2.resize(g["height"], (w, h), interpolation=cv2.INTER_LINEAR)
canopy = cv2.morphologyEx((height > 2.2).astype(np.uint8), cv2.MORPH_OPEN, disc(0.7))
lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.float32)
L, a, b = lab[..., 0], lab[..., 1] - 128, lab[..., 2] - 128
shadow = cv2.dilate((blur(L, 0.6) < 88).astype(np.uint8), disc(1.2))
hard = ((np.abs(a) < 7) & (b < 14) & (L > 120)).astype(np.uint8)            # paths, roads, roofs, sand
hard = cv2.morphologyEx(hard, cv2.MORPH_OPEN, disc(0.5))
roofs = hard & (height > 2.2)
canopy[cv2.dilate(roofs, disc(1)) > 0] = 0
water = np.zeros((h, w), np.uint8)
pond = [(1052, 868), (1058, 862), (1140, 868), (1147, 880), (1120, 897), (1100, 920), (1085, 931), (1058, 929), (1050, 900)]
small = [(925, 672), (950, 674), (952, 690), (940, 708), (920, 712), (914, 700), (922, 688)]          # by the clubhouse, Blue 9
for q in (pond, small):
    cv2.fillPoly(water, [px([F.to_local(40.317 - y * 1.3343e-5, -75.775 + x * 1.75e-5) for x, y in q])], 1, cv2.LINE_8, 3)
keep = (cv2.dilate(hard, disc(0.4)) | water) & (1 - canopy)                 # shown straight from the photo
bad = (canopy | shadow) & (1 - water)

# 1. local turf colour, filled in underneath trees and shadows
ok = ((1 - bad) & (1 - cv2.dilate(hard, disc(1))) & (1 - water) & (a < -4)).astype(np.float32)
turf, have = np.zeros_like(lab), np.zeros((h, w), np.float32)
for m in (2.5, 8, 30, 90):
    wt = blur(ok, m)
    col = blur(lab * ok[..., None], m) / np.maximum(wt, 1e-4)[..., None]
    t = np.clip(wt * 6, 0, 1) * (1 - have)
    turf += col * t[..., None]; have += t
turf += lab.mean((0, 1)) * (1 - have)[..., None]
turf[..., 1] = turf[..., 1] * 0.5 + (128 - 21) * 0.5                      # even out scorched and lush patches
turf[..., 2] = turf[..., 2] * 0.55 + (128 + 34) * 0.45
turf[..., 0] = turf[..., 0] * 0.55 + 140 * 0.45
grain = blur(rng.normal(0, 1, (h, w)).astype(np.float32), 0.35); grain /= grain.std()
patchy = blur(rng.normal(0, 1, (h, w)).astype(np.float32), 2.2); patchy /= patchy.std()
rough = turf.copy()
rough[..., 0] += -5 + grain * 4.5 + patchy * 3
photo_detail = np.clip(lab - blur(lab, 2.5), -14, 14)
rough += photo_detail * 0.45 * (1 - np.clip(blur(bad.astype(np.float32), 0.6) * 2, 0, 1))[..., None]
woods = np.clip((blur(canopy.astype(np.float32), 4) - 0.45) * 3, 0, 1)[..., None]
floor = np.stack([84 + grain * 7 + patchy * 5, np.full((h, w), 114.0), np.full((h, w), 154.0)], -1).astype(np.float32)
ground = rough * (1 - woods) + floor * woods

# 2. fairways: the open mown lane along each hole, never under trees
fair = np.zeros((h, w), np.float32); stripe = np.zeros((h, w), np.float32)
clear = 1 - cv2.dilate(canopy | (keep & (1 - canopy)), disc(1.3))
areas = {}
for c in D["courses"].values():
    for ho in c["holes"]:
        rt = np.array(ho["route"]); seg = np.hypot(*np.diff(rt, axis=0).T); s = np.r_[0, np.cumsum(seg)]
        gr = np.array(ho["green"]); rad = np.hypot(*(gr - gr.mean(0)).T).mean()
        end = s[-1] - rad - 1
        start = 85 if ho["par"] > 3 else end - 32
        at = lambda d: np.array([np.interp(d, s, rt[:, 0]), np.interp(d, s, rt[:, 1])])
        ds = np.arange(start, end + 1, 3.0)
        lane = np.zeros((h, w), np.uint8)
        for d in ds:                                   # 32 m wide lane, rounded start, narrowing into the green
            half = min(16.0, 7 + (d - start) * 0.7, 8 + (end - d) * 0.35) if ho["par"] > 3 else min(8.0, 5 + (d - start) * .4)
            cv2.circle(lane, tuple(int(v) for v in px(at(d))), int(half / res * 8), 1, -1, cv2.LINE_8, 3)
        x0, y0 = (np.maximum(rt.min(0) - 25, 0) / res).astype(int); x1, y1 = ((rt.max(0) + 25) / res).astype(int)
        sl = np.s_[y0:y1, x0:x1]
        m = cv2.GaussianBlur((lane[sl] & clear[sl]).astype(np.float32), (0, 0), 1.6 / res)
        m = np.clip((m - 0.5) * 7 + 0.5, 0, 1)
        # keep only pieces that belong to this lane
        n, lb, st, _ = cv2.connectedComponentsWithStats((m > .5).astype(np.uint8))
        for q in range(1, n):
            if st[q, 4] * res * res < 120:
                m[lb == q] = 0
        areas[f"{c['id']}{ho['n']}"] = int(m.sum() * res * res)
        yy, xx = np.mgrid[y0:y0 + m.shape[0], x0:x0 + m.shape[1]].astype(np.float32) * res
        best = np.full(m.shape, 1e9, np.float32); lat = np.zeros(m.shape, np.float32)
        for p, q in zip(rt, rt[1:]):
            u = (q - p) / max(1e-6, np.hypot(*(q - p))); LL = np.hypot(*(q - p))
            t = (xx - p[0]) * u[0] + (yy - p[1]) * u[1]; o = -(xx - p[0]) * u[1] + (yy - p[1]) * u[0]
            dd = np.hypot(o, np.maximum(0, np.maximum(-t, t - LL))); z = dd < best
            best[z] = dd[z]; lat[z] = o[z]
        new = m > fair[sl]
        stripe[sl][new] = np.tanh(np.sin(np.pi * lat[new] / 5.5) * 5)
        fair[sl] = np.maximum(fair[sl], m)
fw = np.stack([156 + stripe * 6 + grain * 2 + patchy * 1.2, np.full((h, w), 100.0), np.full((h, w), 166.0)], -1).astype(np.float32)
fw = fw * 0.72 + turf * 0.28 + np.array([3, 0, 0], np.float32)
ground = ground * (1 - fair[..., None]) + fw * fair[..., None]

# 3. paths, roads, buildings and pond from the photo, lightly sharpened
k = cv2.GaussianBlur(keep.astype(np.float32), (0, 0), 0.8)[..., None]
sharp = np.clip(lab + (lab - blur(lab, 0.9)) * 0.7, 0, 255)
ground = ground * (1 - k) + sharp * k

# 4. soft shadows thrown north-west by the measured trees
sh = np.zeros((h, w), np.float32)
hc = np.where(canopy > 0, height, 0)
for f in (0.12, 0.25, 0.38, 0.5):
    need = hc * 0.9
    off = 14 * f                                       # typical crown; taller trees reach further via the next steps
    M = np.float32([[1, 0, -off * 0.82 / res], [0, 1, -off * 0.57 / res]])
    sh = np.maximum(sh, cv2.warpAffine((need > off * 0.9).astype(np.float32), M, (w, h)))
sh = blur(np.maximum(sh, canopy.astype(np.float32) * 0.8), 0.7)
ground[..., 0] *= 1 - 0.26 * sh

# 5. sand, fringe and greens on top
for c in D["courses"].values():
    for ho in c["holes"]:
        for bk in ho["bunkers"]:
            t = np.linspace(0, 2 * np.pi, 40, endpoint=False)
            wob = 1 + 0.06 * np.sin(3 * t + bk["x"]) + 0.04 * np.sin(5 * t + bk["y"])
            e = np.c_[bk["x"] + bk["rx"] * np.cos(t) * wob, bk["y"] + bk["ry"] * np.sin(t) * wob]
            sl = local(e, 6)
            near = poly(np.c_[bk["x"] + (bk["rx"] + 3) * np.cos(t), bk["y"] + (bk["ry"] + 3) * np.sin(t)], sl) > 0
            real = ((L[sl] > 165) & near & (a[sl] > -9)).astype(np.uint8)          # the sand itself, where the photo shows it
            real = cv2.morphologyEx(cv2.morphologyEx(real, cv2.MORPH_CLOSE, disc(1)), cv2.MORPH_OPEN, disc(1))
            use = real * 255 if real.sum() * res * res > 0.55 * np.pi * bk["rx"] * bk["ry"] else poly(e, sl)
            m = np.clip((cv2.GaussianBlur(use.astype(np.float32) / 255, (0, 0), 0.5 / res) - .5) * 4 + .5, 0, 1)
            lip = np.clip(cv2.GaussianBlur(cv2.dilate((m > .5).astype(np.uint8), disc(0.9)).astype(np.float32), (0, 0), .3 / res) - m, 0, 1)
            ground[sl][..., 0] -= lip * 26
            sand = np.stack([232 + grain[sl] * 3, np.full(m.shape, 128.0), np.full(m.shape, 142.0)], -1).astype(np.float32)
            ground[sl] = ground[sl] * (1 - m[..., None]) + sand * m[..., None]
        gp = np.array(ho["green"]); cen = gp.mean(0); r = np.hypot(*(gp - cen).T)[:, None]
        sl = local(gp, 6); y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        fringe = poly(cen + (gp - cen) * (1 + 1.6 / r), sl).astype(np.float32)[..., None] / 255
        green = poly(gp, sl).astype(np.float32)[..., None] / 255
        rt = np.array(ho["route"]); u = cen - rt[-2]; u /= np.hypot(*u)
        yy, xx = np.mgrid[y0:y1, x0:x1] * res
        mow = np.tanh(np.sin(np.pi * ((xx - cen[0]) * -u[1] + (yy - cen[1]) * u[0]) / 1.8) * 3)
        shade = 1 - 0.18 * sh[sl]
        fr = np.stack([(160 + grain[sl] * 2) * shade, np.full(mow.shape, 104.0), np.full(mow.shape, 160.0)], -1)
        gn = np.stack([(184 + mow * 2.6 + grain[sl] * 0.8) * shade, np.full(mow.shape, 101.0), np.full(mow.shape, 157.0)], -1)
        ground[sl] = ground[sl] * (1 - fringe) + fr * fringe
        ground[sl] = ground[sl] * (1 - green) + gn * green

pic = cv2.cvtColor(np.clip(ground, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR)
R, C = D["tiles"]
size = 0
for r in range(R):
    for c in range(C):
        p = os.path.join(out, f"c{r}{c}.webp")
        cv2.imwrite(p, pic[round(r * h / R):round((r + 1) * h / R), round(c * w / C):round((c + 1) * w / C)], [cv2.IMWRITE_WEBP_QUALITY, 84])
        size += os.path.getsize(p)
print("clean tiles", size // 1024, "KB; fairway m2", areas)


def crop(box, f):
    x0, y0, x1, y1 = (int(v / res) for v in box)
    return cv2.resize(f[y0:y1, x0:x1], (760, round(760 * (y1 - y0) / (x1 - x0))), interpolation=cv2.INTER_AREA)


ys = [p[1] for ho in D["courses"]["blue"]["holes"] for p in ho["route"]]; xs = [p[0] for ho in D["courses"]["blue"]["holes"] for p in ho["route"]]
bx = (min(xs) - 40, min(ys) - 30, max(xs) + 40, max(ys) + 30)
cv2.imwrite(os.path.join(src, "clean.jpg"), np.hstack([crop(bx, img), crop(bx, pic)]))
