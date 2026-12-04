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
  turnRate: 62,        // degrees/second, fastest it can turn (keys or mouse)
  turnResponse: 3.3,   // how quickly a turn builds up / settles (lower = heavier, smoother)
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
  b.loft(S.cabin, X.cabinEnd, S.tail, X.tail, SC.hull, { capA: false });

  // Cockpit glass: top, upper chamfers, and side windows.
  for (const i of [2, 3, 4]) sectionPanel(b, S.nose, X.nose, S.cabin, X.cockpit, i, 0.06, 0.94, 0.06, 0.9, SC.glass);
  for (const i of [1, 5]) sectionPanel(b, S.nose, X.nose, S.cabin, X.cockpit, i, 0.45, 0.95, 0.1, 0.9, SC.glass);
  // Cabin side windows (small portholes as panels).
  for (const x0 of [3.2, 1.2, -0.8]) {
    b.boxPair(x0 - 0.35, x0 + 0.35, 0.45, 0.85, 1.42, 1.47, SC.glass);
  }
  // Rear ramp (underside of the tail) and side door.
  sectionPanel(b, S.cabin, X.cabinEnd, S.tail, X.tail, 0, 0.1, 0.9, 0.02, 0.75, SC.trim);
  b.box(2.4, 3.9, -1.05, 0.3, 1.31, 1.5, { fill: SC.panel, stroke: SC.dark, lineWidth: 1.5 });
  // Sponsons (side fuel/gear pods), nose sensor, hydrogen glow line, nav + landing lights.
  b.boxPair(-1.6, 2.6, -1.45, -0.45, 1.3, 1.95, SC.panel);
  b.box(7.5, 8.2, -1.0, -0.62, -0.25, 0.25, SC.dark);
  b.boxPair(-3.4, 5.4, 0.62, 0.7, 1.42, 1.45, SC.glow);
  b.box(7.0, 7.4, -1.25, -1.18, -0.3, 0.3, SC.light);

  // Wing (high, on top of the cabin) with a fairing and dark leading edge.
  b.box(-2.3, 1.7, 1.3, 1.62, -1.05, 1.05, SC.panel);
  b.box(-1.7, 0.9, 1.45, 1.8, -NACELLE_PIVOT.z + 0.6, NACELLE_PIVOT.z - 0.6, SC.hull);
  b.box(0.9, 1.1, 1.5, 1.75, -NACELLE_PIVOT.z + 0.6, NACELLE_PIVOT.z - 0.6, SC.dark);
  // Twin tail.
  b.box(-9.0, -7.6, 1.35, 1.5, -2.95, 2.95, SC.hull);
  b.boxPair(-9.1, -7.5, 0.9, 3.5, 2.78, 2.95, SC.hull);
  b.boxPair(-9.12, -8.85, 3.1, 3.4, 2.78, 2.96, SC.nav);
  return b.mesh.changed();
}

/** Engine pod. Local +Y = rotor axis (points up when hovering), +X = ship forward. */
function buildNacelle() {
  const b = new CarBuilder(SC.hull);
  b.cylY(0, 0, -1.7, 1.6, 0.8, 10, SC.hull);
  b.cylY(0, 0, 1.6, 1.78, 0.84, 10, SC.glow);          // hydrogen glow ring
  b.cylY(0, 0, -1.95, -1.7, 0.6, 10, SC.glow);         // exhaust glow
  b.cylY(0, 0, 1.78, 2.0, 0.5, 8, SC.dark);            // gearbox under the hub
  b.box(0.55, 0.95, -0.9, 0.9, -0.3, 0.3, SC.trim);    // intake
  return b.mesh.changed();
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
  return b.mesh.changed();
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
  return b.mesh.changed();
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
    this.lookPitch = -5;     // cockpit view: how far the pilot looks up/down
    this.view = "chase";     // "cockpit" or "chase"
    this._rotorAngle = 0;
    this._yawRate = 0;       // current turn speed, degrees/second
    this._pendingYaw = 0;    // mouse turn asked for but not turned yet
    this._stick = { forward: 0, strafe: 0, lift: 0 }; // smoothed controls

    this.body = buildShipBody();
    this.cockpit = buildCockpit();
    this.cockpit.visible = false;
    this.nacelles = [buildNacelle(), buildNacelle()];
    this.rotors = [buildRotor(), buildRotor()];
    this.place();
  }

  get meshes() { return [this.body, this.cockpit, ...this.nacelles, ...this.rotors]; }
  addTo(scene) { for (const m of this.meshes) scene.add(m); }
  removeFrom(scene) { for (const m of this.meshes) scene.remove(m); }

  setView(view) {
    this.view = view;
    this.body.visible = view !== "cockpit";
    this.cockpit.visible = view === "cockpit";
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

    // Turning has weight: the mouse asks for an amount of turn, keys ask for a turn speed;
    // the ship eases toward that speed (never faster than turnRate) and eases out again.
    this._pendingYaw += mouseTurn;
    const wantRate = Math.max(-sp.turnRate, Math.min(sp.turnRate,
      turn * sp.turnRate + this._pendingYaw * sp.turnResponse));
    this._yawRate += (wantRate - this._yawRate) * (1 - Math.exp(-sp.turnResponse * 2 * dt));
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
    if (collide) {
      const fixed = collide(this.position, sp.radius);
      if (fixed) {
        const push = fixed.sub(this.position);
        if (push.length() > 1e-6) {
          const n = push.normalize(), into = this.velocity.dot(n);
          if (into < 0) this.velocity = this.velocity.sub(n.scale(into)); // stop moving into the wall
        }
        this.position = fixed;
      }
    }

    // Looks: nose dips when speeding up, banks when strafing/turning, engines tilt with speed.
    const aF = dt > 0 ? dh.dot(F) / dt : 0, aR = dt > 0 ? dh.dot(R) / dt : 0;
    const ease = 1 - Math.exp(-3.5 * dt);
    const speedFrac = Math.max(0, this.forwardSpeed) / sp.maxSpeed;
    const wantPitch = -Math.max(-1, Math.min(1, aF / sp.accel)) * 10 - Math.min(1, speedFrac) * 4;
    const wantRoll = Math.max(-1, Math.min(1, aR / sp.accel)) * 14 - Math.max(-25, Math.min(25, this._yawRate * 0.45));
    this.pitch += (wantPitch - this.pitch) * ease;
    this.roll += (wantRoll - this.roll) * ease;
    // Engines swing over gradually, easing in and out (smoothstep of speed).
    const sf = Math.min(1, speedFrac);
    this.tilt += (sf * sf * (3 - 2 * sf) * 75 - this.tilt) * (1 - Math.exp(-1.2 * dt));
    this._rotorAngle = (this._rotorAngle + ROTOR.revsPerSecond * 360 * dt) % 360;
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
    const t = this.tilt * DEG;
    const nu = U.scale(Math.cos(t)).add(F.scale(Math.sin(t)));   // rotor axis
    const nf = F.scale(Math.cos(t)).sub(U.scale(Math.sin(t)));
    [-1, 1].forEach((side, k) => {
      const p = this.position.add(F.scale(NACELLE_PIVOT.x)).add(U.scale(NACELLE_PIVOT.y)).add(S.scale(side * NACELLE_PIVOT.z));
      setMeshFrame(this.nacelles[k], p, nf, nu);
      const spin = side * this._rotorAngle; // the two rotors turn opposite ways
      setMeshFrame(this.rotors[k], p.add(nu.scale(ROTOR.height)), rotateAroundAxis(nf, nu, spin), nu);
    });
  }

  /** Aims a FreeCamera from the pilot's seat, or from behind the ship. */
  cameraView(camera) {
    const { forward: F, up: U, right: S } = this.frame;
    if (this.view === "cockpit") {
      const eye = this.toWorld(6.1, 0.85, 0);
      const look = rotateAroundAxis(F, S, this.lookPitch);
      camera.setFrame(eye, look, rotateAroundAxis(U, S, this.lookPitch));
    } else {
      const F0 = this.headingForward;
      const eye = this.position.sub(F0.scale(34)).add(new Point(0, 11, 0));
      const target = this.position.add(F0.scale(12)).add(new Point(0, 2, 0));
      camera.setFrame(eye, target.sub(eye), new Point(0, 1, 0));
    }
  }
}
