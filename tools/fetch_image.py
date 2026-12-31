"""Fetch a public aerial image for a lon/lat box.
usage: fetch_image.py service minlon minlat maxlon maxlat width_px out.jpg"""
import sys, urllib.request, urllib.parse
from pyproj import Transformer

T = Transformer.from_crs(4326, 3857, always_xy=True)


def fetch(service, box, width, out, fmt="jpg"):
    x0, y0 = T.transform(box[0], box[1])
    x1, y1 = T.transform(box[2], box[3])
    height = round(width * (y1 - y0) / (x1 - x0))
    q = urllib.parse.urlencode(dict(
        bbox=f"{x0},{y0},{x1},{y1}", bboxSR=3857, imageSR=3857,
        size=f"{width},{height}", format=fmt, f="image", transparent="false"))
    url = f"https://imagery.pasda.psu.edu/arcgis/rest/services/{service}/MapServer/export?{q}"
    req = urllib.request.Request(url, headers={"User-Agent": "course-map-builder/1.0"})
    data = urllib.request.urlopen(req, timeout=120).read()
    open(out, "wb").write(data)
    return width, height, len(data)


if __name__ == "__main__":
    a = sys.argv
    print(fetch(a[1], [float(v) for v in a[2:6]], int(a[6]), a[7]))
