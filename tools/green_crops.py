"""Contact sheet of all greens from another photo year (different shadows), with a 10 m grid.
usage: green_crops.py service sheet.jpg [half_m]"""
import sys, io, urllib.request, urllib.parse
from concurrent.futures import ThreadPoolExecutor
import numpy as np, cv2
import frame as F, holes_ref as R

svc, out = sys.argv[1:3]
H = float(sys.argv[3]) if len(sys.argv) > 3 else 30
P = 300
items = [(f"RW{i+1}", r[-1]) for i, r in enumerate(R.RW_ROUTES)] + [(f"B{i+1}", r[-1]) for i, r in enumerate(R.BLUE_ROUTES)]


def get(it):
    name, ll = it
    x, y = F.to_local(*ll)
    b = (F.X0 + (x - H) / F.K, F.Y1 - (y + H) / F.K, F.X0 + (x + H) / F.K, F.Y1 - (y - H) / F.K)
    q = urllib.parse.urlencode(dict(bbox=",".join(map(str, b)), bboxSR=3857, imageSR=3857, size=f"{P},{P}", format="png24", f="image"))
    req = urllib.request.Request(f"https://imagery.pasda.psu.edu/arcgis/rest/services/{svc}/MapServer/export?{q}",
                                 headers={"User-Agent": "course-map-builder/1.0"})
    im = cv2.imdecode(np.frombuffer(urllib.request.urlopen(req, timeout=50).read(), np.uint8), 1)
    g = cv2.cvtColor(im, cv2.COLOR_BGR2LAB)
    g[..., 0] = cv2.createCLAHE(3, (3, 3)).apply(g[..., 0])
    im = cv2.cvtColor(g, cv2.COLOR_LAB2BGR)
    for m in np.arange(-H + 10, H, 10):
        t = int((m + H) / (2 * H) * P)
        cv2.line(im, (t, P - 6), (t, P), (0, 255, 255), 1); cv2.line(im, (0, t), (6, t), (0, 255, 255), 1)
    cv2.drawMarker(im, (P // 2, P // 2), (255, 0, 255), cv2.MARKER_CROSS, 10, 1)
    cv2.putText(im, name, (8, 20), 0, 0.6, (255, 255, 255), 2)
    return im


with ThreadPoolExecutor(6) as ex:
    c = list(ex.map(get, items))
while len(c) % 6:
    c.append(np.zeros_like(c[0]))
cv2.imwrite(out, np.vstack([np.hstack(c[r:r + 6]) for r in range(0, len(c), 6)]))
