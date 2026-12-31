import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as L from '../app/logic.js';

const at = f => new URL('../app/' + f, import.meta.url);
const D = JSON.parse(readFileSync(at('data/course.json')));
const u16 = f => { const b = readFileSync(at(f)); return new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const ground = u16('data/ground.bin'), greens = u16('data/greens.bin');

test('both courses match the club scorecard', () => {
  const sum = (c, k) => D.courses[c].holes.reduce((a, h) => a + h[k], 0);
  assert.deepEqual([D.courses.rw.holes.length, sum('rw', 'par'), sum('rw', 'yds')], [18, 71, 6062]);
  assert.deepEqual([D.courses.blue.holes.length, sum('blue', 'par'), sum('blue', 'yds')], [9, 35, 2505]);
  assert.equal(new Set(D.courses.rw.holes.map(h => h.si)).size, 18);
});

test('mapped tee-to-green length agrees with the card', () => {
  const off = [];
  for (const c of Object.values(D.courses)) for (const h of c.holes) {
    let d = 0; for (let i = 1; i < h.route.length; i++) d += L.YD * Math.hypot(h.route[i][0] - h.route[i - 1][0], h.route[i][1] - h.route[i - 1][1]);
    if (Math.abs(d - h.yds) > 10) off.push(`${c.id} ${h.n}: ${Math.round(d - h.yds)} yd`);
  }
  console.log('more than 10 yd off the card:', off.join(', ') || 'none');
  assert.ok(off.length <= 2, off.join(', '));
});

test('greens are sensible and sit on their fine survey patch', () => {
  assert.equal(ground.length, D.grid[0] * D.grid[1]);
  assert.equal(greens.length, 27 * D.patch ** 2);
  for (const c of Object.values(D.courses)) for (const h of c.holes) {
    const m = L.centroid(h.green), [ox, oy, i] = h.patch, k = `${c.id} ${h.n}`;
    let area = 0; h.green.forEach(([x, y], n) => { const [p, q] = h.green[(n + 1) % h.green.length]; area += x * q - p * y; assert.ok(x > ox && x < ox + 60 && y > oy && y < oy + 60, k); });
    area = Math.abs(area / 2); assert.ok(area > 200 && area < 800, `${k} ${area}`);
    const fine = greens[i * D.patch ** 2 + Math.round((m.y - oy) * 2) * D.patch + Math.round((m.x - ox) * 2)], coarse = ground[Math.round(m.y) * D.grid[0] + Math.round(m.x)];
    assert.ok(Math.abs(fine - coarse) * D.zscale < 0.08, k);
  }
});

test('every file saved for offline use exists', () => {
  const src = readFileSync(at('sw.js'), 'utf8');
  const files = new Function(src.match(/const FILES = [\s\S]*?;\n/)[0].replace(/\r/g, '') + 'return FILES')();
  for (const f of files) assert.ok(f === './' || existsSync(at(f)), f);
  for (const m of readFileSync(at('lib/three.module.js'), 'utf8').matchAll(/from\s+'(\.\/[^']+)'/g)) assert.ok(files.includes('lib/' + m[1].slice(2)), m[1]);
});
