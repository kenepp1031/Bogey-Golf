import * as L from './logic.js';
import { Scene, SLOPE, BELOW, ABOVE, GREEN, RISE } from './scene.js';

const $ = s => document.querySelector(s), esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const r0 = v => Math.round(v), sign = v => (v > 0 ? '+' + v : v === 0 ? 'E' : String(v));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// ---------- saved data ----------
const BAG = [['DR', 'Driver', 220], ['3W', '3 wood', 200], ['5W', '5 wood', 185], ['4H', '4 hybrid', 175], ['5I', '5 iron', 165], ['6I', '6 iron', 155], ['7I', '7 iron', 145], ['8I', '8 iron', 133], ['9I', '9 iron', 120], ['PW', 'Pitching wedge', 107], ['GW', 'Gap wedge', 93], ['SW', 'Sand wedge', 78], ['LW', 'Lob wedge', 62]]
  .map(([id, name, yd]) => ({ id, name, yd }));
const KEY = 'arrowhead-golf-v1';
let S = { bag: BAG, rounds: [], cur: null, pins: {}, fix: {}, set: { stimp: 9, course: 'blue', look: 'clean' } };
try { const o = JSON.parse(localStorage.getItem(KEY)); if (o) S = { ...S, ...o, set: { ...S.set, ...o.set } }; } catch { }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { toast('Could not save. Phone storage may be full.'); } };

// ---------- state ----------
let D, F, sc, hi = 0, gps = null, gpsErr = '', fixes = [], manual = null, target = null, ball = null, putt = null, tapMode = null, wind = null, tab = 'play', sunk = null, browse = false, watch = null, pics = [];
const course = () => D.courses[S.cur ? S.cur.course : S.set.course];
const hole = () => course().holes[hi];
const hk = (i = hi) => `${course().id}:${i + 1}`;
const blank = () => ({ shots: [], putts: 0, penalties: 0, end: null, pin: null, done: false });
const rec = () => S.cur.holes[hi] || (S.cur.holes[hi] = blank());
const peek = () => (S.cur && S.cur.holes[hi]) || blank();
const gc = () => L.centroid(hole().green);
const pinNow = () => peek().pin || (S.pins[hk()] || []).filter(p => p.d === today()).slice(-1)[0] || null;
const tee = () => ({ x: hole().tee[0], y: hole().tee[1] });
const nearHole = p => { const r = hole().route; return Math.min(...r.map(q => L.dist(p, { x: q[0], y: q[1] })), L.dist(p, gc())) < 350; };
const onSite = () => gps && gps.x > -300 && gps.y > -300 && gps.x < D.width + 300 && gps.y < D.height + 300;
// where distances are measured from
function me() {
  if (onSite() && nearHole(gps)) return { x: gps.x, y: gps.y, kind: 'gps' };
  if (manual) return { ...manual, kind: 'set' };
  return { ...tee(), kind: 'tee' };
}

function applyFixes() {
  for (const c of Object.values(D.courses)) c.holes.forEach((h, i) => {
    h.o = h.o || { tee: h.tee, green: h.green, route: h.route };
    const f = S.fix[`${c.id}:${i + 1}`] || {};
    h.tee = f.tee || h.o.tee;
    const [dx, dy] = f.green || [0, 0];
    h.green = h.o.green.map(([x, y]) => [x + dx, y + dy]);
    h.route = h.o.route.map((p, k, a) => (k === 0 ? h.tee : k === a.length - 1 ? [p[0] + dx, p[1] + dy] : p));
  });
}

// ---------- GPS ----------
function startGps() {
  if (watch != null) return;
  if (!navigator.geolocation) { gpsErr = 'This browser has no GPS'; return; }
  watch = navigator.geolocation.watchPosition(p => onFix(p.coords.latitude, p.coords.longitude, p.coords.accuracy), e => {
    gpsErr = e.code === 1 ? 'Location is turned off for this app' : 'Looking for GPS…'; if (tab === 'play') panel();
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}
function stopGps() { if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; gps = null; gpsErr = ''; fixes = []; }
function onFix(lat, lon, acc) {
  if (!S.cur) return;                                   // nothing is tracked until a round starts
  const p = F.toXY(lat, lon), t = Date.now(), had = onSite();
  fixes = fixes.filter(f => t - f.t < 6000 && L.dist(f, p) < 6); fixes.push({ ...p, acc: Math.max(acc, 1), t });
  // while you stand still, average the last few seconds, trusting sharper readings more
  let w = 0, x = 0, y = 0; for (const f of fixes) { const k = 1 / f.acc ** 2; w += k; x += f.x * k; y += f.y * k; }
  const old = gps; gps = { x: x / w, y: y / w, acc, t }; gpsErr = '';
  if (!old || had !== onSite()) { if (tab === 'play') { reframe(); panel(); } }
  if (sc.heat === 'rise' && sc.from && L.dist(sc.from, me()) > 12) sc.setHeat('rise', me());   // colours follow you
  if (!old || L.dist(old, gps) > 0.7) refresh();
}

// ---------- drawing over the map ----------
function label(c, x, y, txt, bg = 'rgba(18,38,31,.9)', fg = '#fff', size = 14) {
  c.font = `700 ${size}px -apple-system,system-ui,"Segoe UI",sans-serif`; const w = c.measureText(txt).width + 14, h = size + 10;
  x = Math.min(Math.max(x, w / 2 + 4), sc.w - w / 2 - 4); c.fillStyle = bg; c.beginPath(); c.roundRect(x - w / 2, y - h / 2, w, h, 8); c.fill();
  c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(txt, x, y + 0.5);
}
function line(c, pts, col, w, dash = []) {
  c.setLineDash(dash); c.lineWidth = w; c.strokeStyle = col; c.lineJoin = 'round'; c.beginPath(); let on = false;
  for (const p of pts) { const q = sc.project(p, 0.1); if (!q) { on = false; continue; } c[on ? 'lineTo' : 'moveTo'](q.x, q.y); on = true; } c.stroke(); c.setLineDash([]);
}
const between = (a, b) => { const n = Math.max(2, Math.ceil(L.dist(a, b) / 6)); return Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n })); };
const dot = (c, p, r, fill, stroke = '#fff', w = 3) => { const q = sc.project(p, 0.1); if (!q) return null; c.beginPath(); c.arc(q.x, q.y, r, 0, 7); c.fillStyle = fill; c.fill(); c.lineWidth = w; c.strokeStyle = stroke; c.stroke(); return q; };

// arrows showing which way the ground runs
function roll(c) {
  c.lineCap = 'round'; c.lineJoin = 'round';
  for (const r of sc.arrows()) {
    const p = sc.project(r.a, 0.2), q = sc.project(r.b, 0.2); if (!p || !q) continue;
    const L = Math.hypot(q.x - p.x, q.y - p.y); if (L < 7 || q.x < 0 || q.y < 0 || q.x > sc.w || q.y > sc.hh) continue;
    const a = Math.atan2(q.y - p.y, q.x - p.x), h = Math.min(12, L * 0.45);
    for (const [col, w] of [['rgba(18,38,31,.75)', 7], ['#fff', 3.8]]) {
      c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(q.x, q.y);
      c.moveTo(q.x - h * Math.cos(a - 0.65), q.y - h * Math.sin(a - 0.65)); c.lineTo(q.x, q.y); c.lineTo(q.x - h * Math.cos(a + 0.65), q.y - h * Math.sin(a + 0.65)); c.stroke();
    }
  }
}
// feet above or below you, every so often on the way to the green
function heights(c, m, goal) {
  const d = L.dist(m, goal), n = Math.min(5, Math.max(2, Math.round(d / 65))), z0 = sc.h(m.x, m.y);
  for (let i = 1; i <= n; i++) {
    const p = { x: m.x + (goal.x - m.x) * i / n, y: m.y + (goal.y - m.y) * i / n }, q = sc.project(p, 0.1); if (!q) continue;
    const ft = r0((sc.h(p.x, p.y) - z0) * L.FT);
    label(c, q.x, q.y, Math.abs(ft) < 3 ? 'level' : `${Math.abs(ft)} ft ${ft > 0 ? 'up' : 'down'}`, Math.abs(ft) < 3 ? '#fff' : ft > 0 ? '#b84a06' : '#1450b4', Math.abs(ft) < 3 ? '#12261f' : '#fff', 13);
  }
}

function draw(c) {
  if (sc.anim) return;
  const m = me(), h = peek(), pin = pinNow(), goal = pin || gc();
  if (sc.mode !== 'green') {
    if (sc.heat === 'slope') roll(c);
    const pts = [...h.shots, ...(h.end ? [h.end] : [])];
    for (let i = 1; i < pts.length; i++) line(c, between(pts[i - 1], pts[i]), 'rgba(255,211,92,.95)', 3);
    pts.forEach((p, i) => dot(c, p, 4.5, '#ffd35c', '#12261f', 1.5));
    const via = target || null, path = via ? [...between(m, via), ...between(via, goal)] : between(m, goal);
    line(c, path, 'rgba(0,0,0,.35)', 5); line(c, path, '#fff', 2.5, via ? [] : [7, 6]);
    if (via) {
      const q = sc.project(via, 0.1);
      if (q) {
        c.lineWidth = 3; c.strokeStyle = '#fff'; c.beginPath(); c.arc(q.x, q.y, 15, 0, 7); c.stroke(); c.lineWidth = 1.5; c.beginPath(); c.moveTo(q.x - 7, q.y); c.lineTo(q.x + 7, q.y); c.moveTo(q.x, q.y - 7); c.lineTo(q.x, q.y + 7); c.stroke();
        const a = sc.project({ x: (m.x + via.x) / 2, y: (m.y + via.y) / 2 }), b = sc.project({ x: (goal.x + via.x) / 2, y: (goal.y + via.y) / 2 });
        if (a) label(c, a.x, a.y, r0(L.yards(m, via)) + ' yd', undefined, undefined, 16); if (b) label(c, b.x, b.y, r0(L.yards(via, goal)) + ' yd', '#fff', '#12261f', 16);
      }
    }
    if (sc.heat === 'rise' && !via) heights(c, m, goal);
    for (const b of hole().bunkers) { const d = L.yards(m, b), q = sc.project(b); if (q && d > 25 && d < 260 && (sc.mode === '3d' || target)) label(c, q.x, q.y, String(r0(d)), 'rgba(233,214,168,.95)', '#3a2c0c', 12); }
    const q = dot(c, m, 8, m.kind === 'gps' ? '#1f7ae0' : '#6b7a72');
    if (q && m.kind === 'gps' && gps.acc < 60 && sc.mode === 'map') { const e = sc.project({ x: m.x + gps.acc, y: m.y }); if (e) { c.beginPath(); c.arc(q.x, q.y, Math.hypot(e.x - q.x, e.y - q.y), 0, 7); c.fillStyle = 'rgba(31,122,224,.16)'; c.fill(); } }
  } else {
    for (const p of (S.pins[hk()] || []).slice(-30)) if (!pin || L.dist(p, pin) > 0.3) dot(c, p, 3.5, 'rgba(255,255,255,.75)', 'rgba(217,51,28,.9)', 1.5);
    if (ball) { if (putt?.path) line(c, putt.path.map(([x, y]) => ({ x, y })), '#fff', 3.5); dot(c, ball, 6, '#fff', '#12261f', 2); }
  }
  if (pin) { const q = sc.project(pin, 0.1); if (q && sc.mode !== '3d') { c.fillStyle = '#12261f'; c.beginPath(); c.arc(q.x, q.y, 4, 0, 7); c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.moveTo(q.x, q.y); c.lineTo(q.x, q.y - 22); c.stroke(); c.fillStyle = '#e0341f'; c.beginPath(); c.moveTo(q.x, q.y - 22); c.lineTo(q.x + 14, q.y - 17); c.lineTo(q.x, q.y - 11); c.fill(); } }
}

// ---------- play screen ----------
function reframe(mode = sc.mode) { sc.setHole(hole(), tee()); sc.setPin(pinNow()); sc.setHeat(sc.heat, me()); sc.view(mode, me()); }
// size the map first, then frame the hole in it
function showPlay(i = hi) { tab = 'play'; render(); sc.resize(); sc.mode = 'map'; goHole(i); }
function goHole(i) { hi = (i + course().holes.length) % course().holes.length; if (S.cur) { S.cur.at = hi; save(); } target = ball = putt = tapMode = manual = null; reframe(sc.mode === 'green' ? 'map' : sc.mode); render(); }

function info() {
  const m = me(), g = L.greenDistances(m, hole().green), pin = pinNow(), goal = pin || gc();
  return { m, g, pin, goal, pl: L.playsLike(m, goal, sc.h(m.x, m.y), sc.h(goal.x, goal.y), wind) };
}
function refresh() {
  if (tab !== 'play' || !sc?.hole) return;
  const { g, pin, pl } = info(), h = hole();
  $('#hNo').textContent = `Hole ${h.n}`; $('#hInfo').textContent = `Par ${h.par} · ${h.yds} yd · Hdcp ${h.si}`;
  if (sc.mode === 'green') {
    $('#nums').innerHTML = putt ? `<div class="r"><span>${putt.feet.toFixed(0)} ft</span><i>putt</i></div><div class="m">${putt.playsFt.toFixed(0)}<i>ft pace</i></div>
      <div class="pl">${Math.abs(putt.aimIn) < 1 ? '<b>Straight</b>' : `Aim <b>${Math.abs(putt.aimIn) < 24 ? r0(Math.abs(putt.aimIn)) + ' in' : (Math.abs(putt.aimIn) / 12).toFixed(1) + ' ft'} ${putt.aimIn > 0 ? 'right' : 'left'}</b>`}<br>${Math.abs(putt.riseIn) < 0.5 ? 'Level' : `${Math.abs(putt.riseIn).toFixed(0)} in ${putt.riseIn > 0 ? 'uphill' : 'downhill'}`}</div>`
      : `<div class="r"><span>${pin ? 'Tap your ball' : 'Tap the pin'}</span></div>`;
  } else {
    const slope = Math.abs(pl.climbFt) < 2 ? 'Level' : `${r0(Math.abs(pl.climbFt))} ft ${pl.climbFt > 0 ? 'up' : 'down'}`;
    $('#nums').innerHTML = `<div class="r"><i>Back</i><span>${r0(g.back)}</span></div><div class="m">${r0(g.middle)}</div><div class="r"><i>Front</i><span>${r0(g.front)}</span></div>
      ${pin ? `<div class="r pin"><i>Pin</i><span>${r0(pl.raw)}</span></div>` : ''}<div class="pl">Plays <b>${r0(pl.plays)}</b><br>${slope}${wind && Math.abs(pl.windYd) >= 1 ? `<br>Wind ${pl.windYd > 0 ? '+' : '−'}${r0(Math.abs(pl.windYd))} yd` : ''}</div>`;
  }
  sc.dirty = true;
}

function side() {
  const g = sc.mode === 'green';
  $('#side').innerHTML = `<button data-a="heat" class="${sc.heat !== 'off' ? 'on' : ''}">${{ off: 'Slopes', slope: 'Slopes', rise: 'Up/down' }[sc.heat]}</button>
    ${g ? `<button data-a="pin" class="${tapMode === 'pin' ? 'on' : ''}">${pinNow() ? 'Move pin' : 'Set pin'}</button><button data-a="ball" class="${tapMode === 'ball' ? 'on' : ''}">Ball</button>` : '<button data-a="fly">Fly over</button>'}
    <button data-a="center">Recenter</button>`;
  document.querySelectorAll('#views button').forEach(b => b.classList.toggle('on', b.dataset.v === sc.mode));
  const bar = (st, a, b, t) => `<div style="background:linear-gradient(90deg,${st.map(([, c], i) => `rgb(${c}) ${i * 100 / (st.length - 1)}%`)})"></div><span><b>${a}</b><b>${b}</b></span>${t}`;
  const key = (t, rows, note) => `<b class="kt">${t}</b>${rows.map(([col, x]) => `<span class="k"><i style="${col ? `background:rgb(${col})` : 'border:1.5px solid #8a9a92'}"></i>${x}</span>`).join('')}<em>${note}</em>`;
  $('#legend').innerHTML = target && !g ? '' : g ? (sc.heat === 'rise' ? bar(RISE, 'Low side', 'High side', '') : bar(GREEN, 'Flat', '8%+ steep', 'Arrows run downhill. Lines are 3″ of height.'))
    : sc.heat === 'rise' ? key('Higher or lower than you', [[ABOVE, 'Higher'], [null, 'About level'], [BELOW, 'Lower']], 'Stronger color = bigger change')
      : sc.heat === 'slope' ? bar(SLOPE, 'Flat', 'Steep', 'Arrows point downhill') : '';
  tip();
}
function tip() {
  if (!target || sc.mode === 'green') { $('#tip').innerHTML = ''; return; }
  const m = me(), p = L.playsLike(m, target, sc.h(m.x, m.y), sc.h(target.x, target.y), wind), c = L.suggestClub(stats(), p.plays, !peek().shots.length);
  $('#tip').innerHTML = `<b>${r0(p.raw)} yd</b> to here, plays ${r0(p.plays)}${c ? ` · ${esc(c.name)}` : ''}<br><button data-a="untarget">Clear</button>${m.kind === 'gps' ? '' : '<button data-a="standhere">Measure from here</button>'}`;
}
const stats = () => L.clubStats([...S.rounds, ...(S.cur ? [S.cur] : [])], S.bag);

function panel() {
  const el = $('#panel'), m = me();
  const src = m.kind === 'gps' ? `GPS within <b>${r0(gps.acc * L.YD)} yd</b>` : m.kind === 'set' ? 'Measuring from the spot you picked' : gpsErr || (gps ? 'Away from this hole. Measuring from the tee.' : 'Measuring from the tee');
  if (!S.cur) {
    el.innerHTML = `<div class="gps"><span>Previewing ${course().name}. ${m.kind === 'set' ? 'Measuring from the spot you picked.' : 'Measuring from the tee.'}</span></div><div class="row"><button class="alt" data-a="home">Change course</button><button class="big" data-a="start">Start round</button></div>`; return;
  }
  const h = peek(), lens = L.shotLengths(h), par = hole().par, sco = L.holeScore(h), sug = L.suggestClub(stats(), info().pl.plays, !h.shots.length);
  const chips = h.shots.map((s, i) => `<button class="chip" data-shot="${i}">${i + 1}. ${esc(s.club)} <b>${lens[i] == null ? '' : r0(lens[i]) + ' yd'}</b></button>`).join('') + (h.penalties ? `<span class="chip" style="line-height:36px">+${h.penalties} penalty</span>` : '');
  const t = L.roundTotals(S.cur, course());
  const head = `<div class="gps"><span>${src}</span><span><b>${t.played ? `${sign(t.toPar)} thru ${t.played}` : ''}</b></span></div>`;
  if (h.done) {
    el.innerHTML = head + `<div class="row"><div class="grow"><b style="font-size:22px">${sco}</b> on this hole <span class="mut">(${sign(sco - par)}, ${h.putts} putt${h.putts === 1 ? '' : 's'})</span></div></div><div class="shots">${chips}</div>
      <div class="row" style="margin-top:10px"><button class="alt" data-a="reopen">Edit</button><button class="big" data-a="nexthole">${hi === course().holes.length - 1 ? 'Finish round' : 'Next hole'}</button></div>`;
  } else if (h.end) {
    el.innerHTML = head + `<div class="row"><span class="grow"><b>Putts</b><br><span class="mut">Score ${sco}</span></span><div class="step"><button data-a="putt-" aria-label="One less putt">−</button><b>${h.putts}</b><button data-a="putt+" aria-label="One more putt">+</button></div></div><div class="shots">${chips}</div>
      <div class="row" style="margin-top:10px"><button class="alt" data-a="offgreen">Undo</button><button class="big" data-a="done">Save hole</button></div>`;
  } else {
    el.innerHTML = head + `<div class="row"><button class="big" data-a="shot">Hit shot ${h.shots.length + 1}${sug ? `<span style="font-weight:500;font-size:14px;display:block">Try ${esc(sug.name)} (${r0(L.clubYards(sug))})</span>` : ''}</button>
      <button class="alt" data-a="green" ${h.shots.length ? '' : 'disabled'}>On green</button><button class="alt" data-a="extra" style="flex:.6">More</button></div><div class="shots">${chips}</div>`;
  }
}
function render() {
  const home = tab === 'play' && !S.cur && !browse;      // no round yet: pick a course first
  $('#play').hidden = tab !== 'play' || home; $('#page').hidden = !$('#play').hidden;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
  if (home) { $('#page').innerHTML = pages.home(); $('#page').scrollTop = 0; thumbs(); }
  else if (tab === 'play') { panel(); side(); refresh(); requestAnimationFrame(() => sc.resize()); }
  else { $('#page').innerHTML = pages[tab](); $('#page').scrollTop = 0; }
}

// ---------- pin and putt ----------
function setPin(p) {
  const k = hk(), d = today(), z = L.pinZone(p, hole().green, tee());
  const v = { x: +p.x.toFixed(2), y: +p.y.toFixed(2), d, ...z };
  S.pins[k] = [...(S.pins[k] || []).filter(q => q.d !== d), v].slice(-60);     // one pin per hole per day
  if (S.cur) rec().pin = v;
  save(); sc.setPin(v); ball = putt = null; tapMode = 'ball'; toast(`Pin saved: ${z.depth} ${z.side}`); side(); refresh();
}
function readPutt() { const p = pinNow(); putt = p && ball ? L.readPutt((x, y) => sc.h(x, y), ball, p, S.set.stimp) : null; if (putt && !putt.ok) toast('Too steep to stop near the hole at this green speed. This read is rough.'); refresh(); }
function onTap(p) {
  if (tapMode === 'fixtee') { S.fix[hk()] = { ...S.fix[hk()], tee: [p.x, p.y] }; return fixed('Tee moved'); }
  if (tapMode === 'fixgreen') { const o = L.centroid(hole().o.green); S.fix[hk()] = { ...S.fix[hk()], green: [p.x - o.x, p.y - o.y] }; return fixed('Green moved'); }
  if (tapMode === 'moveshot') { const h = rec(), t = sunk; Object.assign(t === 'end' ? h.end : h.shots[t], { x: p.x, y: p.y, gps: 0 }); tapMode = null; save(); toast('Shot moved'); return render(); }
  if (sc.mode === 'green') {
    if (!L.inside(p, hole().green) && !(tapMode === 'ball' && L.dist(p, gc()) < 28)) return toast('Tap on the green');
    if (tapMode === 'pin' || !pinNow()) return setPin(p);
    ball = p; return readPutt();
  }
  target = p; side(); refresh();
}
function fixed(t) { tapMode = null; save(); applyFixes(); reframe(); render(); toast(t); }

// ---------- shots ----------
const here = () => { const m = me(); return { x: +m.x.toFixed(2), y: +m.y.toFixed(2), gps: m.kind === 'gps' && gps.acc <= 15 ? 1 : 0, t: Date.now() }; };
function clubSheet(title, want, cb) {
  const st = stats(), g = L.suggestClub(st, want, !peek().shots.length);
  sheet(`<h3>${title}</h3><div class="clubs">${st.map(c => `<button data-id="${esc(c.id)}" class="${g && g.id === c.id ? 'sug' : ''}">${esc(c.id)}<span>${L.clubYards(c) ? r0(L.clubYards(c)) : '–'}</span></button>`).join('')}</div>`, e => { const b = e.closest('[data-id]'); if (b) { closeSheet(); cb(b.dataset.id); } });
}
const acts = {
  heat() { const o = ['off', 'slope', 'rise']; sc.setHeat(o[(o.indexOf(sc.heat) + 1) % 3], me()); side(); },
  pin() { tapMode = 'pin'; ball = putt = null; side(); toast('Tap where the hole is cut'); refresh(); },
  ball() { if (!pinNow()) return acts.pin(); tapMode = 'ball'; side(); toast('Tap where your ball is'); },
  fly() { target = null; $('#nums').style.visibility = 'hidden'; sc.fly(); side(); },
  center() { target = null; $('#nums').style.visibility = ''; sc.view(sc.mode, me()); side(); refresh(); },
  untarget() { target = null; side(); refresh(); },
  standhere() { manual = { x: target.x, y: target.y }; target = null; reframe(); render(); },
  start() {
    browse = false; S.cur = { id: Date.now(), d: today(), course: S.set.course, holes: Array(course().holes.length).fill(null), at: 0 };
    save(); startGps(); showPlay(0); awake();
  },
  look() { browse = true; showPlay(0); },
  home() { browse = false; manual = target = null; hi = 0; render(); },
  shot() {
    const at = here();
    clubSheet(`Club for shot ${peek().shots.length + 1}`, info().pl.plays, id => {
      rec().shots.push({ club: id, ...at }); target = null; save(); render(); sc.dirty = true;
      toast(at.gps ? 'Saved. Walk to your ball, then tap Hit shot again.' : 'Saved for practice. Shots without GPS stay out of your averages.');
    });
  },
  green() { rec().end = here(); rec().putts = rec().putts || 2; save(); sc.mode === 'green' || setView('green'); render(); },
  offgreen() { rec().end = null; rec().putts = 0; save(); render(); },
  'putt+'() { rec().putts++; save(); panel(); }, 'putt-'() { rec().putts = Math.max(0, rec().putts - 1); save(); panel(); },
  done() { if (hole().par > 3 && !rec().fairway) return fairway(finish); finish(); },
  reopen() { editHole(hi); },
  nexthole() { if (hi === course().holes.length - 1) endRound(); else { setView('map'); goHole(hi + 1); } },
  extra() {
    const h = peek();
    sheet(`<h3>Hole ${hole().n}</h3><button class="btn" data-x="pen">Add penalty stroke</button>${h.penalties ? '<button class="btn" data-x="unpen">Remove penalty stroke</button>' : ''}
      <button class="btn" data-x="score">Just enter a score</button><button class="btn" data-x="tee">Fix tee position</button><button class="btn" data-x="gr">Fix green position</button>${S.fix[hk()] ? '<button class="btn" data-x="reset">Undo position fixes</button>' : ''}<button class="btn" data-x="end">End round</button>`, e => {
      const x = e.dataset.x; if (!x) return; closeSheet();
      if (x === 'pen') rec().penalties++; if (x === 'unpen') rec().penalties--; if (x === 'score') return editHole(hi); if (x === 'end') return endRound();
      if (x === 'tee' || x === 'gr') { setView('map'); tapMode = x === 'tee' ? 'fixtee' : 'fixgreen'; return toast(x === 'tee' ? 'Tap the real tee' : 'Tap the middle of the green'); }
      if (x === 'reset') { delete S.fix[hk()]; return fixed('Back to the original positions'); }
      save(); render();
    });
  },
};
function finish() { rec().done = true; save(); render(); }
function fairway(cb) {
  sheet(`<h3>Tee shot</h3><div class="clubs" style="grid-template-columns:repeat(3,1fr)"><button data-f="left">Missed left</button><button data-f="hit">Fairway</button><button data-f="right">Missed right</button></div>`, e => { if (e.dataset.f) { rec().fairway = e.dataset.f; closeSheet(); cb(); } });
}
function editHole(i) {
  hi = i; const h = { ...peek() }, sc0 = () => (h.override != null ? h.override : L.holeScore(h)); let v = h.done ? sc0() : hole().par, p = h.putts || 0, tr = h.shots.length > 0;
  const f = () => { sheet(`<h3>Hole ${hole().n}, par ${hole().par}</h3><div class="row"><span class="grow">Score</span><div class="step"><button data-e="s-">−</button><b>${v}</b><button data-e="s+">+</button></div></div>
    <div class="row" style="margin-top:10px"><span class="grow">Putts</span><div class="step"><button data-e="p-">−</button><b>${p}</b><button data-e="p+">+</button></div></div>
    <button class="btn go" data-e="ok">Save</button>${tr ? '<button class="btn" data-e="open">Go back to tracking shots</button>' : ''}`, e => {
      const k = e.dataset.e; if (!k) return;
      if (k === 's-') v = Math.max(1, v - 1); if (k === 's+') v++; if (k === 'p-') p = Math.max(0, p - 1); if (k === 'p+') p++;
      if (k === 'open') { const r = rec(); r.done = false; delete r.override; save(); closeSheet(); return render(); }
      if (k === 'ok') { const r = rec(), d = p - (r.putts || 0); r.putts = p; delete r.override; if (L.holeScore(r) !== v) r.override = v; r.done = true; save(); closeSheet(); return render(); }
      f();
    }); }; f();
}
function editShot(i) {
  const s = rec().shots[i];
  sheet(`<h3>Shot ${i + 1}: ${esc(s.club)}</h3><button class="btn" data-x="club">Change club</button><button class="btn" data-x="move">Move start point on the map</button><button class="btn bad" data-x="del">Delete shot</button>`, e => {
    const x = e.dataset.x; if (!x) return; closeSheet();
    if (x === 'club') return clubSheet('Change club', 0, id => { s.club = id; save(); render(); });
    if (x === 'move') { setView('map'); tapMode = 'moveshot'; sunk = i; return toast('Tap where you hit it from'); }
    rec().shots.splice(i, 1); save(); render(); sc.dirty = true;
  });
}
function endRound() {
  const t = L.roundTotals(S.cur, course());
  sheet(`<h3>${t.played ? `Finish with ${t.score} (${sign(t.toPar)}) after ${t.played} hole${t.played > 1 ? 's' : ''}?` : 'End this round?'}</h3>${t.played ? '<button class="btn go" data-x="save">Save round</button>' : ''}<button class="btn" data-x="no">Keep playing</button><button class="btn bad" data-x="del">Delete round</button>`, e => {
    const x = e.dataset.x; if (!x) return;
    if (x === 'no') return closeSheet();
    if (x === 'del') { if (!e.dataset.sure) { e.dataset.sure = 1; e.textContent = 'Tap again to delete for good'; return; } }
    if (x === 'save') S.rounds.unshift(S.cur);
    S.cur = null; browse = false; stopGps(); lock?.release?.().catch(() => { }); lock = null; save(); closeSheet(); tab = x === 'save' ? 'stats' : 'play'; hi = 0; manual = target = null; render();
  });
}
function setView(v) { tapMode = v === 'green' ? (pinNow() ? 'ball' : 'pin') : null; if (v === 'green') target = null; $('#nums').style.visibility = ''; sc.view(v, me()); side(); refresh(); }

// ---------- other pages ----------
const cls = d => (d < 0 ? 'u' : d > 0 ? 'o' : '');
function cardTable(r, c, live) {
  const row = (h, i) => { const x = r.holes[i], ok = x && x.done, s = ok ? L.holeScore(x) : ''; return `<tr ${live ? `data-h="${i}"` : ''}><td>${h.n}</td><td>${h.yds}</td><td>${h.par}</td><td class="${ok ? cls(s - h.par) : ''}">${s}</td><td>${ok ? x.putts : ''}</td><td>${ok && x.pin ? `${x.pin.depth} ${x.pin.side}` : ''}</td></tr>`; };
  const sum = (n, a, b) => { const hs = c.holes.slice(a, b), pl = r.holes.slice(a, b); const d = pl.filter(x => x && x.done); return `<tr class="sum"><td>${n}</td><td>${hs.reduce((q, h) => q + h.yds, 0)}</td><td>${hs.reduce((q, h) => q + h.par, 0)}</td><td>${d.length ? d.reduce((q, x) => q + L.holeScore(x), 0) : ''}</td><td>${d.length ? d.reduce((q, x) => q + (x.putts || 0), 0) : ''}</td><td></td></tr>`; };
  const n = c.holes.length, R = c.holes.map(row);
  return `<table><tr><th>Hole</th><th>Yards</th><th>Par</th><th>Score</th><th>Putts</th><th>Pin</th></tr>${R.slice(0, 9).join('')}${n > 9 ? sum('Out', 0, 9) + R.slice(9).join('') + sum('In', 9, 18) : ''}${sum('Total', 0, n)}</table>`;
}
const inOrder = () => Object.values(D.courses).sort((a, b) => a.holes.length - b.holes.length);   // Blue 9 first
const pages = {
  home() {
    return `<div class="brand"><img src="icon-180.png" alt="" width="60" height="60"><div><h1>Bogey Golf</h1><p class="mut">Arrowhead Golf Course</p></div></div><h2 style="margin-top:18px">Which course are you playing?</h2><div class="pick" role="radiogroup" aria-label="Course">${inOrder().map(c => {
      const on = c.id === S.set.course, last = S.rounds.find(r => r.course === c.id), t = last && L.roundTotals(last, c), sum = k => c.holes.reduce((a, h) => a + h[k], 0);
      return `<button role="radio" aria-checked="${on}" class="${on ? 'on' : ''}" data-course="${c.id}"><canvas data-thumb="${c.id}" aria-hidden="true"></canvas><span><b>${c.name}</b><i>${c.holes.length} holes</i><i>Par ${sum('par')}, ${sum('yds').toLocaleString()} yards</i>${t ? `<i>Last time: ${t.score} (${sign(t.toPar)})${t.played < c.holes.length ? ` thru ${t.played}` : ''}</i>` : ''}</span></button>`;
    }).join('')}</div><button class="btn go start" data-p="start">Start round</button><button class="btn" data-p="look">Look at the holes first</button>
      <p class="mut" style="text-align:center;margin-top:12px">GPS and tracking turn on when you start.</p>`;
  },
  card() {
    const c = course(); if (!S.cur) return `<h1>${c.name}</h1><p class="mut">Start a round on the Play tab to keep score.</p>${cardTable({ holes: [] }, c)}`;
    const t = L.roundTotals(S.cur, c);
    return `<h1>${c.name}</h1><p class="mut">${t.played ? `${t.score} strokes, ${sign(t.toPar)} through ${t.played}` : 'No holes finished yet'}. Tap a hole to enter or fix a score.</p>${cardTable(S.cur, c, true)}<button class="btn go" data-p="end">Finish round</button>`;
  },
  stats() {
    const all = S.rounds; if (!all.length) return '<h1>Stats</h1><p class="mut">Finish a round and your scoring, putting, pin and club numbers show up here.</p>';
    let g = 0, go = 0, f = 0, fo = 0, pu = 0, ho = 0; const zones = {}, holes = {};
    for (const r of all) { const c = D.courses[r.course], t = L.roundTotals(r, c); g += t.gir; go += t.girOf; f += t.fw; fo += t.fwOf;
      r.holes.forEach((h, i) => { if (!h || !h.done) return; pu += h.putts || 0; ho++; const s = L.holeScore(h) - c.holes[i].par;
        const k = `${c.name} ${i + 1}`; (holes[k] = holes[k] || []).push(s); if (h.pin) { const z = `${h.pin.depth} ${h.pin.side}`; (zones[z] = zones[z] || []).push([s, h.putts || 0]); } }); }
    const av = a => a.reduce((p, q) => p + q, 0) / a.length, pc = (a, b) => (b ? r0(a / b * 100) + '%' : '–'), sg = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1);
    return `<h1>Stats</h1><div class="kp"><div><b>${ho ? (pu / ho).toFixed(1) : '–'}</b><span>putts a hole</span></div><div><b>${pc(g, go)}</b><span>greens in reg.</span></div><div><b>${pc(f, fo)}</b><span>fairways hit</span></div></div>
      <h2>Rounds</h2><table><tr><th>Date</th><th>Course</th><th>Holes</th><th>Score</th><th></th></tr>${all.map((r, i) => { const c = D.courses[r.course], t = L.roundTotals(r, c); return `<tr data-r="${i}"><td>${r.d}</td><td>${c.name}</td><td>${t.played}</td><td><b>${t.score}</b></td><td>${sign(t.toPar)}</td></tr>`; }).join('')}</table>
      ${Object.keys(zones).length ? `<h2>By pin position</h2><table><tr><th>Pin</th><th>Holes</th><th>Avg to par</th><th>Avg putts</th></tr>${Object.entries(zones).sort((a, b) => av(a[1].map(v => v[0])) - av(b[1].map(v => v[0]))).map(([z, a]) => `<tr><td>${z}</td><td>${a.length}</td><td>${sg(av(a.map(v => v[0])))}</td><td>${av(a.map(v => v[1])).toFixed(1)}</td></tr>`).join('')}</table>` : ''}
      <h2>By hole</h2><table><tr><th>Hole</th><th>Played</th><th>Avg to par</th></tr>${Object.entries(holes).sort((a, b) => av(b[1]) - av(a[1])).map(([z, a]) => `<tr><td>${z}</td><td>${a.length}</td><td>${sg(av(a))}</td></tr>`).join('')}</table>`;
  },
  bag() {
    return `<h1>Bag</h1><p class="mut">Type your usual distance for each club. After 3 GPS-tracked shots, your real average takes over for club suggestions.</p>
      <table><tr><th>Club</th><th>Usual</th><th>Tracked avg</th><th>Longest</th><th>Shots</th></tr>${stats().map((c, i) => `<tr><td>${esc(c.name)}</td><td><input inputmode="numeric" data-club="${i}" value="${c.yd || ''}" aria-label="${esc(c.name)} yards"></td><td><b>${c.avg ? r0(c.avg) : '–'}</b></td><td>${c.max ? r0(c.max) : '–'}</td><td>${c.n}</td></tr>`).join('')}</table>
      <button class="btn" data-p="addclub">Add a club</button><button class="btn" data-p="rmclub">Remove a club</button>`;
  },
  more() {
    return `<h1>More</h1><h2>Course look</h2><p class="mut">Clean is painted from the photo and the laser survey. Its fairway edges are estimated from the open, mown ground.</p><div class="seg">${[['clean', 'Clean'], ['photo', 'Satellite photo']].map(([k, n]) => `<button data-look="${k}" class="${S.set.look === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <h2>Green speed</h2><p class="mut">Used for putt reads. Most public greens run 8 to 10.</p><div class="seg">${[7, 8, 9, 10, 11].map(v => `<button data-stimp="${v}" class="${S.set.stimp === v ? 'on' : ''}">${v}</button>`).join('')}</div>
      <h2>Wind</h2><p class="mut">${wind ? `${r0(wind.mph)} mph from the ${['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][r0(wind.from / 45) % 8]}. Included in “Plays”.` : 'No wind reading right now, so “Plays” only counts uphill and downhill.'}</p>
      <h2>Backup</h2><p class="mut">Rounds, pins and clubs live only on this phone. Save a copy now and then.</p><button class="btn" data-p="export">Save a backup file</button><button class="btn" data-p="import">Restore from a backup</button>
      <h2>About the numbers</h2><p class="mut">Phone GPS is usually good to about 3 to 5 yards. Green slopes come from a 2024 laser survey, so changes since then will not show. Tap your ball and the pin by eye for putt reads, because GPS is too coarse on a green. “Plays” and putt reads are estimates.</p><p class="mut">USGA rules allow distance-measuring apps in most play, but slope, wind and putt-line help can be restricted in competitions. Check first.</p><p class="mut">${esc(D.sources)}</p>`;
  },
};
async function pageClick(e) {
  const t = e.target, b = t.closest('button,tr'); if (!b) return; const d = b.dataset;
  if (d.course) { S.set.course = d.course; hi = 0; save(); return render(); }
  if (d.p === 'start' || d.p === 'look') return acts[d.p]();
  if (d.h) return editHole(+d.h);
  if (d.look) { if (d.look === S.set.look) return; try { const im = await tiles(d.look); sc.setLook(d.look, im); S.set.look = d.look; save(); render(); } catch { toast('Could not load that picture'); } return; }
  if (d.stimp) { S.set.stimp = +d.stimp; save(); return render(); }
  if (d.r) { const r = S.rounds[+d.r], c = D.courses[r.course]; return sheet(`<h3>${c.name}, ${r.d}</h3>${cardTable(r, c)}<button class="btn bad" data-x="del">Delete round</button>`, x => { if (x.dataset.x !== 'del') return; if (!x.dataset.sure) { x.dataset.sure = 1; x.textContent = 'Tap again to delete for good'; return; } S.rounds.splice(+d.r, 1); save(); closeSheet(); render(); }); }
  if (d.p === 'end') return endRound();
  if (d.p === 'addclub') return sheet('<h3>Add a club</h3><div class="row"><span class="grow">Short name (like 2H)</span><input id="cId" maxlength="4"></div><div class="row" style="margin-top:8px"><span class="grow">Usual yards</span><input id="cYd" inputmode="numeric"></div><button class="btn go" data-x="ok">Add</button>', x => { if (x.dataset.x !== 'ok') return; const id = $('#cId').value.trim().toUpperCase(), yd = +$('#cYd').value; if (!id || !(yd > 0) || S.bag.some(c => c.id === id)) return toast('Give it a new short name and a distance'); S.bag.push({ id, name: id, yd }); S.bag.sort((p, q) => q.yd - p.yd); save(); closeSheet(); render(); });
  if (d.p === 'rmclub') return sheet(`<h3>Remove which club?</h3><div class="clubs">${S.bag.map(c => `<button data-id="${esc(c.id)}">${esc(c.id)}</button>`).join('')}</div>`, x => { if (x.dataset.id) { S.bag = S.bag.filter(c => c.id !== x.dataset.id); save(); closeSheet(); render(); } });
  if (d.p === 'export') { const f = new File([JSON.stringify(S)], `bogey-golf-${today()}.json`, { type: 'application/json' }); if (navigator.canShare?.({ files: [f] })) return navigator.share({ files: [f] }).catch(() => { }); const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); return; }
  if (d.p === 'import') { const i = document.createElement('input'); i.type = 'file'; i.accept = '.json,application/json'; i.onchange = async () => { try { const o = JSON.parse(await i.files[0].text()); if (!Array.isArray(o.rounds) || !Array.isArray(o.bag)) throw 0; sheet(`<h3>Replace everything on this phone with this backup? It has ${o.rounds.length} round${o.rounds.length === 1 ? '' : 's'}.</h3><button class="btn go" data-x="y">Replace</button><button class="btn" data-x="n">Cancel</button>`, x => { if (!x.dataset.x) return; closeSheet(); if (x.dataset.x === 'y') { S = { ...S, ...o }; save(); applyFixes(); hi = S.cur?.at || 0; browse = false; if (S.cur) { startGps(); showPlay(); } else { stopGps(); render(); } toast('Backup restored'); } }); } catch { toast('That is not a backup from this app'); } }; i.click(); }
}

// small aerial of each course with its greens marked
function thumbs() {
  const [R, C] = D.tiles, W = D.width / C, H = D.height / R;
  document.querySelectorAll('[data-thumb]').forEach(cv => {
    const k = Math.min(devicePixelRatio || 1, 3), w = cv.width = cv.clientWidth * k, h = cv.height = cv.clientHeight * k, c = cv.getContext('2d'), hs = D.courses[cv.dataset.thumb].holes;
    const xs = hs.flatMap(q => q.route.map(p => p[0])), ys = hs.flatMap(q => q.route.map(p => p[1])), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const s = Math.min(w / (x1 - x0 + 70), h / (y1 - y0 + 70)), ox = w / 2 - (x0 + x1) / 2 * s, oy = h / 2 - (y0 + y1) / 2 * s;
    pics.forEach((im, i) => c.drawImage(im, ox + (i % C) * W * s, oy + (i / C | 0) * H * s, W * s + 1, H * s + 1));
    c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = 1.3 * k; c.lineJoin = 'round';
    for (const q of hs) { c.beginPath(); q.route.forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](ox + x * s, oy + y * s)); c.stroke(); const g = L.centroid(q.green); c.fillStyle = '#e0341f'; c.beginPath(); c.arc(ox + g.x * s, oy + g.y * s, 2.6 * k, 0, 7); c.fill(); }
  });
}

// ---------- plumbing ----------
let sheetCb; function sheet(html, cb) { const s = $('#sheet'); s.innerHTML = html; sheetCb = cb; if (!s.open) s.showModal(); } const closeSheet = () => $('#sheet').close();
let tt; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2600); }
let lock; async function awake() { try { if (S.cur && document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen'); } catch { } }
async function weather() {
  try {   // asks for the weather at the course, never at your location
    const j = await (await fetch('https://api.open-meteo.com/v1/forecast?latitude=40.306&longitude=-75.758&current=wind_speed_10m,wind_direction_10m&wind_speed_unit=mph')).json();
    wind = { mph: j.current.wind_speed_10m, from: j.current.wind_direction_10m }; refresh();
  } catch { wind = null; }
}
function bind() {
  document.addEventListener('visibilitychange', awake);
  $('#prev').onclick = () => goHole(hi - 1); $('#next').onclick = () => goHole(hi + 1);
  $('#holeBtn').onclick = () => sheet(`<h3>${course().name}</h3><div class="hg">${course().holes.map((h, i) => { const x = S.cur && S.cur.holes[i]; return `<button data-i="${i}" class="${i === hi ? 'on' : ''}">${h.n}<span>${x && x.done ? L.holeScore(x) + ' shots' : 'par ' + h.par}</span></button>`; }).join('')}</div>`, e => { const b = e.closest('[data-i]'); if (b) { closeSheet(); goHole(+b.dataset.i); } });
  $('#views').onclick = e => { if (e.target.dataset.v) setView(e.target.dataset.v); };
  const act = e => { const b = e.target.closest('button'); if (!b) return; const { a, shot } = b.dataset; if (shot) return editShot(+shot); acts[a]?.(); };
  for (const q of ['#side', '#panel', '#tip']) $(q).onclick = act;
  $('#tabs').onclick = e => { if (e.target.dataset.t) { tab = e.target.dataset.t; render(); } };
  $('#page').onclick = pageClick;
  $('#page').addEventListener('change', e => { const i = e.target.dataset.club; if (i != null) { S.bag[i].yd = Math.max(0, +e.target.value || 0); save(); } });
  $('#sheet').onclick = e => { if (e.target === $('#sheet')) return closeSheet(); sheetCb?.(e.target.closest('button') || e.target); };
  sc.on('tap', onTap); sc.on('draw', draw); sc.on('flown', () => setTimeout(() => { $('#nums').style.visibility = ''; sc.view('3d', me()); side(); refresh(); }, 900));
}

const pic = u => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error(u)); i.src = 'data/' + u; });
const tiles = look => { const [R, C] = D.tiles, p = []; for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) p.push(pic(`${look === 'photo' ? 't' : 'c'}${r}${c}.webp`)); return Promise.all(p); };

async function main() {
  const get = async (u, k) => { const r = await fetch('data/' + u); if (!r.ok) throw new Error(u); return r[k](); };
  D = await get('course.json', 'json');
  const [g, gr, tr, im] = await Promise.all([get('ground.bin', 'arrayBuffer'), get('greens.bin', 'arrayBuffer'), get('trees.bin', 'arrayBuffer'), tiles(S.set.look)]);
  D.ground = new Uint16Array(g); D.greens = new Uint16Array(gr);
  const v = new DataView(tr); D.trees = Array.from({ length: tr.byteLength / 10 }, (_, i) => { const o = i * 10; return { x: v.getUint16(o, true) / 30, y: v.getUint16(o + 2, true) / 30, h: v.getUint8(o + 4) / 6, r: v.getUint8(o + 5), g: v.getUint8(o + 6), b: v.getUint8(o + 7), e: v.getUint8(o + 8), w: v.getUint8(o + 9) / 30 }; });
  F = L.makeFrame(D); applyFixes();
  hi = S.cur ? S.cur.at || 0 : 0;
  sc = new Scene($('#gl'), $('#hud'), D); sc.look = S.set.look; await sc.build(im);
  pics = im; bind();
  if (S.cur) { startGps(); showPlay(); } else render();   // a round in progress reopens where you left it
  $('#load').remove(); weather(); setInterval(weather, 15 * 60e3); awake(); navigator.storage?.persist?.();
  if (['localhost', '127.0.0.1'].includes(location.hostname)) window.__golf = { sc, onFix, get S() { return S; }, D, F, L, get hi() { return hi; }, goHole, setView, onTap, info, acts };
  else if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
}
main().catch(e => { console.error(e); $('#loadMsg').textContent = 'The course did not load. Check your signal and reopen the app.'; });
