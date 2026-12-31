"""Shared map frame for the course: Web Mercator box, local metres (x east, y south from the NW corner)."""
import math
from pyproj import Transformer

W, E, S, N = -75.7650, -75.7520, 40.2970, 40.3152
T = Transformer.from_crs(4326, 3857, always_xy=True)
X0, Y1 = T.transform(W, N)
X1, Y0 = T.transform(E, S)
K = math.cos(math.radians((S + N) / 2))      # mercator -> true metres
WIDTH = (X1 - X0) * K
HEIGHT = (Y1 - Y0) * K


def to_local(lat, lon):
    x, y = T.transform(lon, lat)
    return (x - X0) * K, (Y1 - y) * K


def to_ll(x, y):
    lon, lat = T.transform(x / K + X0, Y1 - y / K, direction="INVERSE")
    return lat, lon
