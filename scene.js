// 3D course: real terrain, aerial photo draped on it, measured trees, slope heat maps.
import * as THREE from 'three';
import { OrbitControls } from './lib/OrbitControls.js';
import { centroid, inside, dist, slopeZone } from './logic.js';

const SKY = 0xbcd3e2;
const ramp = (stops, v) => {
  for (let i = 1; i < stops.length; i++) if (v <= stops[i][0] || i === stops.length - 1) {
    const [a, c] = stops[i - 1], [b, d] = stops[i], t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return [0, 1, 2].map(k => c[k] + (d[k] - c[k]) * t);
  }
};
// Terrain before the green: one smooth blend, blue (flat) to red (steep), in feet of rise per 100 feet.
export const SLOPE = [[0, [58, 120, 200]], [4, [104, 190, 96]], [8, [248, 212, 60]], [13, [214, 44, 38]]];
export const GREEN = [[0, [49, 104, 189]], [1, [64, 176, 190]], [2, [120, 200, 90]], [3.5, [245, 214, 66]], [5, [240, 130, 40]], [8, [205, 32, 44]]];
// height colours: low side to high side
export const RISE = [[-12, [33, 82, 180]], [-4, [86, 160, 225]], [0, [240, 240, 235]], [4, [245, 170, 80]], [12, [195, 40, 40]]];
export const BELOW = [40, 120, 235], ABOVE = [240, 120, 30];

export class Scene {
  constructor(canvas, hud, data) {
    Object.assign(this, { canvas, hud, d: data, mode: 'map', heat: 'off', listeners: {}, dirty: true, dots: [] });
    const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(devicePixelRatio || 1, 2.5));
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(SKY);
    this.scene.fog = new THREE.Fog(SKY, 350, 1500);
    this.cam = new THREE.PerspectiveCamera(45, 1, 1, 4000);
    this.scene.add(new THREE.HemisphereLight(0xdfeeff, 0x4a5a30, 2.0));
    const sun = new THREE.DirectionalLight(0xfff2d8, 2.6); sun.position.set(500, 800, 350); this.scene.add(sun);
    this.ctl = new OrbitControls(this.cam, canvas);
    this.ctl.enableDamping = true; this.ctl.dampingFactor = 0.12; this.ctl.screenSpacePanning = false;
    this.ctl.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    this.ctl.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.ctl.addEventListener('change', () => { this.dirty = true; });
    this.ctl.addEventListener('start', () => { this.anim = null; });
    this.taps();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    const loop = t => { requestAnimationFrame(loop); this.tick(t); };
    requestAnimationFrame(loop);
  }

  on(n, f) { this.listeners[n] = f; }

  // ground height in metres; uses the finer 0.5 m survey around the current green
  h(x, y) {
    const p = this.patch;
    if (p) {
      const u = (x - p.ox) * 2, v = (y - p.oy) * 2, n = this.d.patch;
      if (u >= 0 && v >= 0 && u < n - 1 && v < n - 1) return bil(p.z, n, u, v) * this.d.zscale;
    }
    const [w, hh] = this.d.grid;
    return bil(this.d.ground, w, Math.min(Math.max(x, 0), w - 1.01), Math.min(Math.max(y, 0), hh - 1.01)) * this.d.zscale;
  }

  async build(images) {
    const [w, hh] = this.d.grid, [R, C] = this.d.tiles;
    this.heatData = new Uint8Array(w * hh * 4);
    this.heatTex = new THREE.DataTexture(this.heatData, w, hh); this.heatTex.magFilter = this.heatTex.minFilter = THREE.LinearFilter;
    this.uni = { heat: { value: this.heatTex }, mixv: { value: 0 }, relief: { value: 0 }, fogC: { value: new THREE.Color().setRGB(0xbc / 255, 0xd3 / 255, 0xe2 / 255) }, fogA: { value: 0 } };
    const W = this.d.width, H = this.d.height; this.tiles = [];
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const tex = new THREE.Texture(images[r * C + c]); tex.anisotropy = 8; tex.needsUpdate = true; tex.flipY = false;
      const mat = new THREE.ShaderMaterial({
        uniforms: { ...this.uni, map: { value: tex } },
        vertexShader: `attribute vec2 cuv; varying vec2 vUv, vC; varying vec3 vN, vW; varying float vD;
          void main(){ vUv=uv; vC=cuv; vN=normal; vW=position; vec4 m=modelViewMatrix*vec4(position,1.); vD=-m.z; gl_Position=projectionMatrix*m; }`,
        fragmentShader: `uniform sampler2D map, heat; uniform float mixv, relief, fogA; uniform vec3 fogC; varying vec2 vUv, vC; varying vec3 vN, vW; varying float vD;
          float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
          float ns(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
            return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
          void main(){
            vec3 c=texture2D(map,vUv).rgb;
            float l=dot(normalize(vN),normalize(vec3(.5,.8,.35)))-.8;
            c*=1.+l*relief*1.6;
            vec2 g=mod(vW.xz,256.);                                    // turf grain close to the camera
            c*=1.+relief*(.34*(1.-smoothstep(6.,28.,vD))*(ns(g*11.)-.5)+.2*(1.-smoothstep(25.,90.,vD))*(ns(g*1.7)-.5));
            vec4 h=texture2D(heat,vC); c=mix(c,h.rgb*(.55+.6*dot(c,vec3(.3,.55,.15))),h.a*mixv);
            c=mix(c,fogC,fogA*smoothstep(350.,1500.,vD));
            gl_FragColor=vec4(c,1.); }`,
      });
      this.tiles.push(mat); this.scene.add(new THREE.Mesh(this.tileGeo(c * W / C, r * H / R, W / C, H / R, w, hh), mat));
    }
    this.buildTrees();
    this.buildFlag();
    this.greenCanvas = document.createElement('canvas'); this.greenCanvas.width = this.greenCanvas.height = 1024;
    this.greenTex = new THREE.CanvasTexture(this.greenCanvas); this.greenTex.anisotropy = 8; this.greenTex.colorSpace = THREE.SRGBColorSpace;
    this.greenMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
      map: this.greenTex, transparent: true, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, depthWrite: false, fog: false }));
    this.greenMesh.renderOrder = 2; this.scene.add(this.greenMesh);
  }

  // look: 'clean' = painted course with 3D trees, 'photo' = the aerial as taken
  setLook(look, images) {
    this.look = look;
    this.tiles.forEach((m, i) => { const old = m.uniforms.map.value, t = new THREE.Texture(images[i]); t.anisotropy = 8; t.flipY = false; t.needsUpdate = true; m.uniforms.map.value = t; old.dispose(); });
    if (this.hole) this.showTrees();
  }

  showTrees() {
    const flat = this.mode === 'map', on = !flat || this.look !== 'photo';
    this.treeKinds.forEach(k => { k.m.visible = on; if (k.t) k.t.visible = on && !flat; });
    this.uni.mixv.value = this.heat === 'off' || this.mode === 'green' ? 0 : 1;   // the putting map stands alone
    this.uni.relief.value = flat ? (this.look === 'photo' ? 0 : 0.6) : 1; this.dirty = true;
  }

  tileGeo(x0, y0, w, h) {
    const nx = Math.round(w / 2), ny = Math.round(h / 2), n = (nx + 1) * (ny + 1);
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), cu = new Float32Array(n * 2), idx = new Uint32Array(nx * ny * 6);
    const [gw, gh] = this.d.grid;
    let k = 0;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) {
      const x = x0 + w * i / nx, y = y0 + h * j / ny, e = 1.5;
      pos.set([x, this.h(x, y), y], k * 3);
      const sx = (this.h(x + e, y) - this.h(x - e, y)) / (2 * e), sy = (this.h(x, y + e) - this.h(x, y - e)) / (2 * e), l = Math.hypot(sx, 1, sy);
      nor.set([-sx / l, 1 / l, -sy / l], k * 3);
      uv.set([i / nx, j / ny], k * 2); cu.set([(x + 0.5) / gw, (y + 0.5) / gh], k * 2);
    }
    k = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + nx + 1;
      idx.set([a, b, a + 1, b, b + 1, a + 1], k); k += 6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('cuv', new THREE.BufferAttribute(cu, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    return g;
  }

  // Each tree is a cloud of leafy cards around a trunk, sized to its measured height.
  buildTrees() {
    let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    // a spray of small separate leaves (or needles) with gaps, so crowns look leafy and not solid
    const leafTex = needle => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 512; const c = cv.getContext('2d');
      const tufts = Array.from({ length: needle ? 26 : 34 }, () => { const a = rnd() * 6.283, r = Math.sqrt(rnd()) * 190; return [256 + Math.cos(a) * r, 256 + Math.sin(a) * r * (needle ? 0.6 : 1)]; });
      for (const [x, y] of tufts) { const v0 = 150 + rnd() * 60; for (let i = 0; i < (needle ? 60 : 52); i++) {
        const a = rnd() * 6.283, r = Math.pow(rnd(), 0.7) * 52, v = Math.min(255, v0 - 45 + rnd() * 95) | 0;
        c.fillStyle = `rgb(${v},${v},${v})`; c.save(); c.translate(x + Math.cos(a) * r, y + Math.sin(a) * r); c.rotate(needle ? a : rnd() * 6.3);
        c.beginPath(); c.ellipse(0, 0, needle ? 15 : 9 + rnd() * 5, needle ? 2.6 : 5 + rnd() * 3, 0, 0, 6.3); c.fill(); c.restore();
      } }
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
    };
    const mats = [leafTex(false), leafTex(true)].map(map => {
      const m = new THREE.MeshLambertMaterial({ map, vertexColors: true, alphaTest: 0.35, side: THREE.DoubleSide });
      // light cards by the crown's shape, not by which way each card happens to face
      m.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal ); vec3 nonPerturbedNormal = normal;'); };
      return m;
    });
    // unit tree: height 1, crown radius 1
    const make = (ever, n, seed = 7) => {
      s = seed;
      const boughs = [[0, 0.70, 0, 0.62, 0.27]]; for (let i = 0; i < 6; i++) { const a = i * 1.047 + rnd() * 0.7, r = 0.40 + rnd() * 0.18; boughs.push([Math.cos(a) * r, 0.42 + rnd() * 0.27, Math.sin(a) * r, 0.42 + rnd() * 0.16, 0.17 + rnd() * 0.06]); }
      const P = [], N = [], U = [], C = [], I = [], X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), q = new THREE.Quaternion();
      const quad = (c, nrm, w, h, sh) => {
        const o = P.length / 3;
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          P.push(c.x + X.x * a * w + Y.x * b * w, c.y + (X.y * a + Y.y * b) * h, c.z + X.z * a * w + Y.z * b * w);
          N.push(nrm.x, nrm.y, nrm.z); U.push((a + 1) / 2, (b + 1) / 2); C.push(sh, sh, sh);
        }
        I.push(o, o + 1, o + 2, o, o + 2, o + 3);
      };
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n, a = i * 2.39996, c = new THREE.Vector3(), nr = new THREE.Vector3();
        if (ever) {
          const y = 0.1 + 0.86 * (1 - Math.sqrt(1 - u)) , r = (1 - (y - 0.1) / 0.9) * (0.62 + 0.22 * rnd());
          c.set(Math.cos(a) * r, y, Math.sin(a) * r); nr.set(Math.cos(a), 0.55, Math.sin(a)).normalize();
        } else {
          const o = boughs[i % 7], v = 1 - 1.7 * ((Math.floor(i / 7) + 0.5) / Math.ceil(n / 7)), r = Math.sqrt(Math.max(0, 1 - v * v)) * (0.7 + 0.25 * rnd());
          c.set(o[0] + Math.cos(a) * r * o[3], o[1] + v * o[4], o[2] + Math.sin(a) * r * o[3]); nr.set(Math.cos(a) * r + o[0] * 0.8, v * 0.8 + 0.3, Math.sin(a) * r + o[2] * 0.8).normalize();
        }
        Z.copy(nr).add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5)).normalize();
        q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), Z); X.set(1, 0, 0).applyQuaternion(q); Y.set(0, 1, 0).applyQuaternion(q);
        const big = ever ? (0.62 - 0.36 * c.y) * (n < 60 ? 1.4 : 0.9) : (n < 60 ? 0.56 : 0.33), sh = 0.5 + 0.62 * Math.min(1, Math.max(0, ever ? c.y + 0.12 : (c.y - 0.25) / 0.6));
        quad(c, nr, big, big * (ever ? 0.26 : 0.42), sh * (0.88 + rnd() * 0.24));
      }
      const g = new THREE.BufferGeometry();
      for (const [k, arr, sz] of [['position', P, 3], ['normal', N, 3], ['uv', U, 2], ['color', C, 3]]) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(arr), sz));
      g.setIndex(I); return g;
    };
    const trunkGeo = new THREE.CylinderGeometry(0.035, 0.065, 0.6, 6, 1, true).translate(0, 0.28, 0);
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5b4a3a });
    this.treeKinds = [[0, 154, 1, 7], [0, 154, 1, 91], [1, 130, 1, 7], [0, 42, 0, 7], [1, 30, 0, 7]].map(([e, n, near, seed]) => {
      const N = this.d.trees.length, m = new THREE.InstancedMesh(make(e, n, seed), mats[e], N);
      m.count = 0; m.frustumCulled = false; m.visible = false; m.setColorAt(0, new THREE.Color(1, 1, 1)); this.scene.add(m);
      const k = { m, e, near };
      if (near) { k.t = new THREE.InstancedMesh(trunkGeo, trunkMat, N); k.t.count = 0; k.t.frustumCulled = false; k.t.visible = false; this.scene.add(k.t); }
      return k;
    });
  }
  // detailed trees near this hole, simple ones further out; none right in front of the camera
  placeTrees(eye) {
    const rt = this.hole.route, q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4(), col = new THREE.Color();
    this.treeKinds.forEach(k => { k.n = 0; });
    const c0 = this.start;
    for (const t of this.d.trees) {
      if (eye && (Math.hypot(t.x - eye.x, t.y - eye.y) < 34 || segDist(t, eye, c0) < 9)) continue;
      let dd = 1e9; for (let i = 1; i < rt.length; i++) dd = Math.min(dd, segDist(t, { x: rt[i - 1][0], y: rt[i - 1][1] }, { x: rt[i][0], y: rt[i][1] }));
      if (dd > 420) continue;
      const near = dd < 75 ? 1 : 0, ks = this.treeKinds.filter(v => v.e === t.e && v.near === near), k = ks[(t.x * 13 + t.y * 7 | 0) % ks.length];
      const r = t.e ? t.w * 0.85 : t.w * 1.08;
      q.setFromAxisAngle(up, (t.x * 7.3 + t.y * 3.1) % 6.28);
      M.compose(new THREE.Vector3(t.x, this.h(t.x, t.y) - 0.2, t.y), q, new THREE.Vector3(r, t.h, r));
      k.m.setMatrixAt(k.n, M); k.t?.setMatrixAt(k.n, M);
      const lift = t.e ? 1.5 : 1.65, dk = Math.max(1, Math.min(1.7, 190 / (t.r + t.g + t.b + 1)));   // photo colour can fall in shade
      col.setRGB(Math.min(1, t.r / 255 * lift * dk), Math.min(1, t.g / 255 * lift * dk), Math.min(1, t.b / 255 * lift * dk * 0.85), THREE.SRGBColorSpace);
      k.m.setColorAt(k.n++, col);
    }
    for (const k of this.treeKinds) { k.m.count = k.n; k.m.instanceMatrix.needsUpdate = true; k.m.instanceColor.needsUpdate = true; if (k.t) { k.t.count = k.n; k.t.instanceMatrix.needsUpdate = true; } }
  }

  buildFlag() {
    const g = this.flag = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 8).translate(0, 1.2, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const s = new THREE.Shape([[0, 2.4], [0.85, 2.1], [0, 1.75]].map(p => new THREE.Vector2(...p)));
    const cloth = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshBasicMaterial({ color: 0xe0341f, side: THREE.DoubleSide }));
    const cup = new THREE.Mesh(new THREE.CircleGeometry(0.108, 20).rotateX(-Math.PI / 2).translate(0, 0.1, 0), new THREE.MeshBasicMaterial({ color: 0x101510 }));
    g.add(pole, cloth, cup); g.visible = false; this.scene.add(g);
  }

  setHole(hole, start) {
    this.hole = hole; this.start = start; this.arr = null; this.gc = centroid(hole.green);
    const [ox, oy, i] = hole.patch, n = this.d.patch;
    this.patch = { ox, oy, z: this.d.greens.subarray(i * n * n, (i + 1) * n * n) };
    const pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), idx = [];
    for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) {
      const q = j * n + k;
      pos.set([ox + k / 2, this.patch.z[q] * this.d.zscale + 0.06, oy + j / 2], q * 3); uv.set([k / (n - 1), 1 - j / (n - 1)], q * 2);
      if (j < n - 1 && k < n - 1) idx.push(q, q + n, q + 1, q + n, q + n + 1, q + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    this.greenMesh.geometry.dispose(); this.greenMesh.geometry = g;
    this.paintGreen(); this.paintHeat(); this.dirty = true;
  }

  paintGreen() {
    const c = this.greenCanvas.getContext('2d'), S = 1024, n = this.d.patch, { ox, oy } = this.patch, m = S / 60, poly = this.hole.green;
    c.clearRect(0, 0, S, S);
    const path = () => { c.beginPath(); poly.forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo']((x - ox) * m, (y - oy) * m)); c.closePath(); };
    if (this.mode === 'green') {                       // full detail only where you putt
      c.save(); path(); c.clip();
      const im = c.createImageData(256, 256), o = document.createElement('canvas'); o.width = o.height = 256;
      let lo = 1e9, hi = -1e9;
      for (const [x, y] of poly) { const z = this.h(x, y); lo = Math.min(lo, z); hi = Math.max(hi, z); }
      for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
        const x = ox + (i + 0.5) * 60 / 256, y = oy + (j + 0.5) * 60 / 256, s = this.slope(x, y, 0.5);
        const col = this.heat === 'rise' ? ramp([[0, RISE[0][1]], [0.35, RISE[1][1]], [0.5, RISE[2][1]], [0.65, RISE[3][1]], [1, RISE[4][1]]], (this.h(x, y) - lo) / Math.max(0.05, hi - lo)) : ramp(GREEN, s.pct);
        im.data.set([...col, 205], (j * 256 + i) * 4);
      }
      o.getContext('2d').putImageData(im, 0, 0); c.imageSmoothingEnabled = true; c.drawImage(o, 0, 0, S, S);
      // contour every 3 inches
      c.strokeStyle = 'rgba(10,25,20,.5)'; c.lineWidth = 1.6;
      const z = this.patch.z, zs = this.d.zscale, step = 0.0762;
      c.beginPath();
      for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
        const a = z[j * n + i] * zs, b = z[j * n + i + 1] * zs, d = z[(j + 1) * n + i + 1] * zs, e = z[(j + 1) * n + i] * zs;
        const mn = Math.min(a, b, d, e), mx = Math.max(a, b, d, e);
        for (let L = Math.ceil(mn / step) * step; L < mx; L += step) {
          const p = []; const ed = (u, v, x0, y0, x1, y1) => { if ((u < L) !== (v < L)) { const t = (L - u) / (v - u); p.push([(i + x0 + (x1 - x0) * t) / 2 * m, (j + y0 + (y1 - y0) * t) / 2 * m]); } };
          ed(a, b, 0, 0, 1, 0); ed(b, d, 1, 0, 1, 1); ed(d, e, 1, 1, 0, 1); ed(e, a, 0, 1, 0, 0);
          for (let q = 0; q + 1 < p.length; q += 2) { c.moveTo(...p[q]); c.lineTo(...p[q + 1]); }
        }
      }
      c.stroke();
      // arrows point downhill, longer = steeper
      c.strokeStyle = '#fff'; c.lineWidth = 3; c.lineCap = 'round'; c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = 3;
      for (let y = oy + 1; y < oy + 60; y += 2.6) for (let x = ox + 1; x < ox + 60; x += 2.6) {
        if (!inside({ x, y }, poly)) continue;
        const s = this.slope(x, y, 1); if (s.pct < 0.6) continue;
        const L = Math.min(2.1, 0.7 + s.pct * 0.22), dx = -s.gx / s.g * L, dy = -s.gy / s.g * L;
        const X = (x - ox) * m, Y = (y - oy) * m, ex = X + dx * m / 2, ey = Y + dy * m / 2, a = Math.atan2(dy, dx);
        c.beginPath(); c.moveTo(X - dx * m / 2, Y - dy * m / 2); c.lineTo(ex, ey);
        c.moveTo(ex - 8 * Math.cos(a - 0.6), ey - 8 * Math.sin(a - 0.6)); c.lineTo(ex, ey); c.lineTo(ex - 8 * Math.cos(a + 0.6), ey - 8 * Math.sin(a + 0.6)); c.stroke();
      }
      c.restore();
    }
    path(); c.strokeStyle = 'rgba(255,255,255,.95)'; c.lineWidth = 5; c.stroke();
    this.greenTex.needsUpdate = true; this.dirty = true;
  }

  slope(x, y, e) {
    const gx = (this.h(x + e, y) - this.h(x - e, y)) / (2 * e), gy = (this.h(x, y + e) - this.h(x, y - e)) / (2 * e), g = Math.hypot(gx, gy);
    return { gx, gy, g: g || 1e-9, pct: g * 100 };
  }

  setHeat(kind, from) { this.heat = kind; if (from) this.from = from; this.paintHeat(); this.paintGreen(); this.showTrees(); }

  // ground with small bumps averaged out (about 8 m), so colours show the lie of the land
  rolling() {
    if (this.smooth) return this.smooth;
    const [w, hh] = this.d.grid, R = 4; let a = Float32Array.from(this.d.ground, v => v * this.d.zscale), b = new Float32Array(a.length);
    const pass = (src, dst, n, m, sn, sm) => { for (let r = 0; r < m; r++) { let s = 0; const o = r * sm, at = k => src[o + Math.min(n - 1, Math.max(0, k)) * sn]; for (let k = -R; k <= R; k++) s += at(k); for (let k = 0; k < n; k++) { dst[o + k * sn] = s / (2 * R + 1); s += at(k + R + 1) - at(k - R); } } };
    for (let q = 0; q < 2; q++) { pass(a, b, w, hh, 1, w); pass(b, a, hh, w, w, 1); }
    return (this.smooth = a);
  }

  lie(x, y) {                                            // overall slope around a spot, and which way is down
    const [w, hh] = this.d.grid, z = this.rolling(), c = (u, v) => bil(z, w, Math.min(Math.max(u, 0), w - 1.01), Math.min(Math.max(v, 0), hh - 1.01));
    const gx = (c(x + 2, y) - c(x - 2, y)) / 4, gy = (c(x, y + 2) - c(x, y - 2)) / 4, g = Math.hypot(gx, gy) || 1e-9;
    return { pct: g * 100, dx: -gx / g, dy: -gy / g };
  }

  routeDist(p) { const r = this.hole.route; let m = 1e9; for (let k = 1; k < r.length; k++) m = Math.min(m, segDist(p, { x: r[k - 1][0], y: r[k - 1][1] }, { x: r[k][0], y: r[k][1] })); return m; }

  // a few big arrows on the way to the green, beside the line, only where the ground really tilts
  arrows() {
    if (this.arr) return this.arr;
    const r = this.hole.route, seg = r.slice(1).map((p, k) => Math.hypot(p[0] - r[k][0], p[1] - r[k][1])), L = seg.reduce((a, b) => a + b, 0);
    const n = Math.min(5, Math.max(2, Math.round(L / 65))), h = Math.min(11, Math.max(4.5, L * 0.032)), side = Math.max(9, h * 1.4), out = [];
    for (let q = 0; q < n; q++) {
      let d = L * (q + 0.6) / (n + 0.4), k = 0; while (k < seg.length - 1 && d > seg[k]) d -= seg[k++];
      const ux = (r[k + 1][0] - r[k][0]) / seg[k], uy = (r[k + 1][1] - r[k][1]) / seg[k];
      const p = [side, -side].map(v => ({ x: r[k][0] + ux * d - uy * v, y: r[k][1] + uy * d + ux * v }))
        .find(p => !inside(p, this.hole.green) && !this.d.trees.some(t => Math.hypot(t.x - p.x, t.y - p.y) < t.w + 2));
      if (!p) continue;
      const s = this.lie(p.x, p.y); if (!slopeZone(s.pct)) continue;
      out.push({ a: { x: p.x - s.dx * h, y: p.y - s.dy * h }, b: { x: p.x + s.dx * h, y: p.y + s.dy * h } });
    }
    return (this.arr = out);
  }

  paintHeat() {
    if (this.heat !== 'off' && this.hole) {
      const [w, hh] = this.d.grid, z = this.rolling(), o = this.heatData, rise = this.heat === 'rise';
      const f = this.from || this.start, z0 = this.h(f.x, f.y), r = this.hole.route, xs = r.map(p => p[0]), ys = r.map(p => p[1]), M = 46;
      const step = (v, a) => Math.min(1, Math.max(0, (v - a) / 0.8 + 0.5));
      o.fill(0);
      const x0 = Math.max(2, Math.min(...xs) - M | 0), x1 = Math.min(w - 3, Math.max(...xs) + M | 0), y0 = Math.max(2, Math.min(...ys) - M | 0), y1 = Math.min(hh - 3, Math.max(...ys) + M | 0);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const d = this.routeDist({ x, y }), i = y * w + x, k = i * 4; if (d > M) continue;
        const edge = Math.min(1, (M - d) / 18); let c, al;
        if (rise) {                                      // three tints each way: 6, 15 and 30 feet
          const ft = (z[i] - z0) * 3.2808, q = Math.abs(ft); c = ft > 0 ? ABOVE : BELOW; al = 75 * step(q, 6) + 55 * step(q, 15) + 45 * step(q, 30);
        } else {
          const p = Math.hypot(z[i + 2] - z[i - 2], z[i + 2 * w] - z[i - 2 * w]) * 25;
          c = ramp(SLOPE, p); al = 150;
        }
        o[k] = c[0]; o[k + 1] = c[1]; o[k + 2] = c[2]; o[k + 3] = al * edge;
      }
      this.heatTex.needsUpdate = true;
    }
    this.uni.mixv.value = this.heat === 'off' || this.mode === 'green' ? 0 : 1; this.dirty = true;
  }

  setPin(p) {
    this.pin = p; this.flag.visible = !!p;
    if (p) this.flag.position.set(p.x, this.h(p.x, p.y), p.y);
    this.dirty = true;
  }

  view(mode, from) {
    const changed = mode !== this.mode; this.mode = mode; this.anim = null;
    const s = from || this.start, g = this.gc, d = Math.max(20, dist(s, g)), ux = (g.x - s.x) / d, uy = (g.y - s.y) / d;
    const flat = mode === 'map', V = (x, y, z) => new THREE.Vector3(x, z, y);
    this.showTrees(); this.uni.fogA.value = flat ? 0 : 1;
    this.scene.fog.near = flat ? 5000 : 350; this.scene.fog.far = flat ? 9000 : 1500;
    this.cam.fov = flat ? 30 : 52; this.cam.updateProjectionMatrix();
    Object.assign(this.ctl, { minDistance: 8, maxDistance: flat ? 2500 : 900, minPolarAngle: 0, maxPolarAngle: flat ? 0.001 : 1.5 });
    let eye, at;
    if (flat) {
      // fit the hole: you at the bottom, green at the top, straight up the screen
      const pts = [s, ...this.hole.route.map(([x, y]) => ({ x, y })).filter(p => (p.x - s.x) * ux + (p.y - s.y) * uy > 0), ...this.hole.green.map(([x, y]) => ({ x, y }))];
      let lo = 0, hi = 0, l = 0, r = 0;
      for (const p of pts) { const a = (p.x - s.x) * ux + (p.y - s.y) * uy, b = -(p.x - s.x) * uy + (p.y - s.y) * ux; lo = Math.min(lo, a); hi = Math.max(hi, a); l = Math.min(l, b); r = Math.max(r, b); }
      const half = Math.max((hi - lo) / 2 * 1.36, (r - l + 36) / 2 / this.cam.aspect), a = (lo + hi) / 2 - (hi - lo) * 0.07, b = (l + r) / 2;
      const c = { x: s.x + ux * a - uy * b, y: s.y + uy * a + ux * b }, z = this.h(c.x, c.y), H = half / Math.tan(this.cam.fov * Math.PI / 360);
      at = V(c.x, c.y, z); eye = V(c.x - ux * H * 0.001, c.y - uy * H * 0.001, z + H);
    } else if (mode === '3d') {
      const back = 16, e = { x: s.x - ux * back, y: s.y - uy * back }, z = Math.max(this.h(e.x, e.y), this.h(s.x, s.y)) + 9;
      const L = Math.min(d, 150); at = V(s.x + ux * L, s.y + uy * L, this.h(s.x + ux * L, s.y + uy * L) + 2); eye = V(e.x, e.y, z);
    } else {
      const c = this.gc, D = 33; at = V(c.x, c.y, this.h(c.x, c.y)); eye = V(c.x - ux * D, c.y - uy * D, this.h(c.x, c.y) + 34);
    }
    this.cam.position.copy(eye); this.ctl.target.copy(at); this.ctl.update();
    this.placeTrees(flat ? null : { x: eye.x, y: eye.z });
    if (changed) this.paintGreen();
    this.dirty = true;
  }

  fly() {
    const rt = this.hole.route.map(([x, y]) => new THREE.Vector3(x, 0, y));
    this.view('3d', { x: rt[0].x, y: rt[0].z });
    const curve = new THREE.CatmullRomCurve3(rt, false, 'centripetal'), T = 5000 + curve.getLength() * 14;
    this.placeTrees({ x: this.cam.position.x, y: this.cam.position.z });
    this.anim = { t0: null, T, step: k => {
      const u = k * k * (3 - 2 * k), p = curve.getPointAt(u * 0.9), q = curve.getPointAt(Math.min(1, u * 0.9 + 0.16));
      const z = this.h(p.x, p.z) + 24 - 6 * u;
      this.flyZ = this.flyZ == null ? z : this.flyZ + (z - this.flyZ) * 0.06;
      this.cam.position.set(p.x, this.flyZ, p.z); this.ctl.target.set(q.x, this.h(q.x, q.z), q.z);
    } };
    this.flyZ = null;
  }

  taps() {
    let dn = null; const el = this.canvas, ray = new THREE.Raycaster();
    el.addEventListener('pointerdown', e => { dn = dn ? { bad: 1 } : { x: e.clientX, y: e.clientY, t: e.timeStamp }; });
    const up = e => {
      const s = dn; dn = null;
      if (!s || s.bad || e.type !== 'pointerup' || e.timeStamp - s.t > 450 || Math.hypot(e.clientX - s.x, e.clientY - s.y) > 9) return;
      const p = this.pick(e.clientX, e.clientY, ray); if (p && this.listeners.tap) this.listeners.tap(p);
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }

  pick(cx, cy, ray = new THREE.Raycaster()) {
    const b = this.canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((cx - b.left) / b.width * 2 - 1, 1 - (cy - b.top) / b.height * 2), this.cam);
    // march down the ray until it drops below the ground, then bisect
    const o = ray.ray.origin, v = ray.ray.direction, at = t => o.y + v.y * t - this.h(o.x + v.x * t, o.z + v.z * t);
    const zmax = 80; let a = v.y < -1e-3 ? Math.max(0, (o.y - zmax) / -v.y) : 0;
    for (let t = a; t < 4000; t += 1.5) if (at(t) < 0) {
      let lo = Math.max(0, t - 1.5), hi = t; for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (at(m) < 0) hi = m; else lo = m; }
      const p = { x: o.x + v.x * hi, y: o.z + v.z * hi };
      return p.x > 0 && p.y > 0 && p.x < this.d.width && p.y < this.d.height ? p : null;
    }
    return null;
  }

  project(p, lift = 0) {
    const v = new THREE.Vector3(p.x, this.h(p.x, p.y) + lift, p.y).project(this.cam);
    return v.z > 1 || v.z < -1 ? null : { x: (v.x + 1) / 2 * this.w, y: (1 - v.y) / 2 * this.hh };
  }

  resize() {
    const b = this.canvas.parentElement.getBoundingClientRect(); if (!b.width || !b.height) return;
    this.w = b.width; this.hh = b.height; this.r.setSize(b.width, b.height, false);
    this.cam.aspect = b.width / b.height; this.cam.updateProjectionMatrix();
    const k = Math.min(devicePixelRatio || 1, 3); this.hud.width = b.width * k; this.hud.height = b.height * k; this.hudK = k; this.dirty = true;
  }

  tick(t) {
    if (this.anim) {
      const a = this.anim; a.t0 = a.t0 ?? t; const k = Math.min(1, (t - a.t0) / a.T); a.step(k); this.dirty = true; this.cam.lookAt(this.ctl.target);
      if (k >= 1) { this.anim = null; this.listeners.flown?.(); }
    } else if (this.hole) this.ctl.update();
    if (!this.dirty || !this.hole) return;
    this.dirty = false;
    // keep the flag readable from far away
    if (this.pin) { const d = this.cam.position.distanceTo(this.flag.position), s = this.mode === 'map' ? 0.001 : Math.max(1, Math.min(4, d / 45)); this.flag.scale.set(s, s, s); this.flag.rotation.y = Math.atan2(this.cam.position.x - this.pin.x, this.cam.position.z - this.pin.y); }
    this.r.render(this.scene, this.cam);
    const c = this.hud.getContext('2d'); c.setTransform(this.hudK, 0, 0, this.hudK, 0, 0); c.clearRect(0, 0, this.w, this.hh);
    this.listeners.draw?.(c, this);
  }
}

function bil(a, w, u, v) {
  const i = u | 0, j = v | 0, f = u - i, g = v - j, k = j * w + i;
  return (a[k] * (1 - f) + a[k + 1] * f) * (1 - g) + (a[k + w] * (1 - f) + a[k + w + 1] * f) * g;
}
function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1e-9, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function merge(gs) {
  const out = new THREE.BufferGeometry(), idx = []; let off = 0;
  for (const g of gs) { for (const i of g.index.array) idx.push(i + off); off += g.attributes.position.count; }
  for (const n of ['position', 'normal', 'uv', 'color']) {
    const sz = gs[0].attributes[n].itemSize, a = new Float32Array(off * sz); let o = 0;
    for (const g of gs) { a.set(g.attributes[n].array, o); o += g.attributes[n].array.length; }
    out.setAttribute(n, new THREE.BufferAttribute(a, sz));
  }
  out.setIndex(idx); return out;
}
