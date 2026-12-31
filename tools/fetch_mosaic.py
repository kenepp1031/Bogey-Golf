"""Download the course aerial in tiles and stitch to one lossless image.
usage: fetch_mosaic.py service metres_per_px out.png"""
import sys, io, time, urllib.request, urllib.parse
from PIL import Image
import frame as F

service, res, out = sys.argv[1], float(sys.argv[2]), sys.argv[3]
w, h = round(F.WIDTH / res), round(F.HEIGHT / res)
TS = 1024
big = Image.new("RGB", (w, h))
sx, sy = (F.X1 - F.X0) / w, (F.Y1 - F.Y0) / h
for ty in range(0, h, TS):
    for tx in range(0, w, TS):
        cw, ch = min(TS, w - tx), min(TS, h - ty)
        box = (F.X0 + tx * sx, F.Y1 - (ty + ch) * sy, F.X0 + (tx + cw) * sx, F.Y1 - ty * sy)
        q = urllib.parse.urlencode(dict(bbox=",".join(map(str, box)), bboxSR=3857, imageSR=3857,
                                        size=f"{cw},{ch}", format="png24", f="image"))
        req = urllib.request.Request(
            f"https://imagery.pasda.psu.edu/arcgis/rest/services/{service}/MapServer/export?{q}",
            headers={"User-Agent": "course-map-builder/1.0"})
        for attempt in range(4):
            try:
                big.paste(Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=120).read())).convert("RGB"), (tx, ty))
                break
            except Exception as e:
                if attempt == 3:
                    raise
                time.sleep(3)
big.save(out)
print(w, h, "ok")
