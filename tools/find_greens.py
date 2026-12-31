"""Trace each green on the aerial. usage: find_greens.py mosaic.png out.json sheet.jpg"""
import sys, json, math
import numpy as np, cv2
import frame as F, holes_ref as R

img = cv2.imread(sys.argv[1])
res = F.WIDTH / img.shape[1]
lab = cv2.cvtColor(cv2.GaussianBlur(img, (0, 0), 1.2), cv2.COLOR_BGR2LAB).astype(np.float32)
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
H = int(45 / res)
out, cells = [], []
for name, routes in (("RW", R.RW_ROUTES), ("B", R.BLUE_ROUTES)):
    for i, rt in enumerate(routes):
        gx, gy = F.to_local(*rt[-1])
        cx, cy = int(gx / res), int(gy / res)
        x0, y0 = max(0, cx - H), max(0, cy - H)
        L = lab[y0:cy + H, x0:cx + H]
        yy, xx = np.mgrid[:L.shape[0], :L.shape[1]]
        dist = np.hypot(xx - (cx - x0), yy - (cy - y0)) * res
        # smooth, bright, green: score a 4 m disc
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(8 / res) | 1,) * 2).astype(np.float32)
        k /= k.sum()
        m = cv2.filter2D(L, -1, k)
        sd = np.sqrt(np.maximum(0, cv2.filter2D((L ** 2), -1, k) - m ** 2)).sum(2)
        score = m[..., 0] * 0.5 - (m[..., 1] - 128) * 1.5 - sd * 1.5 - dist * 0.8
        score[dist > 22] = -1e9
        sy, sx = np.unravel_index(score.argmax(), score.shape)
        ref = m[sy, sx]
        d = np.sqrt((((L - ref) * [0.7, 1.4, 1.4]) ** 2).sum(2))
        mask = ((d < 13) & (np.hypot(xx - sx, yy - sy) * res < 20)).astype(np.uint8)
        e = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(5 / res) | 1,) * 2)
        mask = cv2.morphologyEx(cv2.morphologyEx(mask, cv2.MORPH_OPEN, e), cv2.MORPH_CLOSE, e)
        n, lb = cv2.connectedComponents(mask)
        mask = (lb == lb[sy, sx]).astype(np.uint8) if lb[sy, sx] else mask
        cs, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        c = cv2.convexHull(max(cs, key=cv2.contourArea)) if cs else np.array([[[sx, sy]]])
        area = cv2.contourArea(c) * res * res
        poly = [[round((p[0][0] + x0) * res, 2), round((p[0][1] + y0) * res, 2)] for p in c]
        out.append(dict(course=name, hole=i + 1, area=round(area), poly=poly))
        vis = img[y0:cy + H, x0:cx + H].copy()
        cv2.polylines(vis, [c], True, (0, 0, 255), 1)
        cv2.drawMarker(vis, (cx - x0, cy - y0), (255, 0, 255), cv2.MARKER_CROSS, 10, 1)
        vis = cv2.resize(vis, (300, 300), interpolation=cv2.INTER_CUBIC)
        cv2.putText(vis, f"{name}{i+1} {area:.0f}m2", (5, 20), 0, 0.6, (255, 255, 255), 2)
        cells.append(vis)
while len(cells) % 6:
    cells.append(np.zeros_like(cells[0]))
cv2.imwrite(sys.argv[3], np.vstack([np.hstack(cells[r:r + 6]) for r in range(0, len(cells), 6)]))
json.dump(out, open(sys.argv[2], "w"))
print([(o["course"] + str(o["hole"]), o["area"]) for o in out])
