// =============================================================================
// crew.js — a crew member on foot (first person), with MAGNETIC BOOTS.
//
// Three ways to be:
//   "deck"   boots locked to a train car's steel. You walk on the car's roof and
//            lean / flip with it (even upside down). You can't walk off the side;
//            only jumping (or later, getting hit) takes you off.
//   "air"    falling / jumping. Keeps the train's speed, a little air drag,
//            gravity. Touching a car roof locks the boots on again.
//   "ground" standing on rock / snow (not the train).
//
// Needs: 3d.js, train.js (Train, CAR_GAP, CarBuilder, setMeshFrame,
// rotateAroundAxis).
// =============================================================================

const CREW_SPECS = {
  walkSpeed: 4.2,     // m/s relative to what you stand on
  runSpeed: 7.5,      // holding Shift
  jumpSpeed: 5.2,     // m/s upward (≈ 1.4 m high jump)
  gravity: 9.8,
  airDrag: 0.15,      // how fast the air slows you once you leave the train (per second)
  airControl: 2.5,    // how much you can steer in the air (m/s²)
  climb: 2.5,         // tallest step / ledge you can climb onto, metres
  eyeHeight: 1.7,
  deadlyFall: 22,     // landing on rock faster than this (m/s) kills you
};

// -----------------------------------------------------------------------------
// Car decks: the walkable top of each car type, in car-local space
// (+X forward, +Y roof, +Z right). deck(x, z) → height of the surface, or null
// where you can't stand (over the edge, past the end of the train).
// The gap between two cars is bridged (you step across the couplers).
// -----------------------------------------------------------------------------

/** Top of a 6-corner hull section: flat top, sloped shoulders. */
function sectionTop(z, top, topHalf, side, sideHalf) {
  const a = Math.abs(z);
  if (a <= topHalf) return top;
  if (a <= sideHalf) return top + ((a - topHalf) / (sideHalf - topHalf)) * (side - top);
  return null;
}
const inBox = (x, z, x0, x1, halfZ) => x >= x0 && x <= x1 && Math.abs(z) <= halfZ;
const disc = (x, z, cx, cz, r) => (x - cx) ** 2 + (z - cz) ** 2 <= r * r;

const CAR_DECKS = {
  engine(x, z) {
    let h;
    if (x <= 4.5) h = sectionTop(z, 5.2, 1.4, 4.3, 2.0);
    else { // sloping nose
      const t = Math.min(1, (x - 4.5) / 4.5);
      h = sectionTop(z, 5.2 - 1.8 * t, 1.4 - 0.4 * t, 4.3 - 1.7 * t, 2.0 - 0.3 * t);
    }
    if (h == null) return null;
    // Hydrogen tanks on the roof (you can climb over them).
    if (x >= -3.2 && x <= 3.2) {
      for (const tz of [-0.75, 0.75]) {
        const dz = z - tz;
        if (Math.abs(dz) < 0.55) h = Math.max(h, 5.75 + Math.sqrt(0.55 * 0.55 - dz * dz));
      }
    }
    if (disc(x, z, -7, 0, 1.4)) h = Math.max(h, 6.8); // turret top
    return h;
  },
  cargo(x, z) {
    let h = sectionTop(z, 5.2, 1.4, 4.3, 2.0);
    if (h == null) return null;
    if (inBox(x, z, -5.0, -3.6, 0.7) || inBox(x, z, 3.6, 5.0, 0.7)) h = 5.35; // roof hatches
    return h;
  },
  gun(x, z) {
    let h = sectionTop(z, 3.8, 1.6, 3.2, 2.0);
    if (h == null) return null;
    for (const lx of [-4.8, -3.3, 3.3, 4.8]) if (inBox(x, z, lx - 0.6, lx + 0.6, 1.0)) h = 4.3; // ammo lockers
    if (disc(x, z, 0, 0, 1.9)) h = 6.0; // turret top
    return h;
  },
  tanker(x, z) {
    if (Math.abs(x) > 6.2) return Math.abs(z) <= 0.6 ? 5.2 : Math.abs(z) <= 1.9 ? 2.2 : null; // end catwalk / flatbed
    if (Math.abs(z) > 1.45) return null;
    let h = 3.95 + Math.sqrt(1.75 * 1.75 - z * z);
    if (inBox(x, z, -6.2, 6.2, 0.45)) h = 5.76; // walkway
    if (inBox(x, z, -0.5, 0.5, 0.5)) h = 6.1;   // valve housing
    return h;
  },
};

/**
 * Deck height on car `ci` of `train` at local (x, z), including the half-gap
 * toward each neighbour (the deck height there is the car's end height).
 */
function deckHeight(train, ci, x, z) {
  const car = train.cars[ci], half = car.length / 2;
  const deck = CAR_DECKS[car.type];
  if (!deck) return null;
  const hasFront = ci > 0, hasBack = ci < train.cars.length - 1;
  // (Reaches the whole gap, so curves between cars never leave a hole.)
  if (x > half) { if (!hasFront || x > half + CAR_GAP) return null; x = half - 0.01; }
  if (x < -half) { if (!hasBack || x < -half - CAR_GAP) return null; x = -half + 0.01; }
  return deck(x, z);
}

/** Car-local coordinates of a world point. */
function carLocal(car, p) {
  const S = car.forward.cross(car.up), rel = p.sub(car.position);
  return { x: rel.dot(car.forward), y: rel.dot(car.up), z: rel.dot(S) };
}
/** World point from car-local coordinates. */
function carWorld(car, x, y, z) {
  const S = car.forward.cross(car.up);
  return car.position.add(car.forward.scale(x)).add(car.up.scale(y)).add(S.scale(z));
}
/** Re-express vector v from one frame (F0,U0) in another (F1,U1) — "carry it along". */
function carryVector(v, F0, U0, F1, U1) {
  const S0 = F0.cross(U0), S1 = F1.cross(U1);
  return F1.scale(v.dot(F0)).add(U1.scale(v.dot(U0))).add(S1.scale(v.dot(S0)));
}

// -----------------------------------------------------------------------------
// The suit: full-body white hex-carbon armour (raiders), helmet with red
// goggles, hydrogen generator on the back with its cyan glow.
// Local: +X forward, +Y up, feet at y = 0.
// -----------------------------------------------------------------------------
const SUIT_COLORS = {
  raider: { suit: "#e9edf1", plate: "#cfd6dd", joint: "#8e979f", goggle: { fill: "#ff3b30", shade: false } },
  theocracy: { suit: "#2a2d31", plate: "#5d636a", joint: "#17191c", goggle: { fill: "#ff3b30", shade: false } },
};
const SUIT_GLOW = { fill: "#5fe8ff", shade: false };

function buildSuitMesh(colors = SUIT_COLORS.raider) {
  const c = colors, b = new CarBuilder(c.suit);
  // Legs + boots (boots dark: the magnets).
  for (const z of [-0.13, 0.13]) {
    b.box(-0.12, 0.16, 0, 0.12, z - 0.09, z + 0.09, c.joint);        // boot
    b.box(-0.08, 0.08, 0.12, 0.5, z - 0.08, z + 0.08, c.suit);       // shin
    b.box(-0.06, 0.1, 0.42, 0.56, z - 0.085, z + 0.085, c.plate);    // knee plate
    b.box(-0.09, 0.09, 0.5, 0.92, z - 0.09, z + 0.09, c.suit);       // thigh
  }
  b.box(-0.12, 0.12, 0.88, 1.0, -0.22, 0.22, c.joint);               // belt
  // Torso: chest plate.
  b.loft([[1.0, -0.2], [1.0, 0.2], [1.45, 0.25], [1.45, -0.25]], -0.12,
         [[1.0, -0.2], [1.0, 0.2], [1.45, 0.25], [1.45, -0.25]], 0.13, c.suit);
  b.box(0.13, 0.16, 1.12, 1.4, -0.18, 0.18, c.plate);
  // Arms.
  for (const z of [-0.33, 0.33]) {
    b.box(-0.07, 0.07, 1.22, 1.46, z - 0.08, z + 0.08, c.plate);     // shoulder
    b.box(-0.06, 0.06, 0.92, 1.24, z - 0.06, z + 0.06, c.suit);      // upper arm
    b.box(-0.02, 0.24, 0.9, 1.0, z - 0.055, z + 0.055, c.suit);      // forearm (bent forward)
    b.box(0.24, 0.32, 0.89, 1.0, z - 0.05, z + 0.05, c.joint);       // glove
  }
  // Helmet: full face mask with goggles.
  b.box(-0.04, 0.06, 1.45, 1.53, -0.07, 0.07, c.joint);              // neck
  b.loft([[1.52, -0.14], [1.52, 0.14], [1.8, 0.14], [1.8, -0.14]], -0.14,
         [[1.54, -0.12], [1.54, 0.12], [1.78, 0.12], [1.78, -0.12]], 0.15, c.suit);
  b.box(0.15, 0.17, 1.66, 1.72, -0.1, 0.1, c.goggle);                // goggles
  b.box(0.15, 0.2, 1.55, 1.62, -0.05, 0.05, c.joint);                // filter / mask
  // Generator on the back + its glow + the cord.
  b.box(-0.3, -0.12, 1.0, 1.4, -0.16, 0.16, c.joint);
  b.box(-0.31, -0.3, 1.1, 1.3, -0.08, 0.08, SUIT_GLOW);
  return b.mesh.changed();
}

// -----------------------------------------------------------------------------
// CrewMember
// -----------------------------------------------------------------------------
class CrewMember {
  /**
   * options: train (the Train they can stand on), solid (a probe from meshProbe —
   * the rock and ground), specs, colors.
   */
  constructor({ train, solid = null, specs = CREW_SPECS, colors = SUIT_COLORS.raider } = {}) {
    this.train = train;
    this.solid = solid;
    this.specs = specs;
    this.mode = "air";
    this.position = new Point(0, 0, 0);   // feet, world
    this.velocity = new Point(0, 0, 0);   // world (air / ground modes)
    this.look = new Point(1, 0, 0);       // where the eyes point, world
    this.up = new Point(0, 1, 0);         // which way is "up" for the body (smoothed)
    this.view = "first";                  // "first" or "third"
    this.dead = false;
    this.lastLanding = 0;                 // m/s of the last landing on rock
    // Deck state.
    this.car = -1; this.x = 0; this.z = 0; this.foot = 0;
    this._frame = null;                   // last car frame, to carry the look along
    this.mesh = buildSuitMesh(colors);
  }

  addTo(scene) { scene.add(this.mesh); this._syncMesh(); }

  /** Put the boots on car `ci` at local (x, z), looking along the train. */
  placeOnCar(ci, x = 0, z = 0) {
    const car = this.train.cars[ci];
    this.mode = "deck"; this.dead = false; this._blend = null;
    this.car = ci; this.x = x; this.z = z;
    this.foot = deckHeight(this.train, ci, x, z) ?? 5;
    this.look = car.forward; this.up = car.up;
    this._frame = { F: car.forward, U: car.up };
    this.position = carWorld(car, x, this.foot, z);
  }

  get carObj() { return this.mode === "deck" ? this.train.cars[this.car] : null; }

  /** Velocity of the train car under you (world), assuming it runs at train.speed. */
  carVelocity(car) { return car.forward.scale(this.train.speed); }

  /** Turn the head: yaw degrees (+ = left) and pitch degrees (+ = up). */
  turnHead(yawDeg, pitchDeg) {
    const U = this.up;
    let L = rotateAroundAxis(this.look, U, yawDeg);
    const R = L.cross(U).normalize();
    const L2 = rotateAroundAxis(L, R, pitchDeg);
    const elev = Math.asin(Math.max(-1, Math.min(1, L2.dot(U)))) / DEG;
    if (Math.abs(elev) < 85) L = L2;
    this.look = L.normalize();
  }

  /** Flat heading (look with the up part removed) and right. */
  get heading() {
    const U = this.up;
    let h = this.look.sub(U.scale(this.look.dot(U)));
    if (h.length() < 1e-4) h = rotateAroundAxis(U, U.cross(new Point(1, 0, 0)).normalize(), 90);
    return h.normalize();
  }

  /**
   * input: forward (-1..1), strafe (-1..1, + = right), run (0/1), jump (0/1).
   */
  update(dt, input = {}) {
    if (this.dead) { this._syncMesh(); return; }
    if (this.mode === "deck") this._updateDeck(dt, input);
    else this._updateFree(dt, input);
    this._syncMesh();
  }

  _updateDeck(dt, { forward = 0, strafe = 0, run = 0, jump = 0 }) {
    const sp = this.specs, train = this.train;
    let car = train.cars[this.car];

    // The car turned / leaned / flipped since last frame: carry our view with it.
    if (this._frame) this.look = carryVector(this.look, this._frame.F, this._frame.U, car.forward, car.up).normalize();
    this.up = this.up.add(car.up.sub(this.up).scale(1 - Math.exp(-12 * dt))).normalize();

    // Walk in the car's own x/z.
    const U = car.up, S = car.forward.cross(U);
    const h = this.look.sub(U.scale(this.look.dot(U))).normalize();
    const r = h.cross(U);
    let mv = h.scale(forward).add(r.scale(strafe));
    if (mv.length() > 1) mv = mv.normalize();
    const speed = run ? sp.runSpeed : sp.walkSpeed;
    const dx = mv.dot(car.forward) * speed * dt, dz = mv.dot(S) * speed * dt;
    const can = (x, z) => {
      const hh = deckHeight(train, this.car, x, z);
      return hh != null && hh - this.foot <= sp.climb ? hh : null;
    };
    if (can(this.x + dx, this.z + dz) != null) { this.x += dx; this.z += dz; }
    else if (can(this.x + dx, this.z) != null) this.x += dx;
    else if (can(this.x, this.z + dz) != null) this.z += dz;

    // Crossed the middle of a gap → step onto the next car.
    const mid = car.length / 2 + CAR_GAP / 2;
    if (this.x > mid && this.car > 0) {
      this._switchCar(this.car - 1);
    } else if (this.x < -mid && this.car < train.cars.length - 1) {
      this._switchCar(this.car + 1);
    }
    car = train.cars[this.car];

    // Feet follow the surface (quick up when climbing, quicker down).
    const target = deckHeight(train, this.car, this.x, this.z) ?? this.foot;
    const k = target > this.foot ? 10 : 18;
    this.foot += (target - this.foot) * (1 - Math.exp(-k * dt));
    this.position = carWorld(car, this.x, this.foot, this.z);
    this._frame = { F: car.forward, U: car.up };
    if (this._blend) {
      this._blend = this._blend.scale(Math.exp(-10 * dt));
      if (this._blend.length() < 0.01) this._blend = null;
    }

    if (jump) {
      this._blend = null;
      // Leave the train: keep its speed, plus the jump and how we were walking.
      this.velocity = this.carVelocity(car).add(car.up.scale(sp.jumpSpeed)).add(mv.scale(speed));
      this.mode = "air";
      this._frame = null;
      this._airTime = 0;
    }
  }

  _switchCar(ci) {
    // Neighbouring cars can be rolled differently (mid-flip), so keep our place on
    // the roof (side position + height) and only re-measure how far along we are.
    // The small jump in the world is smoothed out for the camera.
    const from = this.train.cars[this.car], to = this.train.cars[ci];
    const p = carWorld(from, this.x, this.foot, this.z);
    const l = carLocal(to, p);
    this.car = ci; this.x = l.x;
    this._blend = p.sub(carWorld(to, this.x, this.foot, this.z)).add(this._blend || new Point(0, 0, 0));
    this._frame = { F: to.forward, U: to.up }; // the look stays where it is in the world
  }

  _updateFree(dt, { forward = 0, strafe = 0, run = 0, jump = 0 }) {
    const sp = this.specs;
    this._airTime = (this._airTime || 0) + dt;
    // Body rights itself to world up.
    this.up = this.up.add(new Point(0, 1, 0).sub(this.up).scale(1 - Math.exp(-3 * dt))).normalize();
    const h = this.heading, r = h.cross(this.up);
    let mv = h.scale(forward).add(r.scale(strafe));
    if (mv.length() > 1) mv = mv.normalize();

    if (this.mode === "ground") {
      const speed = run ? sp.runSpeed : sp.walkSpeed;
      const want = new Point(mv.x * speed, 0, mv.z * speed);
      this.velocity = new Point(want.x, this.velocity.y, want.z);
      if (jump) { this.velocity = this.velocity.add(new Point(0, sp.jumpSpeed, 0)); this.mode = "air"; this._airTime = 0; }
    } else {
      // Air: gravity, a little drag (the train pulls away from you), slight steering.
      const drag = Math.exp(-sp.airDrag * dt);
      this.velocity = new Point(this.velocity.x * drag, this.velocity.y - sp.gravity * dt, this.velocity.z * drag)
        .add(new Point(mv.x, 0, mv.z).scale(sp.airControl * dt));
    }

    const old = this.position;
    let next = old.add(this.velocity.scale(dt));

    // Landing on a train car: boots lock on.
    if (this.mode === "air" && this._airTime > 0.15) {
      const train = this.train;
      for (let ci = 0; ci < train.cars.length; ci++) {
        const car = train.cars[ci];
        const l = carLocal(car, next);
        if (Math.abs(l.x) > car.length / 2 + CAR_GAP) continue;
        const d = deckHeight(train, ci, l.x, l.z);
        if (d == null) continue;
        const relUp = this.velocity.sub(this.carVelocity(car)).dot(car.up);
        if (l.y <= d + 0.05 && l.y > d - 1.2 && relUp <= 0.5) {
          this.mode = "deck"; this.car = ci; this.x = l.x; this.z = l.z; this.foot = l.y;
          this._frame = { F: car.forward, U: car.up };
          this.position = carWorld(car, l.x, l.y, l.z);
          return;
        }
      }
    }

    // Rock and ground.
    if (this.solid) {
      const down = new Point(0, -1, 0);
      const probeFrom = next.add(new Point(0, 1.0, 0));
      const hit = this.solid(probeFrom, down, 1.0 + 0.6);
      if (hit != null && hit <= 1.0 + 0.02 && this.velocity.y <= 0) {
        // Stand on it.
        next = probeFrom.add(down.scale(hit));
        if (this.mode === "air") {
          this.lastLanding = -this.velocity.y;
          if (-this.velocity.y > sp.deadlyFall) this.dead = true;
        }
        this.mode = "ground";
        this.velocity = new Point(this.velocity.x, 0, this.velocity.z);
      } else if (this.mode === "ground" && (hit == null || hit > 1.0 + 0.5)) {
        this.mode = "air"; this._airTime = 1; // walked off an edge
      } else if (this.mode === "ground" && hit != null) {
        next = probeFrom.add(down.scale(hit)); // follow the slope
      }
      // Walls: push out horizontally.
      for (const d of [new Point(1, 0, 0), new Point(-1, 0, 0), new Point(0, 0, 1), new Point(0, 0, -1)]) {
        const chest = next.add(new Point(0, 1.1, 0));
        const w = this.solid(chest, d, 0.4);
        if (w != null && w < 0.4) next = next.sub(d.scale(0.4 - w));
      }
    }
    this.position = next;
  }

  /** Eye position, look direction and up — for the camera. */
  cameraView(camera) {
    const eye = this.position.add(this.up.scale(this.specs.eyeHeight)).add(this._blend || new Point(0, 0, 0));
    if (this.view === "third") {
      const back = eye.sub(this.look.scale(5)).add(this.up.scale(1.2));
      camera.setFrame(back, eye.add(this.look.scale(3)).sub(back).normalize(), this.up);
    } else {
      camera.setFrame(eye, this.look, this.up);
    }
  }

  _syncMesh() {
    this.mesh.visible = this.view !== "first";
    if (this.dead) { setMeshFrame(this.mesh, this.position, this.up, this.heading.scale(-1)); return; } // lying down
    setMeshFrame(this.mesh, this.position, this.heading, this.up);
  }
}
