// =============================================================================
// train-test.js — a small test world for the train (open /train-test.html).
// The real mountains / track network come from the world code; this only gives
// the train a rail on a cliff face, an overhang to flip under, and some snow.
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
scene.add(buildPeaks());
const cliff = scene.add(buildCliff());

// The real track: feels the cliff + ground to decide wall / ceiling / pillar mounts
// and where to turn upside down.
const track = new Track(points, { loop: true, probe: meshProbe([cliff, ground]) });
scene.add(buildRailMesh(track));
scene.add(buildSupportsMesh(track));

// URL options for testing, e.g. train-test.html?at=330&car=2&paused
const params = new URLSearchParams(location.search);
const train = new Train(track, { speed: 28, distance: Number(params.get("at")) || 0 });
train.addTo(scene);

// -----------------------------------------------------------------------------
// Camera, snow, controls, HUD.
// -----------------------------------------------------------------------------
const camera = new Camera();
camera.orbitDistance = Number(params.get("zoom")) || 45;
camera.updownAngleDegrees = -12;
camera.orbitalControls(canvas, { maxDistance: 1500 });

let focus = Math.max(0, Math.min(train.cars.length - 1, (Number(params.get("car")) || 1) - 1));
let paused = params.has("paused"), spin = false;

// Start the camera out over the drop, a little ahead of the watched car, looking back at it.
{
  const car = train.cars[focus];
  const f = track.frameAt(car.centerDistance);
  const out = new Point(f.baseRight.x, 0, f.baseRight.z).normalize().scale(side === "left" ? 1 : -1);
  const dir = out.scale(0.8).add(new Point(f.forward.x, 0, f.forward.z).normalize().scale(0.6));
  camera.orbitAngle = Math.atan2(dir.x, dir.z) / DEG + (Number(params.get("angle")) || 0);
}

const flakes = Array.from({ length: 700 }, (_, i) => new Point(
  (hash(i, 11) - 0.5) * 160, (hash(i, 12) - 0.5) * 120, (hash(i, 13) - 0.5) * 160
));
const wind = new Point(5, -7, 2);

addEventListener("keydown", (e) => {
  if (e.code === "Space") { paused = !paused; e.preventDefault(); }
  if (e.code === "ArrowUp") { train.speed = Math.min(90, train.speed + 4); e.preventDefault(); }
  if (e.code === "ArrowDown") { train.speed = Math.max(0, train.speed - 4); e.preventDefault(); }
  if (e.code === "KeyC") focus = (focus + 1) % train.cars.length;
  if (e.code === "KeyV") spin = !spin;
  if (e.code === "KeyF") scene.toggleFullscreen();
});

let last = performance.now(), fps = 60;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;

  if (!paused) train.update(dt);
  if (spin) camera.orbitAngle += 6 * dt;

  const car = train.cars[focus];
  camera.focusPoint.copy(car.position.add(car.up.scale(3)));

  // Snow: a box of flakes that follows the camera around.
  camera.update();
  const cp = camera.position;
  scene.beginPath();
  for (const f of flakes) {
    if (!paused) {
      f.x += wind.x * dt; f.y += wind.y * dt; f.z += wind.z * dt;
    }
    const wrap = (v, c, half) => (((v - c + half) % (2 * half)) + 2 * half) % (2 * half) + c - half;
    f.x = wrap(f.x, cp.x, 80); f.y = wrap(f.y, cp.y, 60); f.z = wrap(f.z, cp.z, 80);
    scene.moveTo(f.x, f.y, f.z);
    scene.lineTo(f.x + wind.x * 0.04, f.y + wind.y * 0.04, f.z + wind.z * 0.04);
  }
  scene.stroke({ stroke: "rgba(255,255,255,0.85)", lineWidth: 2 });

  scene.drawFrom(camera);

  // HUD
  const ctx = scene.ctx, eng = track.frameAt(train.distance);
  ctx.font = "14px monospace";
  ctx.fillStyle = "rgba(10,14,20,0.55)";
  ctx.fillRect(10, 10, 360, 128);
  ctx.fillStyle = "#e8f6ff";
  const lines = [
    `Speed ${(train.speed * 3.6).toFixed(0)} km/h   ${paused ? "[PAUSED]" : ""}`,
    `Watching car ${focus + 1}/${train.cars.length}: ${car.type}`,
    `Engine roll ${eng.roll.toFixed(0)}°  lean ${eng.lean.toFixed(0)}°  mount: ${(track.mountAt(train.distance) || {}).type}`,
    `Track ${(track.length / 1000).toFixed(2)} km   ${fps.toFixed(0)} fps`,
    `Drag: orbit  Wheel: zoom  C: next car`,
    `Up/Down: speed  Space: pause  V: spin  F: full`,
  ];
  lines.forEach((t, i) => ctx.fillText(t, 20, 32 + i * 19));

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
