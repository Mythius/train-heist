// =============================================================================
// test-world.js — a small test world shared by the test pages
// (train-test.html, ship-test.html). The real mountains / track network come
// from the world code; this gives the train a rail on a cliff face, a cave-mouth
// overhang to flip under, the train itself, and snow.
// Defines: canvas, scene, track, train, cliff, ground, params, drawSnow(...)
// =============================================================================

const canvas = document.getElementById("view");
const fit = () => { canvas.width = innerWidth; canvas.height = innerHeight; };
fit();
addEventListener("resize", () => { if (!document.fullscreenElement) fit(); });

const scene = new Scene(canvas);
scene.background = "#a9b8c6";
scene.lightDirection = new Point(0.45, 0.8, 0.35).normalize();
scene.ambient = 0.55;

// Deterministic "random" so the scenery is the same every load.
const hash = (i, j) => { const h = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return h - Math.floor(h); };
const Y = new Point(0, 1, 0);

// -----------------------------------------------------------------------------
// Test layout: a rounded-rectangle loop on a mountainside. Long straights,
// tight corners (→ full 45° lean), and a flip section under an overhang.
// -----------------------------------------------------------------------------
function testTrackPoints() {
  const A = 450, B = 260, rc = 130;
  const dense = [];
  const line = (x0, z0, x1, z1) => {
    const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 5);
    for (let i = 0; i < n; i++) dense.push([x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n]);
  };
  const arc = (cx, cz, a0, a1) => {
    const n = Math.ceil((Math.abs(a1 - a0) * DEG * rc) / 5);
    for (let i = 0; i < n; i++) {
      const a = (a0 + ((a1 - a0) * i) / n) * DEG;
      dense.push([cx + Math.cos(a) * rc, cz + Math.sin(a) * rc]);
    }
  };
  line(-(A - rc), -B, A - rc, -B);
  arc(A - rc, -(B - rc), -90, 0);
  line(A, -(B - rc), A, B - rc);
  arc(A - rc, B - rc, 0, 90);
  line(A - rc, B, -(A - rc), B);
  arc(-(A - rc), B - rc, 90, 180);
  line(-A, B - rc, -A, -(B - rc));
  arc(-(A - rc), -(B - rc), 180, 270);

  // Distance along the dense outline.
  const dist = [0];
  for (let i = 1; i < dense.length; i++) {
    dist.push(dist[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  }
  const P = dist[dist.length - 1];

  // No roll here: the track works out where to flip by feeling the rock.
  const points = [];
  for (let s = 0, k = 0; s < P - 20; s += 40) {
    while (k < dist.length - 1 && dist[k + 1] < s) k++;
    const [x, z] = dense[k];
    const y = 130 + 22 * Math.sin((2 * Math.PI * s) / P + 1) + 6 * Math.sin((6 * Math.PI * s) / P);
    points.push({ x, y, z });
  }
  return points;
}

const points = testTrackPoints();
// Layout-only track (no probe yet) — the scenery is built along it, then the real
// track is made from the same points WITH a probe, so it can feel that scenery.
const layout = new Track(points, { loop: true });
const side = layout.insideSide; // the mountain is on the inside of the loop
const WALL = 7.5, CEILING = 7.2;

// The overhang: on the first straight the cliff wall falls far back into a cave
// mouth, leaving only a rock roof over the rail. Nothing is mounted by hand.
const ALCOVE_FROM = 190, ALCOVE_TO = 430, ALCOVE_DEPTH = 45, ROOF_EXTRA = 20;
const setback = (s) => {
  const ramp = 16;
  if (s < ALCOVE_FROM - ramp || s > ALCOVE_TO + ramp) return 0;
  if (s < ALCOVE_FROM) return ((s - (ALCOVE_FROM - ramp)) / ramp) * ALCOVE_DEPTH;
  if (s > ALCOVE_TO) return ((ALCOVE_TO + ramp - s) / ramp) * ALCOVE_DEPTH;
  return ALCOVE_DEPTH;
};
const hasRoof = (s) => s >= ALCOVE_FROM - ROOF_EXTRA && s <= ALCOVE_TO + ROOF_EXTRA;

// -----------------------------------------------------------------------------
// Cliff face along the inside of the loop, with the cave mouth + rock roof.
// -----------------------------------------------------------------------------
function buildCliff(step = 8) {
  const mesh = new Mesh([], normalizeStyle({ fill: "#646a71" }));
  const rock = ["#8a929c", "#959ca5", "#a0a7af", "#828a94"].map((f) => normalizeStyle({ fill: f }));
  const snow = normalizeStyle({ fill: "#eef3f7" });
  const darkRock = normalizeStyle({ fill: "#6d757e" });
  const rows = [[-150, 9], [-60, 3.5], [-28, 1.5], [-8, 0], [8, 0], [22, 1.2], [34, 3]]; // [height, inset]
  const sign = side === "left" ? -1 : 1;
  const n = Math.ceil(layout.length / step);

  const cols = [];
  for (let i = 0; i < n; i++) {
    const s = i * step;
    const f = layout.frameAt(s);
    const flat = new Point(f.baseRight.x, 0, f.baseRight.z).normalize().scale(sign); // toward the rock
    const base = f.position, back = setback(s);
    const col = rows.map(([h, inset], r) => {
      const jit = inset ? (hash(i, r) - 0.5) * 2.4 : 0;
      return base.add(flat.scale(WALL + back + inset + jit)).add(Y.scale(h));
    });
    const top = col[col.length - 1].add(flat.scale(40)).add(Y.scale(4));
    const inner = base.add(flat.scale(WALL + back)).add(Y.scale(CEILING));
    const outer = base.sub(flat.scale(14)).add(Y.scale(CEILING));
    cols.push({ col, top, over: hasRoof(s), inner, outer, innerTop: inner.add(Y.scale(14)), outerTop: outer.add(Y.scale(9)) });
  }

  for (let i = 0; i < n; i++) {
    const a = cols[i], b = cols[(i + 1) % n];
    for (let r = 0; r < rows.length - 1; r++) {
      const snowy = r >= rows.length - 2 && hash(i, r + 9) > 0.55;
      mesh.faces.push({
        points: [a.col[r], b.col[r], b.col[r + 1], a.col[r + 1]],
        style: snowy ? snow : rock[Math.floor(hash(i, r) * rock.length)],
      });
    }
    mesh.faces.push({ points: [a.col[rows.length - 1], b.col[rows.length - 1], b.top, a.top], style: snow });

    if (a.over && b.over) {
      mesh.faces.push({ points: [a.inner, b.inner, b.outer, a.outer], style: darkRock });   // roof underside
      mesh.faces.push({ points: [a.outer, b.outer, b.outerTop, a.outerTop], style: rock[i % 4] }); // lip
      mesh.faces.push({ points: [a.innerTop, b.innerTop, b.outerTop, a.outerTop], style: snow });   // snowy top
    }
    if (a.over !== b.over) { // end caps of the roof
      const c = a.over ? a : b;
      mesh.faces.push({ points: [c.inner, c.outer, c.outerTop, c.innerTop], style: rock[1] });
    }
  }
  return mesh.changed();
}

// Far-away snowy peaks so it doesn't look like the edge of the world.
function buildPeaks() {
  const mesh = new Mesh([], normalizeStyle({ fill: "#7d8794" }));
  const snow = normalizeStyle({ fill: "#eef2f6" });
  for (let k = 0; k < 18; k++) {
    const ang = (k / 18) * Math.PI * 2 + hash(k, 1) * 0.3;
    const dist = 1900 + hash(k, 2) * 900;
    const cx = Math.cos(ang) * dist, cz = Math.sin(ang) * dist;
    const h = 450 + hash(k, 3) * 550, r = 380 + hash(k, 4) * 360;
    const sides = 6, rot = hash(k, 5) * 6;
    const ring = (y, rad) => Array.from({ length: sides }, (_, i) => {
      const a = rot + (i / sides) * Math.PI * 2;
      return new Point(cx + Math.cos(a) * rad, y, cz + Math.sin(a) * rad);
    });
    const base = ring(0, r), mid = ring(h * 0.55, r * 0.45), apex = new Point(cx, h, cz);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      mesh.faces.push({ points: [base[i], base[j], mid[j], mid[i]] });
      mesh.faces.push({ points: [mid[i], mid[j], apex], style: snow });
    }
  }
  return mesh.changed();
}

const ground = scene.add(new Platform({ position: [0, 0, 0], width: 7000, depth: 7000, tileSize: 500, fill: "#e6edf2", fill2: "#dfe7ee" }));
const peaks = scene.add(buildPeaks());
const cliff = scene.add(buildCliff());

// The real track: feels the cliff + ground to decide wall / ceiling / pillar mounts
// and where to turn upside down.
const track = new Track(points, { loop: true, probe: meshProbe([cliff, ground]) });
const rail = scene.add(buildRailMesh(track));
const supports = scene.add(buildSupportsMesh(track));

// -----------------------------------------------------------------------------
// Ski hill: a long snow run off the outside of the east straight (x = 450), from
// just below the rail down to the valley floor. Steep at the top, easing out,
// with a few rollers (jumps) in the middle and raised edges.
// HILL.top = { position, forward } — the start, for "go to the hill" keys.
// -----------------------------------------------------------------------------
function buildSkiHill() {
  const X0 = 457, HALF = 45, LEN = 680, STEP = 6;
  // Top: a little below the lowest bit of rail beside the hill.
  let railY = Infinity;
  for (let s = 0; s < track.length; s += 4) {
    const p = track.frameAt(s).position;
    if (Math.abs(p.x - 450) < 15 && Math.abs(p.z) < HALF + 10) railY = Math.min(railY, p.y);
  }
  const topY = railY - 3;
  // Slope angle along the run (degrees), then integrate the drop and scale it to fit.
  const smooth = (a, b, t) => { const k = Math.max(0, Math.min(1, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
  const angle = (d) => 44 * (1 - smooth(30, 560, d));
  const raw = [0];
  for (let d = STEP; d <= LEN; d += STEP) raw.push(raw[raw.length - 1] + Math.tan(angle(d - STEP / 2) * DEG) * STEP);
  const k = topY / raw[raw.length - 1];
  const roller = (d) => (d > 230 && d < 470 ? 3.2 * Math.sin((2 * Math.PI * (d - 230)) / 60) * Math.sin((Math.PI * (d - 230)) / 240) : 0);
  const heightAt = (i, z) => Math.max(0, topY - raw[i] * k + roller(i * STEP) + 2.5 * (z / HALF) ** 2);

  const mesh = new Mesh([], normalizeStyle({ fill: "#eef3f7" }));
  const snowA = normalizeStyle({ fill: "#eef3f7" }), snowB = normalizeStyle({ fill: "#e2e9f0" });
  const rock = normalizeStyle({ fill: "#7d858e" });
  const zs = [-HALF, -30, -15, 0, 15, 30, HALF];
  const P = (i, z) => new Point(X0 + i * STEP, heightAt(i, z), z);
  const rows = raw.length;
  for (let i = 0; i + 1 < rows; i++) {
    for (let j = 0; j + 1 < zs.length; j++) {
      mesh.faces.push({ points: [P(i, zs[j]), P(i, zs[j + 1]), P(i + 1, zs[j + 1]), P(i + 1, zs[j])], style: (i + j) % 2 ? snowA : snowB });
    }
    // Rock sides down to the valley floor.
    for (const z of [-HALF, HALF]) {
      const a = P(i, z), b = P(i + 1, z);
      if (a.y > 0.05 || b.y > 0.05) mesh.faces.push({ points: [a, b, new Point(b.x, 0, z), new Point(a.x, 0, z)], style: rock });
    }
  }
  // Front face under the start.
  mesh.faces.push({ points: [...zs.map((z) => P(0, z)), new Point(X0, 0, HALF), new Point(X0, 0, -HALF)], style: rock });
  mesh.changed();

  // Orange marker poles down both edges (they show how fast you're going).
  const poles = new Mesh([], normalizeStyle({ fill: "#ff7a2f" }));
  for (let i = 4; i < rows; i += 6) {
    for (const z of [-HALF + 3, HALF - 3]) {
      const b = P(i, z), w = 0.12, h = 1.8;
      const c = [[-w, -w], [w, -w], [w, w], [-w, w]].map(([dx, dz]) => new Point(b.x + dx, b.y, b.z + dz));
      for (let q = 0; q < 4; q++) {
        const a0 = c[q], a1 = c[(q + 1) % 4];
        poles.faces.push({ points: [a0, a1, a1.add(Y.scale(h)), a0.add(Y.scale(h))] });
      }
    }
  }
  poles.changed();
  return { mesh, poles, top: { position: P(1, 0).add(Y.scale(0.2)), forward: new Point(1, 0, 0) } };
}
const HILL = buildSkiHill();
const hill = scene.add(HILL.mesh);
scene.add(HILL.poles);

// Everything still in the world that a grapple line can bite into.
const grappleSolid = meshProbe([cliff, ground, hill, rail, supports, HILL.poles, peaks]);

// URL options for testing, e.g. train-test.html?at=330&car=2&paused
const params = new URLSearchParams(location.search);
const train = new Train(track, { speed: 28, distance: Number(params.get("at")) || 0 });
train.addTo(scene);

// -----------------------------------------------------------------------------
// Snow: a box of flakes that follows the camera around. Call every frame
// before scene.drawFrom(camera).
// -----------------------------------------------------------------------------
const flakes = Array.from({ length: 700 }, (_, i) => new Point(
  (hash(i, 11) - 0.5) * 160, (hash(i, 12) - 0.5) * 120, (hash(i, 13) - 0.5) * 160
));
const wind = new Point(5, -7, 2);
function drawSnow(camera, dt, paused = false) {
  camera.update();
  const cp = camera.position;
  const wrap = (v, c, half) => (((v - c + half) % (2 * half)) + 2 * half) % (2 * half) + c - half;
  scene.beginPath();
  for (const f of flakes) {
    if (!paused) { f.x += wind.x * dt; f.y += wind.y * dt; f.z += wind.z * dt; }
    f.x = wrap(f.x, cp.x, 80); f.y = wrap(f.y, cp.y, 60); f.z = wrap(f.z, cp.z, 80);
    scene.moveTo(f.x, f.y, f.z);
    scene.lineTo(f.x + wind.x * 0.04, f.y + wind.y * 0.04, f.z + wind.z * 0.04);
  }
  scene.stroke({ stroke: "rgba(255,255,255,0.85)", lineWidth: 2 });
}
