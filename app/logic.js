// Pure golf maths: no screen, no storage. Positions are {x, y} in metres (x east, y south) unless named lat/lon.
export const YD = 1.0936133, FT = 3.2808399;
const R = 6378137;

export function makeFrame(f) {
  return {
    toXY(lat, lon) {
      const mx = R * lon * Math.PI / 180;
      const my = R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
      return { x: (mx - f.X0) * f.K, y: (f.Y1 - my) * f.K };
    },
    toLL(p) {
      const mx = p.x / f.K + f.X0, my = f.Y1 - p.y / f.K;
      return { lat: (2 * Math.atan(Math.exp(my / R)) - Math.PI / 2) * 180 / Math.PI, lon: mx / R * 180 / Math.PI };
    },
  };
}

export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const yards = (a, b) => dist(a, b) * YD;

export function centroid(poly) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % n], c = x0 * y1 - x1 * y0;
    a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

export function inside(p, poly) {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p.y) !== (yj > p.y) && p.x < (xj - xi) * (p.y - yi) / (yj - yi) + xi) r = !r;
  }
  return r;
}

// Front / middle / back in yards, measured along your line through the middle of the green.
export function greenDistances(p, poly) {
  const c = centroid(poly), d = dist(p, c);
  if (d < 0.01) return { front: 0, middle: 0, back: 0 };
  const ux = (c.x - p.x) / d, uy = (c.y - p.y) / d, ts = [];
  for (let i = 0, n = poly.length; i < n; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % n];
    const ex = bx - ax, ey = by - ay, den = ux * ey - uy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const wx = ax - p.x, wy = ay - p.y;
    const t = (wx * ey - wy * ex) / den, s = (wx * uy - wy * ux) / den;
    if (s >= 0 && s <= 1) ts.push(t);
  }
  const back = Math.max(...ts), front = inside(p, poly) ? 0 : Math.min(...ts);
  return { front: Math.max(0, front) * YD, middle: d * YD, back: Math.max(0, back) * YD };
}

// Rule-of-thumb adjustment: 1 yard per yard of climb; 1% per mph into the wind, 0.5% per mph with it.
// wind = {mph, from} where from is the compass direction it blows from.
export function playsLike(a, b, za, zb, wind) {
  const d = yards(a, b), climb = (zb - za) * YD;
  let w = 0;
  if (wind && wind.mph && d > 1) {
    const bearing = Math.atan2(b.x - a.x, -(b.y - a.y));
    const head = wind.mph * Math.cos(wind.from * Math.PI / 180 - bearing);
    w = d * head * (head > 0 ? 0.01 : 0.005);
  }
  return { raw: d, plays: Math.max(0, d + climb + w), climbFt: climb * 3, windYd: w };
}

// Terrain in plain words (arrows show from 1 up): 0 = flat enough to ignore, 1 = some slope, 2 = steep. pct = feet of rise per 100 feet.
export const FLAT = 4, STEEP = 9;
export const slopeZone = pct => (pct < FLAT ? 0 : pct < STEEP ? 1 : 2);

export const holePar = (course, i) => course.holes[i].par;

export function holeScore(h) {
  if (!h) return 0;
  if (h.override != null) return h.override;
  return h.shots.length + (h.putts || 0) + (h.penalties || 0);
}

// Each shot ends where the next one starts; the last ends at h.end (where you reached the green).
export function shotLengths(h) {
  return h.shots.map((s, i) => {
    const e = h.shots[i + 1] || h.end;
    return e && !s.lost ? yards(s, e) : null;
  });
}

export function clubStats(rounds, bag) {
  const by = {};
  for (const r of rounds) for (const h of r.holes) {
    if (!h) continue;
    const L = shotLengths(h);
    h.shots.forEach((s, i) => {
      const e = h.shots[i + 1] || h.end;
      if (L[i] == null || L[i] < 5 || !s.gps || !e.gps) return;   // only real GPS-to-GPS shots count
      (by[s.club] = by[s.club] || []).push({ yd: L[i], t: s.t });
    });
  }
  return bag.map(c => {
    const a = (by[c.id] || []).sort((p, q) => q.t - p.t).slice(0, 25).map(v => v.yd).sort((p, q) => p - q);
    const cut = a.length >= 5 ? Math.floor(a.length * 0.2) : 0;   // drop the worst mishits
    const k = a.slice(cut);
    return { ...c, n: a.length, avg: k.length ? k.reduce((p, q) => p + q, 0) / k.length : null, max: a.length ? a[a.length - 1] : null };
  });
}

// Your own average is trusted once there are 3 tracked shots; before that, the distance you typed in.
export const clubYards = c => (c.n >= 3 ? c.avg : c.yd);

export function suggestClub(stats, want, offTee) {
  const ok = stats.filter(c => c.id !== 'PT' && clubYards(c) && (offTee || c.id !== 'DR'));
  if (!ok.length || !(want > 0)) return null;
  return ok.reduce((b, c) => Math.abs(clubYards(c) - want) < Math.abs(clubYards(b) - want) ? c : b);
}

export const isGIR = (h, par) => h.end && h.override == null && h.shots.length + (h.penalties || 0) <= par - 2;

export function roundTotals(round, course) {
  let score = 0, par = 0, putts = 0, played = 0, gir = 0, girOf = 0, fw = 0, fwOf = 0;
  round.holes.forEach((h, i) => {
    if (!h || !h.done) return;
    const p = course.holes[i].par;
    played++; score += holeScore(h); par += p;
    if (h.override == null) { putts += h.putts || 0; if (h.end) { girOf++; if (isGIR(h, p)) gir++; } }
    if (p > 3 && h.fairway) { fwOf++; if (h.fairway === 'hit') fw++; }
  });
  return { score, par, toPar: score - par, putts, played, gir, girOf, fw, fwOf };
}

// Pin position on the green as seen from the approach: 3 deep x 3 wide.
export function pinZone(pin, poly, from) {
  const c = centroid(poly), d = dist(from, c), ux = (c.x - from.x) / d, uy = (c.y - from.y) / d;
  let lo = 1e9, hi = -1e9, l = 1e9, r = -1e9;
  for (const [x, y] of poly) {
    const a = (x - c.x) * ux + (y - c.y) * uy, b = -(x - c.x) * uy + (y - c.y) * ux;
    lo = Math.min(lo, a); hi = Math.max(hi, a); l = Math.min(l, b); r = Math.max(r, b);
  }
  const a = ((pin.x - c.x) * ux + (pin.y - c.y) * uy - lo) / (hi - lo);
  const b = (-(pin.x - c.x) * uy + (pin.y - c.y) * ux - l) / (r - l);
  const t = v => (v < 1 / 3 ? 0 : v < 2 / 3 ? 1 : 2);
  return { depth: ['front', 'middle', 'back'][t(a)], side: ['left', 'center', 'right'][t(b)] };
}

// Roll a ball over the measured surface. h(x, y) = height in metres.
function roll(h, s, ang, v0, dec, D, ux, uy) {
  let x = s.x, y = s.y, vx = Math.cos(ang) * v0, vy = Math.sin(ang) * v0;
  const dt = 0.02, e = 0.25, path = [[x, y]];
  for (let i = 0; i < 1500; i++) {
    const v = Math.hypot(vx, vy);
    const gx = (h(x + e, y) - h(x - e, y)) / (2 * e), gy = (h(x, y + e) - h(x, y - e)) / (2 * e);
    if (v < 0.03) break;
    const ax = -7.005 * gx - dec * vx / v, ay = -7.005 * gy - dec * vy / v;
    const nx = vx + ax * dt, ny = vy + ay * dt;
    if (nx * vx + ny * vy < 0) break;
    x += (vx + nx) / 2 * dt; y += (vy + ny) / 2 * dt; vx = nx; vy = ny;
    if (i % 4 === 0) path.push([x, y]);
    const along = (x - s.x) * ux + (y - s.y) * uy;
    if (along >= D) { path.push([x, y]); return { hit: true, side: -(x - s.x) * uy + (y - s.y) * ux, v: Math.hypot(vx, vy), path }; }
  }
  const along = (x - s.x) * ux + (y - s.y) * uy;
  return { hit: false, short: D - along, side: -(x - s.x) * uy + (y - s.y) * ux, v: 0, path };
}

// Aim and pace so the ball reaches the hole and would run about 1 foot past.
export function readPutt(h, ball, hole, stimp = 9) {
  const D = dist(ball, hole);
  if (D < 0.3) return null;
  const dec = 1.829 ** 2 / (2 * stimp * 0.3048), past = 0.3, want = Math.sqrt(2 * dec * past);
  const ux = (hole.x - ball.x) / D, uy = (hole.y - ball.y) / D, base = Math.atan2(uy, ux);
  let off = 0, v2 = 2 * dec * (D + past) + 14.01 * (h(hole.x, hole.y) - h(ball.x, ball.y)), r;
  v2 = Math.max(v2, 0.3);
  let best = null;
  for (let i = 0; i < 60; i++) {
    r = roll(h, ball, base + off, Math.sqrt(v2), dec, D, ux, uy);
    const err = Math.abs(r.side) + (r.hit ? Math.abs(r.v - want) * 0.3 : r.short);
    if (!best || err < best.err) best = { err, off, v2, r };
    if (r.hit && Math.abs(r.side) < 0.01 && Math.abs(r.v - want) < 0.04) break;
    v2 += r.hit ? 0.6 * (want * want - r.v * r.v) : 2 * dec * (r.short + 0.1);
    v2 = Math.min(Math.max(v2, 0.05), 60);
    off = Math.max(-1, Math.min(1, off - 0.7 * r.side / D));
  }
  return {
    ok: best.err < 0.12, feet: D * FT, riseIn: (h(hole.x, hole.y) - h(ball.x, ball.y)) * FT * 12,
    aimIn: Math.tan(best.off) * D * FT * 12,        // + = aim right of the hole, - = left
    playsFt: Math.max(0, best.v2 / (2 * dec) - past) * FT, path: best.r.path,
  };
}
