"""Turn the raw grids + photos into the app's course files.
usage: build_data.py scratchdir appdatadir"""
import sys, os, json, math
import numpy as np, cv2
from scipy import ndimage as nd
import frame as F, holes_ref as R, greens_fixed as G

src, out = sys.argv[1:3]
os.makedirs(out, exist_ok=True)
YD = 1.0936133
g = np.load(os.path.join(src, "grids.npz"))
ground, trees, bld = g["ground"].astype(float), g["trees"], g["bld"]
traced = {o["course"] + str(o["hole"]): o["poly"] for o in json.load(open(os.path.join(src, "greens.json")))}


def elev(x, y):
    x, y = np.asarray(x, float), np.asarray(y, float)
    r = nd.map_coordinates(ground, [np.atleast_1d(y) / 0.5 - 0.5, np.atleast_1d(x) / 0.5 - 0.5], order=1, mode="nearest")
    return r if x.ndim else float(r[0])


def smooth(poly, n=48):
    """Resample the outline evenly and round off pixel corners."""
    p = np.array(poly, float); q = np.vstack([p, p[:1]])
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]
    t = np.linspace(0, s[-1], n, endpoint=False)
    r = np.c_[np.interp(t, s, q[:, 0]), np.interp(t, s, q[:, 1])]
    return nd.gaussian_filter1d(r, 1.0, axis=0, mode="wrap")


def ellipse(cx, cy, rx, ry, n=48):
    a = np.linspace(0, 2 * math.pi, n, endpoint=False)
    return np.c_[cx + rx * np.cos(a), cy + ry * np.sin(a)]


def area_centroid(p):
    x, y = p.T; x1, y1 = np.roll(x, -1), np.roll(y, -1); c = x * y1 - x1 * y; a = c.sum() / 2
    return abs(a), ((x + x1) * c).sum() / (6 * a), ((y + y1) * c).sum() / (6 * a)


# the pond beside Red & White 6, 7 and 8 (kept its own dark colour)
WATER = [[(40.317 - y * 1.3343e-5, -75.775 + x * 1.75e-5) for x, y in
          [(1052, 868), (1058, 862), (1140, 868), (1147, 880), (1120, 897), (1100, 920), (1085, 931), (1058, 929), (1050, 900)]]]
patches, courses = [], {}
P = 121                                     # 60 m x 60 m at 0.5 m
base = math.floor(ground.min())
for key, pre, title, routes, par, si, yd in (
        ("rw", "RW", "Red & White", R.RW_ROUTES, R.RW_PAR, R.RW_SI, R.RW_YDS),
        ("blue", "B", "Blue", R.BLUE_ROUTES, R.BLUE_PAR, R.BLUE_SI, R.BLUE_YDS)):
    holes = []
    for i, rt in enumerate(routes):
        k = f"{pre}{i+1}"
        pts = [F.to_local(*p) for p in rt]
        ex, ey = pts[-1]
        fix = G.GREENS.get(k)
        if fix is None:
            poly = smooth(traced[k])
        elif isinstance(fix, tuple):
            poly = ellipse(ex + fix[0], ey + fix[1], fix[2], fix[3])
        else:
            poly = smooth([(ex + a, ey + b) for a, b in fix])
        if fix is not None:
            # measured by hand: pull the outline in where the survey shows it has run over the bank
            for _ in range(8):
                gx_ = (elev(poly[:, 0] + .5, poly[:, 1]) - elev(poly[:, 0] - .5, poly[:, 1])); gy_ = (elev(poly[:, 0], poly[:, 1] + .5) - elev(poly[:, 0], poly[:, 1] - .5))
                steep = nd.gaussian_filter1d((np.hypot(gx_, gy_) > 0.12).astype(float), 1.5, mode='wrap')
                if steep.max() < 0.3:
                    break
                c0 = poly.mean(0); poly = c0 + (poly - c0) * (1 - 0.035 * np.minimum(1, steep * 1.5))[:, None]
        a, cx, cy = area_centroid(poly)
        if k == 'B8':                       # dogleg: down the open left side, then in to the green
            pts = [pts[0], (pts[0][0] - 13, pts[0][1] + 169), pts[-1]]
        if k == 'RW9':                      # tee pad beside the cart path, at the card distance
            f = yd[i] / YD / math.dist(pts[0], (cx, cy)); t0 = (cx + (pts[0][0] - cx) * f, cy + (pts[0][1] - cy) * f); pts = [t0, pts[-1]]
        route = [pts[0], *pts[1:-1], (cx, cy)]
        # drop bends that point backwards or sit right by the green / tee
        L = sum(math.dist(route[j], route[j + 1]) for j in range(len(route) - 1)) * YD
        ox, oy = round(cx * 2) / 2 - 30, round(cy * 2) / 2 - 30
        X, Y = np.meshgrid(ox + np.arange(P) * 0.5, oy + np.arange(P) * 0.5)
        Z = elev(X, Y)
        patches.append(np.round((Z - base) * 500).astype(np.uint16))
        inside = cv2.pointPolygonTest
        m = np.array([[inside(poly.astype(np.float32), (float(u), float(v)), False) >= 0 for u, v in zip(r1, r2)] for r1, r2 in zip(X, Y)])
        gy, gx = np.gradient(Z, 0.5)
        sl = np.hypot(gx, gy)[m] * 100
        holes.append(dict(
            n=i + 1, par=par[i], si=si[i], yds=yd[i], tee=[round(v, 1) for v in pts[0]],
            route=[[round(u, 1), round(v, 1)] for u, v in route], green=[[round(u, 2), round(v, 2)] for u, v in poly],
            bunkers=[dict(x=round(ex + bx / 5 - 30, 1), y=round(ey + by / 5 - 30, 1), rx=rx, ry=ry) for bx, by, rx, ry in G.BUNKERS.get(k, [])],
            patch=[ox, oy, len(patches) - 1], shaded=fix is not None))
        print(f"{k:5} card {yd[i]:4} route {L:5.0f} diff {L-yd[i]:+5.0f}  green {a:4.0f} m2  fall {(Z[m].max()-Z[m].min())*3.2808:4.1f} ft  slope med {np.median(sl):4.1f}% max {np.percentile(sl,95):4.1f}%  tee->green {(elev(cx,cy)-elev(*pts[0]))*3.2808:+5.0f} ft")
    courses[key] = dict(id=key, name=title, holes=holes)

gw, gh = int(F.WIDTH) + 1, int(F.HEIGHT) + 1
X, Y = np.meshgrid(np.arange(gw, dtype=float), np.arange(gh, dtype=float))
np.round((elev(X, Y) - base) * 500).astype("<u2").tofile(os.path.join(out, "ground.bin"))
np.stack(patches).astype("<u2").tofile(os.path.join(out, "greens.bin"))

img = cv2.imread(os.path.join(src, "mosaic.png"))
winter = cv2.imread(os.path.join(src, "winter.png"))
h, w = img.shape[:2]
# lift the near-black tree shadows so shaded turf and greens can be seen
lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.float32)
dark = np.clip((95 - cv2.GaussianBlur(lab[..., 0], (0, 0), 3)) / 70, 0, 1)
water = np.zeros(dark.shape, np.uint8)
for q in WATER:
    cv2.fillPoly(water, [np.round(np.array([F.to_local(*v) for v in q]) / F.WIDTH * img.shape[1]).astype(np.int32)], 1)
dark *= 1 - cv2.GaussianBlur(water.astype(np.float32), (0, 0), 3)
lab[..., 0] += dark * (62 + 0.7 * lab[..., 0])
lab[..., 1] += dark * (117 - lab[..., 1]); lab[..., 2] += dark * (148 - lab[..., 2])
lit = cv2.cvtColor(np.clip(lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR)
C, Rr = 2, 4
for r in range(Rr):
    for c in range(C):
        # one pixel of overlap hides seams between tiles
        a, b = round(c * w / C), round((c + 1) * w / C); y0, y1 = round(r * h / Rr), round((r + 1) * h / Rr)
        cv2.imwrite(os.path.join(out, f"t{r}{c}.webp"), lit[y0:y1, a:b], [cv2.IMWRITE_WEBP_QUALITY, 82])

# trees: colour from the summer photo, evergreen if still green and dark in winter
blur = cv2.cvtColor(cv2.GaussianBlur(lit, (0, 0), 4), cv2.COLOR_BGR2RGB)
wb = cv2.GaussianBlur(winter, (0, 0), 1.2).astype(float)
# The survey's treetops miss side boughs and lower trees, so fill the rest of the measured canopy with crowns.
hgt = g["height"]; can = (nd.binary_opening(hgt > 2.5, iterations=1) & ~nd.binary_dilation(bld, iterations=3)).astype(np.uint8)
zone = np.zeros(can.shape, np.uint8)
for crs in courses.values():
    for ho in crs["holes"]:
        cv2.polylines(zone, [(np.array(ho["route"]) * 2).astype(np.int32)], False, 1, 340)
can &= zone
crown = lambda z: np.clip(1.5 + 0.2 * z, 1.6, 6.0)
free = can.copy()
for x, y, z in trees[np.argsort(-trees[:, 2])]:
    cv2.circle(free, (int(x * 2), int(y * 2)), int(crown(z) * 1.7), 0, -1)
rng = np.random.default_rng(2); extra = []
gap = cv2.distanceTransform(free, cv2.DIST_L2, 5)
js, is_ = np.nonzero(gap > 2.6)                # real gaps only, not slivers between crowns
for q in np.argsort(-gap[js, is_] - rng.random(len(js))):
    j, i = js[q], is_[q]
    if free[j, i]:
        z = float(hgt[max(0, j - 1):j + 2, max(0, i - 1):i + 2].max()); extra.append((i / 2 + .25, j / 2 + .25, z))
        cv2.circle(free, (int(i), int(j)), int(crown(z) * 2.3), 0, -1)
print("treetops", len(trees), "added to fill canopy", len(extra))
trees = np.vstack([trees, np.array(extra, np.float32)])
near = np.full(len(trees), 1e9)
for crs in courses.values():
    for ho in crs["holes"]:
        for (ax, ay), (bx, by) in zip(ho["route"], ho["route"][1:]):
            d = max(1e-6, (bx - ax) ** 2 + (by - ay) ** 2)
            t = np.clip(((trees[:, 0] - ax) * (bx - ax) + (trees[:, 1] - ay) * (by - ay)) / d, 0, 1)
            near = np.minimum(near, np.hypot(trees[:, 0] - ax - t * (bx - ax), trees[:, 1] - ay - t * (by - ay)))
        gp = np.array(ho["green"], np.float32)
        for n in np.nonzero(np.hypot(trees[:, 0] - gp[:, 0].mean(), trees[:, 1] - gp[:, 1].mean()) < 25)[0]:
            if cv2.pointPolygonTest(gp, (float(trees[n, 0]), float(trees[n, 1])), True) > -1:
                near[n] = 1e9                # flags and people on greens are not trees
keep = (near < 170) & (trees[:, 2] >= 3)
T = trees[keep]
rgb = blur[np.clip((T[:, 1] / F.HEIGHT * h).astype(int), 0, h - 1), np.clip((T[:, 0] / F.WIDTH * w).astype(int), 0, w - 1)]
wi = wb[np.clip((T[:, 1] / F.HEIGHT * winter.shape[0]).astype(int), 0, winter.shape[0] - 1),
        np.clip((T[:, 0] / F.WIDTH * winter.shape[1]).astype(int), 0, winter.shape[1] - 1)]
roof = (rgb.max(1).astype(int) - rgb.min(1) < 28) & (rgb.mean(1) > 120)      # grey and bright = a roof, not a tree
T, rgb, wi = T[~roof], rgb[~roof], wi[~roof]
ever = ((wi[:, 1] - wi[:, 2] > 4) & (wi.mean(1) < 95)).astype(np.uint8)
rec = np.zeros(len(T), dtype=[("x", "<u2"), ("y", "<u2"), ("h", "u1"), ("r", "u1"), ("g", "u1"), ("b", "u1"), ("e", "u1"), ("_", "u1")])
rec["x"], rec["y"], rec["h"] = T[:, 0] * 30, T[:, 1] * 30, np.clip(T[:, 2] * 6, 0, 255)
rec["_"] = np.clip(crown(T[:, 2]) * 30, 0, 255)
rec["r"], rec["g"], rec["b"], rec["e"] = rgb[:, 0], rgb[:, 1], rgb[:, 2], ever
rec.tofile(os.path.join(out, "trees.bin"))
meta = dict(name="Arrowhead Golf Course", place="Douglassville, PA", X0=F.X0, Y1=F.Y1, K=F.K, width=F.WIDTH, height=F.HEIGHT,
            grid=[gw, gh], base=base, zscale=0.002, patch=P, tiles=[Rr, C], courses=courses,
            sources="Photo: USDA NAIP 2022. Elevation and trees: USGS 3DEP LiDAR 2024.")
json.dump(meta, open(os.path.join(out, "course.json"), "w"), separators=(",", ":"))
print("trees", len(T), "evergreen", int(ever.sum()))
print({f: os.path.getsize(os.path.join(out, f)) // 1024 for f in sorted(os.listdir(out))}, "KB")

# hillshade with routes, for checking tees and streams by eye
gy, gx = np.gradient(nd.zoom(ground, 0.5, order=1), 1.0)
hs = np.clip(140 + 420 * (gx * 0.7 + gy * 0.7), 0, 255).astype(np.uint8)
vis = cv2.cvtColor(hs, cv2.COLOR_GRAY2BGR)
for crs, col in zip(courses.values(), ((0, 0, 255), (255, 80, 0))):
    for ho in crs["holes"]:
        cv2.polylines(vis, [np.array(ho["route"], np.int32)], False, col, 1)
        cv2.polylines(vis, [np.array(ho["green"], np.int32)], True, (0, 200, 0), 1)
        cv2.circle(vis, tuple(int(v) for v in ho["tee"]), 3, (0, 220, 255), -1)
        cv2.putText(vis, str(ho["n"]), (int(ho["tee"][0]) + 5, int(ho["tee"][1])), 0, 0.5, col, 2)
cv2.imwrite(os.path.join(src, "hillshade.jpg"), vis)
