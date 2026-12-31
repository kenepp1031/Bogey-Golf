"""Download the two 1 km USGS 2024 LiDAR tiles that hold every hole, in resumable pieces.
usage: fetch_lidar.py outdir"""
import sys, os, time, urllib.request
from concurrent.futures import ThreadPoolExecutor

BASE = ("https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/PA_17County_D24/"
        "PA_17Co_5_D24/LAZ/USGS_LPC_PA_17County_D24_18TVK%s.laz")
PIECE = 4 << 20
out = sys.argv[1]
os.makedirs(out, exist_ok=True)


def req(name, **h):
    return urllib.request.Request(BASE % name, headers={"User-Agent": "course-map-builder/1.0", **h})


def piece(job):
    name, i, a, b = job
    p = os.path.join(out, f"{name}.{i:03d}")
    if os.path.exists(p) and os.path.getsize(p) == b - a + 1:
        return
    for attempt in range(6):
        try:
            d = urllib.request.urlopen(req(name, Range=f"bytes={a}-{b}"), timeout=60).read()
            if len(d) == b - a + 1:
                open(p, "wb").write(d)
                return
        except Exception:
            time.sleep(1 + attempt)
    raise RuntimeError(f"{name} piece {i}")


sizes, jobs = {}, []
for name in ("435461", "435462"):
    r = req(name); r.method = "HEAD"
    sizes[name] = int(urllib.request.urlopen(r, timeout=30).headers["Content-Length"])
    jobs += [(name, i, a, min(a + PIECE, sizes[name]) - 1) for i, a in enumerate(range(0, sizes[name], PIECE))]
t = time.time()
with ThreadPoolExecutor(10) as ex:
    for n, _ in enumerate(ex.map(piece, jobs), 1):
        if n % 10 == 0:
            print(n, "/", len(jobs), round(time.time() - t), "s", flush=True)
for name, size in sizes.items():
    ps = [os.path.join(out, f"{name}.{j[1]:03d}") for j in jobs if j[0] == name]
    with open(os.path.join(out, name + ".laz"), "wb") as f:
        for p in ps:
            f.write(open(p, "rb").read())
    assert os.path.getsize(os.path.join(out, name + ".laz")) == size
    for p in ps:
        os.remove(p)
print("done", sizes, round(time.time() - t), "s")
