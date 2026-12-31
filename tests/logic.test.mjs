import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../app/logic.js';

const near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m || ''} got ${a}, want ${b} +/- ${t}`);
const circle = (x, y, r) => Array.from({ length: 72 }, (_, i) => [x + r * Math.cos(i * Math.PI / 36), y + r * Math.sin(i * Math.PI / 36)]);

test('front, middle and back of a round green', () => {
  const g = L.greenDistances({ x: 0, y: 0 }, circle(100, 0, 10));
  near(g.front, 90 * L.YD, 0.2); near(g.middle, 100 * L.YD, 0.01); near(g.back, 110 * L.YD, 0.2);
  assert.equal(L.greenDistances({ x: 95, y: 0 }, circle(100, 0, 10)).front, 0, 'standing on the green');
});

test('GPS frame round trip and true ground distance', () => {
  const R = 6378137, lat = 40.306, lon = -75.7585;
  const f = L.makeFrame({ X0: R * -75.765 * Math.PI / 180, Y1: R * Math.log(Math.tan(Math.PI / 4 + 40.3152 * Math.PI / 360)), K: Math.cos(lat * Math.PI / 180) });
  const p = f.toXY(lat, lon), q = f.toLL(p);
  near(q.lat, lat, 1e-9); near(q.lon, lon, 1e-9);
  // 0.001 deg of latitude here is 111.04 m on the ellipsoid
  near(L.dist(p, f.toXY(lat + 0.001, lon)), 111.04, 0.5, 'north-south');
  near(L.dist(p, f.toXY(lat, lon + 0.001)), 85.01, 0.4, 'east-west');
});

test('uphill, headwind and tailwind', () => {
  const a = { x: 0, y: 0 }, n = { x: 0, y: -150 / L.YD };
  near(L.playsLike(a, n, 100, 100 + 10 / L.YD, null).plays, 160, 0.01);
  near(L.playsLike(a, n, 0, 0, { mph: 10, from: 0 }).plays, 165, 0.01, 'into a north wind');
  near(L.playsLike(a, n, 0, 0, { mph: 10, from: 180 }).plays, 142.5, 0.01, 'downwind');
  near(L.playsLike(a, n, 0, 0, { mph: 10, from: 90 }).plays, 150, 0.01, 'crosswind');
});

test('terrain is sorted into flat, some slope and steep', () => {
  assert.deepEqual([0, 3.9, 4, 8.9, 9, 30].map(L.slopeZone), [0, 0, 1, 1, 2, 2]);
});

test('score, shot lengths and club averages', () => {
  const y = 1 / L.YD, h = { shots: [{ x: 0, y: 0, club: 'DR', gps: 1, t: 1 }, { x: 230 * y, y: 0, club: '7I', gps: 1, t: 2 }], end: { x: 380 * y, y: 0, gps: 1 }, putts: 2, penalties: 1, done: true };
  assert.equal(L.holeScore(h), 5);
  L.shotLengths(h).forEach((v, i) => near(v, [230, 150][i], 0.01));
  const bag = [{ id: 'DR', yd: 200 }, { id: '7I', yd: 140 }, { id: 'PT' }];
  let s = L.clubStats([{ holes: [h, null] }], bag);
  near(s[0].avg, 230, 0.01); assert.equal(L.clubYards(s[0]), 200, 'one shot is not enough to replace typed distance');
  s = L.clubStats([{ holes: [h, h, h] }], bag);
  near(L.clubYards(s[0]), 230, 0.01);
  assert.equal(L.suggestClub(s, 155, false).id, '7I');
  assert.equal(L.suggestClub(s, 400, true).id, 'DR');
  assert.equal(L.suggestClub(s, 400, false).id, '7I', 'no driver off the fairway');
  const demo = { ...h, shots: h.shots.map(q => ({ ...q, gps: 0 })) };
  assert.equal(L.clubStats([{ holes: [demo] }], bag)[0].n, 0, 'practice shots never count');
  assert.equal(L.holeScore({ ...h, override: 7 }), 7);
});

test('round totals: greens and fairways', () => {
  const c = { holes: [{ par: 4 }, { par: 3 }] };
  const t = L.roundTotals({ holes: [{ shots: [{}, {}], end: {}, putts: 2, done: true, fairway: 'hit' }, { shots: [{}, {}], end: {}, putts: 1, done: true }] }, c);
  assert.deepEqual([t.score, t.par, t.gir, t.girOf, t.fw, t.fwOf, t.putts], [7, 7, 1, 2, 1, 1, 3]);
});

test('pin zones from the golfer\'s side', () => {
  const g = circle(0, 0, 12), from = { x: 0, y: 150 };             // playing north
  assert.deepEqual(L.pinZone({ x: -8, y: 8 }, g, from), { depth: 'front', side: 'left' });
  assert.deepEqual(L.pinZone({ x: 8, y: -8 }, g, from), { depth: 'back', side: 'right' });
});

test('putt read: flat, uphill and sidehill', () => {
  const b = { x: 0, y: 0 }, c = { x: 0, y: -6 };                   // 6 m putt going north
  const flat = L.readPutt(() => 0, b, c, 9);
  assert.ok(flat.ok); near(flat.aimIn, 0, 0.5); near(flat.playsFt, 19.7, 0.6);
  const up = L.readPutt((x, y) => -y * 0.03, b, c, 9);
  assert.ok(up.ok); assert.ok(up.playsFt > 24); near(up.riseIn, 7.1, 0.1);
  const down = L.readPutt((x, y) => y * 0.03, b, c, 9);
  assert.ok(down.ok); assert.ok(down.playsFt < 16);
  const hiRight = L.readPutt((x) => x * 0.02, b, c, 9);            // right (east) side higher: breaks left, aim right
  assert.ok(hiRight.ok); assert.ok(hiRight.aimIn > 5 && hiRight.aimIn < 45, String(hiRight.aimIn));
  const hiLeft = L.readPutt((x) => -x * 0.02, b, c, 9);
  near(hiLeft.aimIn, -hiRight.aimIn, 0.5);
});
