// =============================================================================
// crew.js — a crew member on foot (first person), with MAGNETIC BOOTS.
//
// Three ways to be:
//   "deck"   boots locked to a "platform": a train car's roof or the ship's cabin
//            and ramp. You walk on it and lean / flip with it (even upside down).
//            You can't walk off a car's side; only jumping (or later, getting hit)
//            takes you off. The ship's open ramp you can walk off the end of.
//   "air"    falling / jumping. Keeps the train's speed, a little air drag,
//            gravity. Touching a car roof locks the boots on again.
//   "ground" standing on rock / snow (not the train).
//   "zip"    being pulled along a grapple line.
//
// Grapple line: it hooks onto anything you point at. Train cars and the ship's
// open ramp pull you in and your boots lock on; flat rock / snow you land on;
// walls, overhangs, rails, the ship's hull and enemies you hang from (an enemy
// on foot: you're pulled up to them and let go). Fire again / jump to let go.
//
// Needs: 3d.js, train.js (Train, CAR_GAP, CarBuilder, setMeshFrame,
// rotateAroundAxis).
// =============================================================================

const CREW_SPECS = {
  walkSpeed: 4.2,     // m/s relative to what you stand on
  runSpeed: 7.5,      // holding Shift
  carrySpeed: 2.6,    // carrying a crate (no running)
  crouchSpeed: 2.0,   // sneaking (holding crouch)
  crouchEye: 1.05,    // eye height crouched
  slideEye: 0.8,      // eye height mid-slide
  slideSpeed: 10.5,   // crouch while running: slide off at this speed (m/s)…
  slideTime: 0.85,    //   …slowing down to a crouch over this long (s)
  slideSteer: 1.5,    //   how much you can turn mid-slide (per second)
  // Skis (on rock / snow, not on the train): gravity pulls you down the hill, so the
  // longer and steeper it is, the faster you go — until the air holds you back.
  skiDeadlyFall: 40,  // on skis, landings only kill above this (m/s straight into the snow)
  skiFriction: 0.03,  // snow friction (fraction of gravity)
  skiDrag: 0.0032,    // air drag (× speed²) — top speed ≈ 120 km/h on the steepest part
  tuckDrag: 0.0017,   //   …crouched in a tuck (C): faster
  skiGrip: 4.5,       // how hard the edges hold a line when you turn (per second)
  skiTurn: 110,       // A/D turn rate, degrees per second (the mouse steers too)
  skiPush: 3.0,       // W: skate / pole along when slow (m/s²)…
  skiPushMax: 7,      //   …up to this speed
  skiBrake: 7,        // S: snowplough (m/s²)
  skiBoost: 13,       // Shift: backpack boosters push you along (m/s²)…
  skiBoostDrain: 12,  //   …using this much generator power per second
  jumpSpeed: 5.2,     // m/s upward (≈ 1.4 m high jump)
  boostUp: 6.0,       // boost jump: suit thrusters kick you up this fast (m/s), once per jump (≈ 4.5 m total)
  boostPush: 4.0,     //   …and this much forward, the way you're looking (m/s)
  boostCost: 30,      //   generator power it uses (when the suit has a generator)
  gravity: 9.8,
  airDrag: 0.15,      // how fast the air slows you once you leave the train (per second)
  airControl: 2.5,    // how much you can steer in the air (m/s²)
  climb: 2.5,         // tallest step / ledge you can climb onto, metres
  eyeHeight: 1.7,
  deadlyFall: 22,     // landing on rock faster than this (m/s) kills you
  grappleRange: 80,   // metres
  grappleShot: 160,   // how fast the hook flies out, m/s
  zipSpeed: 20,       // how fast the line pulls you in, m/s (on top of the target's own speed)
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
 * Deck height on car `ci` of `train` at local (x, z), including the gap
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

/** Local coordinates of a world point in anything with position/forward/up (a car, a platform). */
function frameLocal(f, p) {
  const S = f.forward.cross(f.up), rel = p.sub(f.position);
  return { x: rel.dot(f.forward), y: rel.dot(f.up), z: rel.dot(S) };
}
/** World point from local coordinates in anything with position/forward/up. */
function frameWorld(f, x, y, z) {
  const S = f.forward.cross(f.up);
  return f.position.add(f.forward.scale(x)).add(f.up.scale(y)).add(S.scale(z));
}
/** Re-express vector v from one frame (F0,U0) in another (F1,U1) — "carry it along". */
function carryVector(v, F0, U0, F1, U1) {
  const S0 = F0.cross(U0), S1 = F1.cross(U1);
  return F1.scale(v.dot(F0)).add(U1.scale(v.dot(U0))).add(S1.scale(v.dot(S0)));
}

// -----------------------------------------------------------------------------
// Platforms: anything crew can lock their boots onto. A platform has
//   position / forward / up   its frame right now (world)
//   velocity()                how fast it's moving (world)
//   deck(x, z)                floor height in its local space, or null
//   bounds {x0,x1,y0,y1,z}    box a grapple line can hook onto (local)
//   landingSpot(hitLocal)     where a grapple line pulls you to → {x, z}, or null
//   canExit(x, z)             true where you may step off the edge (ramp end)
//   noJump                    (optional) true inside cars: no room to jump
//   front / back / mid        (train cars) neighbours, and where the gap's middle is
// The ship's platform is made in ship.js.
// -----------------------------------------------------------------------------
function makeCarPlatforms(train) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const plats = train.cars.map((car, ci) => ({
    kind: "car", name: `${car.type} car`, ci,
    get position() { return car.position; },
    get forward() { return car.forward; },
    get up() { return car.up; },
    velocity: () => car.forward.scale(train.speed),
    deck: (x, z) => deckHeight(train, ci, x, z),
    bounds: { x0: -car.length / 2, x1: car.length / 2, y0: 0.9, y1: 6.4, z: 2.1 },
    landingSpot: (l) => ({ x: clamp(l.x, -car.length / 2 + 0.6, car.length / 2 - 0.6), z: clamp(l.z, -1.1, 1.1) }),
    canExit: () => false, // magnetic boots: you don't walk off a train car
    mid: car.length / 2 + CAR_GAP / 2,
  }));
  plats.forEach((p, i) => { p.front = plats[i - 1] || null; p.back = plats[i + 1] || null; });
  return plats;
}

/** Ray (local origin o, direction d) against a platform's bounds box → distance or null. */
function rayBounds(o, d, b) {
  let t0 = 0, t1 = Infinity;
  for (const [oo, dd, lo, hi] of [[o.x, d.x, b.x0, b.x1], [o.y, d.y, b.y0, b.y1], [o.z, d.z, -b.z, b.z]]) {
    if (Math.abs(dd) < 1e-9) { if (oo < lo || oo > hi) return null; continue; }
    let a = (lo - oo) / dd, c = (hi - oo) / dd;
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, c);
    if (t0 > t1) return null;
  }
  return t0 > 0 ? t0 : null; // starting inside doesn't count
}

// The suit model (jointed, animated, with cloth) lives in suit.js.

// -----------------------------------------------------------------------------
// CrewMember
// -----------------------------------------------------------------------------
const ZERO = new Point(0, 0, 0);

class CrewMember {
  /**
   * options: platforms (what boots can lock onto: makeCarPlatforms(train), plus
   * ship.platform), solid (meshProbe of rock + ground), specs, colors.
   */
  constructor({ platforms = [], solid = null, specs = CREW_SPECS, colors = SUIT_COLORS.raider, cloth = "halfcape" } = {}) {
    this.platforms = platforms;
    this.solid = solid;
    this.grappleSolid = solid;            // what the grapple bites into (can include more than you can walk on)
    this.grappleTargets = null;           // (o, d, range) → { t, name, at(), vel(), drop } | null: moving things
    this.specs = specs;
    this.mode = "air";                    // "deck" | "air" | "ground" | "zip"
    this.position = new Point(0, 0, 0);   // feet, world
    this.velocity = new Point(0, 0, 0);   // world (air / ground / zip)
    this.look = new Point(1, 0, 0);       // where the eyes point, world
    this.up = new Point(0, 1, 0);         // which way is "up" for the body (smoothed)
    this._view = "first";                 // "first" or "third" (see the view setter)
    // Orbit camera (player only): in third person the mouse moves the camera
    // (camLook) on its own; the body turns to face where you walk, and to
    // face the camera's aim while aimLock > 0 (shooting, grappling).
    this.orbit = false;
    this.camLook = new Point(1, 0, 0);
    this.aimLock = 0;
    this.dead = false;
    this.lastLanding = 0;                 // m/s of the last landing on rock
    // Deck state: the platform under the boots and where on it.
    this.plat = null; this.x = 0; this.z = 0; this.foot = 0;
    this._frame = null;                   // its last frame, to carry the look along
    this._blend = null;                   // camera smoothing when stepping between cars
    this.grapple = null;
    this.carrying = null;                 // a crate in your arms (heist.js)
    this.rig = new SuitRig(colors, { cloth });
  }

  addTo(scene) { this.rig.addTo(scene); this._syncMesh(); }
  setCloth(style) { this.rig.setCloth(style); }

  get view() { return this._view; }
  set view(v) {
    if (v === this._view) return;
    if (this.orbit && v === "first") this.look = this.camLook;   // keep looking where the camera was
    if (v === "third") this.camLook = this.look;
    this._view = v;
  }
  /** Where the player is looking: the camera in orbit third person, else the eyes. */
  get viewLook() { return this.orbit && this._view === "third" ? this.camLook : this.look; }
  set viewLook(v) { if (this.orbit && this._view === "third") this.camLook = v; else this.look = v; }

  /** Lock the boots onto `plat` at local (x, z). Look along it unless `look` is given. */
  placeOn(plat, x = 0, z = 0, look = null) {
    this.mode = "deck"; this.dead = false; this._blend = null; this.grapple = null;
    this.plat = plat; this.x = x; this.z = z;
    this.foot = plat.deck(x, z) ?? 0;
    this.look = (look || plat.forward).normalize();
    this.camLook = this.look;
    if (!look) this.up = plat.up;
    this._frame = { F: plat.forward, U: plat.up };
    this.position = frameWorld(plat, x, this.foot, z);
  }

  get eye() { return this.position.add(this.up.scale(this.eyeHeight)).add(this._blend || ZERO); }
  /** Eye height right now (lower when crouched or sliding). */
  get eyeHeight() {
    const sp = this.specs, c = this.crouchAmt || 0, s = this.slideAmt || 0;
    return sp.eyeHeight + (sp.crouchEye - sp.eyeHeight) * c + (sp.slideEye - sp.crouchEye) * s;
  }
  /** Sneaking: crouched and not sliding (guards have to be closer to spot you). */
  get sneaking() { return this.crouching && !this.slide && (this.mode === "deck" || this.mode === "ground"); }

  /**
   * Crouch / slide. Pressing crouch while running fast starts a slide along `mv`.
   * Returns the speed to move at this frame and the direction (mv replaced mid-slide).
   */
  _stance(dt, mv, run, crouch, baseSpeed) {
    const sp = this.specs;
    const pressed = crouch && !this._crouchWas;
    this._crouchWas = !!crouch;
    let speed = baseSpeed;
    if (pressed && run && !this.carrying && !this.slide && mv.length() > 0.3 && (this.moveSpeed0 || 0) > sp.walkSpeed + 0.5) {
      this.slide = { t: 0, dir: mv.normalize() };
    }
    if (this.slide) {
      const s = this.slide;
      s.t += dt;
      // Steer a little toward the keys (or keep going straight).
      if (mv.length() > 0.1) s.dir = s.dir.add(mv.normalize().sub(s.dir).scale(Math.min(1, sp.slideSteer * dt))).normalize();
      const k = Math.min(1, s.t / sp.slideTime);
      speed = sp.slideSpeed + (sp.crouchSpeed - sp.slideSpeed) * k * k;
      mv = s.dir;
      if (k >= 1) this.slide = null;
    } else if (crouch) speed = this.carrying ? Math.min(baseSpeed, sp.crouchSpeed) : sp.crouchSpeed;
    this.crouching = !!crouch || !!this.slide;
    const ease = 1 - Math.exp(-12 * dt);
    this.crouchAmt = (this.crouchAmt || 0) + ((this.crouching ? 1 : 0) - (this.crouchAmt || 0)) * ease;
    this.slideAmt = (this.slideAmt || 0) + ((this.slide ? 1 : 0) - (this.slideAmt || 0)) * ease;
    return { speed, mv };
  }

  /** Turn the head: yaw degrees (+ = left) and pitch degrees (+ = up). */
  turnHead(yawDeg, pitchDeg) {
    const U = this.up;
    let L = rotateAroundAxis(this.viewLook, U, yawDeg);
    const R = L.cross(U).normalize();
    const L2 = rotateAroundAxis(L, R, pitchDeg);
    const elev = Math.asin(Math.max(-1, Math.min(1, L2.dot(U)))) / DEG;
    if (Math.abs(elev) < 85) L = L2;
    this.viewLook = L.normalize();
  }

  /** Orbit third person: turn the body toward the walking direction, or to the aim. */
  _faceBody(dt, mv) {
    if (!(this.orbit && this._view === "third")) return;
    if (this.aimLock > 0) { this.aimLock -= dt; this.look = this.camLook; return; }
    const U = this.up;
    const flat = (v) => v.sub(U.scale(v.dot(U)));
    if (mv && flat(mv).length() > 0.1) {
      const want = flat(mv).normalize(), cur = flat(this.look).normalize();
      this.look = cur.add(want.sub(cur).scale(1 - Math.exp(-10 * dt))).normalize();
    } else {
      this.look = flat(this.look).length() > 1e-3 ? flat(this.look).normalize() : this.look; // level the head
    }
  }

  /** Flat heading (look with the body-up part removed). */
  get heading() {
    const U = this.up;
    let h = this.look.sub(U.scale(this.look.dot(U)));
    if (h.length() < 1e-4) h = rotateAroundAxis(U, U.cross(new Point(1, 0, 0)).normalize(), 90);
    return h.normalize();
  }

  /** input: forward (-1..1), strafe (-1..1, + = right), run (0/1), jump (0/1), crouch (0/1, held). */
  update(dt, input = {}) {
    this.moveSpeed0 = this.moveSpeed; // last frame's, to know if we're running fast enough to slide
    this.moveSpeed = 0;
    if (this.dead) { this._syncMesh(dt); return; }
    if (this.boostFlash) this.boostFlash = Math.max(0, this.boostFlash - dt);
    this._updateGrapple(dt);
    if (this.mode === "deck") this._updateDeck(dt, input);
    else if (this.mode === "zip") this._updateZip(dt, input);
    else this._updateFree(dt, input);
    if (this.mode === "air" || this.mode === "zip") {
      // Off your feet: no crouch or slide (legs tuck on their own in the jump pose).
      this.crouching = false; this.slide = null; this._crouchWas = !!input.crouch;
      const ease = 1 - Math.exp(-12 * dt);
      this.crouchAmt = (this.crouchAmt || 0) * (1 - ease);
      this.slideAmt = (this.slideAmt || 0) * (1 - ease);
    }
    this._syncMesh(dt);
  }

  // ---------------------------------------------------------------- on a deck
  _updateDeck(dt, { forward = 0, strafe = 0, run = 0, jump = 0, crouch = 0 }) {
    const sp = this.specs;
    let p = this.plat;

    // The platform turned / leaned / flipped since last frame: carry our view with it.
    if (this._frame) {
      this.look = carryVector(this.look, this._frame.F, this._frame.U, p.forward, p.up).normalize();
      this.camLook = carryVector(this.camLook, this._frame.F, this._frame.U, p.forward, p.up).normalize();
    }
    this.up = this.up.add(p.up.sub(this.up).scale(1 - Math.exp(-12 * dt))).normalize();

    // Walk in the platform's own x/z.
    const U = p.up, F = p.forward, S = F.cross(U);
    const VL = this.viewLook, h = VL.sub(U.scale(VL.dot(U))).normalize();
    let mv = h.scale(forward).add(h.cross(U).scale(strafe));
    if (mv.length() > 1) mv = mv.normalize();
    let speed;
    ({ speed, mv } = this._stance(dt, mv, run, crouch, this.carrying ? sp.carrySpeed : run ? sp.runSpeed : sp.walkSpeed));
    this._faceBody(dt, mv);
    const dx = mv.dot(F) * speed * dt, dz = mv.dot(S) * speed * dt;
    const can = (x, z) => {
      const hh = p.deck(x, z);
      return hh != null && hh - this.foot <= sp.climb;
    };
    const ox = this.x, oz = this.z;
    const nx = this.x + dx, nz = this.z + dz;
    if (can(nx, nz)) { this.x = nx; this.z = nz; }
    else if (p.canExit(nx, nz)) { this.slide = null; this._leave(p, mv.scale(speed)); return; } // stepped off the ramp
    else if (can(nx, this.z)) this.x = nx;
    else if (can(this.x, nz)) this.z = nz;
    else this.slide = null; // slid into something

    this.moveSpeed = dt > 0 ? Math.hypot(this.x - ox, this.z - oz) / dt : 0;

    // Train cars: crossed the middle of a gap → step onto the next car.
    if (p.mid) {
      if (this.x > p.mid && p.front) this._switchPlat(p.front);
      else if (this.x < -p.mid && p.back) this._switchPlat(p.back);
      p = this.plat;
    }

    // Feet follow the surface (quick up when climbing, quicker down).
    const target = p.deck(this.x, this.z) ?? this.foot;
    this.foot += (target - this.foot) * (1 - Math.exp(-(target > this.foot ? 10 : 18) * dt));
    this.position = frameWorld(p, this.x, this.foot, this.z);
    this._frame = { F: p.forward, U: p.up };
    if (this._blend) {
      this._blend = this._blend.scale(Math.exp(-10 * dt));
      if (this._blend.length() < 0.01) this._blend = null;
    }

    // Jump: leave with the platform's speed, plus the jump and how we were walking.
    // (Mid-slide you keep the slide's speed: a slide-jump goes far.)
    if (jump && !p.noJump) this._leave(p, mv.scale(speed).add(p.up.scale(sp.jumpSpeed * (this.carrying ? 0.7 : 1))));
  }

  _leave(p, extra) {
    this._blend = null;
    this.slide = null;
    this._boosts = 1;
    this.velocity = p.velocity().add(extra);
    this.mode = "air";
    this.plat = null;
    this._frame = null;
    this._airTime = 0;
  }

  _switchPlat(to) {
    // Neighbouring cars can be rolled differently (mid-flip), so keep our place on
    // the roof (side position + height) and only re-measure how far along we are.
    // The small jump in the world is smoothed out for the camera.
    const p = frameWorld(this.plat, this.x, this.foot, this.z);
    this.plat = to;
    this.x = frameLocal(to, p).x;
    this._blend = p.sub(frameWorld(to, this.x, this.foot, this.z)).add(this._blend || ZERO);
    this._frame = { F: to.forward, U: to.up }; // the look stays where it is in the world
  }

  // ---------------------------------------------------------- air and ground
  _updateFree(dt, { forward = 0, strafe = 0, run = 0, jump = 0, crouch = 0 }) {
    const sp = this.specs;
    this._airTime = (this._airTime || 0) + dt;
    this.up = this.up.add(new Point(0, 1, 0).sub(this.up).scale(1 - Math.exp(-3 * dt))).normalize();
    const VL = this.viewLook, hv = VL.sub(this.up.scale(VL.dot(this.up)));
    const h = hv.length() > 1e-4 ? hv.normalize() : this.heading;
    let mv = h.scale(forward).add(h.cross(this.up).scale(strafe));
    if (mv.length() > 1) mv = mv.normalize();
    this._faceBody(dt, mv);

    if (this.mode === "ground" && this.skis) {
      this._ski(dt, h, { forward, strafe, run, jump, crouch });
    } else if (this.mode === "ground") {
      let speed;
      ({ speed, mv } = this._stance(dt, mv, run, crouch, this.carrying ? sp.carrySpeed : run ? sp.runSpeed : sp.walkSpeed));
      this.velocity = new Point(mv.x * speed, this.velocity.y, mv.z * speed);
      this.moveSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      if (jump) { this.velocity = this.velocity.add(new Point(0, sp.jumpSpeed, 0)); this.mode = "air"; this._airTime = 0; this._boosts = 1; this.slide = null; }
    } else if (jump && this._boosts > 0 && this._airTime > 0.1 && !this.carrying && (!this.canBoost || this.canBoost())) {
      // Boost jump: press jump again in the air — the suit thrusters fire once.
      this._boosts--;
      const push = this.heading.scale(sp.boostPush);
      this.velocity = new Point(this.velocity.x + push.x, Math.max(this.velocity.y, 0) + sp.boostUp, this.velocity.z + push.z);
      this.boostFlash = 0.35;
      if (this.onBoost) this.onBoost(sp.boostCost);
    } else {
      // Air: gravity, a little drag (the train pulls away from you), slight steering.
      const drag = Math.exp(-sp.airDrag * dt);
      this.velocity = new Point(this.velocity.x * drag, this.velocity.y - sp.gravity * dt, this.velocity.z * drag)
        .add(new Point(mv.x, 0, mv.z).scale(sp.airControl * dt));
    }

    let next = this.position.add(this.velocity.scale(dt));

    // Landing on a platform: boots lock on.
    if (this.mode === "air" && this._airTime > 0.15) {
      for (const p of this.platforms) {
        const b = p.bounds;
        if (!b) continue; // insides of cars: you only get in through a hatch
        const l = frameLocal(p, next);
        if (l.x < b.x0 - CAR_GAP || l.x > b.x1 + CAR_GAP) continue;
        const d = p.deck(l.x, l.z);
        if (d == null) continue;
        const relUp = this.velocity.sub(p.velocity()).dot(p.up);
        if (l.y <= d + 0.05 && l.y > d - 1.2 && relUp <= 0.5) {
          this.mode = "deck"; this.plat = p; this.x = l.x; this.z = l.z; this.foot = l.y;
          this._frame = { F: p.forward, U: p.up };
          this.position = frameWorld(p, l.x, l.y, l.z);
          return;
        }
      }
    }

    // Rock and ground.
    if (this.solid) {
      const down = new Point(0, -1, 0);
      const probeFrom = next.add(new Point(0, 1.0, 0));
      const hit = this.solid(probeFrom, down, 1.6);
      this._skiGap = 0;
      if (this.mode === "ground" && this.skis && hit != null && hit > 1.02) {
        // Skis: just above the snow for a moment (gravity brings you back), or airborne.
        this._skiGap = hit - 1.0;
        if (this._skiGap > 0.35) { this.mode = "air"; this._airTime = 0.2; this._boosts = 1; }
      } else if (hit != null && hit <= 1.02 && (this.velocity.y <= 0 || (this.mode === "ground" && this.skis))) {
        next = probeFrom.add(down.scale(hit)); // stand on it
        if (this.mode === "air") {
          // How hard you hit: straight into the surface (on skis, landing along a slope is soft).
          let impact = -this.velocity.y;
          if (this.skis) {
            const g = this._slope(next), n = new Point(-g.x, 1, -g.z).normalize();
            impact = -this.velocity.dot(n);
          }
          this.lastLanding = impact;
          if (impact > (this.skis ? sp.skiDeadlyFall : sp.deadlyFall)) this.dead = true;
        }
        this.mode = "ground";
        if (this.skis) { // keep gliding along the snow
          const g = this._slope(next);
          this.velocity = new Point(this.velocity.x, this.velocity.x * g.x + this.velocity.z * g.z, this.velocity.z);
        } else this.velocity = new Point(this.velocity.x, 0, this.velocity.z);
      } else if (this.mode === "ground" && (hit == null || hit > 1.5)) {
        this.mode = "air"; this._airTime = 1; this._boosts = 1; // walked off an edge
      } else if (this.mode === "ground" && hit != null) {
        next = probeFrom.add(down.scale(hit)); // follow the slope
      }
      for (const d of [new Point(1, 0, 0), new Point(-1, 0, 0), new Point(0, 0, 1), new Point(0, 0, -1)]) {
        const w = this.solid(next.add(new Point(0, 1.1, 0)), d, 0.4);
        if (w != null && w < 0.4) next = next.sub(d.scale(0.4 - w)); // walls
      }
    }
    this.position = next;
  }

  // ------------------------------------------------------------------ skis
  /** Put the skis on / take them off. */
  toggleSkis() {
    if (this.mode === "zip") return false;
    this.skis = !this.skis;
    this.slide = null;
    return true;
  }

  /** Slope of the rock / snow under p: { x: dy/dx, z: dy/dz } (0 where it can't tell). */
  _slope(p) {
    if (!this.solid) return { x: 0, z: 0 };
    const down = new Point(0, -1, 0), e = 0.7;
    const hAt = (dx, dz) => {
      const from = new Point(p.x + dx, p.y + 3, p.z + dz), hit = this.solid(from, down, 8);
      return hit == null ? null : from.y - hit;
    };
    // Samples that fall off an edge (a big drop) don't count: use the other side only.
    const h0 = hAt(0, 0), near = (h) => (h != null && h0 != null && Math.abs(h - h0) < 2 * e ? h : null);
    const xa = near(hAt(e, 0)), xb = near(hAt(-e, 0)), za = near(hAt(0, e)), zb = near(hAt(0, -e));
    const d = (a, b) => (a != null && b != null ? (a - b) / (2 * e) : a != null ? (a - h0) / e : b != null ? (h0 - b) / e : 0);
    return { x: d(xa, xb), z: d(za, zb) };
  }

  /** On skis on the ground. dir = which way the skis point (flat). */
  _ski(dt, dir, { forward = 0, strafe = 0, run = 0, jump = 0, crouch = 0 }) {
    const sp = this.specs, g = sp.gravity;
    if (strafe) { this.turnHead(-strafe * sp.skiTurn * dt, 0); dir = rotateAroundAxis(dir, new Point(0, 1, 0), -strafe * sp.skiTurn * dt).normalize(); }
    this._faceBody(dt, dir);
    const sl = this._slope(this.position);
    let vx = this.velocity.x, vz = this.velocity.z;
    // Gravity down the slope (the steeper, the harder it pulls).
    const n2 = 1 + sl.x * sl.x + sl.z * sl.z;
    vx += (-g * sl.x / n2) * dt; vz += (-g * sl.z / n2) * dt;
    // Edges: split into along the skis and sideways; the edges kill the sideways part
    // (most of it carries on along the skis — carving a turn keeps your speed).
    let along = vx * dir.x + vz * dir.z;
    const lx = vx - dir.x * along, lz = vz - dir.z * along, lat = Math.hypot(lx, lz);
    const keep = Math.exp(-sp.skiGrip * dt), lost = lat * (1 - keep);
    along += Math.sign(along || 1) * lost * 0.75;
    // Push / brake / boosters.
    if (forward > 0 && along < sp.skiPushMax) along += sp.skiPush * dt;
    if (forward < 0) along -= Math.sign(along) * Math.min(Math.abs(along), sp.skiBrake * dt);
    this.skiBoosting = false;
    if (run && (!this.hasPower || this.hasPower())) {
      along += sp.skiBoost * dt;
      this.boostFlash = Math.max(this.boostFlash || 0, 0.25);
      this.skiBoosting = true;
      if (this.onBoost) this.onBoost(sp.skiBoostDrain * dt);
    }
    vx = dir.x * along + lx * keep; vz = dir.z * along + lz * keep;
    // Friction and air drag (tuck = less drag).
    const v = Math.hypot(vx, vz);
    if (v > 1e-4) {
      const dec = (sp.skiFriction * g + (crouch ? sp.tuckDrag : sp.skiDrag) * v * v) * dt;
      const k = Math.max(0, v - dec) / v;
      vx *= k; vz *= k;
    }
    // Up/down: ride along the surface — but the snow can only push, not pull. If it
    // drops away faster than gravity can follow (a crest at speed), you fly.
    const tangent = vx * sl.x + vz * sl.z, free = this.velocity.y - g * dt;
    this.velocity = new Point(vx, (this._skiGap || 0) > 0.02 ? free : Math.max(tangent, free), vz);
    this.moveSpeed = Math.hypot(vx, vz);
    // Stance: knees bent, lower in a tuck.
    this.slide = null; this._crouchWas = !!crouch;
    this.crouching = !!crouch;
    const ease = 1 - Math.exp(-10 * dt);
    this.crouchAmt = (this.crouchAmt || 0) + ((crouch ? 1 : 0.3) - (this.crouchAmt || 0)) * ease;
    this.slideAmt = (this.slideAmt || 0) * (1 - ease);
    if (jump) { this.velocity = this.velocity.add(new Point(0, sp.jumpSpeed, 0)); this.mode = "air"; this._airTime = 0; this._boosts = 1; }
  }

  // ------------------------------------------------------------ grapple line
  /**
   * What the grapple would hook if fired now, or null: { t, p: { name }, and either
   * spot (a platform to land on: p is the platform, hit = local point) or
   * anchor (anything else: { at(), vel(), drop, floor }) }.
   */
  aim() {
    if (this.mode === "deck" && this.plat.noJump) return null; // inside a car: no room to swing
    const sp = this.specs, ray = this.aimRay(), eye = ray.o, L = ray.d;
    let best = null;
    for (const p of this.platforms) {
      if (!p.bounds || (p === this.plat && p.kind !== "car")) continue;
      const o = frameLocal(p, eye), S = p.forward.cross(p.up);
      const d = { x: L.dot(p.forward), y: L.dot(p.up), z: L.dot(S) };
      const t = rayBounds(o, d, p.bounds);
      if (p === this.plat && t < 3) continue; // your own roof, right at your feet
      if (t != null && t <= sp.grappleRange && (!best || t < best.t)) {
        best = { p, t, hit: { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t } };
      }
    }
    if (best) {
      const { p, hit } = best;
      best.spot = p.landingSpot(hit);
      // Nowhere to land (the ship with its ramp shut): hang from where it bit.
      if (!best.spot) best.anchor = { at: () => frameWorld(p, hit.x, hit.y, hit.z), vel: () => p.velocity() };
    }
    const moving = this.grappleTargets && this.grappleTargets(eye, L, sp.grappleRange);
    if (moving && (!best || moving.t < best.t)) best = { t: moving.t, p: { name: moving.name }, anchor: moving };
    if (this.grappleSolid) {
      const t = this.grappleSolid(eye, L, sp.grappleRange);
      if (t != null && t > 1.5 && (!best || t < best.t)) {
        const at = eye.add(L.scale(t));
        best = { t, p: { name: "anchor" }, anchor: { at: () => at, vel: () => ZERO, floor: this._floorAt(at, L) } };
      }
    }
    return best;
  }

  /** If a hook at `at` (fired along d) is on ground you could stand on: where your feet go. */
  _floorAt(at, d) {
    if (!this.solid || d.y > 0.3) return null;
    const from = at.sub(d.scale(0.5)).add(new Point(0, 0.8, 0));
    const h = this.solid(from, new Point(0, -1, 0), 1.8);
    if (h == null) return null;
    const feet = from.sub(new Point(0, h, 0));
    return Math.abs(feet.y - at.y) < 0.7 ? feet : null;
  }

  /** Fire the grapple where you're looking — or let go if one is out. */
  fireGrapple() {
    if (this.grapple) { this.releaseGrapple(); return; }
    if (this.carrying) return; // hands full
    const best = this.aim();
    this.aimLock = Math.max(this.aimLock, 0.6); // turn to face where the line goes
    if (!best) {
      // Nothing in reach: the line flies out and reels back.
      const ray = this.aimRay();
      const end = ray.o.add(ray.d.scale(this.specs.grappleRange));
      this.grapple = { state: "miss", end, reach: 0, back: false };
      return;
    }
    if (best.spot) this.grapple = { state: "shot", plat: best.p, anchor: best.hit, spot: best.spot, reach: 0 };
    else this.grapple = { state: "shot", target: best.anchor, last: best.anchor.at(), reach: 0 };
  }

  releaseGrapple() {
    if (this.mode === "zip") { this.mode = "air"; this._airTime = 0.2; this._boosts = 1; }
    this.grapple = null;
  }

  /** World point where the hook is (or how far the line has flown). */
  get grappleHook() {
    const g = this.grapple;
    if (!g) return null;
    if (g.state === "miss") return g.end;
    if (g.target) return (g.last = g.target.at() || g.last);
    const a = g.anchor;
    return frameWorld(g.plat, a.x, a.y, a.z);
  }

  /** The line to draw this frame: [hand, hook end] in world, or null. */
  grappleLine() {
    const g = this.grapple;
    if (!g) return null;
    const hand = this.eye.sub(this.up.scale(0.45)).add(this.heading.cross(this.up).scale(0.25));
    const hook = this.grappleHook, toHook = hook.sub(hand), dist = toHook.length();
    if (g.state === "pull") return [hand, hook];
    return [hand, hand.add(toHook.scale(Math.min(1, g.reach / Math.max(dist, 1e-6))))];
  }

  _updateGrapple(dt) {
    const g = this.grapple, sp = this.specs;
    if (!g) return;
    const dist = this.grappleHook.sub(this.eye).length();
    if (g.state === "miss") {
      g.reach += (g.back ? -1 : 1) * sp.grappleShot * dt;
      if (!g.back && g.reach >= dist) g.back = true;
      if (g.back && g.reach <= 0) this.grapple = null;
      return;
    }
    if (g.state === "shot") {
      g.reach += sp.grappleShot * dt;
      if (g.reach >= dist) {
        g.state = "pull";
        if (this.mode === "deck") this._leave(this.plat, ZERO);
        this.mode = "zip";
        this._zip = 0;
      }
    }
  }

  _updateZip(dt, { jump = 0 }) {
    const g = this.grapple, p = g.plat, sp = this.specs;
    if (jump) {
      const hanging = g.hanging;
      this.releaseGrapple();
      // Letting go while hanging: kick up and forward, enough to get over a ledge.
      if (hanging) this.velocity = this.velocity.add(this.heading.scale(2)).add(new Point(0, sp.jumpSpeed * 1.5, 0));
      return;
    }
    this.up = this.up.add(new Point(0, 1, 0).sub(this.up).scale(1 - Math.exp(-3 * dt))).normalize();
    if (g.target) { this._zipToAnchor(dt, g); return; }
    const d = p.deck(g.spot.x, g.spot.z);
    if (d == null) { this.releaseGrapple(); return; } // e.g. the ramp closed on us
    const target = frameWorld(p, g.spot.x, d, g.spot.z);
    const to = target.sub(this.position), dist = to.length();
    this._zip = Math.min(sp.zipSpeed, this._zip + 35 * dt); // line takes up the slack
    if (dist < 0.8 || dist < this._zip * dt) { this.placeOn(p, g.spot.x, g.spot.z, this.look); return; }
    this.velocity = p.velocity().add(to.scale(this._zip / dist));
    this.position = this.position.add(this.velocity.scale(dt));
  }

  /** Pulled to something that isn't a deck: land on it, hang from it, or (enemies on foot) let go. */
  _zipToAnchor(dt, g) {
    const sp = this.specs, T = g.target, at = T.at();
    if (!at) { this.releaseGrapple(); return; } // it's gone (shot down)
    let target = T.floor;
    if (!target) { // stop just short of the hook, hanging below it
      if (!g.back) { const a = at.sub(this.eye); g.back = new Point(a.x, 0, a.z).normalize().scale(0.7); }
      target = at.sub(g.back).sub(new Point(0, 1.2, 0));
      if (this.solid) { // never into the ground
        const top = new Point(target.x, at.y, target.z), h = this.solid(top, new Point(0, -1, 0), at.y - target.y);
        if (h != null) target = new Point(target.x, at.y - h, target.z);
      }
    }
    const to = target.sub(this.position), dist = to.length();
    this._zip = Math.min(sp.zipSpeed, this._zip + 35 * dt);
    if (g.hanging || dist < 0.8 || dist < this._zip * dt) {
      this.position = target;
      this.velocity = T.vel();
      if (T.floor) { this.grapple = null; this.mode = "ground"; this.velocity = ZERO; }
      else if (T.drop) this.releaseGrapple();
      else g.hanging = true;
      return;
    }
    this.velocity = T.vel().add(to.scale(this._zip / dist));
    this.position = this.position.add(this.velocity.scale(dt));
  }

  /**
   * The line the crosshair is on: { o, d }. In third person that's the camera's
   * line (starting level with the character, so nothing behind you counts).
   */
  aimRay() {
    const eye = this.eye;
    if (this._view !== "third") return { o: eye, d: this.look };
    const L = this.viewLook, dist = this.camDist || 5;
    const back = eye.sub(L.scale(dist)).add(this.up.scale(0.5 + 0.14 * dist));
    const d = eye.add(L.scale(3)).sub(back).normalize();
    return { o: back.add(d.scale(eye.sub(back).dot(d))), d };
  }

  // ------------------------------------------------------------------ views
  /** Aim a FreeCamera from the eyes (or from behind, in third person). */
  cameraView(camera) {
    const eye = this.eye;
    if (this.view === "third") {
      const d = this.camDist || 5;
      const L = this.viewLook;
      const back = eye.sub(L.scale(d)).add(this.up.scale(0.5 + 0.14 * d));
      camera.setFrame(back, eye.add(L.scale(3)).sub(back).normalize(), this.up);
    } else {
      camera.setFrame(eye, this.look, this.up);
    }
  }

  /** Mouse wheel: steps > 0 zoom out, < 0 zoom in. All the way in = first person. */
  zoom(steps) {
    if (this.view === "first") {
      if (steps > 0) { this.view = "third"; this.camDist = 2.4; }
      return;
    }
    this.camDist = (this.camDist || 5) * Math.pow(1.15, steps);
    if (this.camDist < 2.2) { this.view = "first"; this.camDist = 2.4; }
    this.camDist = Math.min(16, this.camDist);
  }

  _syncMesh(dt = 0) {
    const st = {
      visible: this.view !== "first" && !this.hidden,
      speed: this.moveSpeed || 0,
      mode: this.mode,
      carrying: !!this.carrying,
      aim: Math.asin(Math.max(-1, Math.min(1, this.look.dot(this.up)))) / DEG,
      boost: (this.boostFlash || 0) / 0.35,
      crouch: this.crouching ? 1 : 0,
      slide: !!this.slide,
      skis: !!this.skis,
      fpSkis: this.view === "first" && !this.hidden && !!this.skis && !this.dead, // first person: show just the skis
      skiing: !!this.skis && this.mode === "ground",
      dead: this.dead,
      weapon: this.weaponState,           // set by the Arsenal (weapons.js); guards just carry a rifle
    };
    // Downed: lying face down, head away from where we were facing... raised so the front sits on the floor.
    if (this.dead) this.rig.update(dt, this.position.add(this.up.scale(0.17)), this.up.scale(-1), this.heading.scale(-1), st);
    else this.rig.update(dt, this.position, this.heading, this.up, st);
  }
}
