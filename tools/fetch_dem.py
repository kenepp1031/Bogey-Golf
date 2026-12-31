"""Fetch USGS 3DEP LiDAR ground elevation (metres) for the course box as a .npy grid.
usage: fetch_dem.py minlon minlat maxlon maxlat step_m out.npy
Grid is Web Mercator aligned, row 0 = north. step_m is true ground metres."""
import sys, io, json, math, urllib.request, urllib.parse
import numpy as np
from PIL import Image
from pyproj import Transformer

BASE = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?"
T = Transformer.from_crs(4326, 3857, always_xy=True)


def main():
    lo0, la0, lo1, la1, step = map(float, sys.argv[1:6])
    x0, y0 = T.transform(lo0, la0)
    x1, y1 = T.transform(lo1, la1)
    k = math.cos(math.radians((la0 + la1) / 2))
    w, h = round((x1 - x0) * k / step), round((y1 - y0) * k / step)
    q = urllib.parse.urlencode(dict(
        bbox=f"{x0},{y0},{x1},{y1}", bboxSR=3857, imageSR=3857, size=f"{w},{h}",
        format="tiff", pixelType="F32", interpolation="RSP_BilinearInterpolation", f="image"))
    req = urllib.request.Request(BASE + q, headers={"User-Agent": "course-map-builder/1.0"})
    a = np.array(Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=180).read())), dtype=np.float32)
    np.save(sys.argv[6], a)
    gy, gx = np.gradient(a, step)
    print(json.dumps(dict(shape=a.shape, min=float(a.min()), max=float(a.max()),
                          median_slope_pct=float(np.median(np.hypot(gx, gy)) * 100))))


main()
