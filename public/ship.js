// =============================================================================
// ship.js — the crew's tiltrotor ship (two big rotors on tilting wingtip engines,
// high wing, twin tail, rear ramp). Flies like a helicopter: hover, strafe,
// climb, with weight and momentum. Water-fed hydrogen engines.
// Needs 3d.js and train.js loaded first (uses CarBuilder, setMeshFrame,
// rotateAroundAxis, orthogonalize).
//
//   const ship = new Ship({ position: [0, 200, 0], yaw: 0 });
//   ship.addTo(scene);
//   // every frame:
//   ship.update(dt, { forward, strafe, lift, boost, turn });   // each -1..1 (boost 0/1)
//   ship.cameraView(camera);                                    // cockpit or chase
//
// Ship-local space (same as train cars): +X forward (nose), +Y up, +Z right.
// =============================================================================

/** How the starter ship handles. Speeds in m/s (the train runs at ~28 m/s). */
const SHIP_SPECS = {
  maxSpeed: 90,        // forward, ~324 km/h
  boostSpeed: 140,     // forward with boost, ~500 km/h
  reverseSpeed: 25,
  strafeSpeed: 35,
  climbSpeed: 25,
  accel: 18,           // m/s² — how hard it can speed up / slow down (its "weight")
  climbAccel: 14,
  turnRate: 42,        // degrees/second, fastest it can turn with the arrow keys
  turnResponse: 3.3,   // how quickly a key turn builds up / settles (lower = heavier, smoother)
  mouseTurnRate: 90,   // degrees/second, fastest the mouse can spin it
  mouseResponse: 6,    // how tightly the ship follows the mouse (higher = snappier)
  aimUp: 75, aimDown: 75, // how far the aimer (mouse up/down) goes above / below level, degrees
  inputResponse: 4,    // how quickly W/A/S/D/Space/Shift ramp in and out (lower = smoother)
  radius: 6,           // collision size of the body
};

const SHIP_COLORS = {
  hull: "#b7bec5",
  panel: "#9aa3ab",
  dark: "#2f343a",
  trim: "#454b52",
  glass: "#1e3442",
  glow: { fill: "#5fe8ff", shade: false },
  light: { fill: "#fff1c2", shade: false },
  nav: { fill: "#ff4a3a", shade: false },
  navGreen: { fill: "#4dff7a", shade: false },
  disc: { fill: "rgba(225,232,240,0.16)", shade: false },
};
const SC = SHIP_COLORS; // short name used below

// Fuselage cross sections [y, z] (looking along X).
const SHIP_SECTIONS = {
  tip: [[-0.6, -0.25], [-0.6, 0.25], [-0.25, 0.35], [0.1, 0.2], [0.1, -0.2], [-0.25, -0.35]],
  nose: [[-1.2, -0.95], [-1.2, 0.95], [0.1, 1.1], [0.9, 0.7], [0.9, -0.7], [0.1, -1.1]],
  cabin: [[-1.4, -1.3], [-1.4, 1.3], [0.4, 1.45], [1.4, 0.95], [1.4, -0.95], [0.4, -1.45]],
  tail: [[0.5, -0.35], [0.5, 0.35], [1.0, 0.45], [1.45, 0.3], [1.45, -0.3], [1.0, -0.45]],
};
const SHIP_X = { tip: 8.8, nose: 7.4, cockpit: 5.6, cabinEnd: -3.6, tail: -8.6 };
const NACELLE_PIVOT = { x: -0.3, y: 1.65, z: 7.1 };   // wingtip, mirrored for the left side
const ROTOR = { radius: 5.6, height: 2.05, blades: 3, revsPerSecond: 5 };
// Rear ramp: the whole underside of the tail, hinged at the back of the cabin floor.
const RAMP = {
  hingeX: -3.6, hingeY: -1.4,
  length: Math.hypot(SHIP_X.tail - SHIP_X.cabinEnd, 0.5 - -1.4), // reaches the tail's underside
  closedAngle: -Math.atan2(0.5 - -1.4, SHIP_X.cabinEnd - SHIP_X.tail) / DEG, // tucked up under the tail
  openAngle: 15,       // degrees below level when open
  halfWidthHinge: 1.3, halfWidthTip: 0.35,
  secondsToOpen: 1.6,
};
const CABIN_FLOOR = -1.4, CABIN_FRONT = 4.6; // you can walk up to the cockpit's back

/**
 * Landing gear (V): a nose leg and two main legs under the side pods. They fold
 * up into the belly in flight. Down, the ship can set down on the ground on its
 * wheels (wheel bottoms `clearance` m below the ship's centre).
 */
const GEAR = {
  secondsToMove: 2.2,
  clearance: 3.3,
  units: [
    { x: 4.6, y: -1.4, z: 0, fold: -90, wheelR: 0.3 },     // nose leg folds back
    { x: 0.6, y: -1.42, z: -1.62, fold: 90, wheelR: 0.36 }, // main legs fold forward
    { x: 0.6, y: -1.42, z: 1.62, fold: 90, wheelR: 0.36 },
  ],
};

/**
 * Top gun: a twin-barrel turret on the roof behind the wing. A passenger mans it
 * from the back of the cabin (E); mouse aims, left mouse fires. Heat like the
 * front guns. Angles are relative to the ship (yaw + = left, pitch + = up).
 */
const TOP_GUN = {
  x: -3.0, y: 1.4, pivotY: 0.55,  // ship-local base, and how high the barrels' pivot sits above it
  minPitch: -14, maxPitch: 80,
  minPitchForward: 1,  // can't point down into the wing / rotors ahead
  rate: 9,             // shots per second (the two barrels take turns)
  damage: 16,
  speed: 650, range: 650, spread: 0.4,
  cone: 6,             // degrees the bolts can bend toward the crosshair
  heatPerShot: 2.6, cool: 20, unlock: 35,
  muzzles: [[2.6, 0, -0.22], [2.6, 0, 0.22]], // barrel-local
  manSpot: [-3.4, -1.6],  // stand in the cabin between these x values to man it
};

/**
 * Flares (F, pilot): a salvo of burning flares thrown out of the tail. While they
 * burn near the ship, turrets, drones and guards aiming at the ship aim at a flare
 * instead. Salvos come back over time.
 */
const FLARES = { salvos: 4, perSalvo: 6, recharge: 20, life: 5.5, decoyRange: 220, cooldown: 1.2 };

/**
 * Front guns: twin chin autocannons under the nose + a gun pod on each sponson.
 * They fire forward (left mouse while flying), converging on the crosshair
 * (within `cone` degrees of the nose). Firing builds heat; at 100% they lock
 * until they've cooled to `unlock`.
 */
// The guns swivel up and down with the aimer (SHIP_SPECS.aimUp / aimDown).
const SHIP_GUNS = {
  rate: 14,           // shots per second (the four barrels take turns)
  damage: 20,
  speed: 650,         // m/s (plus the ship's own speed)
  range: 650,
  spread: 0.12,       // degrees
  cone: 14,           // how far the bolts can bend off the aimer's line to meet what's on it
  assist: 2.5,        // degrees: a drone this close to the aimer's line gets targeted (and led)
  droneHitR: 1.8,     // m: how close a bolt has to pass a drone to hit it
  heatPerShot: 3.2,   // % per shot…
  cool: 22,           // …and % cooled per second
  unlock: 35,         // overheated: locked until this cool
  // Muzzles (ship-local): chin left/right, sponson left/right.
  muzzles: [[9.8, -1.36, -0.42], [9.8, -1.36, 0.42], [6.7, -0.95, -1.7], [6.7, -0.95, 1.7]],
};

/** A panel lifted slightly off one face of a loft between two sections (always outward). */
function sectionPanel(b, secA, xA, secB, xB, i, u0, u1, t0, t1, style) {
  const n = secA.length, j = (i + 1) % n;
  const P = (x, [y, z]) => new Point(x, y, z);
  const A = P(xA, secA[i]), B = P(xA, secA[j]), C = P(xB, secB[j]), D = P(xB, secB[i]);
  const at = (u, t) => A.lerp(B, u).lerp(D.lerp(C, u), t);
  const mid = at(0.5, 0.5);
  let nrm = B.sub(A).cross(D.sub(A)).normalize();
  if (nrm.dot(new Point(0, mid.y, mid.z)) < 0) nrm = nrm.scale(-1); // point away from the fuselage axis
  const lift = nrm.scale(0.03);
  b.face([at(u0, t0), at(u1, t0), at(u1, t1), at(u0, t1)].map((p) => p.add(lift)), style);
}

function buildShipBody() {
  const b = new CarBuilder(SC.hull), S = SHIP_SECTIONS, X = SHIP_X;
  b.loft(S.tip, X.tip, S.nose, X.nose, SC.hull, { capB: false });
  b.loft(S.nose, X.nose, S.cabin, X.cockpit, SC.hull, { capA: false, capB: false });
  b.loft(S.cabin, X.cockpit, S.cabin, X.cabinEnd, SC.hull, { capA: false, capB: false });
  // Tail: every side except the underside, which is the ramp (its own mesh).
  for (let i = 1; i < S.cabin.length; i++) {
    const j = (i + 1) % S.cabin.length, P = (x, [y, z]) => new Point(x, y, z);
    b.face([P(X.cabinEnd, S.cabin[i]), P(X.cabinEnd, S.cabin[j]), P(X.tail, S.tail[j]), P(X.tail, S.tail[i])], SC.hull);
  }
  b.face(S.tail.map(([y, z]) => new Point(X.tail, y, z)), SC.hull);

  // Cockpit glass: top, upper chamfers, and side windows.
  for (const i of [2, 3, 4]) sectionPanel(b, S.nose, X.nose, S.cabin, X.cockpit, i, 0.06, 0.94, 0.06, 0.9, SC.glass);
  for (const i of [1, 5]) sectionPanel(b, S.nose, X.nose, S.cabin, X.cockpit, i, 0.45, 0.95, 0.1, 0.9, SC.glass);
  // Cabin side windows (small portholes as panels).
  for (const x0 of [3.2, 1.2, -0.8]) {
    b.boxPair(x0 - 0.35, x0 + 0.35, 0.45, 0.85, 1.42, 1.47, SC.glass);
  }
  // Side door.
  b.box(2.4, 3.9, -1.05, 0.3, 1.31, 1.5, { fill: SC.panel, stroke: SC.dark, lineWidth: 1.5 });
  // Sponsons (side fuel/gear pods), nose sensor, hydrogen glow line, nav + landing lights.
  b.boxPair(-1.6, 2.6, -1.45, -0.45, 1.3, 1.95, SC.panel);
  b.box(7.5, 8.2, -1.0, -0.62, -0.25, 0.25, SC.dark);
  b.boxPair(-3.4, 5.4, 0.62, 0.7, 1.42, 1.45, SC.glow);
  b.box(7.0, 7.4, -1.25, -1.18, -0.3, 0.3, SC.dark);                       // landing light (off)

  // Wing (high, on top of the cabin) with a fairing and dark leading edge.
  b.box(-2.3, 1.7, 1.3, 1.62, -1.05, 1.05, SC.panel);
  b.box(-1.7, 0.9, 1.45, 1.8, -NACELLE_PIVOT.z + 0.6, NACELLE_PIVOT.z - 0.6, SC.hull);
  b.box(0.9, 1.1, 1.5, 1.75, -NACELLE_PIVOT.z + 0.6, NACELLE_PIVOT.z - 0.6, SC.dark);
  // Twin tail.
  b.box(-9.0, -7.6, 1.35, 1.5, -2.95, 2.95, SC.hull);
  b.boxPair(-9.1, -7.5, 0.9, 3.5, 2.78, 2.95, SC.hull);
  b.boxPair(-9.12, -8.85, 3.1, 3.4, 2.78, 2.96, SC.trim);                  // tail lights (off)
  // Gear bays (dark wells the legs fold into).
  for (const g of GEAR.units) b.box(g.x - (g.fold > 0 ? 0 : 1.9), g.x + (g.fold > 0 ? 1.9 : 0), g.y - 0.04, g.y, g.z - 0.3, g.z + 0.3, SC.dark);

  // Front guns. Chin turret: armoured housing under the nose, twin long barrels
  // with cooling jackets and muzzle brakes, ammo feed, glowing heat vents.
  b.box(5.3, 6.9, -1.62, -1.15, -0.72, 0.72, SC.trim);                      // housing
  b.box(5.5, 6.7, -1.68, -1.62, -0.6, 0.6, SC.dark);                        // belly plate
  b.boxPair(5.6, 6.5, -1.5, -1.3, 0.72, 0.76, SC.glow);                     // heat vents
  for (const z of [-0.42, 0.42]) {
    b.cylX(6.9, 7.9, -1.36, z, 0.15, 8, SC.dark);                           // cooling jacket
    for (const x of [7.05, 7.35, 7.65]) b.cylX(x, x + 0.1, -1.36, z, 0.17, 8, SC.trim); // jacket rings
    b.cylX(7.9, 9.5, -1.36, z, 0.075, 8, SC.dark);                          // barrel
    b.cylX(9.5, 9.8, -1.36, z, 0.11, 8, SC.trim);                           // muzzle brake
    b.cylX(9.8, 9.82, -1.36, z, 0.05, 8, SC.nav);                           // hot bore
  }
  b.box(6.0, 6.9, -1.22, -1.15, -0.3, 0.3, SC.dark);                        // ammo feed
  // Sponson gun pods: long pods on the front of the side pods, with a barrel each.
  for (const s of [-1, 1]) {
    const z = s * 1.7;
    b.cylX(2.4, 5.4, -0.95, z, 0.15, 8, SC.trim);                           // pod
    b.cylX(5.4, 5.6, -0.95, z, 0.13, 8, SC.dark);                           // nose ring
    b.cylX(5.6, 6.6, -0.95, z, 0.06, 8, SC.dark);                           // barrel
    b.cylX(6.6, 6.7, -0.95, z, 0.085, 8, SC.trim);                          // muzzle
    b.box(3.2, 4.8, -0.8, -0.77, z - 0.05, z + 0.05, SC.glow);              // power line
  }

  // Inside: floor plate, fold-down benches along both walls, ceiling light strip.
  b.box(X.cabinEnd, CABIN_FRONT, CABIN_FLOOR, CABIN_FLOOR + 0.03, -1.2, 1.2, SC.trim);
  b.boxPair(-3.0, 3.8, CABIN_FLOOR, -0.95, 0.95, 1.25, SC.panel);   // bench
  b.boxPair(-3.0, 3.8, -0.95, 0.1, 1.25, 1.3, SC.dark);             // bench back
  b.box(-3.4, 4.4, 1.36, 1.39, -0.12, 0.12, SC.glow);              // light strip
  b.box(CABIN_FRONT, CABIN_FRONT + 0.05, CABIN_FLOOR, 0.9, -1.3, -0.6, SC.dark); // cockpit bulkhead
  b.box(CABIN_FRONT, CABIN_FRONT + 0.05, CABIN_FLOOR, 0.9, 0.6, 1.3, SC.dark);
  return b.mesh.fixOverlaps();
}

/** The rear ramp. Local: hinge at the origin, ramp runs along -X, walk surface at y = 0. */
function buildRamp() {
  const b = new CarBuilder(SC.hull);
  const w0 = RAMP.halfWidthHinge, w1 = RAMP.halfWidthTip, L = RAMP.length;
  b.loft([[-0.12, -w0], [-0.12, w0], [0, w0], [0, -w0]], 0, [[-0.12, -w1], [-0.12, w1], [0, w1], [0, -w1]], -L, SC.hull);
  // Walk surface: dark grip plate, cyan light along the tip.
  b.face([[-0.2, 0.01, -w0 + 0.15], [-0.2, 0.01, w0 - 0.15], [-L + 0.2, 0.01, w1 - 0.08], [-L + 0.2, 0.01, -w1 + 0.08]], SC.trim);
  b.face([[-L + 0.05, 0.015, -w1 + 0.05], [-L + 0.05, 0.015, w1 - 0.05], [-L + 0.25, 0.015, w1 - 0.05], [-L + 0.25, 0.015, -w1 + 0.05]], SC.glow);
  return b.mesh.fixOverlaps();
}

/** Lights that are on (X switches them): landing light + its beam, nav lights, tail lights. */
function buildShipLights() {
  const b = new CarBuilder(SC.light);
  b.box(6.98, 7.42, -1.28, -1.24, -0.32, 0.32, SC.light);                    // landing light
  b.box(2.0, 2.4, -1.1, -0.8, -2.0, -1.96, SC.nav);                          // left side: red
  b.box(2.0, 2.4, -1.1, -0.8, 1.96, 2.0, SC.navGreen);                       // right side: green
  b.boxPair(-9.14, -8.83, 3.08, 3.42, 2.76, 2.98, { fill: "#ffffff", shade: false }); // tail
  // Beam: a faint cone forward and down from the landing light.
  const L = new Point(7.2, -1.27, 0), a = 22 * DEG, d = new Point(Math.cos(a), -Math.sin(a), 0);
  const u = new Point(Math.sin(a), Math.cos(a), 0), w = new Point(0, 0, 1);
  const E = L.add(d.scale(42)), ring = [];
  for (let i = 0; i < 12; i++) {
    const t = (i / 12) * Math.PI * 2;
    ring.push(E.add(u.scale(Math.cos(t) * 7)).add(w.scale(Math.sin(t) * 7)));
  }
  const beam = { fill: "rgba(255,241,194,0.06)", shade: false };
  for (let i = 0; i < 12; i++) b.face([L, ring[i], ring[(i + 1) % 12]], beam);
  return b.mesh;
}

/** White anti-collision strobes (blink while the lights are on). */
function buildStrobes() {
  const b = new CarBuilder("#ffffff"), W = { fill: "#ffffff", shade: false };
  b.boxPair(-1.4, -1.0, -1.5, -1.45, 1.45, 1.8, W);   // under the side pods
  b.box(-5.6, -5.2, 1.16, 1.24, -0.15, 0.15, W);       // top of the tail
  return b.mesh.fixOverlaps();
}

/** One landing-gear leg. Local: hinge at the origin, leg down -Y, axle along X. */
function buildGearLeg(wheelR) {
  const b = new CarBuilder(SC.dark), foot = -(GEAR.clearance - 1.4) + wheelR; // wheel centre
  b.cylY(0, 0, -0.75, 0, 0.14, 8, SC.trim);                 // upper strut
  b.cylY(0, 0, foot, -0.7, 0.08, 8, "#c9cfd5");             // shiny oleo
  b.box(-0.5, 0.5, foot - 0.06, foot + 0.06, -0.08, 0.08, SC.dark); // axle
  b.box(-0.05, 0.05, -0.75, -0.1, -0.35, -0.08, SC.dark);   // drag brace
  for (const s of [-1, 1]) {
    b.cylX(s * 0.18, s * 0.46, foot, 0, wheelR, 10, "#1b1d20");       // tyre
    b.cylX(s * 0.14, s * 0.48, foot, 0, wheelR * 0.45, 8, SC.panel);  // hub
  }
  return b.mesh.fixOverlaps();
}

/** Top gun turret: base (turns), and the gun (turns + elevates). */
function buildTopGunBase() {
  const b = new CarBuilder(SC.hull);
  b.cylY(0, 0, 0, 0.14, 0.78, 12, SC.trim);                 // ring
  b.cylY(0, 0, 0.14, 0.4, 0.62, 10, SC.hull);               // housing
  b.box(-0.7, -0.3, 0.14, 0.62, -0.42, 0.42, SC.panel);     // ammo box at the back
  b.box(-0.72, -0.7, 0.3, 0.5, -0.3, 0.3, SC.glow);         // power line
  b.box(-0.2, 0.2, 0.4, 0.75, -0.48, -0.36, SC.trim);       // trunnion cheeks
  b.box(-0.2, 0.2, 0.4, 0.75, 0.36, 0.48, SC.trim);
  return b.mesh.fixOverlaps();
}
function buildTopGunBarrels() {
  const b = new CarBuilder(SC.dark);
  b.box(-0.35, 0.45, -0.18, 0.18, -0.36, 0.36, SC.trim);    // gun body
  b.box(-0.05, 0.25, 0.18, 0.3, -0.08, 0.08, SC.dark);      // sight
  for (const z of [-0.22, 0.22]) {
    b.cylX(0.45, 1.1, 0, z, 0.12, 8, SC.trim);              // cooling shroud
    b.cylX(1.1, 2.4, 0, z, 0.065, 8, SC.dark);              // barrel
    b.cylX(2.4, 2.6, 0, z, 0.1, 8, SC.trim);                // muzzle brake
    b.cylX(2.6, 2.62, 0, z, 0.045, 8, SC.nav);              // hot bore
  }
  return b.mesh.fixOverlaps();
}

/** Engine pod. Local +Y = rotor axis (points up when hovering), +X = ship forward. */
function buildNacelle() {
  const b = new CarBuilder(SC.hull);
  b.cylY(0, 0, -1.7, 1.6, 0.8, 10, SC.hull);
  b.cylY(0, 0, 1.6, 1.78, 0.84, 10, SC.glow);          // hydrogen glow ring
  b.cylY(0, 0, -1.95, -1.7, 0.6, 10, SC.glow);         // exhaust glow
  b.cylY(0, 0, 1.78, 2.0, 0.5, 8, SC.dark);            // gearbox under the hub
  b.box(0.55, 0.95, -0.9, 0.9, -0.3, 0.3, SC.trim);    // intake
  return b.mesh.fixOverlaps();
}

/** Three-blade rotor in its own plane (local Y = axis) plus a faint blur disc. */
function buildRotor() {
  const b = new CarBuilder(SC.dark);
  b.cylY(0, 0, -0.1, 0.45, 0.42, 8, SC.trim);          // spinner
  for (let k = 0; k < ROTOR.blades; k++) {
    const a = (k / ROTOR.blades) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    const rot = ([x, y, z]) => [x * c - z * s, y, x * s + z * c];
    const r0 = 0.35, r1 = ROTOR.radius, w0 = 0.32, w1 = 0.2, t = 0.05;
    const top = [[r0, t, -w0], [r1, t, -w1], [r1, t, w1], [r0, t, w0]].map(rot);
    const bot = [[r0, -t, -w0], [r1, -t, -w1], [r1, -t, w1], [r0, -t, w0]].map(rot);
    b.face(top, SC.dark);
    b.face(bot, SC.dark);
    for (let i = 0; i < 4; i++) b.face([top[i], top[(i + 1) % 4], bot[(i + 1) % 4], bot[i]], SC.dark);
    b.face([top[1], top[2], bot[2], bot[1]].map(([x, y, z]) => [x, y, z]), SC.nav); // red tip
  }
  const disc = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    disc.push([Math.cos(a) * ROTOR.radius, 0, Math.sin(a) * ROTOR.radius]);
  }
  b.face(disc, SC.disc);
  return b.mesh.fixOverlaps();
}

/** What the pilot sees around them in cockpit view (the hull is hidden then). */
function buildCockpit() {
  const b = new CarBuilder(SC.dark);
  b.box(6.95, 7.4, -0.35, 0.02, -1.0, 1.0, SC.dark);          // dashboard (low, out of the way)
  b.box(6.93, 6.95, -0.22, -0.04, -0.75, -0.25, SC.glow);      // screens
  b.box(6.93, 6.95, -0.22, -0.04, 0.25, 0.75, SC.glow);
  b.box(6.93, 6.95, -0.16, -0.1, -0.06, 0.06, SC.nav);         // warning light
  const pillar = (z, yA, xA, yB, xB) => {
    const sq = (y) => [[y - 0.04, z - 0.04], [y - 0.04, z + 0.04], [y + 0.04, z + 0.04], [y + 0.04, z - 0.04]];
    b.loft(sq(yA), xA, sq(yB), xB, SC.trim);
  };
  pillar(-1.02, 0.02, 7.35, 1.36, 5.8);  // window frame posts (left/right only)
  pillar(1.02, 0.02, 7.35, 1.36, 5.8);
  b.box(5.2, 5.8, 1.32, 1.44, -1.1, 1.1, SC.trim);             // roof edge
  b.boxPair(5.0, 7.35, -0.02, 0.04, 1.0, 1.1, SC.trim);        // side sills
  return b.mesh.fixOverlaps();
}

// -----------------------------------------------------------------------------
// A camera you aim directly (position + forward + up), so it can roll with the ship.
// -----------------------------------------------------------------------------
class FreeCamera extends Camera {
  constructor() {
    super();
    this.fov = 70;
    this.near = 0.3;
    this.far = 20000;
  }
  update() {} // aimed by setFrame()
  setFrame(position, forward, up) {
    this.position.copy(position);
    this.forward = forward.normalize();
    this.right = this.forward.cross(up).normalize();
    this.up = this.right.cross(this.forward);
  }
}

// =============================================================================
// Ship
// =============================================================================
class Ship {
  constructor({ position = [0, 200, 0], yaw = 0, specs = SHIP_SPECS } = {}) {
    this.specs = specs;
    this.position = Point.from(position);
    this.velocity = new Point(0, 0, 0);
    this.yaw = yaw;          // heading, degrees (0 = facing -Z, like the terrain camera)
    this.pitch = 0;          // visual nose up/down from accelerating
    this.roll = 0;           // visual bank from strafing / turning
    this.tilt = 0;           // engine tilt: 0 = rotors up (hover), 90 = rotors forward
    this.aimPitch = 0;       // the aimer: degrees above (+) / below (-) level, mouse up/down
    this.camDist = 34;       // chase view: how far behind the camera sits (mouse wheel zooms)
    this.freeYaw = 0;        // free look (hold right mouse): camera turned away from the nose, degrees
    this.freePitch = 0;
    this.view = "chase";     // "cockpit" or "chase"
    this._rotorAngle = 0;
    this._yawRate = 0;       // current turn speed, degrees/second
    this._pendingYaw = 0;    // mouse turn asked for but not turned yet
    this._stick = { forward: 0, strafe: 0, lift: 0 }; // smoothed controls
    this.rampOpen = 0;       // 0 = closed, 1 = open
    this.rampTarget = 0;     // set to 1 to open, 0 to close
    this.gear = 0;           // landing gear: 0 = up, 1 = down
    this.gearTarget = 0;
    this.onGround = false;   // sitting on its wheels
    this.lights = true;      // X
    this.topYaw = 0;         // top gun, relative to the ship (+ = left)
    this.topPitch = 0;       // + = up
    this._time = 0;

    this.body = buildShipBody();
    this.cockpit = buildCockpit();
    this.cockpit.visible = false;
    this.nacelles = [buildNacelle(), buildNacelle()];
    this.rotors = [buildRotor(), buildRotor()];
    this.ramp = buildRamp();
    this.lightsMesh = buildShipLights();
    this.strobes = buildStrobes();
    this.gearLegs = GEAR.units.map((g) => buildGearLeg(g.wheelR));
    this.topBase = buildTopGunBase();
    this.topGun = buildTopGunBarrels();
    for (const m of [this.lightsMesh, this.strobes]) m.heat = 0.6;
    for (const m of [...this.gearLegs, this.topBase, this.topGun]) m.heat = 0.35;
    // Heat vision: warm cabin, hot engines, cool rotor blades.
    this.body.heat = 0.4; this.cockpit.heat = 0.45; this.ramp.heat = 0.3;
    for (const n of this.nacelles) n.heat = 0.75;
    for (const r of this.rotors) r.heat = 0.2;
    this.platform = makeShipPlatform(this);
    this.place();
  }

  get meshes() {
    return [this.body, this.ramp, this.cockpit, ...this.nacelles, ...this.rotors,
      this.lightsMesh, this.strobes, ...this.gearLegs, this.topBase, this.topGun];
  }
  addTo(scene) { for (const m of this.meshes) scene.add(m); }
  removeFrom(scene) { for (const m of this.meshes) scene.remove(m); }

  setView(view) {
    this.view = view;
    this.body.visible = view !== "cockpit";
    this.cockpit.visible = view === "cockpit";
    this.topBase.visible = this.topGun.visible = view !== "cockpit";
  }

  /** V: lower / raise the landing gear. Returns false if it can't (sitting on it). */
  toggleGear() {
    if (this.gearTarget === 1 && this.onGround) return false;
    this.gearTarget = this.gearTarget === 1 ? 0 : 1;
    return true;
  }

  /** How far below the centre the ship touches the ground (gear down = on its wheels). */
  get groundClearance() { return this.specs.radius - (this.specs.radius - GEAR.clearance) * this.gear; }

  /** Top gun: world point of its pivot, and where the barrels point (world). */
  get topPivot() { return this.toWorld(TOP_GUN.x, TOP_GUN.y + TOP_GUN.pivotY, 0); }
  get topFrame() {
    const { forward: F, up: U } = this.frame;
    const F1 = rotateAroundAxis(F, U, this.topYaw), S1 = F1.cross(U);
    return { forward: rotateAroundAxis(F1, S1, this.topPitch), up: rotateAroundAxis(U, S1, this.topPitch), right: S1 };
  }
  /** Aim the top gun along world direction `dir` (as far as it can turn). */
  aimTopGun(dir) {
    const { forward: F, up: U, right: S } = this.frame;
    const yaw = Math.atan2(-dir.dot(S), dir.dot(F)) / DEG;
    const minP = Math.abs(yaw) < 50 ? TOP_GUN.minPitchForward : TOP_GUN.minPitch;
    const pitch = Math.max(minP, Math.min(TOP_GUN.maxPitch, Math.asin(Math.max(-1, Math.min(1, dir.dot(U)))) / DEG));
    this.topYaw = yaw; this.topPitch = pitch;
  }
  /** World position of top-gun muzzle i. */
  topMuzzle(i) {
    const m = TOP_GUN.muzzles[i % TOP_GUN.muzzles.length], f = this.topFrame;
    return this.topPivot.add(f.forward.scale(m[0])).add(f.up.scale(m[1])).add(f.right.scale(m[2]));
  }

  /** Flat heading vectors (no pitch/roll). */
  get headingForward() { const a = this.yaw * DEG; return new Point(-Math.sin(a), 0, -Math.cos(a)); }
  get headingRight() { const a = this.yaw * DEG; return new Point(Math.cos(a), 0, -Math.sin(a)); }

  /** Speed along the heading, m/s (negative = flying backwards). */
  get forwardSpeed() { return this.velocity.dot(this.headingForward); }

  /**
   * input: forward (-1..1, W/S), strafe (-1..1, D/A), lift (-1..1, Space/Shift),
   *        turn (-1..1, keys; + = left), boost (0/1), mouseTurn (degrees this frame, + = left)
   * collide(position, radius) → optional; returns a corrected position (or null).
   */
  update(dt, input = {}, collide = null) {
    const sp = this.specs;
    const { turn = 0, boost = 0, mouseTurn = 0 } = input;

    // Controls ramp in and out instead of snapping on/off.
    const ramp = 1 - Math.exp(-sp.inputResponse * dt);
    for (const k of ["forward", "strafe", "lift"]) this._stick[k] += ((input[k] || 0) - this._stick[k]) * ramp;
    const { forward, strafe, lift } = this._stick;

    // Turning: the mouse asks for an amount of turn and the ship spins to it quickly;
    // keys ask for a turn speed and ease in and out (with weight).
    this._pendingYaw += mouseTurn;
    const mouse = Math.abs(this._pendingYaw) > 0.05;
    const cap = mouse ? sp.mouseTurnRate : sp.turnRate;
    const wantRate = Math.max(-cap, Math.min(cap,
      turn * sp.turnRate + this._pendingYaw * (mouse ? sp.mouseResponse : sp.turnResponse)));
    const resp = mouse ? sp.mouseResponse * 1.5 : sp.turnResponse * 2;
    this._yawRate += (wantRate - this._yawRate) * (1 - Math.exp(-resp * dt));
    const dYaw = this._yawRate * dt;
    this.yaw += dYaw;
    if (!turn) this._pendingYaw -= dYaw;
    if (Math.abs(this._pendingYaw) < 0.01 && Math.abs(this._yawRate) < 0.05) { this._pendingYaw = 0; this._yawRate = 0; }

    // Wanted velocity, then accelerate toward it no harder than the ship can,
    // easing off as it gets close so speed changes settle smoothly.
    const F = this.headingForward, R = this.headingRight;
    const fwdMax = forward >= 0 ? (boost ? sp.boostSpeed : sp.maxSpeed) : sp.reverseSpeed;
    const want = F.scale(forward * fwdMax).add(R.scale(strafe * sp.strafeSpeed));
    const dvh = new Point(want.x - this.velocity.x, 0, want.z - this.velocity.z);
    const maxDh = Math.min(sp.accel * (boost ? 1.4 : 1), dvh.length() * 1.2) * dt;
    const dh = dvh.length() > maxDh ? dvh.normalize().scale(maxDh) : dvh;
    const wantVy = lift * sp.climbSpeed - this.velocity.y;
    const maxDy = Math.min(sp.climbAccel, Math.abs(wantVy) * 1.5) * dt;
    const dvy = Math.max(-maxDy, Math.min(maxDy, wantVy));
    this.velocity = this.velocity.add(new Point(dh.x, dvy, dh.z));

    // Move, then let the world push us out of rock.
    this.position = this.position.add(this.velocity.scale(dt));
    this.gear = Math.max(0, Math.min(1, this.gear + Math.sign(this.gearTarget - this.gear) * dt / GEAR.secondsToMove));
    const down = this.groundClearance;
    if (collide) {
      const fixed = collide(this.position, sp.radius, down);
      if (fixed) {
        const push = fixed.sub(this.position);
        if (push.length() > 1e-6) {
          const n = push.normalize(), into = this.velocity.dot(n);
          if (into < 0) this.velocity = this.velocity.sub(n.scale(into)); // stop moving into the wall
        }
        this.position = fixed;
      }
      // On the ground? (gear down, wheels within a few cm of rock)
      const probe = this.position.add(new Point(0, -0.25, 0)), lifted = this.gear > 0.95 && collide(probe, sp.radius, down);
      this.onGround = !!lifted && lifted.y > probe.y + 0.01;
    } else this.onGround = false;

    // Looks: nose dips when speeding up, banks when strafing/turning, engines tilt with speed.
    const aF = dt > 0 ? dh.dot(F) / dt : 0, aR = dt > 0 ? dh.dot(R) / dt : 0;
    const ease = 1 - Math.exp(-3.5 * dt);
    const speedFrac = Math.max(0, this.forwardSpeed) / sp.maxSpeed;
    const wantPitch = -Math.max(-1, Math.min(1, aF / sp.accel)) * 10 - Math.min(1, speedFrac) * 4;
    const wantRoll = Math.max(-1, Math.min(1, aR / sp.accel)) * 14 - Math.max(-25, Math.min(25, this._yawRate * 0.45));
    const settle = this.onGround ? 1 - Math.exp(-6 * dt) : ease; // sitting level on its wheels
    this.pitch += ((this.onGround ? 0 : wantPitch) - this.pitch) * settle;
    this.roll += ((this.onGround ? 0 : wantRoll) - this.roll) * settle;
    // Engines swing over gradually, easing in and out (smoothstep of speed).
    const sf = Math.min(1, speedFrac);
    this.tilt += (sf * sf * (3 - 2 * sf) * 75 - this.tilt) * (1 - Math.exp(-1.2 * dt));
    this._rotorAngle = (this._rotorAngle + ROTOR.revsPerSecond * 360 * dt) % 360;
    const rampStep = dt / RAMP.secondsToOpen;
    this.rampOpen = Math.max(0, Math.min(1, this.rampOpen + Math.sign(this.rampTarget - this.rampOpen) * rampStep));
    this._time += dt;
    this.place();
  }

  /** Full orientation: forward / up / right including pitch and roll. */
  get frame() {
    const F0 = this.headingForward, R0 = this.headingRight;
    const F = rotateAroundAxis(F0, R0, this.pitch);
    let U = rotateAroundAxis(new Point(0, 1, 0), R0, this.pitch);
    U = rotateAroundAxis(U, F, this.roll);
    return { forward: F, up: U, right: F.cross(U) };
  }

  /** Ship-local point → world point. */
  toWorld(x, y, z) {
    const { forward: F, up: U, right: S } = this.frame;
    return this.position.add(F.scale(x)).add(U.scale(y)).add(S.scale(z));
  }

  place() {
    const { forward: F, up: U, right: S } = this.frame;
    setMeshFrame(this.body, this.position, F, U);
    setMeshFrame(this.cockpit, this.position, F, U);
    const a = this.rampAngle;
    setMeshFrame(this.ramp, this.toWorld(RAMP.hingeX, RAMP.hingeY, 0), rotateAroundAxis(F, S, a), rotateAroundAxis(U, S, a));
    const t = this.tilt * DEG;
    const nu = U.scale(Math.cos(t)).add(F.scale(Math.sin(t)));   // rotor axis
    const nf = F.scale(Math.cos(t)).sub(U.scale(Math.sin(t)));
    [-1, 1].forEach((side, k) => {
      const p = this.position.add(F.scale(NACELLE_PIVOT.x)).add(U.scale(NACELLE_PIVOT.y)).add(S.scale(side * NACELLE_PIVOT.z));
      setMeshFrame(this.nacelles[k], p, nf, nu);
      const spin = side * this._rotorAngle; // the two rotors turn opposite ways
      setMeshFrame(this.rotors[k], p.add(nu.scale(ROTOR.height)), rotateAroundAxis(nf, nu, spin), nu);
    });
    // Lights: steady ones, plus strobes that blink twice a second-ish.
    setMeshFrame(this.lightsMesh, this.position, F, U);
    setMeshFrame(this.strobes, this.position, F, U);
    this.lightsMesh.visible = this.lights && !this.destroyed;
    this.strobes.visible = this.lights && !this.destroyed && (this._time % 1.3) < 0.08;
    // Landing gear: each leg swings about the ship's side axis; hidden once folded away.
    const g = this.gear * this.gear * (3 - 2 * this.gear);
    GEAR.units.forEach((u, k) => {
      const leg = this.gearLegs[k], a = u.fold * (1 - g);
      leg.visible = this.gear > 0.03;
      setMeshFrame(leg, this.toWorld(u.x, u.y, u.z), S, rotateAroundAxis(U, S, a));
    });
    // Top gun.
    const F1 = rotateAroundAxis(F, U, this.topYaw);
    setMeshFrame(this.topBase, this.toWorld(TOP_GUN.x, TOP_GUN.y, 0), F1, U);
    const tf = this.topFrame;
    setMeshFrame(this.topGun, this.topPivot, tf.forward, tf.up);
  }

  /** Ramp angle in degrees: + = tip below level. */
  get rampAngle() {
    const t = this.rampOpen * this.rampOpen * (3 - 2 * this.rampOpen); // ease in/out
    return RAMP.closedAngle + (RAMP.openAngle - RAMP.closedAngle) * t;
  }
  /** Ship-local x of the ramp's tip. */
  get rampTipX() { return RAMP.hingeX - RAMP.length * Math.cos(this.rampAngle * DEG); }

  /** Floor height inside the ship (ship-local), or null where you can't stand. */
  deckHeight(x, z) {
    if (x > CABIN_FRONT) return null;
    if (x >= RAMP.hingeX) return Math.abs(z) <= 0.9 ? CABIN_FLOOR : null;
    if (this.rampOpen < 0.95) return null; // closed ramp = back wall
    const a = this.rampAngle * DEG, d = (RAMP.hingeX - x) / Math.cos(a);
    if (d > RAMP.length) return null;
    const half = RAMP.halfWidthHinge + (RAMP.halfWidthTip - RAMP.halfWidthHinge) * (d / RAMP.length) - 0.1;
    if (Math.abs(z) > Math.min(0.9, half)) return null;
    return RAMP.hingeY - d * Math.sin(a);
  }

  /**
   * Fly itself: hold `target` = { position, velocity, yaw } (e.g. a spot beside a
   * moving train). Used when the pilot leaves the controls; later by AI pilots.
   */
  autopilot(dt, target, collide = null) {
    const sp = this.specs, clamp = (v) => Math.max(-1, Math.min(1, v));
    const err = target.position.sub(this.position);
    let corr = err.scale(0.9);
    if (corr.length() > 25) corr = corr.normalize().scale(25);
    const want = target.velocity.add(corr);
    const F = this.headingForward, R = this.headingRight;
    const f = want.dot(F), s = want.dot(R);
    const boost = f > sp.maxSpeed ? 1 : 0;
    const forward = f >= 0 ? clamp(f / (boost ? sp.boostSpeed : sp.maxSpeed)) : clamp(f / sp.reverseSpeed);
    const dYaw = ((((target.yaw - this.yaw) % 360) + 540) % 360) - 180;
    this.update(dt, {
      forward, strafe: clamp(s / sp.strafeSpeed), lift: clamp(want.y / sp.climbSpeed),
      turn: clamp(dYaw / 15), boost,
    }, collide);
  }

  /** Mouse up/down: move the aimer (degrees, + = up). */
  moveAim(deg) { this.aimPitch = Math.max(-this.specs.aimDown, Math.min(this.specs.aimUp, this.aimPitch + deg)); }
  /** Where the aimer points (world): the ship's heading, tilted up/down by aimPitch. */
  get aimDir() { return rotateAroundAxis(this.headingForward, this.headingRight, this.aimPitch); }
  /** Where the aimer's line starts (the nose, level with the chin guns). */
  get aimOrigin() { return this.toWorld(8, -1.2, 0); }

  /** Aims a FreeCamera from the pilot's seat, or from behind the ship. */
  cameraView(camera) {
    const { forward: F, up: U, right: S } = this.frame;
    if (this.view === "cockpit") {
      const eye = this.toWorld(6.1, 0.85, 0);
      const F1 = rotateAroundAxis(F, U, this.freeYaw), S1 = rotateAroundAxis(S, U, this.freeYaw);
      const pitch = Math.max(-80, Math.min(70, this.aimPitch * 0.7 - 4 + this.freePitch));
      camera.setFrame(eye, rotateAroundAxis(F1, S1, pitch), rotateAroundAxis(U, S1, pitch));
    } else {
      // Camera on a boom behind the ship: zoom = boom length, free look swings it around.
      // It tilts part of the way with the aimer, so the aimer stays on screen.
      const up = new Point(0, 1, 0), d = this.camDist;
      const Fh = rotateAroundAxis(this.headingForward, up, this.freeYaw), Rh = Fh.cross(up).normalize();
      const look = Math.max(-80, Math.min(80, -14 + this.aimPitch * 0.8 + this.freePitch));
      const dir = rotateAroundAxis(Fh, Rh, look);
      const target = this.position.add(Fh.scale(12 * d / 34)).add(up.scale(2));
      const eye = target.sub(dir.scale(d * 1.25));
      camera.setFrame(eye, dir, up);
    }
  }

  /** Mouse wheel: steps > 0 zoom out, < 0 zoom in. All the way in = cockpit. */
  zoom(steps) {
    if (this.view === "cockpit") {
      if (steps > 0) { this.setView("chase"); this.camDist = 14; }
      return;
    }
    this.camDist *= Math.pow(1.15, steps);
    if (this.camDist < 13) { this.setView("cockpit"); this.camDist = 14; }
    this.camDist = Math.min(90, this.camDist);
  }
}

/**
 * The ship as something crew can stand in (same shape of object as a train car's
 * platform in crew.js): frame, velocity, floor, where a grapple line lands, and
 * where you can step off (the end of the open ramp).
 */
function makeShipPlatform(ship) {
  return {
    kind: "ship", name: "ship",
    get position() { return ship.position; },
    get forward() { return ship.frame.forward; },
    get up() { return ship.frame.up; },
    velocity: () => ship.velocity,
    deck: (x, z) => ship.deckHeight(x, z),
    bounds: { x0: SHIP_X.tail - 0.4, x1: SHIP_X.tip, y0: -3.0, y1: 1.8, z: 1.5 }, // includes the lowered ramp
    // A grapple line hooked anywhere on the ship pulls you to the ramp — if it's open.
    landingSpot: () => (ship.rampOpen > 0.95 ? { x: ship.rampTipX + 0.6, z: 0 } : null),
    canExit: (x) => ship.rampOpen > 0.95 && x < ship.rampTipX + 0.05,
  };
}

/**
 * Collision for a ship: `solid` = meshProbe of the rock, plus the train's cars as
 * boxes. Returns collide(position, radius) for Ship.update.
 */
function makeShipCollider(solid, train) {
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
    [1, 0, 1], [1, 0, -1], [-1, 0, 1], [-1, 0, -1]].map(([x, y, z]) => new Point(x, y, z).normalize());
  // down: how far below the centre it touches the ground (less with the landing gear down).
  return function collide(pos, r, down = r) {
    let p = pos, moved = false;
    for (const d of dirs) {
      const rr = d.y < -0.5 ? down : r;
      const hit = solid(p, d, rr);
      if (hit != null && hit < rr) { p = p.sub(d.scale(rr - hit)); moved = true; }
    }
    for (const car of train ? train.cars : []) {
      const F = car.forward, U = car.up, S = F.cross(U);
      const rel = p.sub(car.position);
      const x = rel.dot(F), y = rel.dot(U), z = rel.dot(S);
      const hx = car.length / 2 + r, y0 = -1.2 - r, y1 = 6.4 + r, hz = 2.2 + r;
      if (Math.abs(x) < hx && y > y0 && y < y1 && Math.abs(z) < hz) {
        const pens = [[hx - Math.abs(x), F.scale(Math.sign(x) || 1)], [y1 - y, U], [y - y0, U.scale(-1)], [hz - Math.abs(z), S.scale(Math.sign(z) || 1)]];
        pens.sort((a, b) => a[0] - b[0]);
        p = p.add(pens[0][1].scale(pens[0][0]));
        moved = true;
      }
    }
    return moved ? p : null;
  };
}
