// =============================================================================
// level1-route.js — LEVEL 1, THE SNOW PASS: the route of the track.
//
// The track is written like a roller-coaster design: a list of SECTIONS, one
// after another. Each section says how long it is, how much it turns, how high
// the rail is at its end, and what kind of place it runs through. The world
// (level1-world.js) builds the mountains, tunnels, bridges and river around it.
//
// Section fields:
//   name   shown on the hologram map / for testing
//   kind   tunnel  inside a mountain (the ship has to fly over / around)
//          cut     short rock cutting (leads into tunnel mouths)
//          valley  low on the valley floor, short pillars, forest around
//          ledge   bolted to a cliff wall (side = which side the wall is on)
//          overhang under a rock roof: the train flips and hangs upside down
//          canyon  slot canyon, rock walls on both sides
//          ridge   along the top of a knife-edge ridge, drops on both sides
//          summit  across the broad top of a mountain
//          bridge  high bridge over a gorge (one big arch)
//          viaduct long bridge on many arches over a valley
//          approach the flat ground in front of the checkpoint
//   len    metres (or r0 / r1: a spiral from radius r0 to r1, len worked out from turn)
//   turn   degrees, + = left, - = right (spread over the section)
//   y      rail height at the END of the section (metres; the start is START_Y)
//   humps  [count, height]: roller-coaster hills inside the section
//   side   "left" / "right": where the cliff wall is (ledge / overhang)
//   depth  bridge / viaduct: how far down the gorge floor is
// Rivers: offsets must be on the open (drop) side of ledges, never the wall side.
//
// Units: metres. Y up. Driving starts along +X. Left = -Z side.
// Plain JS (no engine needed) so tools can load it too.
// =============================================================================

const ROUTE = {
  START_Y: 300,
  trainSpeed: 28,        // m/s (the train keeps its normal speed)
  trainStart: 1000,      // where the front of the engine is at the start (just inside the gate tunnel's mouth)
  // Where the train reaches the checkpoint: 25 minutes of driving from trainStart.
  get checkpointAt() { return this.trainStart + 25 * 60 * this.trainSpeed; },
};

const SECTIONS = [
  // --- the start: the train bursts out of the mountain into the river valley ---
  { name: "Gate Tunnel",            kind: "tunnel",   len: 1100, turn: 0,    y: 300 },
  { name: "Gate Cut",               kind: "cut",      len: 160,  turn: 0,    y: 296 },
  { name: "River Run",              kind: "valley",   len: 2100, turn: -45,  y: 282, humps: [4, 13] },
  { name: "Riverside Bend",         kind: "valley",   len: 800,  turn: 75,   y: 296 },
  { name: "First Crossing",         kind: "bridge",   len: 560,  turn: -15,  y: 322, depth: 52 },
  // --- up the cliffs above the river ---
  { name: "Cliff Climb",            kind: "ledge",    len: 2300, turn: 38,   y: 545, side: "left" },
  { name: "Upside-Down Gallery",    kind: "overhang", len: 480,  turn: -12,  y: 585, side: "left" },
  { name: "Upper Cliffs",           kind: "ledge",    len: 650,  turn: 22,   y: 630, side: "left" },
  { name: "Spur Cut",               kind: "cut",      len: 130,  turn: 0,    y: 636 },
  { name: "Spur Tunnel",            kind: "tunnel",   len: 950,  turn: -40,  y: 655 },
  { name: "Ridge Cut",              kind: "cut",      len: 130,  turn: 0,    y: 660 },
  // --- the roller coaster on the ridge, then the big drop ---
  { name: "Ridge Coaster",          kind: "ridge",    len: 2500, turn: 25,   y: 705, humps: [5, 34] },
  { name: "The Big Drop",           kind: "ledge",    len: 1250, turn: -55,  y: 385, side: "right" },
  { name: "Gorge Bridge",           kind: "bridge",   len: 820,  turn: -22,  y: 372, depth: 150 },
  // --- the spiral up around Mount Varn, crossing over its own track ---
  { name: "Varn Approach",          kind: "ledge",    len: 520,  turn: 30,   y: 400, side: "left" },
  { name: "Varn Spiral",            kind: "ledge",    r0: 430, r1: 290, turn: 520, y: 770, side: "left" },
  { name: "Spiral Crossover",       kind: "bridge",   len: 460,  turn: -70,  y: 790, depth: 40 },
  // --- over the top ---
  { name: "Summit Run",             kind: "summit",   len: 1700, turn: 30,   y: 850, humps: [2, 18] },
  { name: "Crest Hills",            kind: "ridge",    len: 2000, turn: -40,  y: 650, humps: [3, 55] },
  { name: "Ice Canyon",             kind: "canyon",   len: 1500, turn: 48,   y: 600 },
  { name: "Canyon Cut",             kind: "cut",      len: 120,  turn: 0,    y: 598 },
  { name: "Long Tunnel",            kind: "tunnel",   len: 1450, turn: -50,  y: 560 },
  { name: "Falls Cut",              kind: "cut",      len: 120,  turn: 0,    y: 556 },
  // --- the frozen falls and the forest valley ---
  { name: "Falls Ledge",            kind: "ledge",    len: 800,  turn: 30,   y: 520, side: "right" },
  { name: "Frozen Falls Overhang",  kind: "overhang", len: 520,  turn: 6,    y: 500, side: "right" },
  { name: "Falls Descent",          kind: "ledge",    len: 950,  turn: -48,  y: 380, side: "right" },
  { name: "Forest Valley",          kind: "valley",   len: 2200, turn: 42,   y: 330, humps: [4, 14] },
  { name: "Long Viaduct",           kind: "viaduct",  len: 1300, turn: -70,  y: 362, depth: 70 },
  // --- the S-bends, the long upside-down gallery, the plunge ---
  { name: "S-Bend Climb",           kind: "ledge",    len: 900,  turn: 45,   y: 470, side: "left" },
  { name: "S-Bend Return",          kind: "ledge",    len: 900,  turn: -58,  y: 575, side: "right" },
  { name: "The Long Gallery",       kind: "overhang", len: 1150, turn: 18,   y: 615, side: "left" },
  { name: "High Traverse",          kind: "ledge",    len: 800,  turn: 0,    y: 640, side: "left" },
  { name: "The Plunge",             kind: "ledge",    len: 950,  turn: -40,  y: 440, side: "right" },
  { name: "Plunge Cut",             kind: "cut",      len: 100,  turn: 0,    y: 430 },
  { name: "Plunge Tunnel",          kind: "tunnel",   len: 420,  turn: 22,   y: 340 },
  { name: "Plunge Exit",            kind: "ledge",    len: 700,  turn: 28,   y: 235, side: "left" },
  // --- the river gorge, the last bridge, the final ridge, the checkpoint ---
  { name: "Rapids Gorge",           kind: "ledge",    len: 2200, turn: -62,  y: 212, side: "left" },
  { name: "Last Bridge",            kind: "bridge",   len: 700,  turn: 28,   y: 262, depth: 70 },
  { name: "Final Ridge",            kind: "ridge",    len: 2000, turn: -22,  y: 300, humps: [3, 24] },
  { name: "Checkpoint Approach",    kind: "approach", len: 1700, turn: 8,    y: 290 },
  { name: "Fortress Tunnel",        kind: "tunnel",   len: 1500, turn: 0,    y: 290 },
];

// Rivers: each follows a stretch of the route at a sideways offset (+ = left of
// the train). `at` lists [section name, fraction 0..1, offset]. The river runs
// below everything; its level is worked out from the track around it.
const RIVERS = [
  { name: "Gate River", width: 34, below: 14, at: [
    ["Gate Cut", 0.0, 130], ["River Run", 0.3, 70], ["River Run", 0.75, -60], ["Riverside Bend", 0.6, -55],
    ["First Crossing", 0.5, 0], ["Cliff Climb", 0.2, -150], ["Cliff Climb", 0.6, -210], ["Cliff Climb", 1.0, -240],
    ["Upper Cliffs", 0.6, -260] ] },
  { name: "Gorge River", width: 22, below: 150, at: [
    ["The Big Drop", 0.85, 160], ["Gorge Bridge", 0.5, 0], ["Varn Approach", 0.4, -200] ] },
  { name: "Forest River", width: 30, below: 12, at: [
    ["Falls Descent", 0.7, 170], ["Forest Valley", 0.15, -80], ["Forest Valley", 0.6, 70], ["Forest Valley", 1.0, 80],
    ["Long Viaduct", 0.5, 0], ["S-Bend Climb", 0.3, -180] ] },
  { name: "Rapids", width: 30, below: 50, at: [
    ["Plunge Exit", 0.6, -120], ["Rapids Gorge", 0.05, -62], ["Rapids Gorge", 0.5, -55], ["Rapids Gorge", 0.95, -62],
    ["Last Bridge", 0.5, 0], ["Final Ridge", 0.3, 160], ["Final Ridge", 0.9, 230] ] },
];

// Extra landmarks: the scouting peak (flat top where the crew starts, stage 2).
const LANDMARKS = {
  overlook: { section: "River Run", frac: 0.55, offset: -620, height: 210, radius: 55 },
};

/**
 * Turns the section list into the route:
 *   points     control points for Track ({x, y, z}), about every 30 m
 *   dense      every 5 m: { x, y, z, s, heading, si } (si = section index)
 *   sections   SECTIONS with s0 / s1 (distance along the route) and index
 *   length     total metres
 */
function buildRoute() {
  const DS = 5;
  const secs = SECTIONS.map((sec, i) => ({ ...sec, index: i }));
  // Spiral sections: length from the turn and the two radii.
  for (const sec of secs) {
    if (sec.r0) {
      const k0 = 1 / sec.r0, k1 = 1 / sec.r1;
      sec.len = Math.round((Math.abs(sec.turn) * Math.PI / 180) / ((k0 + k1) / 2));
    }
  }
  let s = 0;
  for (const sec of secs) { sec.s0 = s; s += sec.len; sec.s1 = s; }
  const length = s;
  const n = Math.ceil(length / DS) + 1;

  // Curvature along the route (rad/m), then eased between sections.
  const kRaw = new Float64Array(n), siOf = new Int32Array(n);
  for (let i = 0, si = 0; i < n; i++) {
    const d = i * DS;
    while (si < secs.length - 1 && d >= secs[si].s1) si++;
    const sec = secs[si];
    siOf[i] = si;
    const t = Math.min(1, Math.max(0, (d - sec.s0) / sec.len));
    const sign = Math.sign(sec.turn) || 1;
    if (sec.r0) kRaw[i] = sign * (1 / sec.r0 + (1 / sec.r1 - 1 / sec.r0) * t);
    else kRaw[i] = (sec.turn * Math.PI / 180) / sec.len;
  }
  const k = smoothArray(kRaw, Math.round(90 / DS));
  // Keep each section's total turn after smoothing (re-scale is not needed: a moving
  // average keeps the total turn of the whole route; small local shifts are fine).

  // Height: monotone cubic through the section-end heights, plus humps.
  const keys = [[0, ROUTE.START_Y]];
  for (const sec of secs) keys.push([sec.s1, sec.y]);
  const base = pchip(keys);
  const height = (d) => {
    let y = base(d);
    const si = secOf(secs, d), sec = secs[si];
    if (sec.humps) {
      const [count, h] = sec.humps, t = (d - sec.s0) / sec.len;
      // Hills that grow from nothing at the section ends (sin² keeps the slope smooth).
      y += h * Math.pow(Math.sin(Math.PI * t * count), 2) * Math.sin(Math.PI * t);
    }
    return y;
  };

  const dense = [];
  let x = 0, z = 0, heading = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.min(length, i * DS);
    dense.push({ x, y: height(d), z, s: d, heading, si: siOf[i] });
    heading += k[i] * DS;
    x += Math.cos(heading) * DS;
    z -= Math.sin(heading) * DS;
  }
  const points = [];
  for (let i = 0; i < dense.length; i += 6) points.push({ x: dense[i].x, y: dense[i].y, z: dense[i].z });
  const last = dense[dense.length - 1];
  if (points[points.length - 1].x !== last.x) points.push({ x: last.x, y: last.y, z: last.z });
  return { points, dense, sections: secs, length, DS };
}

/** Index of the section containing distance d. */
function secOf(secs, d) {
  let lo = 0, hi = secs.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (secs[m].s0 <= d) lo = m; else hi = m - 1; }
  return lo;
}
function sectionByName(secs, name) {
  const sec = secs.find((q) => q.name === name);
  if (!sec) throw new Error(`No section called "${name}"`);
  return sec;
}

function smoothArray(a, half) {
  const n = a.length, out = new Float64Array(n), pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + a[i];
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - half), hi = Math.min(n - 1, i + half);
    out[i] = (pre[hi + 1] - pre[lo]) / (hi - lo + 1);
  }
  return out;
}

/** Monotone cubic (Fritsch–Carlson) through [x, y] keys → function. Flat at peaks and dips. */
function pchip(keys) {
  const n = keys.length, xs = keys.map((k) => k[0]), ys = keys.map((k) => k[1]);
  const h = [], dl = [];
  for (let i = 0; i < n - 1; i++) { h.push(xs[i + 1] - xs[i]); dl.push((ys[i + 1] - ys[i]) / h[i]); }
  const m = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    if (dl[i - 1] * dl[i] <= 0) m[i] = 0;
    else { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / dl[i - 1] + w2 / dl[i]); }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0, hi = n - 2;
    while (i < hi) { const mid = (i + hi + 1) >> 1; if (xs[mid] <= x) i = mid; else hi = mid - 1; }
    const t = (x - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
  };
}

if (typeof module !== "undefined") module.exports = { ROUTE, SECTIONS, RIVERS, LANDMARKS, buildRoute, secOf, sectionByName, pchip, smoothArray };
