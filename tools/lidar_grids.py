"""LAZ -> ground grid (0.5 m), canopy height and tree list, in the course frame.
usage: lidar_grids.py lazdir outdir"""
import sys, os, glob, json
from concurrent.futures import ProcessPoolExecutor
import numpy as np, laspy
from pyproj import Transformer
from scipy import ndimage as nd
import frame as F

RES = 0.5
GW, GH = int(np.ceil(F.WIDTH / RES)), int(np.ceil(F.HEIGHT / RES))


def one(path):
    gs, gn = np.zeros(GW * GH), np.zeros(GW * GH, np.int32)
    top = np.full(GW * GH, -999.0, np.float32)
    bld = np.zeros(GW * GH, np.int32)
    n = 0
    with laspy.open(path) as f:
        crs = f.header.parse_crs()
        # tiles are UTM 18N metres (name = km grid); heights are metres in the header CRS
        t = Transformer.from_crs(26918, 3857, always_xy=True)
        x_mid = f.header.mins[0] + 500; y_mid = f.header.mins[1] + 500
        # affine fit is accurate to millimetres over 1 km and far faster than projecting every point
        px, py = np.meshgrid(np.linspace(x_mid - 520, x_mid + 520, 5), np.linspace(y_mid - 520, y_mid + 520, 5))
        mx, my = t.transform(px.ravel(), py.ravel())
        dx, dy = px.ravel() - x_mid, py.ravel() - y_mid
        A = np.c_[np.ones(25), dx, dy, dx * dy, dx * dx, dy * dy]
        cx, *_ = np.linalg.lstsq(A, (mx - F.X0) * F.K, rcond=None)
        cy, *_ = np.linalg.lstsq(A, (F.Y1 - my) * F.K, rcond=None)
        for p in f.chunk_iterator(3_000_000):
            c = np.asarray(p.classification)
            x, y, z = np.asarray(p.x) - x_mid, np.asarray(p.y) - y_mid, np.asarray(p.z)
            ok = ~np.isin(c, (7, 18)) & ~np.asarray(p.withheld).astype(bool)
            x, y, z, c = x[ok], y[ok], z[ok], c[ok]
            lx = cx[0] + cx[1] * x + cx[2] * y + cx[3] * x * y + cx[4] * x * x + cx[5] * y * y
            ly = cy[0] + cy[1] * x + cy[2] * y + cy[3] * x * y + cy[4] * x * x + cy[5] * y * y
            i, j = (lx / RES).astype(int), (ly / RES).astype(int)
            k = (i >= 0) & (j >= 0) & (i < GW) & (j < GH)
            idx, z, c = (j * GW + i)[k], z[k], c[k]
            n += len(z)
            g = c == 2
            gs += np.bincount(idx[g], z[g], GW * GH)
            gn += np.bincount(idx[g], minlength=GW * GH).astype(np.int32)
            np.maximum.at(top, idx[~g], z[~g].astype(np.float32))
            bld += np.bincount(idx[c == 6], minlength=GW * GH).astype(np.int32)
    return gs, gn, top, bld, n, str(crs)[:90]


def main():
    files = sorted(glob.glob(os.path.join(sys.argv[1], "*.laz")))
    out = sys.argv[2]
    with ProcessPoolExecutor(2) as ex:
        rs = list(ex.map(one, files))
    gs, gn = sum(r[0] for r in rs), sum(r[1] for r in rs)
    top = np.maximum.reduce([r[2] for r in rs]).reshape(GH, GW)
    bld = sum(r[3] for r in rs).reshape(GH, GW) > 0
    have = (gn > 0).reshape(GH, GW)
    print("points", [r[4] for r in rs], rs[0][5])
    print("ground cells filled %.0f%%, mean ground pts/m2 %.1f" % (have.mean() * 100, gn.mean() / RES ** 2))
    g = np.where(have, gs.reshape(GH, GW) / np.maximum(gn.reshape(GH, GW), 1), 0)
    # normalised gaussian: averages out scatter and fills small gaps; widen where empty
    ground = np.zeros((GH, GW)); done = np.zeros((GH, GW), bool)
    w = gn.reshape(GH, GW).astype(float)
    for s in (1.4, 4, 12, 40):
        a, b = nd.gaussian_filter(g * w, s), nd.gaussian_filter(w, s)
        m = ~done & (b > 0.05)
        ground[m] = a[m] / b[m]; done |= m
    if not done.all():
        ix = nd.distance_transform_edt(~done, return_distances=False, return_indices=True)
        ground = ground[tuple(ix)]
    h = np.where(top > -900, top - ground, 0).clip(0, 45)
    h[h < 2] = 0
    veg = np.where(nd.binary_dilation(bld, iterations=2), 0, h)
    sm = nd.gaussian_filter(nd.grey_closing(veg, 3), 1.6)
    # local maxima, window grows with height -> individual trees
    pk = np.zeros_like(sm, bool)
    for lo, hi, win in ((2.5, 7, 7), (7, 14, 11), (14, 45, 15)):
        pk |= (sm == nd.maximum_filter(sm, win)) & (sm >= lo) & (sm < hi)
    js, is_ = np.nonzero(pk)
    ht = nd.maximum_filter(veg, 3)[js, is_]
    trees = np.c_[is_ * RES + RES / 2, js * RES + RES / 2, ht]
    np.savez_compressed(os.path.join(out, "grids.npz"), ground=ground.astype(np.float32), height=h.astype(np.float32),
                        bld=bld, trees=trees.astype(np.float32), n=gn.reshape(GH, GW).astype(np.uint8))
    print("elev", ground.min().round(1), ground.max().round(1), "trees", len(trees), "building m2", bld.sum() * RES ** 2)


if __name__ == "__main__":
    main()
