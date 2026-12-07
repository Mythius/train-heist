// =============================================================================
// level1-world.js — LEVEL 1, THE SNOW PASS: the world around the route.
// Needs 3d.js, train.js, level1-route.js loaded first.
//
//   - Mountains: a height map shaped around the track. Every kind of section
//     (ledge, ridge, tunnel, bridge...) pushes the ground into the right shape
//     near the rail; far away it's plain mountains.
//   - Terrain streams in 256 m pieces around the camera: close pieces are
//     detailed (8 m grid, trees), far ones coarse (32 m grid).
//   - Near the rail: rock walls, rock roofs (upside-down galleries), tunnels with
//     portals, bridges and viaducts, the river.
//   - Sky: dusk, a snowstorm, the giant ship blocking the sun, light rays.
//
// Defines what the game loop (heist-test.js) needs from a world:
//   canvas, fit, scene, params, track, train, side, worldSolid, worldStorm,
//   grappleSolid, wind, drawSnow(camera, dt), worldSpawn(), worldUpdate(dt, camera),
//   worldOverlay(ctx, W, H, camera)
// =============================================================================

const canvas = document.getElementById("view");
const fit = () => { canvas.width = innerWidth; canvas.height = innerHeight; };
fit();
addEventListener("resize", () => { if (!document.fullscreenElement) fit(); });

const params = new URLSearchParams(location.search);
const scene = new Scene(canvas);
const FOG_COLOR = "#9d93a0";
scene.background = FOG_COLOR;
scene.ambient = 0.5;
scene.fog = { color: FOG_COLOR, density: 1 / 1150 };
const Y = new Point(0, 1, 0);
const side = "left"; // (used by the test helpers in the game loop)

const route = buildRoute();
const SECS = route.sections;
const BIG = 1e6;

// ---- small helpers ----------------------------------------------------------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
function hash2(i, j, seed = 0) {
  let h = (i * 374761393 + j * 668265263 + seed * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, z, seed = 0) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash2(i, j, seed), b = hash2(i + 1, j, seed), c = hash2(i, j + 1, seed), d = hash2(i + 1, j + 1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}
function fbm(x, z, oct, seed = 0) {
  let s = 0, amp = 0.5, f = 1;
  for (let o = 0; o < oct; o++) { s += amp * vnoise(x * f, z * f, seed + o); f *= 2.03; amp *= 0.5; }
  return s;
}
function ridged(x, z, oct, seed = 0) {
  let s = 0, amp = 0.55, f = 1, w = 1;
  for (let o = 0; o < oct; o++) {
    let n = 1 - Math.abs(vnoise(x * f, z * f, seed + 10 + o) * 2 - 1);
    n *= n * w; w = clamp(n * 1.6, 0, 1);
    s += amp * n; f *= 2.1; amp *= 0.48;
  }
  return s;
}

// =============================================================================
// Track + rivers as "influences" on the ground. Samples every 10 m in a grid.
// =============================================================================
// Every 128 m cell keeps the list of samples that could be within R of anywhere in it,
// so a lookup is one map read and a short loop.
const CELL = 128;
function makeSampleSet(R) {
  return { R, x: [], z: [], y: [], s: [], lx: [], lz: [], si: [], grp: [], w: [], near: new Map() };
}
function addSample(set, x, z, y, s, lx, lz, si, grp, w = 0) {
  const k = set.x.length;
  set.x.push(x); set.z.push(z); set.y.push(y); set.s.push(s); set.lx.push(lx); set.lz.push(lz); set.si.push(si); set.grp.push(grp); set.w.push(w);
  const reach = set.R + CELL * 0.71;
  const i0 = Math.floor((x - reach) / CELL), i1 = Math.floor((x + reach) / CELL);
  const j0 = Math.floor((z - reach) / CELL), j1 = Math.floor((z + reach) / CELL);
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const cx = (i + 0.5) * CELL - x, cz = (j + 0.5) * CELL - z;
    if (cx * cx + cz * cz > reach * reach) continue;
    const key = i * 65536 + j;
    let cell = set.near.get(key);
    if (!cell) set.near.set(key, (cell = []));
    cell.push(k);
  }
}

const TRK = makeSampleSet(520);
for (let i = 0; i < route.dense.length; i += 2) {
  const p = route.dense[i];
  addSample(TRK, p.x, p.z, p.y, p.s, -Math.sin(p.heading), -Math.cos(p.heading), p.si, 0);
}
const TRK_N = TRK.x.length;

/**
 * Nearest point of each separate pass of a sample set within R of (x, z).
 * Writes into out[] objects { d, u, y, s, si, grp, w } (u: signed sideways, + = left). Returns count.
 */
function passesNear(set, x, z, R, out, n0) {
  const _cand = set.near.get(Math.floor(x / CELL) * 65536 + Math.floor(z / CELL));
  if (!_cand) return n0;
  let n = n0, runStart = 0;
  const R2 = R * R;
  for (let c = 1; c <= _cand.length; c++) {
    if (c < _cand.length && _cand[c] - _cand[c - 1] <= 3 && set.grp[_cand[c]] === set.grp[_cand[c - 1]]) continue;
    // run _cand[runStart .. c-1]: nearest sample
    let best = -1, bd = Infinity;
    for (let q = runStart; q < c; q++) {
      const k = _cand[q], dx = x - set.x[k], dz = z - set.z[k], d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = k; }
    }
    runStart = c;
    if (bd > R2 * 1.3) continue;
    // Refine on the segment to the better neighbour.
    let k0 = best, k1 = best + 1;
    if (k1 >= set.x.length || set.grp[k1] !== set.grp[best]) { k0 = best - 1; k1 = best; }
    else if (best > 0 && set.grp[best - 1] === set.grp[best]) {
      const dxm = x - set.x[best - 1], dzm = z - set.z[best - 1], dxp = x - set.x[best + 1], dzp = z - set.z[best + 1];
      if (dxm * dxm + dzm * dzm < dxp * dxp + dzp * dzp) { k0 = best - 1; k1 = best; }
    }
    if (k0 < 0) { k0 = 0; k1 = 1; }
    const sx = set.x[k1] - set.x[k0], sz = set.z[k1] - set.z[k0], L2 = sx * sx + sz * sz || 1;
    const t = clamp(((x - set.x[k0]) * sx + (z - set.z[k0]) * sz) / L2, 0, 1);
    const px = set.x[k0] + sx * t, pz = set.z[k0] + sz * t;
    const dx = x - px, dz = z - pz, d = Math.sqrt(dx * dx + dz * dz);
    if (d > R) continue;
    const lx = lerp(set.lx[k0], set.lx[k1], t), lz = lerp(set.lz[k0], set.lz[k1], t);
    const o = out[n] || (out[n] = {});
    o.d = d; o.u = dx * lx + dz * lz; o.y = lerp(set.y[k0], set.y[k1], t); o.s = lerp(set.s[k0], set.s[k1], t);
    o.si = set.si[k0]; o.grp = set.grp[k0]; o.w = lerp(set.w[k0], set.w[k1], t); o.set = set;
    n++;
  }
  return n;
}

// ---- rivers -----------------------------------------------------------------
const denseAt = (s) => route.dense[clamp(Math.round(s / route.DS), 0, route.dense.length - 1)];
function centripetal(pts, step) {
  // Catmull-Rom (centripetal) through [x, z] points → dense [x, z] every ~step m.
  const out = [];
  const get = (i) => pts[clamp(i, 0, pts.length - 1)];
  for (let i = 0; i < pts.length - 1; i++) {
    const P0 = get(i - 1), P1 = get(i), P2 = get(i + 1), P3 = get(i + 2);
    const len = Math.hypot(P2[0] - P1[0], P2[1] - P1[1]), n = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(P0[0], P1[0], P2[0], P3[0]), f(P0[1], P1[1], P2[1], P3[1])]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
const RIV = makeSampleSet(330);
const riverLines = []; // { pts: [[x, y, z, halfWidth]...] } for drawing
RIVERS.forEach((rv, ri) => {
  const anchors = rv.at.map(([name, f, off]) => {
    const sec = sectionByName(SECS, name), p = denseAt(sec.s0 + sec.len * f);
    return [p.x - Math.sin(p.heading) * off, p.z - Math.cos(p.heading) * off];
  });
  // Lead in / out so the ends run off into the distance instead of stopping.
  const a0 = anchors[0], a1 = anchors[1], b0 = anchors[anchors.length - 1], b1 = anchors[anchors.length - 2];
  const ext = (p, q) => { const dx = p[0] - q[0], dz = p[1] - q[1], l = Math.hypot(dx, dz) || 1; return [p[0] + (dx / l) * 1800, p[1] + (dz / l) * 1800]; };
  const pts = centripetal([ext(a0, a1), ...anchors, ext(b0, b1)], 12);
  // Level: below the lowest nearby track, then always flowing downhill toward the lower end.
  const lv = pts.map(([x, z]) => {
    let m = Infinity;
    const tmp = [];
    const n = passesNear(TRK, x, z, 420, tmp, 0);
    for (let q = 0; q < n; q++) {
      // Under a bridge the ground is carved deep: the river runs at the bottom.
      const p = tmp[q], sec = SECS[p.si];
      let floor = p.y;
      if (sec.kind === "bridge" || sec.kind === "viaduct") {
        const t = clamp((p.s - sec.s0) / sec.len, 0, 1), e = sec.kind === "bridge" ? 0.2 : 0.15;
        floor -= sec.depth * smooth(0, e, t) * smooth(1, 1 - e, t);
      }
      m = Math.min(m, floor + p.d * 0.08);
    }
    return (m === Infinity ? 400 : m) - rv.below;
  });
  // From the low end upstream: a river climbs gently (at most 1.2 %), whatever the track does.
  const down = lv[0] > lv[lv.length - 1];
  if (down) for (let i = lv.length - 2; i >= 0; i--) lv[i] = Math.min(lv[i], lv[i + 1] + 0.012 * 12);
  else for (let i = 1; i < lv.length; i++) lv[i] = Math.min(lv[i], lv[i - 1] + 0.012 * 12);
  const sm = smoothArray(lv, 6);
  const line = [];
  pts.forEach(([x, z], i) => {
    const q = pts[Math.min(pts.length - 1, i + 1)], p = pts[Math.max(0, i - 1)];
    const dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1;
    const hw = rv.width / 2 * (0.85 + 0.3 * vnoise(i * 0.05, ri * 7.3));
    addSample(RIV, x, z, sm[i], i * 12, dz / l, -dx / l, 0, 100 + ri, hw);
    line.push([x, sm[i], z, hw]);
  });
  riverLines.push({ name: rv.name, pts: line });
});

// ---- the scouting peak (flat top) -------------------------------------------
const OVERLOOK = (() => {
  const L = LANDMARKS.overlook, sec = sectionByName(SECS, L.section), p = denseAt(sec.s0 + sec.len * L.frac);
  return { x: p.x - Math.sin(p.heading) * L.offset, z: p.z - Math.cos(p.heading) * L.offset, y: p.y + L.height, r: L.radius };
})();

// =============================================================================
// The ground: base mountains + the shapes the track and rivers ask for.
// =============================================================================
// Regional floor: smoothed track height, so the mountains rise from the right level.
const REG = (() => {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of route.dense) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  const C = 500, M = 6000;
  x0 = Math.floor((x0 - M) / C) * C; z0 = Math.floor((z0 - M) / C) * C;
  const nx = Math.ceil((x1 + M - x0) / C) + 1, nz = Math.ceil((z1 + M - z0) / C) + 1;
  const v = new Float32Array(nx * nz);
  const pts = route.dense.filter((_, i) => i % 10 === 0);
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x = x0 + i * C, z = z0 + j * C;
    let sw = 0.02, sy = 0.02 * 420;
    for (const p of pts) {
      const d2 = (p.x - x) ** 2 + (p.z - z) ** 2, w = Math.exp(-d2 / (1700 * 1700));
      sw += w; sy += w * p.y;
    }
    v[i * nz + j] = sy / sw;
  }
  return { x0, z0, C, nx, nz, v, bounds: { x0, z0, x1: x0 + (nx - 1) * C, z1: z0 + (nz - 1) * C } };
})();
function regional(x, z) {
  const fx = clamp((x - REG.x0) / REG.C, 0, REG.nx - 1.001), fz = clamp((z - REG.z0) / REG.C, 0, REG.nz - 1.001);
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, v = REG.v, nz = REG.nz;
  return lerp(lerp(v[i * nz + j], v[(i + 1) * nz + j], tx), lerp(v[i * nz + j + 1], v[(i + 1) * nz + j + 1], tx), tz);
}
function baseHeight(x, z) {
  const b = regional(x, z);
  const r = ridged(x / 2400 + 3.1, z / 2400 - 7.7, 5);
  const big = fbm(x / 5200 - 11, z / 5200 + 4, 3);
  const small = fbm(x / 260 + 5, z / 260 - 2, 3) - 0.5;
  return b + 120 + 1100 * Math.pow(r, 1.35) * (0.55 + 0.9 * big) + 26 * small;
}

// Per-kind ground shape around the rail. Fills PR = { lo, hi, full, fade }:
// the ground is kept between lo and hi, fully out to `full` metres sideways,
// fading back to plain mountains by `fade`.
const PR = { lo: 0, hi: 0, full: 0, fade: 0 };
function profile(sec, s, u, y) {
  const a = Math.abs(u);
  const wall = sec.side ? (sec.side === "left" ? u > 0 : u < 0) : true;
  const t = clamp((s - sec.s0) / sec.len, 0, 1);
  let lo = -BIG, hi = BIG, full = 150, fade = 380;
  switch (sec.kind) {
    case "valley":
      lo = y - 10 + Math.max(0, a - 30) * 0.12; hi = y - 3 + Math.max(0, a - 18) * 0.55; full = 150; fade = 380; break;
    case "ledge":
      // Wall side: the rock face (drawn by the wall mesh) then a steep mountainside above it.
      if (wall) { if (a < 16) hi = y - 3; else { if (a > 18) lo = y + 14 + (a - 18) * 1.1; hi = y + 28 + Math.max(0, a - 22) * 1.3; } full = 160; fade = 340; }
      else { hi = y - 5 - Math.max(0, a - 6) * 1.25; full = 220; fade = 420; }
      break;
    case "overhang":
      if (wall) { if (a < 32) hi = y - 9; else { if (a > 34) lo = y + 22 + (a - 34) * 1.0; hi = y + 26 + Math.max(0, a - 38) * 1.3; } full = 160; fade = 340; }
      else { hi = y - 9 - Math.max(0, a - 6) * 1.25; full = 220; fade = 420; }
      break;
    case "canyon":
      if (a < 16) hi = y - 3; else { if (a > 18) lo = y + 40 + (a - 18) * 0.5; hi = y + 46 + Math.max(0, a - 28) * 1.2; }
      full = 160; fade = 330; break;
    case "cut":
      if (a < 16) hi = y - 3; else { if (a > 18) lo = y + 22 + (a - 18) * 0.6; hi = y + 26 + Math.max(0, a - 30) * 1.2; }
      full = 120; fade = 280; break;
    case "tunnel":
      lo = y + 34; hi = y + 40 + a * 1.2; full = 55; fade = 220; break;
    case "ridge":
      hi = y - 3 - Math.max(0, a - 5) * 0.9; lo = y - 7 - Math.max(0, a - 5) * 1.05; full = 240; fade = 440; break;
    case "summit":
      hi = y - 3 - Math.max(0, a - 35) * 0.45; lo = y - 8 - Math.max(0, a - 35) * 0.6; full = 320; fade = 520; break;
    case "bridge": {
      const D = sec.depth * smooth(0, 0.2, t) * smooth(1, 0.8, t);
      hi = y - 6 - D + Math.max(0, a - 40) * 1.0; full = 160; fade = 360; break;
    }
    case "viaduct": {
      const D = sec.depth * smooth(0, 0.15, t) * smooth(1, 0.85, t);
      hi = y - 6 - D + Math.max(0, a - 150) * 0.5; full = 260; fade = 460; break;
    }
    case "approach":
      hi = y - 3 + Math.max(0, a - 140) * 0.6; lo = y - 4 - Math.max(0, a - 140) * 0.3; full = 260; fade = 460; break;
  }
  PR.lo = lo; PR.hi = hi; PR.full = full; PR.fade = fade;
}
function constrain(h, sec, s, u, y) {
  profile(sec, s, u, y);
  const c = h < PR.lo ? PR.lo : h > PR.hi ? PR.hi : h;
  const w = 1 - smooth(PR.full, PR.fade, Math.abs(u));
  return h + (c - h) * w;
}
// Ground near a sample of the track, blending into the neighbouring section near its ends.
function applyTrack(h, p) {
  const sec = SECS[p.si], s = p.s, u = p.u, y = p.y;
  let r = constrain(h, sec, s, u, y);
  const prev = SECS[sec.index - 1], next = SECS[sec.index + 1];
  const B = (o) => (o.kind === "tunnel" || sec.kind === "tunnel" ? 6 : 45);
  if (prev && s - sec.s0 < B(prev)) {
    const f = 0.5 - 0.5 * smooth(0, 1, (s - sec.s0) / B(prev));
    r = lerp(r, constrain(h, prev, s, u, y), f);
  } else if (next && sec.s1 - s < B(next)) {
    const f = 0.5 - 0.5 * smooth(0, 1, (sec.s1 - s) / B(next));
    r = lerp(r, constrain(h, next, s, u, y), f);
  }
  return r;
}
function applyRiver(h, p) {
  const L = p.y, a = Math.abs(p.u), w = p.w + 3;
  // The river is the bottom of its valley: banks rise on both sides, nothing dips below it.
  const hi = L - 2.5 + Math.max(0, a - w) * 0.42, lo = a < p.w * 0.8 ? L - 6 : L - 4 + Math.max(0, a - w) * 0.22;
  const c = clamp(h, lo, hi);
  return h + (c - h) * (1 - smooth(w + 40, w + 260, a));
}
function applyOverlook(h, d) {
  const O = OVERLOOK, a = Math.max(0, d - O.r);
  const lo = d < O.r ? O.y : O.y - a * 1.4, hi = d < O.r ? O.y : O.y - a * 0.22;
  return h + (clamp(h, lo, hi) - h) * (1 - smooth(O.r + 260, O.r + 650, d));
}

const _passes = [];
const _order = [];
/**
 * Ground height at (x, z). aux (optional) gets: dTrack (sideways distance to the nearest
 * rail), portalY (rail height if a tunnel mouth is here, else NaN), dRiver.
 */
function groundAt(x, z, aux) {
  let h = baseHeight(x, z);
  let n = passesNear(TRK, x, z, 520, _passes, 0);
  const nT = n;
  n = passesNear(RIV, x, z, 330, _passes, n);
  _order.length = 0;
  for (let i = 0; i < n; i++) _order.push(i);
  _order.sort((a, b) => _passes[b].d - _passes[a].d);
  const dO = Math.hypot(x - OVERLOOK.x, z - OVERLOOK.z);
  let overlookDone = dO > OVERLOOK.r + 650;
  let dTrack = Infinity, dRiver = Infinity, portalY = NaN;
  for (const i of _order) {
    const p = _passes[i];
    if (!overlookDone && p.d < dO) { h = applyOverlook(h, dO); overlookDone = true; }
    if (i < nT) {
      h = applyTrack(h, p);
      dTrack = Math.min(dTrack, p.d);
      if (Math.abs(p.u) < 9) {
        const sec = SECS[p.si];
        for (const tq of [sec, SECS[sec.index - 1], SECS[sec.index + 1]]) {
          if (!tq || tq.kind !== "tunnel") continue;
          if ((p.s > tq.s0 - 12 && p.s < tq.s0 + 22) || (p.s > tq.s1 - 22 && p.s < tq.s1 + 12)) portalY = p.y;
        }
      }
    } else {
      h = applyRiver(h, p);
      dRiver = Math.min(dRiver, Math.abs(p.u) - p.w);
    }
  }
  if (!overlookDone) h = applyOverlook(h, dO);
  if (aux) { aux.dTrack = dTrack; aux.dRiver = dRiver; aux.portalY = portalY; }
  return h;
}

// =============================================================================
// Height tiles (8 m grid, 256 m square): the shared data for drawing the close
// ground and for collisions. Made on demand, the least-used are dropped.
// =============================================================================
const TILE = 256, GRID = 8, TN = TILE / GRID + 1; // 33 × 33 corners
const tiles = new Map();
const chunks = new Map(); // drawn terrain pieces: key → { i, j, lod, mesh }
function chunkKey(i, j) { return tileKey(i, j); }
let tileClock = 0;
function tileKey(i, j) { return (i + 4096) * 8192 + (j + 4096); }
function getTile(i, j) {
  const key = tileKey(i, j);
  let t = tiles.get(key);
  if (t) { t.used = ++tileClock; return t; }
  const h = new Float32Array(TN * TN), dT = new Float32Array(TN * TN), dR = new Float32Array(TN * TN), pY = new Float32Array(TN * TN);
  const aux = {};
  for (let a = 0; a < TN; a++) for (let b = 0; b < TN; b++) {
    const k = a * TN + b;
    h[k] = groundAt(i * TILE + a * GRID, j * TILE + b * GRID, aux);
    dT[k] = aux.dTrack; dR[k] = aux.dRiver; pY[k] = aux.portalY;
  }
  t = { i, j, h, dT, dR, pY, used: ++tileClock };
  tiles.set(key, t);
  if (tiles.size > 700) { // drop the least recently used
    const old = [...tiles.values()].sort((p, q) => p.used - q.used).slice(0, 150);
    for (const o of old) if (!chunks.has(chunkKey(o.i, o.j)) || chunks.get(chunkKey(o.i, o.j)).lod !== 0) tiles.delete(tileKey(o.i, o.j));
  }
  return t;
}
/** Ground height under (x, z), exactly matching the drawn triangles of the close terrain. */
function heightAt(x, z) {
  const ti = Math.floor(x / TILE), tj = Math.floor(z / TILE), t = getTile(ti, tj);
  const fx = (x - ti * TILE) / GRID, fz = (z - tj * TILE) / GRID;
  const a = Math.min(TN - 2, Math.floor(fx)), b = Math.min(TN - 2, Math.floor(fz)), u = fx - a, v = fz - b, h = t.h;
  const h00 = h[a * TN + b], h10 = h[(a + 1) * TN + b], h01 = h[a * TN + b + 1], h11 = h[(a + 1) * TN + b + 1];
  // Same split as the mesh: triangle (00, 10, 11) and (00, 11, 01).
  return u >= v ? h00 + (h10 - h00) * u + (h11 - h10) * v : h00 + (h11 - h01) * u + (h01 - h00) * v;
}

// =============================================================================
// The track: rail, mounts, the train.
// =============================================================================
const track = new Track(route.points, {
  loop: false,
  mountFn: (s, pos) => {
    const sec = SECS[secOf(SECS, s)];
    switch (sec.kind) {
      case "ledge": return { type: "wall", side: sec.side, distance: 7.6 };
      case "overhang": return { type: "ceiling", distance: 7.2 };
      case "canyon": case "cut": return { type: "wall", side: "left", distance: 7.6 };
      case "tunnel": return { type: "wall", side: "left", distance: 6.2 };
      case "bridge": case "viaduct": return { type: "bridge" };
      default: return { type: "ground", distance: Math.max(1, pos.y - groundAt(pos.x, pos.z)) };
    }
  },
});

// 45 cars: the engine, 4 gun cars, 36 cargo cars, 4 gun cars.
const TRAIN_CARS = ["engine", "gun", "gun", "gun", "gun", ...Array(36).fill("cargo"), "gun", "gun", "gun", "gun"];
const train = new Train(track, { cars: TRAIN_CARS, speed: ROUTE.trainSpeed, distance: Number(params.get("at")) || ROUTE.trainStart });
train.addTo(scene);

// =============================================================================
// Things built along the rail (made once, shown when near): rock walls, rock
// roofs, tunnels, bridges, the rail and its struts, rivers.
// =============================================================================
const styleCache = new Map();
const st = (fill, extra) => {
  const key = extra ? fill + JSON.stringify(extra) : fill;
  let s = styleCache.get(key);
  if (!s) styleCache.set(key, (s = normalizeStyle({ fill, ...(extra || {}) })));
  return s;
};
const ROCK = ["#6e7079", "#787a84", "#646672", "#83838c", "#5c5e69"];
const SNOW = ["#eae6ee", "#e1dde7", "#f1eef4"];
const ICE = ["#9db3c9", "#a9bfd3", "#8fa7bf", "#b7cadb"];
const segments = []; // { meshes, center, radius }
function segmentFor(s) {
  const k = Math.floor(s / 1000);
  if (!segments[k]) {
    const a = track.frameAt(k * 1000 + 500).position;
    segments[k] = { meshes: [], center: a, radius: 900 };
  }
  return segments[k];
}
function newMesh(s) {
  const m = new Mesh([], st("#777"));
  segmentFor(s).meshes.push(m);
  return m;
}
const flatLeft = (f) => new Point(-f.baseRight.x, 0, -f.baseRight.z).normalize();

/** Rock wall following the rail on one side. rows: [[u, h], ...] (u away from the rail). */
function buildWall(from, to, sideSign, rows, { step = 8, jitter = 1.3, endCaps = true, ice = false } = {}) {
  for (let s0 = from; s0 < to; s0 += 400) {
    const s1 = Math.min(to, s0 + 400), m = newMesh(s0);
    const cols = [];
    for (let s = s0; s <= s1 + 0.01; s += step) {
      const ss = Math.min(s, s1), f = track.frameAt(ss), out = flatLeft(f).scale(sideSign), base = f.position;
      const ci = Math.round(ss / step);
      cols.push(rows.map(([u, h], r) => {
        const j = r === 0 ? 0 : (hash2(ci, r, 7) - 0.3) * jitter * (h > 0 ? 1.6 : 1);
        return base.add(out.scale(u + Math.max(0, j))).add(Y.scale(h + (r === rows.length - 1 ? (hash2(ci, 3, 9) - 0.5) * 2 : 0)));
      }));
    }
    for (let c = 0; c + 1 < cols.length; c++) {
      const A = cols[c], B = cols[c + 1];
      for (let r = 0; r + 1 < rows.length; r++) {
        // Snow only where the rock lies back (wider than tall); ice streaks run down in bands.
        const flat = rows[r + 1][0] - rows[r][0] > (rows[r + 1][1] - rows[r][1]) * 0.8;
        const ci = Math.round(s0 / step) + c;
        let fill = ROCK[Math.floor(hash2(ci, r, 5) * ROCK.length)];
        if (flat && hash2(ci, r, 3) > 0.15) fill = SNOW[Math.floor(hash2(ci, r, 4) * 3)];
        else if (ice && vnoise(ci * 0.22, 3.7 + sideSign) > 0.56) fill = ICE[Math.floor(hash2(ci, r, 6) * ICE.length)];
        const quad = sideSign > 0 ? [A[r], B[r], B[r + 1], A[r + 1]] : [A[r], A[r + 1], B[r + 1], B[r]];
        m.faces.push({ points: [quad[0], quad[1], quad[2]], style: st(fill) }, { points: [quad[0], quad[2], quad[3]], style: st(fill) });
      }
    }
    if (endCaps) {
      for (const [col, at] of [[cols[0], from], [cols[cols.length - 1], to]]) {
        if (at !== s0 && at !== s1) continue;
        m.faces.push({ points: col.slice(), style: st(ROCK[1]) });
      }
    }
    m.changed();
  }
}
const WALL_LEDGE = [[7.6, -12], [7.8, -2], [8.0, 6], [8.6, 14], [10.5, 22], [14, 28], [22, 31], [34, 32]];
const WALL_CANYON = [[7.6, -12], [7.8, 0], [8.2, 12], [9, 24], [10.5, 36], [13, 44], [18, 49], [30, 50]];
const WALL_CUT = [[7.6, -12], [7.8, 0], [8.2, 10], [9.5, 19], [13, 24], [22, 27], [32, 28]];
const WALL_CAVE = [[32, -16], [32.5, -4], [33, 8], [33.5, 20], [36, 26], [44, 28]];

/** Rock roof over an upside-down gallery: from inside the cliff to past the rail. */
function buildRoof(from, to, sideSign) {
  for (let s0 = from; s0 < to; s0 += 300) {
    const s1 = Math.min(to, s0 + 300), m = newMesh(s0), cols = [];
    for (let s = s0; s <= s1 + 0.01; s += 8) {
      const ss = Math.min(s, s1), f = track.frameAt(ss), out = flatLeft(f).scale(sideSign), b = f.position, ci = Math.round(ss / 8);
      const lip = -12 - hash2(ci, 1, 11) * 4;
      cols.push([
        b.add(out.scale(36)).add(Y.scale(7.2)), b.add(out.scale(lip + 2)).add(Y.scale(7.2)),          // underside
        b.add(out.scale(lip)).add(Y.scale(4.5 + hash2(ci, 2, 11) * 1.5)),                               // dripping lip
        b.add(out.scale(lip - 1)).add(Y.scale(12)), b.add(out.scale(lip + 4)).add(Y.scale(18 + hash2(ci, 3, 11) * 3)), // outer face
        b.add(out.scale(36)).add(Y.scale(26)),                                                          // top back into the cliff
      ]);
    }
    const look = ["#4d4f59", ROCK[2], ROCK[0], ROCK[3], SNOW[0]];
    for (let c = 0; c + 1 < cols.length; c++) {
      const A = cols[c], B = cols[c + 1];
      for (let r = 0; r < 5; r++) {
        const quad = sideSign > 0 ? [A[r], B[r], B[r + 1], A[r + 1]] : [A[r], A[r + 1], B[r + 1], B[r]];
        const fill = r === 4 ? SNOW[c % 3] : look[r];
        m.faces.push({ points: [quad[0], quad[1], quad[2]], style: st(fill) }, { points: [quad[0], quad[2], quad[3]], style: st(fill) });
      }
    }
    for (const [col, at] of [[cols[0], from], [cols[cols.length - 1], to]]) if (at === s0 || at === s1) m.faces.push({ points: col.slice(), style: st(ROCK[3]) });
    m.changed();
  }
}

/** A sheet across the rail at distance s (a cave mouth's side wall): u from a to b on one side, h from h0 to h1. */
function crossWall(s, sideSign, a, b, h0, h1) {
  const f = track.frameAt(s), out = flatLeft(f).scale(sideSign), p = f.position, m = newMesh(s);
  m.faces.push({ points: [p.add(out.scale(a)).add(Y.scale(h0)), p.add(out.scale(b)).add(Y.scale(h0)), p.add(out.scale(b)).add(Y.scale(h1)), p.add(out.scale(a)).add(Y.scale(h1))], style: st(ROCK[0]) });
  m.changed();
}

/** Tunnel tube + a portal at each end. */
const TUBE = [[-6.2, -7], [6.2, -7], [6.2, 6.5], [4.5, 9.2], [-4.5, 9.2], [-6.2, 6.5]];
function buildTunnel(sec) {
  for (let s0 = sec.s0; s0 < sec.s1; s0 += 400) {
    const s1 = Math.min(sec.s1, s0 + 400), m = newMesh(s0), rings = [];
    for (let s = s0; s <= s1 + 0.01; s += 10) {
      const f = track.frameAt(Math.min(s, s1)), L = flatLeft(f), p = f.position;
      rings.push(TUBE.map(([u, h]) => p.add(L.scale(u)).add(Y.scale(h))));
    }
    const wallC = ["#3b3e45", "#4a4e57", "#4a4e57", "#444851", "#444851", "#4a4e57"];
    for (let r = 0; r + 1 < rings.length; r++) {
      const A = rings[r], B = rings[r + 1];
      for (let e = 0; e < TUBE.length; e++) {
        const e2 = (e + 1) % TUBE.length;
        m.faces.push({ points: [A[e], B[e], B[e2], A[e2]], style: st(wallC[e]) });
      }
      if (r % 3 === 0) { // ceiling light
        const c0 = A[3].lerp(A[4], 0.4), c1 = A[3].lerp(A[4], 0.6), d0 = B[3].lerp(B[4], 0.4), d1 = B[3].lerp(B[4], 0.6);
        m.faces.push({ points: [c0, c1, c1.lerp(d1, 0.5), c0.lerp(d0, 0.5)].map((q) => q.sub(Y.scale(0.05))), style: st("#ffd98a", { shade: false }) });
      }
    }
    m.changed();
  }
  buildPortal(sec.s0, -1);
  buildPortal(sec.s1, 1);
}
/** A Theocracy tunnel portal at distance s; dir = -1 faces back along the track (entrance), +1 forward (exit). */
function buildPortal(s, dir) {
  const f = track.frameAt(s), L = flatLeft(f), F = new Point(f.forward.x, 0, f.forward.z).normalize(), p = f.position;
  const m = newMesh(s);
  const P = (u, h, d) => p.add(L.scale(u)).add(Y.scale(h)).add(F.scale(d * dir));
  const box = (u0, u1, h0, h1, d0, d1, fill) => {
    const c = [[u0, h0], [u1, h0], [u1, h1], [u0, h1]];
    const fr = c.map(([u, h]) => P(u, h, d1)), bk = c.map(([u, h]) => P(u, h, d0));
    const sty = st(fill);
    m.faces.push({ points: fr, style: sty }, { points: bk.slice().reverse(), style: sty });
    for (let e = 0; e < 4; e++) m.faces.push({ points: [bk[e], bk[(e + 1) % 4], fr[(e + 1) % 4], fr[e]], style: sty });
  };
  const C = "#3a3e46", T = "#2a2d33";
  box(-30, -6.2, -12, 40, -8, 2, C);       // left block
  box(6.2, 30, -12, 40, -8, 2, C);         // right block
  box(-6.2, 6.2, 9.2, 40, -8, 2, C);       // over the mouth
  box(-31, 31, 36, 41, -9, 3, T);          // top beam
  box(-7.4, -6.2, -7, 11, 2, 3, T);        // mouth frame
  box(6.2, 7.4, -7, 11, 2, 3, T);
  box(-7.4, 7.4, 9.2, 11, 2, 3, T);
  // Warning lights and a hydrogen-cyan strip over the mouth.
  for (const u of [-9, 9]) box(u - 0.8, u + 0.8, 12, 13.6, 2, 2.4, "#ff4a3a");
  m.faces.push({ points: [P(-6, 10.2, 3.05), P(6, 10.2, 3.05), P(6, 10.6, 3.05), P(-6, 10.6, 3.05)].map((q) => q), style: st("#5fe8ff", { shade: false }) });
  // Chevrons on the blocks.
  for (let k = 0; k < 4; k++) {
    for (const u of [-14, 14]) box(u - 3, u + 3, 18 + k * 3, 19.2 + k * 3, 2, 2.3, k % 2 ? "#e8b13a" : "#202226");
  }
  m.changed();
}

/** Bridges: a deck girder under the rail with posts, then one big arch (bridge) or many (viaduct). */
function buildBridge(sec) {
  const from = sec.s0 - 12, to = sec.s1 + 12;
  // Deck girder + posts.
  for (let s0 = from; s0 < to; s0 += 400) {
    const s1 = Math.min(to, s0 + 400), m = newMesh(s0), rings = [];
    for (let s = s0; s <= s1 + 0.01; s += 8) {
      const f = track.frameAt(Math.min(s, s1)), L = flatLeft(f), p = f.position;
      rings.push([[-2, -2.4], [2, -2.4], [2, -6], [-2, -6]].map(([u, h]) => p.add(L.scale(u)).add(Y.scale(h))));
    }
    for (let r = 0; r + 1 < rings.length; r++) {
      const A = rings[r], B = rings[r + 1];
      for (let e = 0; e < 4; e++) {
        const e2 = (e + 1) % 4;
        m.faces.push({ points: [A[e], A[e2], B[e2], B[e]], style: st(e === 0 ? "#5b5f66" : e === 2 ? "#2f3237" : "#454950") });
      }
    }
    for (let s = Math.ceil(s0 / 12) * 12; s < s1; s += 12) {
      const f = track.frameAt(s);
      bar(m, f.position.sub(f.up.scale(0.8)), f.position.sub(Y.scale(2.4)), f.forward, 0.3, "#3b3f44");
    }
    m.changed();
  }
  const ground = (s) => { const p = track.frameAt(s).position; return heightAt(p.x, p.z); };
  if (sec.kind === "viaduct") {
    const span = 78, n = Math.max(1, Math.round(sec.len / span)), sp = sec.len / n;
    for (let k = 0; k <= n; k++) {
      const s = sec.s0 + k * sp, f = track.frameAt(s), m = newMesh(s), g = ground(s);
      pier(m, f, g - 4, 2.4, 3.6, 4.2, 6.5);
      if (k < n) {
        const rise = Math.min(sp * 0.42, f.position.y - 6 - g - 6);
        if (rise > 6) archRib(m, s, s + sp, (t) => -6 - rise * (1 - Math.sin(Math.PI * t)), 3.4, 2.2, "#4c5058");
      }
      m.changed();
    }
  } else {
    // One big arch over the deepest part, piers on the approaches.
    const a = sec.s0 + sec.len * 0.14, b = sec.s1 - sec.len * 0.14;
    const ya = ground(a) + 2, yb = ground(b) + 2;
    const crown = (s) => track.frameAt(s).position.y - 6;
    const arch = (t) => {
      const s = lerp(a, b, t), y = lerp(ya, yb, t), c = crown(s), mid = lerp(ya, yb, 0.5);
      const rise = Math.max(0, crown(lerp(a, b, 0.5)) - mid);
      return y + rise * 4 * t * (1 - t) - c; // relative to the rail at s
    };
    const m = newMesh(lerp(a, b, 0.5));
    for (const off of [-3.2, 3.2]) archRib(m, a, b, arch, 2.6, 2.6, "#4c5058", off);
    for (let s = a + 14; s < b - 6; s += 18) {
      const f = track.frameAt(s), t = (s - a) / (b - a), top = f.position.sub(Y.scale(6)), bot = f.position.add(Y.scale(arch(t)));
      if (top.y - bot.y > 1.5) for (const off of [-3.2, 3.2]) bar(m, bot.add(flatLeft(f).scale(off)), top.add(flatLeft(f).scale(off)), f.forward, 0.45, "#3d4148");
    }
    m.changed();
    for (const [s0, s1] of [[sec.s0 - 10, a], [b, sec.s1 + 10]]) {
      const n = Math.max(1, Math.round((s1 - s0) / 45));
      for (let k = 1; k < n; k++) {
        const s = s0 + ((s1 - s0) * k) / n, f = track.frameAt(s), g = ground(s);
        if (f.position.y - 6 - g > 3) { const pm = newMesh(s); pier(pm, f, g - 3, 1.6, 2.6, 2.6, 4); pm.changed(); }
      }
    }
  }
}
function bar(m, p0, p1, ref, half, fill) {
  const dir = p1.sub(p0).normalize();
  let u = ref.sub(dir.scale(ref.dot(dir)));
  if (u.length() < 1e-3) u = dir.cross(Y);
  u = u.normalize().scale(half);
  const v = dir.cross(u).normalize().scale(half), sty = st(fill);
  const ring = (p) => [p.sub(u).sub(v), p.add(u).sub(v), p.add(u).add(v), p.sub(u).add(v)];
  const A = ring(p0), B = ring(p1);
  for (let k = 0; k < 4; k++) m.faces.push({ points: [A[k], A[(k + 1) % 4], B[(k + 1) % 4], B[k]], style: sty });
}
/** Tapered pier from the girder's underside down to height `bottom`. */
function pier(m, f, bottom, tw, tl, bw, bl) {
  const L = flatLeft(f), F = new Point(f.forward.x, 0, f.forward.z).normalize(), top = f.position.y - 6;
  const p = f.position;
  if (top - bottom < 1) return;
  const ring = (y, w, l) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => new Point(p.x, y, p.z).add(F.scale(a * w)).add(L.scale(b * l)));
  const A = ring(top, tw, tl), B = ring(bottom, bw, bl);
  for (let k = 0; k < 4; k++) m.faces.push({ points: [A[k], B[k], B[(k + 1) % 4], A[(k + 1) % 4]], style: st(k % 2 ? "#50545c" : "#5e626a") });
  // Snow cap on the pier top edge band.
  const C = ring(top + 0.01, tw + 0.2, tl + 0.2);
  m.faces.push({ points: C, style: st(SNOW[0]) });
}
/** Arch rib under the deck from a to b; rel(t) = height relative to the rail at that point. */
function archRib(m, a, b, rel, w, th, fill, off = 0) {
  const n = Math.max(6, Math.round((b - a) / 10)), sty = st(fill), stb = st("#3a3d44");
  let prev = null;
  for (let k = 0; k <= n; k++) {
    const t = k / n, s = lerp(a, b, t), f = track.frameAt(s), L = flatLeft(f), c = f.position.add(L.scale(off)).add(Y.scale(rel(t)));
    const cur = [c.add(L.scale(-w / 2)), c.add(L.scale(w / 2)), c.add(L.scale(w / 2)).sub(Y.scale(th)), c.add(L.scale(-w / 2)).sub(Y.scale(th))];
    if (prev) for (let e = 0; e < 4; e++) m.faces.push({ points: [prev[e], prev[(e + 1) % 4], cur[(e + 1) % 4], cur[e]], style: e === 2 ? stb : sty });
    prev = cur;
  }
}

/** Rivers: water ribbon with icy edges, in pieces for culling. */
function buildRivers() {
  for (const rl of riverLines) {
    const P = rl.pts;
    for (let i0 = 0; i0 < P.length - 1; i0 += 50) {
      const i1 = Math.min(P.length - 1, i0 + 50);
      const m = new Mesh([], st("#2f5d6b"));
      const mid = P[Math.floor((i0 + i1) / 2)];
      for (let i = i0; i < i1; i++) {
        const [x0, y0, z0, w0] = P[i], [x1, y1, z1, w1] = P[i + 1];
        const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l;
        const q = (x, y, z, o, dy = 0) => new Point(x + nx * o, y + dy, z + nz * o);
        const wf = (hash2(i, 0, 21) > 0.82) ? "#5d8a96" : "#2f5d6b";
        m.faces.push({ points: [q(x0, y0, z0, -w0), q(x1, y1, z1, -w1), q(x1, y1, z1, w1), q(x0, y0, z0, w0)], style: st(wf) });
        for (const sgn of [-1, 1]) {
          const e0 = w0 * sgn, e1 = w1 * sgn, g0 = (w0 + 2.5 + hash2(i, sgn, 22) * 3) * sgn, g1 = (w1 + 2.5 + hash2(i + 1, sgn, 22) * 3) * sgn;
          m.faces.push({ points: [q(x0, y0, z0, e0, 0.05), q(x1, y1, z1, e1, 0.05), q(x1, y1, z1, g1, 0.6), q(x0, y0, z0, g0, 0.6)], style: st("#dfe8ee") });
        }
      }
      m.cullSphere = { center: new Point(mid[0], mid[1], mid[2]), radius: 50 * 13 };
      m.changed();
      rivers.push(m);
    }
  }
}
const rivers = [];

// ---- build everything along the route ----------------------------------------
console.time("level1: rail + structures");
for (let s0 = 0; s0 < track.length; s0 += 1000) {
  const s1 = Math.min(track.length, s0 + 1000);
  const rail = buildRailMesh(track, { from: s0, to: s1 }), struts = buildSupportsMesh(track, { from: s0, to: s1 });
  rail._rail = struts._rail = true; // too thin to bother colliding with
  segmentFor(s0).meshes.push(rail, struts);
}
for (const sec of SECS) {
  const sg = sec.side === "left" ? 1 : -1;
  if (sec.kind === "ledge") buildWall(sec.s0, sec.s1, sg, WALL_LEDGE);
  else if (sec.kind === "canyon") { buildWall(sec.s0, sec.s1, 1, WALL_CANYON, { ice: true }); buildWall(sec.s0, sec.s1, -1, WALL_CANYON, { ice: true }); }
  else if (sec.kind === "cut") { buildWall(sec.s0, sec.s1, 1, WALL_CUT); buildWall(sec.s0, sec.s1, -1, WALL_CUT); }
  else if (sec.kind === "overhang") {
    buildWall(sec.s0, sec.s1, sg, WALL_CAVE);
    buildRoof(sec.s0 - 30, sec.s1 + 30, sg);
    crossWall(sec.s0, sg, 7.6, 32.5, -16, 32);
    crossWall(sec.s1, sg, 7.6, 32.5, -16, 32);
  } else if (sec.kind === "tunnel") buildTunnel(sec);
  else if (sec.kind === "bridge" || sec.kind === "viaduct") buildBridge(sec);
}
buildRivers();
for (const sg of segments) if (sg) for (const m of sg.meshes) { m.cullSphere = { center: sg.center, radius: sg.radius }; scene.add(m); }
for (const m of rivers) scene.add(m);
console.timeEnd("level1: rail + structures");

// =============================================================================
// THE CHECKPOINT FORT: a floating oil rig hovering over the track, bristling with
// turrets (they turn to follow you) and searchlights (they sweep the sky).
// Local space: +X along the track, +Y up, +Z to the right. Origin = the rail.
// =============================================================================
const RIG = (() => {
  const s = ROUTE.checkpointAt, f = track.frameAt(s);
  const F = new Point(f.forward.x, 0, f.forward.z).normalize(), S = F.cross(Y).normalize();
  const O = new Point(f.position.x, f.position.y + 55, f.position.z); // hovering: pontoons ~65 m up
  const toWorld = (x, y, z) => O.add(F.scale(x)).add(Y.scale(y)).add(S.scale(z));
  return { s, F, S, O, toWorld, turrets: [], lights: [], DECK: 84 };
})();
const rigMesh = (() => {
  const b = new CarBuilder("#3a3d45");
  const steel = "#3a3d45", steel2 = "#4b4f58", dark = "#24262c", rig = "#c9a23a", rust = "#7a4a32", hullC = "#5b3a2e";
  const lit = (fill) => ({ fill, shade: false });
  const D = RIG.DECK;
  const P = (x, y, z) => new Point(x, y, z);
  const beam = (a, c, half, fill) => bar(b.mesh, a, c, Y.add(P(0.3, 0, 0.2)), half, fill);
  // --- the two hover pontoons (semi-submersible hulls), glowing thrusters underneath
  for (const z of [-62, 62]) {
    const hull = [[14, z - 11], [14, z + 11], [22, z + 13], [30, z + 11], [30, z - 11], [22, z - 13]];
    const nose = hull.map(([y, zz]) => [y + 3, z + (zz - z) * 0.5]);
    b.loft(nose, -128, hull, -112, hullC);
    b.loft(hull, -112, hull, 112, hullC, { capA: false, capB: false });
    b.loft(hull, 112, nose, 128, hullC);
    b.box(-112, 112, 29.9, 30.6, z - 11, z + 11, rig); // deck stripe
    for (let x = -90; x <= 90; x += 45) {
      b.cylY(x, z, 10, 14, 7, 10, dark);
      b.box(x - 5, x + 5, 9.6, 10, z - 5, z + 5, lit(k3(x) ? "#ffb05a" : "#5fe8ff"));
      // hover jet: a see-through glow pushing down
      for (let q = 0; q < 8; q++) {
        const a0 = (q / 8) * Math.PI * 2, a1 = ((q + 1) / 8) * Math.PI * 2;
        b.face([P(x + Math.cos(a0) * 5, 9.5, z + Math.sin(a0) * 5), P(x + Math.cos(a1) * 5, 9.5, z + Math.sin(a1) * 5),
          P(x + Math.cos(a1) * 9, -30, z + Math.sin(a1) * 9), P(x + Math.cos(a0) * 9, -30, z + Math.sin(a0) * 9)],
          { fill: k3(x) ? "rgba(255,170,80,0.16)" : "rgba(95,232,255,0.16)", shade: false });
      }
    }
  }
  function k3(x) { return Math.round(x / 45) % 2 === 0; }
  // --- four big legs + bracing
  const legs = [[-80, -62], [80, -62], [-80, 62], [80, 62]];
  for (const [x, z] of legs) {
    b.cylY(x, z, 28, D - 10, 9, 12, rig);
    for (let y = 40; y < D - 12; y += 14) b.cylY(x, z, y, y + 1.5, 9.6, 12, dark); // rings
  }
  for (const z of [-62, 62]) { beam(P(-80, 32, z), P(80, D - 14, z), 1.6, rust); beam(P(80, 32, z), P(-80, D - 14, z), 1.6, rust); }
  for (const x of [-80, 80]) beam(P(x, 50, -62), P(x, 50, 62), 1.6, rust); // high over the train
  // --- main deck (box girder with an underside truss look)
  b.box(-118, 118, D - 14, D, -84, 84, steel);
  b.box(-120, 120, D - 2, D, -86, 86, steel2);
  for (let x = -110; x <= 110; x += 22) b.box(x - 1.5, x + 1.5, D - 17, D - 14, -84, 84, dark); // underside ribs
  // hazard stripes along the deck edge
  for (let k = 0; k < 24; k++) {
    const x0 = -120 + k * 10, c = k % 2 ? "#e8b13a" : "#1d1e22";
    b.box(x0, x0 + 10, D - 6, D - 2, -86.4, -86, c); b.box(x0, x0 + 10, D - 6, D - 2, 86, 86.4, c);
  }
  // under-deck lights
  for (let x = -100; x <= 100; x += 40) for (const z of [-40, 0, 40]) b.box(x - 3, x + 3, D - 17.3, D - 17, z - 1, z + 1, lit("#fff0c8"));
  // --- accommodation block + helipad (aft, left)
  b.box(60, 108, D, D + 34, -78, -22, "#8a8f98");
  for (let y = D + 5; y < D + 32; y += 7) {
    b.box(59.8, 60, y, y + 2.4, -76, -24, lit("#ffd98a"));
    b.box(60, 108, y, y + 2.4, -78.2, -78, lit("#ffd98a"));
  }
  const pad = [];
  for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2 + Math.PI / 8; pad.push([Math.cos(a) * 30, Math.sin(a) * 30]); }
  b.face(pad.map(([x, z]) => P(84 + x, D + 36, -50 + z)), "#2d3038");
  b.face(pad.map(([x, z]) => P(84 + x, D + 34, -50 + z)).reverse(), dark);
  b.box(78, 80, D + 36, D + 36.2, -60, -40, "#e8b13a"); b.box(88, 90, D + 36, D + 36.2, -60, -40, "#e8b13a"); b.box(80, 88, D + 36, D + 36.2, -51, -49, "#e8b13a");
  for (const [x, z] of [[60, -22], [108, -22], [60, -78], [108, -78]]) beam(P(x, D + 34, z), P(84 + (x - 84) * 1.1, D + 36, -50 + (z + 50) * 1.1), 0.8, dark);
  // --- the derrick: a tall lattice tower over a drill floor
  b.box(-40, 0, D, D + 10, -10, 30, steel2);
  const dx = -20, dz = 10, H0 = D + 10, H1 = D + 95;
  const corner = (t, i) => { const w = lerp(15, 4, t), sx = i & 1 ? 1 : -1, sz = i & 2 ? 1 : -1; return P(dx + sx * w, lerp(H0, H1, t), dz + sz * w); };
  for (let i = 0; i < 4; i++) beam(corner(0, i), corner(1, i), 0.9, rig);
  for (let k = 0; k < 6; k++) {
    const t0 = k / 6, t1 = (k + 1) / 6;
    for (const [i, j] of [[0, 1], [1, 3], [3, 2], [2, 0]]) { beam(corner(t0, i), corner(t0, j), 0.5, rig); beam(corner(t0, i), corner(t1, j), 0.4, rig); }
  }
  b.box(dx - 5, dx + 5, H1, H1 + 6, dz - 5, dz + 5, dark);
  b.box(dx - 1, dx + 1, H1 + 6, H1 + 8, dz - 1, dz + 1, lit("#ff3a2a"));
  // --- flare boom with a burning tip
  beam(P(-110, D, 70), P(-175, D + 55, 120), 1.8, rig);
  beam(P(-100, D, 84), P(-175, D + 55, 120), 1.1, rig);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    b.face([P(-175 + Math.cos(a) * 5, D + 56, 120 + Math.sin(a) * 5), P(-175 + Math.cos(a + 1.26) * 5, D + 56, 120 + Math.sin(a + 1.26) * 5), P(-177, D + 80, 123)], lit(k % 2 ? "#ff7a2a" : "#ffc04a"));
  }
  // --- cranes
  for (const [x, z, tx, tz] of [[25, -70, -60, -150], [-95, 55, -20, 140]]) {
    b.cylY(x, z, D, D + 18, 4, 8, rig);
    b.box(x - 5, x + 5, D + 18, D + 26, z - 4, z + 4, "#d6d9de");
    beam(P(x, D + 22, z), P(tx, D + 70, tz), 1.5, rig);
    beam(P(x, D + 30, z), P(tx, D + 70, tz), 0.25, dark);
    b.box(x - 1, x + 1, D + 26, D + 32, z - 1, z + 1, rig);
  }
  // --- tanks, pipes, containers, stacks
  for (const [x, z, r, h] of [[-90, -55, 9, 16], [-70, -60, 7, 13], [30, 55, 10, 18], [55, 60, 8, 14]]) {
    b.cylY(x, z, D, D + h, r, 10, "#9aa0a8"); b.cylY(x, z, D + h, D + h + 1, r + 0.4, 10, rust);
  }
  for (let k = 0; k < 6; k++) {
    const x = 5 + (k % 3) * 14, z = -30 + Math.floor(k / 3) * 7;
    b.box(x, x + 12, D + (k > 2 ? 0 : 0), D + 6, z, z + 6, ["#a8402f", "#2f6aa8", "#c99a2e", "#4a7a3a"][k % 4]);
  }
  for (const z of [-8, 2]) { b.cylY(100, z, D, D + 40, 2.6, 8, "#6a6e76"); b.cylY(100, z, D + 40, D + 42, 3, 8, "#1d1e22"); }
  for (let z = -70; z <= 70; z += 20) b.box(-118, 118, D + 1, D + 2, z, z + 1.2, "#6a4a36"); // deck pipes
  const m = b.mesh;
  setMeshFrame(m, RIG.O, RIG.F, Y);
  m.cullSphere = { center: RIG.toWorld(0, 70, 0), radius: 260 };
  return m.changed();
})();
scene.add(rigMesh);

// Turrets: a static mount in the rig, a head (its own mesh) that turns to aim.
(() => {
  const D = RIG.DECK;
  const mount = (x, y, z, kind, hang = false) => {
    const b = new CarBuilder("#2e3138"), big = kind === "rail";
    const s = big ? 1.8 : 1, sg = hang ? -1 : 1;
    // mount (added to its own static mesh, aligned with the rig)
    const mb = new CarBuilder("#2e3138");
    mb.cylY(0, 0, hang ? -4 * s : 0, hang ? 0 : 4 * s, 4.5 * s, 10, "#3d4048");
    const mm = mb.mesh; setMeshFrame(mm, RIG.toWorld(x, y, z), RIG.F, Y); mm.changed(); scene.add(mm);
    // head: +X is where it points
    b.box(-4 * s, 4 * s, -2.6 * s, 3 * s, -3.6 * s, 3.6 * s, "#3a3e46");
    b.box(-4.2 * s, 2 * s, 3 * s, 3.6 * s, -3 * s, 3 * s, "#e8b13a");
    if (big) {
      for (const zz of [-1.6, 1.6]) {
        b.box(3, 34, -0.6, 1.4, zz - 0.9, zz + 0.9, "#24262c");
        b.box(6, 32, 1.4, 1.7, zz - 0.4, zz + 0.4, { fill: "#5fe8ff", shade: false });
      }
    } else for (const zz of [-1.3, 1.3]) b.box(3, 14, 0.2, 1.2, zz - 0.4, zz + 0.4, "#1d1e22");
    b.box(-1, 1, 3.6 * s, 4 * s, -1, 1, { fill: "#ff3a2a", shade: false });
    const head = b.mesh.changed(), pivot = RIG.toWorld(x, y + sg * 5.5 * s, z);
    const out = RIG.F.scale(x).add(RIG.S.scale(z)); out.y = 0;
    const T = { head, pivot, rest: out.length() > 1 ? out.normalize() : RIG.F, hang, kind, phase: hash2(x, z, 2) * 6.28 };
    setMeshFrame(head, pivot, T.rest, Y);
    scene.add(head);
    RIG.turrets.push(T);
  };
  // deck edge flak turrets
  for (const [x, z] of [[-110, -76], [-110, 76], [110, 76], [0, -78], [0, 78], [-112, 0], [112, 10], [45, 78]]) mount(x, D, z, "flak");
  // anti-aircraft rail guns
  mount(-70, D, -30, "rail"); mount(40, D, 30, "rail"); mount(84, D + 36, -50 + 22, "flak");
  // hanging under the deck, covering the track
  for (const [x, z] of [[-55, -30], [-55, 30], [55, -30], [55, 30]]) mount(x, D - 17, z, "flak", true);

  // Searchlights: a lamp + a see-through beam, sweeping.
  const light = (x, y, z, sky) => {
    const b = new CarBuilder("#2a2c32");
    b.box(-2.4, 1.2, -1.8, 1.8, -1.8, 1.8, "#2a2c32");
    b.box(1.2, 1.4, -1.5, 1.5, -1.5, 1.5, { fill: "#fff6d8", shade: false });
    const n = 10, sec = (r) => Array.from({ length: n }, (_, k) => { const a = (k / n) * Math.PI * 2; return [Math.cos(a) * r, Math.sin(a) * r]; });
    b.loft(sec(1.5), 1.4, sec(60), 900, { fill: "rgba(255,244,205,0.10)", shade: false }, { capA: false, capB: false });
    const mesh = b.mesh.changed(); mesh.fogScale = 0.5;
    const L = { mesh, pos: RIG.toWorld(x, y, z), sky, phase: hash2(x, z, 5) * 6.28, base: Math.atan2(z, x) };
    scene.add(mesh); RIG.lights.push(L);
  };
  for (const [x, z] of [[-118, -84], [-118, 84], [118, -84], [118, 84], [-40, -84], [30, 84]]) light(x, D + 3, z, true);
  light(-20, D + 104, 10, true); light(84, D + 40, -78, true);
  for (const [x, z] of [[-100, 0], [100, 0]]) light(x, D - 18, z, false);
})();

/** Turrets follow the camera when it's near; searchlights sweep. */
let rigTime = 0;
function updateRig(dt, camera) {
  rigTime += dt;
  const cp = camera.position, near = Math.hypot(cp.x - RIG.O.x, cp.z - RIG.O.z) < 9000;
  for (const T of RIG.turrets) T.head.visible = near;
  for (const L of RIG.lights) L.mesh.visible = near;
  if (!near) return;
  for (const T of RIG.turrets) {
    let d = cp.sub(T.pivot);
    const dist = d.length();
    if (dist > 2500 || dist < 1) { // idle: slow look around
      const a = Math.sin(rigTime * 0.25 + T.phase) * 0.8, c = Math.cos(a), sn = Math.sin(a);
      d = new Point(T.rest.x * c - T.rest.z * sn, T.hang ? -0.15 : 0.25, T.rest.x * sn + T.rest.z * c);
    }
    d = d.normalize();
    if (T.hang) d.y = Math.min(d.y, 0.15); else d.y = Math.max(d.y, -0.35);
    d = d.normalize();
    const up = Y.sub(d.scale(d.y)).normalize();
    setMeshFrame(T.head, T.pivot, d, up);
  }
  for (const L of RIG.lights) {
    const a = L.base + Math.sin(rigTime * 0.3 + L.phase) * 1.3 + rigTime * 0.15;
    const e = L.sky ? 0.55 + 0.4 * Math.sin(rigTime * 0.21 + L.phase * 1.7) : -0.7 + 0.25 * Math.sin(rigTime * 0.4 + L.phase);
    const h = Math.cos(e), loc = new Point(Math.cos(a) * h, Math.sin(e), Math.sin(a) * h);
    const d = RIG.F.scale(loc.x).add(Y.scale(loc.y)).add(RIG.S.scale(loc.z)).normalize();
    const up = Y.sub(d.scale(d.y)).normalize();
    setMeshFrame(L.mesh, L.pos, d, up.length() > 0.01 ? up : RIG.F);
  }
}

// What counts as solid besides the ground: rock walls, roofs, portals, bridges, the rig.
const structureProbe = meshProbe([...segments.filter(Boolean).flatMap((sg) => sg.meshes.filter((m) => m.faces.length && m.faces.length < 20000 && !m._rail)), rigMesh]);

/** Ray against the ground: distance, or null. */
function groundRay(o, d, max) {
  let t = 0, prevT = 0, prevGap = o.y - heightAt(o.x, o.z);
  if (prevGap <= 0) return 0;
  const flat = Math.hypot(d.x, d.z);
  while (t < max) {
    const step = clamp(prevGap / (1.5 + 3 * flat - Math.min(0, d.y) * 0), 0.35, 60);
    t = Math.min(max, t + step);
    const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t, gap = y - heightAt(x, z);
    if (gap <= 0) {
      let lo = prevT, hi = t; // refine
      for (let k = 0; k < 10; k++) {
        const mid = (lo + hi) / 2, g = o.y + d.y * mid - heightAt(o.x + d.x * mid, o.z + d.z * mid);
        if (g > 0) lo = mid; else hi = mid;
      }
      return hi;
    }
    prevT = t; prevGap = gap;
    if (t >= max) break;
  }
  return null;
}
/** The world's "is there rock here" probe (same shape as meshProbe): ground + structures. */
function worldSolidFn(o, d, max) {
  const a = groundRay(o, d, max), b = structureProbe(o, d, max);
  return a == null ? b : b == null ? a : Math.min(a, b);
}
const worldSolid = worldSolidFn;
const grappleSolid = worldSolidFn;
const worldStorm = true; // the whole level is in a snowstorm

// =============================================================================
// Streaming terrain pieces around the camera.
// =============================================================================
const LOD0_R = 1050, LOD1_R = 3300;
const SUN = new Point(-0.86, 0.15, 0.49).normalize(); // toward the low dusk sun
scene.lightDirection = SUN;

// The giant ship: placed so its shadow falls across the middle of the pass.
const GIANT = (() => {
  const T = track.frameAt(16200).position; // the Varn Spiral
  const alt = 3300;
  const k = (alt - T.y) / SUN.y;
  const center = T.add(SUN.scale(k));
  const axis = new Point(SUN.z, 0, -SUN.x).normalize(); // long side across the sunlight
  return { center, axis, half: [6500, 2200, 1500] }; // half length, half width, half height (13 km long)
})();
/** Is point p in the giant ship's shadow? (ray toward the sun vs. an ellipsoid) */
function inShipShadow(p) {
  const G = GIANT, A = G.axis, B = new Point(-A.z, 0, A.x), C = Y;
  const o = p.sub(G.center);
  const ol = [o.dot(A) / G.half[0], o.dot(B) / G.half[1], o.dot(C) / G.half[2]];
  const dl = [SUN.dot(A) / G.half[0], SUN.dot(B) / G.half[1], SUN.dot(C) / G.half[2]];
  const a = dl[0] ** 2 + dl[1] ** 2 + dl[2] ** 2, b = 2 * (ol[0] * dl[0] + ol[1] * dl[1] + ol[2] * dl[2]);
  const c = ol[0] ** 2 + ol[1] ** 2 + ol[2] ** 2 - 1, disc = b * b - 4 * a * c;
  return disc > 0 && (-b + Math.sqrt(disc)) > 0;
}

const shadeCache = new Map();
function faceStyle(fill, shadow) {
  if (!shadow) return st(fill);
  let s = shadeCache.get(fill);
  if (!s) {
    const c = parseColor(fill);
    const k = (v, b) => Math.round(v * 0.52 + b);
    shadeCache.set(fill, (s = st(`rgb(${k(c.r, 4)},${k(c.g, 6)},${k(c.b, 18)})`)));
  }
  return s;
}
function groundColor(ny, h, x, z) {
  const n = vnoise(x / 45, z / 45, 31), fine = hash2(Math.floor(x / 8), Math.floor(z / 8), 31);
  if (ny > 0.83 - n * 0.08) return SNOW[fine < 0.55 ? 0 : fine < 0.85 ? 1 : 2];
  if (ny > 0.7) return fine < 0.5 ? "#cfcad6" : "#c4c0cc";
  // Rock in layers (strata), wobbling a little.
  const band = Math.floor(h / 9 + vnoise(x / 90, z / 90, 32) * 4);
  return ROCK[Math.floor(hash2(band, 0, 33) * ROCK.length)];
}

/** Builds one terrain piece. lod 0: 8 m grid from the height tile (+ trees); lod 1: 32 m grid. */
function buildChunk(i, j, lod) {
  const step = lod === 0 ? GRID : 32, n = TILE / step + 1;
  const m = new Mesh([], st(SNOW[0]));
  const x0 = i * TILE, z0 = j * TILE;
  let tile = null;
  const H = new Float32Array(n * n);
  if (lod === 0) { tile = getTile(i, j); H.set(tile.h); }
  else for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) H[a * n + b] = groundAt(x0 + a * step, z0 + b * step);
  const pts = new Array(n * n);
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) pts[a * n + b] = new Point(x0 + a * step, H[a * n + b], z0 + b * step);
  const skip = (a, b) => {
    if (!tile) return false;
    const ks = [a * n + b, (a + 1) * n + b, a * n + b + 1, (a + 1) * n + b + 1];
    for (const k of ks) {
      const py = tile.pY[k];
      if (py === py) { // not NaN: a tunnel mouth is here
        const hs = ks.map((q) => H[q]), lo = Math.min(...hs), hi = Math.max(...hs);
        if (lo < py + 13 && hi > py - 2) return true;
      }
    }
    return false;
  };
  for (let a = 0; a < n - 1; a++) for (let b = 0; b < n - 1; b++) {
    if (skip(a, b)) continue;
    const p00 = pts[a * n + b], p10 = pts[(a + 1) * n + b], p01 = pts[a * n + b + 1], p11 = pts[(a + 1) * n + b + 1];
    for (const tri of [[p00, p11, p10], [p00, p01, p11]]) {
      const e1 = tri[1].sub(tri[0]), e2 = tri[2].sub(tri[0]), nrm = e1.cross(e2).normalize();
      const ny = Math.abs(nrm.y);
      const cx = (tri[0].x + tri[1].x + tri[2].x) / 3, cy = (tri[0].y + tri[1].y + tri[2].y) / 3, cz = (tri[0].z + tri[1].z + tri[2].z) / 3;
      const fill = groundColor(ny, cy, cx, cz);
      m.faces.push({ points: tri, style: faceStyle(fill, inShipShadow(new Point(cx, cy, cz))) });
    }
  }
  // Skirts: short walls down along the edges, hiding cracks next to coarser pieces.
  // Each skirt takes the colour of the ground cell beside it, so a crack never shows as a line.
  const cellStyle = (a, b) => {
    const p00 = pts[a * n + b], p10 = pts[(a + 1) * n + b], p11 = pts[(a + 1) * n + b + 1];
    const nrm = p11.sub(p00).cross(p10.sub(p00)).normalize();
    const cx = (p00.x + p10.x + p11.x) / 3, cy = (p00.y + p10.y + p11.y) / 3, cz = (p00.z + p10.z + p11.z) / 3;
    return faceStyle(groundColor(Math.abs(nrm.y), cy, cx, cz), inShipShadow(new Point(cx, cy, cz)));
  };
  const edge = (ka, kb, ca, cb) => { const A = pts[ka], B = pts[kb]; m.faces.push({ points: [A, B, B.sub(Y.scale(40)), A.sub(Y.scale(40))], style: cellStyle(ca, cb) }); };
  for (let k = 0; k < n - 1; k++) {
    edge(k * n, (k + 1) * n, k, 0); edge((k + 1) * n + n - 1, k * n + n - 1, k, n - 2);
    edge(k + 1, k, 0, k); edge((n - 1) * n + k, (n - 1) * n + k + 1, n - 2, k);
  }
  if (lod === 0) addTrees(m, tile, x0, z0);
  let ymin = Infinity, ymax = -Infinity;
  for (const p of pts) { ymin = Math.min(ymin, p.y); ymax = Math.max(ymax, p.y); }
  m.cullSphere = { center: new Point(x0 + TILE / 2, (ymin + ymax) / 2, z0 + TILE / 2), radius: Math.hypot(TILE * 0.71, (ymax - ymin) / 2 + 40) };
  return m.changed();
}

/** Pine trees on gentle, not-too-high ground, away from the rail and the river. */
function addTrees(m, tile, x0, z0) {
  const trunk = st("#3a2c26"), dark = st("#26402f"), mid = st("#2f4a37"), snowy = st("#dfe5ea");
  const spacing = 17;
  for (let gx = 0; gx < TILE; gx += spacing) for (let gz = 0; gz < TILE; gz += spacing) {
    const x = x0 + gx + hash2(x0 + gx, z0 + gz, 41) * spacing, z = z0 + gz + hash2(x0 + gx, z0 + gz, 42) * spacing;
    const fa = (x - x0) / GRID, fb = (z - z0) / GRID, a = Math.min(TN - 2, Math.floor(fa)), b = Math.min(TN - 2, Math.floor(fb));
    const k = a * TN + b;
    if (tile.dT[k] < 38 || tile.dR[k] < 4 || tile.pY[k] === tile.pY[k]) continue;
    const h00 = tile.h[k], h10 = tile.h[k + TN], h01 = tile.h[k + 1];
    const slope = Math.hypot(h10 - h00, h01 - h00) / GRID;
    if (slope > 0.75) continue;
    const h = heightAtTile(tile, x - tile.i * TILE, z - tile.j * TILE);
    const treeline = regional(x, z) + 260 + vnoise(x / 400, z / 400, 5) * 120;
    if (h > treeline) continue;
    const density = vnoise(x / 180, z / 180, 6);
    if (density < 0.42 - (treeline - h) / 2500) continue;
    const size = 0.8 + hash2(Math.floor(x), Math.floor(z), 43) * 0.7;
    tree(m, new Point(x, h, z), size, trunk, dark, mid, snowy, inShipShadow(new Point(x, h + 6, z)));
  }
}
function heightAtTile(t, lx, lz) {
  const fx = lx / GRID, fz = lz / GRID;
  const a = Math.min(TN - 2, Math.max(0, Math.floor(fx))), b = Math.min(TN - 2, Math.max(0, Math.floor(fz))), u = fx - a, v = fz - b, h = t.h;
  const h00 = h[a * TN + b], h10 = h[(a + 1) * TN + b], h01 = h[a * TN + b + 1], h11 = h[(a + 1) * TN + b + 1];
  return u >= v ? h00 + (h10 - h00) * u + (h11 - h10) * v : h00 + (h11 - h01) * u + (h01 - h00) * v;
}
function tree(m, p, size, trunk, dark, mid, snowy, shadow) {
  const S = 5, rot = (p.x * 0.37 + p.z * 0.61) % 6.28;
  const ring = (y, r) => Array.from({ length: S }, (_, i) => { const a = rot + (i / S) * Math.PI * 2; return new Point(p.x + Math.cos(a) * r, p.y + y, p.z + Math.sin(a) * r); });
  const sh = (s) => (shadow ? faceStyle(s.fill, true) : s);
  const t0 = ring(-1, 0.45 * size), t1 = ring(2.2 * size, 0.45 * size);
  for (let i = 0; i < S; i++) m.faces.push({ points: [t0[i], t0[(i + 1) % S], t1[(i + 1) % S], t1[i]], style: sh(trunk) });
  const tiers = [[1.6, 3.4, 6.2], [4.6, 2.6, 9.0], [7.4, 1.7, 11.6]];
  tiers.forEach(([y0, r, top], ti) => {
    const base = ring(y0 * size, r * size), apex = new Point(p.x, p.y + top * size, p.z);
    for (let i = 0; i < S; i++) {
      const lowSnow = ti === 2 || (i + ti) % 2 === 0;
      m.faces.push({ points: [base[i], base[(i + 1) % S], apex], style: sh(ti === 2 ? snowy : lowSnow ? mid : dark) });
    }
  });
}

let streamFrom = null;
/** Called every frame: stream terrain in/out, show nearby structures, move the sky. */
function worldUpdate(dt, camera) {
  camera.far = 60000;
  const cp = camera.position;
  // Structures along the rail: only the near ones.
  for (const sg of segments) if (sg) {
    const near = Math.hypot(sg.center.x - cp.x, sg.center.z - cp.z) < 4200;
    for (const m of sg.meshes) m.visible = near;
  }
  for (const m of rivers) m.visible = Math.hypot(m.cullSphere.center.x - cp.x, m.cullSphere.center.z - cp.z) < 4000;
  streamTerrain(cp, 7);
  updateSky(camera);
  updateRig(dt, camera);
}
function streamTerrain(cp, budgetMs) {
  const t0 = performance.now();
  const ci = Math.floor(cp.x / TILE), cj = Math.floor(cp.z / TILE), R = Math.ceil(LOD1_R / TILE) + 1;
  const want = [];
  for (let i = ci - R; i <= ci + R; i++) for (let j = cj - R; j <= cj + R; j++) {
    const dx = (i + 0.5) * TILE - cp.x, dz = (j + 0.5) * TILE - cp.z, d = Math.hypot(dx, dz);
    if (d > LOD1_R) continue;
    const key = chunkKey(i, j), have = chunks.get(key);
    let lod = d < LOD0_R ? 0 : 1;
    if (have && have.lod === 0 && d < LOD0_R + 200) lod = 0; // a little stickiness
    if (!have || have.lod !== lod) want.push({ i, j, lod, d, key, have });
  }
  want.sort((a, b) => (a.have ? 1 : 0) - (b.have ? 1 : 0) || a.d - b.d);
  for (const w of want) {
    if (performance.now() - t0 > budgetMs) break;
    const mesh = buildChunk(w.i, w.j, w.lod);
    if (w.have) scene.dispose(w.have.mesh);
    scene.add(mesh);
    chunks.set(w.key, { i: w.i, j: w.j, lod: w.lod, mesh });
  }
  for (const [key, c] of chunks) {
    const d = Math.hypot((c.i + 0.5) * TILE - cp.x, (c.j + 0.5) * TILE - cp.z);
    if (d > LOD1_R + 500) { scene.dispose(c.mesh); chunks.delete(key); }
  }
}

// =============================================================================
// Sky: dusk dome, the sun, the giant ship, snow, light rays.
// =============================================================================
const skyDome = (() => {
  const m = new Mesh([], st("#555"));
  m.sky = true; m.fog = false;
  const R = 20000, AZ = 40, EL = [-90, -6, 0, 2, 4, 6, 9, 12, 16, 21, 27, 35, 45, 58, 72, 90];
  const sunAz = Math.atan2(SUN.z, SUN.x);
  const col = (az, el) => {
    // Warm glow toward the sun near the horizon, stormy mauve-grey elsewhere, dark above.
    const da = Math.abs(((az - sunAz + Math.PI * 3) % (Math.PI * 2)) - Math.PI); // 0 = toward the sun
    const toward = Math.pow(Math.max(0, Math.cos(da)), 3);
    // At the horizon the sky is exactly the fog colour (so far mountains melt into it),
    // warming toward the sun a few degrees up, darkening toward the top.
    const fogc = [157, 147, 160];
    const warm = [157 + 95 * toward, 147 + 45 * toward, 160 - 55 * toward];
    const zen = [50, 50, 70];
    const w = smooth(1, 9, el) * (1 - smooth(14, 40, el) * 0.6);
    const k = Math.pow(Math.max(0, el) / 90, 0.6);
    const c = fogc.map((f, i) => { const h = f + (warm[i] - f) * w; return Math.round(h + (zen[i] - h) * k); });
    if (el < 1) return FOG_COLOR;
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  };
  for (let a = 0; a < AZ; a++) for (let e = 0; e + 1 < EL.length; e++) {
    const a0 = (a / AZ) * Math.PI * 2, a1 = ((a + 1) / AZ) * Math.PI * 2, e0 = EL[e] * DEG, e1 = EL[e + 1] * DEG;
    const P = (az, el) => new Point(Math.cos(az) * Math.cos(el) * R, Math.sin(el) * R, Math.sin(az) * Math.cos(el) * R);
    const mid = col((a0 + a1) / 2, (EL[e] + EL[e + 1]) / 2);
    m.faces.push({ points: [P(a0, e0), P(a0, e1), P(a1, e1), P(a1, e0)], style: st(mid, { shade: false }) });
  }
  // Sun: a bright disc with a soft glow (see-through rings).
  const sp = SUN.scale(19000), sa = SUN.cross(Y).normalize(), sb = sa.cross(SUN).normalize();
  const disc = (r, fill) => {
    const pts = Array.from({ length: 20 }, (_, i) => { const t = (i / 20) * Math.PI * 2; return sp.add(sa.scale(Math.cos(t) * r)).add(sb.scale(Math.sin(t) * r)); });
    m.faces.push({ points: pts, style: st(fill, { shade: false }) });
  };
  disc(2600, "rgba(255,190,90,0.16)");
  disc(1500, "rgba(255,205,110,0.28)");
  disc(700, "rgba(255,226,150,0.65)");
  disc(330, "#fff3c8");
  return m.changed();
})();
scene.add(skyDome);

/** The Theocracy's giant ship: a vast dark wedge-cathedral hanging in the sky. */
const giantShip = (() => {
  const b = new CarBuilder("#1d1c24");
  const hull = "#1d1c24", dark = "#141319", rib = "#2a2832", glowA = { fill: "#ff7a3a", shade: false }, glowB = { fill: "#ffd27a", shade: false };
  const L = GIANT.half[0], W = GIANT.half[1], Hh = GIANT.half[2];
  // Main hull: lofted sections along X (the long axis), pointed at both ends.
  const sec = (w, h) => [[-h * 0.55, -w * 0.25], [-h * 0.55, w * 0.25], [-h * 0.1, w], [h * 0.35, w * 0.7], [h * 0.55, w * 0.18], [h * 0.55, -w * 0.18], [h * 0.35, -w * 0.7], [-h * 0.1, -w]];
  const xs = [-1, -0.82, -0.5, -0.1, 0.3, 0.65, 0.9, 1].map((t) => t * L);
  const ws = [0.05, 0.55, 0.9, 1, 0.95, 0.75, 0.4, 0.04].map((t) => t * W);
  const hs = [0.1, 0.6, 0.9, 1, 1, 0.85, 0.5, 0.08].map((t) => t * Hh);
  for (let k = 0; k + 1 < xs.length; k++) b.loft(sec(ws[k], hs[k]), xs[k], sec(ws[k + 1], hs[k + 1]), xs[k + 1], k % 2 ? hull : rib, { capA: k === 0, capB: k === xs.length - 2 });
  // Spires and towers on top (cathedral), fins below.
  for (let k = -5; k <= 5; k++) {
    const x = k * L * 0.13, w = 140 + (5 - Math.abs(k)) * 40, h = 500 + (5 - Math.abs(k)) * 260, y0 = Hh * 0.45;
    const sp = [[y0, -w], [y0, w], [y0 + h * 0.7, w * 0.4], [y0 + h, 0], [y0 + h * 0.7, -w * 0.4]];
    b.loft(sp, x - w, sp, x + w, dark);
  }
  for (const z of [-0.55, 0.55]) b.box(-L * 0.6, L * 0.45, -Hh * 0.95, -Hh * 0.5, z * W - 60, z * W + 60, dark);
  // The keel: a long blade hanging under the middle.
  b.loft([[-Hh * 0.5, -W * 0.2], [-Hh * 0.5, W * 0.2], [-Hh * 1.25, 0]], -L * 0.7, [[-Hh * 0.5, -W * 0.2], [-Hh * 0.5, W * 0.2], [-Hh * 1.25, 0]], L * 0.5, rib);
  // Lights: rows of glowing ports, the engines.
  for (let k = -12; k <= 12; k++) for (const z of [-1, 1]) {
    const x = k * L * 0.065, w = W * 0.97 * (1 - Math.pow(Math.abs(k) / 14, 2));
    b.box(x - 40, x + 40, -Hh * 0.12, -Hh * 0.04, z * w - 4, z * w + 4, k % 3 ? glowA : glowB);
  }
  for (const z of [-0.3, 0, 0.3]) b.box(-L * 1.0, -L * 0.95, -Hh * 0.2, Hh * 0.15, z * W - 70, z * W + 70, { fill: "#ff5a2a", shade: false });
  const m = b.mesh;
  m.fog = true; m.fogScale = 0.018; // a little haze, 30 km away
  setMeshFrame(m, GIANT.center, GIANT.axis, Y);
  return m.changed();
})();
scene.add(giantShip);

function updateSky(camera) {
  skyDome.position.copy(camera.position);
}

// Snow: a box of streaks that follows the camera (storm wind).
const flakes = Array.from({ length: 1500 }, (_, i) => new Point((hash2(i, 11) - 0.5) * 140, (hash2(i, 12) - 0.5) * 100, (hash2(i, 13) - 0.5) * 140));
const wind = new Point(17, -11, 7);
function drawSnow(camera, dt, paused = false) {
  const cp = camera.position;
  const wrap = (v, c, half) => (((v - c + half) % (2 * half)) + 2 * half) % (2 * half) + c - half;
  // No snow inside the ship's hull, or around you when you're inside a train car.
  const sp = typeof ship !== "undefined" && ship.position ? ship.position : null;
  const inCar = typeof crew !== "undefined" && crew && !crew.hidden && crew.plat && crew.plat.kind === "inside";
  scene.beginPath();
  for (const f of flakes) {
    if (!paused) { f.x += wind.x * dt; f.y += wind.y * dt; f.z += wind.z * dt; }
    f.x = wrap(f.x, cp.x, 70); f.y = wrap(f.y, cp.y, 50); f.z = wrap(f.z, cp.z, 70);
    if (sp && (f.x - sp.x) ** 2 + (f.y - sp.y) ** 2 + (f.z - sp.z) ** 2 < 100) continue;
    if (inCar && (f.x - cp.x) ** 2 + (f.y - cp.y) ** 2 + (f.z - cp.z) ** 2 < 49) continue;
    scene.moveTo(f.x, f.y, f.z);
    scene.lineTo(f.x + wind.x * 0.05, f.y + wind.y * 0.05, f.z + wind.z * 0.05);
  }
  scene.stroke({ stroke: "rgba(255,255,255,0.8)", lineWidth: 2 });
}
const stormHaze = 0.05; // whiteout tint over the screen during the storm (fog does most of it here)

// ---- crazy yellow and black light rays around the giant ship ------------------
/** Drawn over the 3D view (2D overlay), before the HUD. */
function worldOverlay(ctx, W, H, camera) {
  const sunPos = camera.position.add(SUN.scale(20000));
  const p = camera.project(sunPos, W, H);
  const facing = camera.forward.dot(SUN);
  if (!p || facing < -0.2) return;
  const shadowed = inShipShadow(camera.position);
  // Strongest looking straight at the sun, and inside the giant ship's shadow.
  const strength = Math.pow(clamp((facing + 0.2) / 1.2, 0, 1), 2.2) * (shadowed ? 1 : 0.55);
  if (strength < 0.02) return;
  const t = performance.now() / 1000, R = Math.hypot(W, H) * 1.3, n = 34;
  ctx.save();
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + Math.sin(t * 0.05 + k) * 0.03 + t * 0.008;
    const w = (0.035 + hash2(k, 5, 51) * 0.06) * (1 + 0.25 * Math.sin(t * 0.7 + k * 2.1));
    const dark = k % 2 === 1;
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, R * (0.5 + hash2(k, 6, 52) * 0.5));
    if (dark) { g.addColorStop(0, `rgba(12,8,16,${0.36 * strength})`); g.addColorStop(0.6, `rgba(12,8,16,${0.12 * strength})`); g.addColorStop(1, "rgba(12,8,16,0)"); }
    else { g.addColorStop(0, `rgba(255,214,90,${0.24 * strength})`); g.addColorStop(0.45, `rgba(255,170,60,${0.1 * strength})`); g.addColorStop(1, "rgba(255,160,60,0)"); }
    ctx.globalCompositeOperation = dark ? "source-over" : "lighter";
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(p.x, p.y);
    ctx.arc(p.x, p.y, R, a - w, a + w);
    ctx.closePath(); ctx.fill();
  }
  // Glow around the sun.
  ctx.globalCompositeOperation = "lighter";
  const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, Math.min(W, H) * 0.45);
  g.addColorStop(0, `rgba(255,220,140,${0.5 * strength})`); g.addColorStop(1, "rgba(255,200,120,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

// =============================================================================
// Where the ship starts: ahead of the train, off to the open side, looking back
// at the track so you see the train coming.
// =============================================================================
function worldSpawn() {
  const s = Math.min(track.length - 10, train.distance + 380);
  const f = track.frameAt(s), L = flatLeft(f);
  let best = null;
  for (const sgn of [1, -1]) {
    const p = f.position.add(L.scale(70 * sgn));
    const g = groundAt(p.x, p.z);
    if (!best || g < best.g) best = { p, g };
  }
  const y = Math.max(best.p.y, best.g) + 45;
  const back = f.forward.scale(-1);
  return { position: new Point(best.p.x, y, best.p.z), yaw: Math.atan2(-back.x, -back.z) / DEG };
}

// Warm up: the terrain around where the game starts.
console.time("level1: first terrain");
{
  const sp = worldSpawn().position;
  for (let k = 0; k < 6; k++) streamTerrain(sp, 400);
}
console.timeEnd("level1: first terrain");
