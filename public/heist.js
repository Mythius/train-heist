// =============================================================================
// heist.js — getting into the cars and getting the goods out (Step 3):
//
//   HATCHES  on cargo-car roofs. Three ways in:
//              hack   hold 1, 4 s, quiet
//              cut    hold 2, 2.5 s, noisy (sparks)
//              blow   press 3, plants a charge; 3 s later the hatch is blown off,
//                     the ALARM goes off, and anyone close gets knocked flying.
//            Walk onto an open hatch to drop inside; Space under it to climb out.
//   CRATES   inside cargo cars, each worth money. E picks one up (you walk
//            slower), E again puts it down.
//   WINCH    while the pilot is out of the seat, the ship lowers its winch cable
//            to the train roof below it. Carry a crate to the hook and press E:
//            it's reeled up into the ship and counted as loot.
//   NOISE    how much attention you're drawing (0-100). The alarm is permanent.
//            Enemies (Step 4) will react to these.
//
// Needs: 3d.js, train.js, ship.js, crew.js.
// =============================================================================

const HEIST_SPECS = {
  hackTime: 4,        // seconds holding 1
  cutTime: 2.5,       // seconds holding 2
  cutNoise: 14,       // noise per second while cutting
  chargeFuse: 3,      // seconds from planting to boom
  blastRadius: 3.2,   // metres: closer than this and you're thrown
  reach: 2.6,         // how far you can reach to pick up a crate
  hookReach: 3.0,     // how close the winch hook must be to hook a crate
  winchMax: 45,       // cable length, metres
  winchReel: 3.5,     // m/s, reeling a crate up
  noiseFade: 4,       // noise lost per second
};

const CRATE = { half: 0.6, height: 0.9, halfDepth: 0.45 };

/** Theocracy cargo crate. Local: +X along the car, bottom centre at the origin. */
function buildCrateMesh() {
  const b = new CarBuilder("#4a5057"), h = CRATE.half, d = CRATE.halfDepth, y = CRATE.height;
  b.box(-h, h, 0, y, -d, d, { fill: "#4a5057", stroke: "#24272b", lineWidth: 1.5 });
  b.box(-h - 0.02, h + 0.02, 0.38, 0.52, -d - 0.02, d + 0.02, { fill: "#5fe8ff", shade: false }); // hydrogen-cell band
  for (const x of [-h + 0.12, h - 0.12]) b.box(x - 0.06, x + 0.06, 0, y + 0.02, -d - 0.03, d + 0.03, "#2a2e33"); // straps
  b.box(-0.15, 0.15, y, y + 0.03, -0.15, 0.15, { fill: "#ff4a3a", shade: false }); // seal
  return b.mesh.fixOverlaps();
}

/** Plantable charge. */
function buildChargeMesh() {
  const b = new CarBuilder("#2a2e33");
  b.box(-0.18, 0.18, 0, 0.12, -0.12, 0.12, "#2a2e33");
  b.box(-0.06, 0.06, 0.12, 0.16, -0.04, 0.04, { fill: "#ff4a3a", shade: false });
  return b.mesh.fixOverlaps();
}

const hash01 = (a, b) => { const h = Math.sin(a * 91.7 + b * 47.3) * 43758.5453; return h - Math.floor(h); };

class Heist {
  /** train, ship, crew (a CrewMember), carPlatforms (makeCarPlatforms(train), shared with the crew). */
  constructor({ train, ship, crew, carPlatforms, specs = HEIST_SPECS }) {
    this.train = train; this.ship = ship; this.crew = crew; this.carPlatforms = carPlatforms;
    this.specs = specs;
    this.noise = 0;
    this.alarm = false;
    this.loot = 0;
    this.stowed = 0;
    this.winchDown = false;     // set true while nobody's flying (autopilot holds the ship)
    this.winch = { length: 0, crate: null };
    this.action = null;         // { kind: "hack" | "cut", hatch, t }
    this.charges = [];          // { car, hatch, t, mesh }
    this.blasts = [];           // { pos, t }
    this.messages = [];         // { text, t }
    this.crates = [];
    this.interiors = [];        // ci → platform for the inside of that car
    this.scene = null;
    // Multiplayer (multiplayer.js sets these): send(event) tells the others what
    // happened here; poseOf(playerId) → { position, heading, up } of another player.
    this.send = null;
    this.poseOf = null;
    this.lootFromHost = false;  // multiplayer, not the host: the loot total comes from the host

    train.cars.forEach((car, ci) => {
      if (!car.hatches.length) return;
      const inside = this._makeInterior(car, ci);
      this.interiors[ci] = inside;
      crew.platforms.push(inside);
      // Crates along the walls, leaving the space under the hatches clear.
      [[-6.2, 1.0], [-2.3, -1.0], [0.1, 1.0], [2.4, -1.0], [6.2, -1.0]].forEach(([x, z], k) => {
        const value = 1500 + Math.round(hash01(ci, k) * 45) * 100;
        this.crates.push({ mesh: buildCrateMesh(), value, state: "placed", plat: inside, x, z, y: 1.28 });
      });
    });
  }

  addTo(scene) {
    this.scene = scene;
    for (const c of this.crates) scene.add(c.mesh);
    this._syncCrates();
  }

  say(text) { this.messages.push({ text, t: 4 }); }
  _emit(ev) { if (this.send) this.send(ev); }
  _hatchId(h) {
    for (let ci = 0; ci < this.train.cars.length; ci++) { const hi = this.train.cars[ci].hatches.indexOf(h); if (hi >= 0) return [ci, hi]; }
    return null;
  }
  _platId(p) { return p.kind === "inside" ? `i${p.ci}` : p.kind === "car" ? `c${p.ci}` : p.kind === "ship" ? "s" : null; }
  _plat(id) {
    if (id === "s") return this.ship.platform;
    const n = Number(String(id).slice(1));
    return id[0] === "i" ? this.interiors[n] : this.carPlatforms[n];
  }
  _crateEvent(cr) {
    const i = this.crates.indexOf(cr), ev = { k: "crate", i, s: cr.state };
    if (cr.state === "placed") Object.assign(ev, { p: this._platId(cr.plat), x: cr.x, y: cr.y, z: cr.z });
    if (cr.state === "winch") ev.len = this.winch.length; // so everyone's cable reels it up together
    this._emit(ev);
  }

  /** Something another player did (from multiplayer.js). name = who. */
  applyEvent(from, name, ev) {
    const c = this.crew;
    if (ev.k === "hatch") {
      const h = this.train.cars[ev.ci] && this.train.cars[ev.ci].hatches[ev.hi];
      if (h && h.state === "closed") { h.state = "open"; this.say(`${name} opened a hatch`); }
    } else if (ev.k === "charge") {
      const car = this.train.cars[ev.ci], h = car && car.hatches[ev.hi];
      if (h && !this.charges.some((ch) => ch.hatch === h)) {
        const mesh = buildChargeMesh();
        if (this.scene) this.scene.add(mesh);
        this.charges.push({ car, hatch: h, t: Math.max(0.2, this.specs.chargeFuse - (ev.age || 0)), mesh });
        this.say(`${name} planted a charge — get back!`);
      }
    } else if (ev.k === "crate") {
      const cr = this.crates[ev.i];
      if (!cr) return;
      if (ev.s === "carried") {
        if (c.carrying === cr) {
          if (from > this.myId) return;        // both grabbed it: the lower id keeps it
          c.carrying = null; this.say(`${name} grabbed that crate first`);
        }
        cr.state = "carried"; cr.by = from;
      } else if (ev.s === "placed") {
        cr.state = "placed"; cr.by = null; cr.plat = this._plat(ev.p) || cr.plat; cr.x = ev.x; cr.y = ev.y; cr.z = ev.z;
      } else if (ev.s === "winch") {
        cr.state = "winch"; cr.by = null; this.winch.crate = cr;
        if (ev.len != null) this.winch.length = Math.max(1.2, ev.len - this.specs.winchReel * (ev.age || 0));
        this.say(`${name} hooked a crate — reeling up ($${cr.value.toLocaleString()})`);
      } else if (ev.s === "lost") {
        cr.state = "lost"; cr.by = null; cr.mesh.visible = false;
      }
    }
  }

  /** Everything that's happened so far (the host sends it to players who join late). */
  worldState() {
    return {
      hatches: this.train.cars.map((car) => car.hatches.map((h) => h.state)),
      crates: this.crates.map((cr) => [cr.state, cr.plat ? this._platId(cr.plat) : null, cr.x, cr.y, cr.z, cr.by || (cr.state === "carried" ? this.myId : null)]),
      loot: this.loot, stowed: this.stowed, alarm: this.alarm,
    };
  }
  applyWorldState(w) {
    w.hatches.forEach((list, ci) => list.forEach((st, hi) => {
      const h = this.train.cars[ci].hatches[hi];
      if (!h || h.state === st) return;
      h.state = st;
      if (st === "open") h.open = 1;
      if (st === "blown") h.mesh.visible = false;
    }));
    w.crates.forEach(([st, p, x, y, z, by], i) => {
      const cr = this.crates[i];
      if (!cr || cr === this.crew.carrying) return;
      cr.state = st; cr.by = st === "carried" ? by : null;
      if (p) cr.plat = this._plat(p) || cr.plat;
      cr.x = x; cr.y = y; cr.z = z;
      cr.mesh.visible = st !== "stowed" && st !== "lost";
    });
    this.loot = w.loot; this.stowed = w.stowed;
    if (w.alarm) { this.alarm = true; this.noise = 100; }
  }

  // ------------------------------------------------------------ car insides
  _makeInterior(car, ci) {
    const train = this.train, L = car.length;
    const inside = {
      kind: "inside", name: `inside the ${car.type} car`, ci,
      get position() { return car.position; },
      get forward() { return car.forward; },
      get up() { return car.up; },
      velocity: () => car.forward.scale(train.speed),
      deck: (x, z) => {
        if (Math.abs(x) > L / 2 - 0.4 || Math.abs(z) > 1.7) return null;
        let h = 1.28;
        for (const c of this.crates) {
          if (c.plat === inside && c.state === "placed" &&
              Math.abs(x - c.x) < CRATE.half + 0.25 && Math.abs(z - c.z) < CRATE.halfDepth + 0.25) h = Math.max(h, c.y + CRATE.height);
        }
        return h;
      },
      bounds: null, landingSpot: () => null, canExit: () => false, noJump: true,
    };
    return inside;
  }

  // ------------------------------------------------------- what's near you
  /** What the crew member can do right now. */
  context() {
    const c = this.crew, sp = this.specs, out = {};
    if (c.dead) return out;
    if (c.mode === "deck" && (c.plat.kind === "car" || c.plat.kind === "inside")) {
      const car = this.train.cars[c.plat.ci];
      out.car = car;
      for (const h of car.hatches) {
        const dx = Math.abs(c.x - h.x), dz = Math.abs(c.z - h.z);
        if (c.plat.kind === "car") {
          if (dx < h.half + 1.0 && dz < h.half + 1.0) out.hatch = h;
          if (h.state !== "closed" && dx < h.half - 0.15 && dz < h.half - 0.15) out.overOpen = h;
        } else if (h.state !== "closed" && dx < h.half + 0.15 && dz < h.half + 0.15) out.underOpen = h;
      }
    }
    if (!c.carrying && c.mode === "deck") {
      let best = null, bestD = sp.reach;
      for (const cr of this.crates) {
        if (cr.state !== "placed") continue;
        const v = this.crateWorld(cr).add(cr.plat.up.scale(CRATE.height / 2)).sub(c.eye), d = v.length();
        if (d < bestD && v.scale(1 / d).dot(c.viewLook) > 0.55) { best = cr; bestD = d; }
      }
      out.crate = best;
    }
    if (c.carrying && this.winch.length > 1 && !this.winch.crate) {
      const chest = c.position.add(c.up.scale(1.0));
      out.hook = this.hookEnd().sub(chest).length() < sp.hookReach;
    }
    return out;
  }

  crateWorld(cr) { return frameWorld(cr.plat, cr.x, cr.y, cr.z); }
  hookAnchor() { return this.ship.toWorld(0.6, -1.45, 0); }
  hookEnd() { return this.hookAnchor().sub(new Point(0, this.winch.length, 0)); }

  // ---------------------------------------------------------------- actions
  /** E: pick up / put down / hook a crate. Returns true if it did something. */
  interact() {
    const c = this.crew, ctx = this.context();
    if (c.carrying) {
      const cr = c.carrying;
      if (ctx.hook) {
        cr.state = "winch"; this.winch.crate = cr; c.carrying = null;
        this._crateEvent(cr);
        this.say(`Crate hooked — reeling up ($${cr.value.toLocaleString()})`);
        return true;
      }
      if (c.mode !== "deck") return false;
      // Put it down just in front of you.
      const p = c.plat, S = p.forward.cross(p.up);
      const h = c.look.sub(p.up.scale(c.look.dot(p.up))).normalize();
      let x = c.x + h.dot(p.forward) * 1.0, z = c.z + h.dot(S) * 1.0;
      if (p.deck(x, z) == null) { x = c.x; z = c.z; }
      cr.plat = p; cr.x = x; cr.z = z;
      cr.y = (p.deck(x, z) ?? c.foot) + 0.02; // measured while still "carried", so it doesn't sit on itself
      cr.state = "placed";
      c.carrying = null;
      this._crateEvent(cr);
      return true;
    }
    if (ctx.crate) {
      ctx.crate.state = "carried"; ctx.crate.by = null;
      c.carrying = ctx.crate;
      this._crateEvent(ctx.crate);
      this.say(`Picked up a crate ($${ctx.crate.value.toLocaleString()})`);
      return true;
    }
    return false;
  }

  _openHatch(h, how) {
    h.state = "open";
    const id = this._hatchId(h);
    if (id) this._emit({ k: "hatch", ci: id[0], hi: id[1] });
    this.say(how === "hack" ? "Hatch hacked open — quietly." : "Hatch cut open.");
  }

  _blow(ch) {
    const { car, hatch: h } = ch;
    const S = car.forward.cross(car.up);
    const pos = frameWorld(car, h.x, h.y + 0.1, h.z);
    if (h.state === "closed" || h.state === "open") {
      h.state = "blown";
      const side = hash01(this.train.time, 3) - 0.5;
      h.loose = { pos, vel: car.forward.scale(this.train.speed * 0.8).add(car.up.scale(13)).add(S.scale(side * 10)), t: 0, spin: 0 };
    }
    this.alarm = true;
    this.noise = 100;
    this.blasts.push({ pos, t: 0 });
    this.say("BOOM — the alarm is going off!");
    if (this.scene) this.scene.remove(ch.mesh);

    // Too close? You're thrown off your feet.
    const c = this.crew;
    const away = c.position.add(c.up.scale(1)).sub(pos), d = away.length();
    if (d < this.specs.blastRadius && c.mode === "deck") {
      const push = away.scale(1 / Math.max(d, 0.3)).scale(10).add(new Point(0, 6, 0));
      if (c.carrying) { c.carrying.state = "lost"; c.carrying.mesh.visible = false; this._crateEvent(c.carrying); c.carrying = null; }
      c._leave(c.plat, push);
      this.say("You were too close to the blast!");
    }
  }

  // ------------------------------------------------------------------ update
  /**
   * input: hack (held 0/1), cut (held 0/1), charge (pressed), jump (pressed).
   * Returns true if it used the jump press (climbing out of a hatch).
   */
  update(dt, input = {}) {
    const sp = this.specs, c = this.crew;
    let usedJump = false;
    this.noise = Math.max(this.alarm ? 60 : 0, this.noise - sp.noiseFade * dt);
    for (const m of this.messages) m.t -= dt;
    this.messages = this.messages.filter((m) => m.t > 0);

    // Hatch lids: slide open, or tumble away after a blast.
    for (const car of this.train.cars) {
      for (const h of car.hatches) {
        if (h.state === "open") h.open = Math.min(1, h.open + dt / 1.2);
        if (h.loose) {
          const L = h.loose;
          L.t += dt;
          L.vel = L.vel.add(new Point(0, -9.8 * dt, 0));
          L.pos = L.pos.add(L.vel.scale(dt));
          L.spin += dt * 540;
          const f = rotateAroundAxis(car.forward, car.forward.cross(car.up), L.spin);
          setMeshFrame(h.mesh, L.pos, f, rotateAroundAxis(car.up, car.forward.cross(car.up), L.spin));
          if (L.t > 5) h.mesh.visible = false;
        }
      }
    }

    // Charges tick down.
    for (const ch of this.charges) {
      ch.t -= dt;
      const { car, hatch: h } = ch;
      setMeshFrame(ch.mesh, frameWorld(car, h.x, h.y + 0.14, h.z), car.forward, car.up);
      ch.mesh.visible = ch.t > 1 || Math.floor(ch.t * 8) % 2 === 0; // blinks in the last second
      if (ch.t <= 0) this._blow(ch);
    }
    this.charges = this.charges.filter((ch) => ch.t > 0);
    for (const b of this.blasts) b.t += dt;
    this.blasts = this.blasts.filter((b) => b.t < 1.2);

    const ctx = this.context();

    // In through an open hatch / out again.
    if (ctx.overOpen && c.mode === "deck") {
      c.plat = this.interiors[c.plat.ci]; // same frame as the car: just change what's under the boots
      c.x = ctx.overOpen.x; c.z = ctx.overOpen.z;
    } else if (ctx.underOpen && input.jump) {
      const h = ctx.underOpen, roof = this.carPlatforms[c.plat.ci];
      c.plat = roof;
      c.x = h.x + (h.x > 0 ? -1 : 1) * (h.half + 0.6); c.z = 0; // climb out beside the opening
      usedJump = true;
    }

    // Working on a closed hatch.
    const h = ctx.hatch;
    if (h && h.state === "closed" && !c.carrying) {
      const kind = input.hack ? "hack" : input.cut ? "cut" : null;
      if (kind) {
        if (!this.action || this.action.kind !== kind || this.action.hatch !== h) this.action = { kind, hatch: h, t: 0 };
        this.action.t += dt;
        if (kind === "cut") this.noise = Math.min(100, this.noise + sp.cutNoise * dt);
        if (this.action.t >= (kind === "hack" ? sp.hackTime : sp.cutTime)) { this._openHatch(h, kind); this.action = null; }
      } else this.action = null;
      if (input.charge && !this.charges.some((ch) => ch.hatch === h)) {
        const mesh = buildChargeMesh();
        if (this.scene) this.scene.add(mesh);
        this.charges.push({ car: ctx.car, hatch: h, t: sp.chargeFuse, mesh });
        const id = this._hatchId(h);
        if (id) this._emit({ k: "charge", ci: id[0], hi: id[1] });
        this.say("Charge planted — 3 seconds, get back!");
      }
    } else this.action = null;

    this._updateWinch(dt);
    this._syncCrates();
    return usedJump;
  }

  _updateWinch(dt) {
    const sp = this.specs, w = this.winch;
    if (w.crate) {
      w.length = Math.max(0, w.length - sp.winchReel * dt);
      if (w.length < 1.2) {
        // Money: the room host's game keeps the count (multiplayer); solo, it's ours.
        if (!this.lootFromHost) { this.loot += w.crate.value; this.stowed++; }
        w.crate.state = "stowed"; w.crate.mesh.visible = false;
        this.say(`Crate aboard! +$${w.crate.value.toLocaleString()}`);
        w.crate = null;
      }
      return;
    }
    const want = this.winchDown ? this._cableTarget() : 0;
    const rate = this.winchDown ? 8 : 12;
    w.length += Math.max(-rate * dt, Math.min(rate * dt, want - w.length));
  }

  /**
   * How far the cable drops: down to chest height above the roof of the car the
   * ship is over (within a few metres to the side), else all the way.
   */
  _cableTarget() {
    const a = this.hookAnchor(), max = this.specs.winchMax, Y = new Point(0, 1, 0);
    let best = null, bestSide = 7;
    for (const car of this.train.cars) {
      const Ff = new Point(car.forward.x, 0, car.forward.z).normalize(), Sf = Ff.cross(Y);
      const rel = a.sub(car.position), along = rel.dot(Ff), sideways = Math.abs(rel.dot(Sf));
      if (Math.abs(along) > car.length / 2 + 1 || sideways > bestSide) continue;
      const roofY = frameWorld(car, along, 5.3, 0).y;
      if (roofY > a.y - 2) continue;
      best = a.y - (roofY + 1.3); bestSide = sideways;
    }
    return best == null ? max : Math.max(1.5, Math.min(max, best));
  }

  _syncCrates() {
    const c = this.crew;
    for (const cr of this.crates) {
      if (cr.state === "placed") {
        setMeshFrame(cr.mesh, this.crateWorld(cr), cr.plat.forward, cr.plat.up);
      } else if (cr.state === "carried") {
        // In your arms, or in another player's.
        const pose = cr.by && this.poseOf ? this.poseOf(cr.by) : cr.by ? null : { position: c.position, heading: c.heading, up: c.up };
        if (!pose) continue;
        const h = pose.heading;
        setMeshFrame(cr.mesh, pose.position.add(pose.up.scale(0.55)).add(h.scale(0.75)), h.cross(pose.up).scale(-1), pose.up);
      } else if (cr.state === "winch") {
        const end = this.hookEnd(), f = this.ship.headingForward;
        setMeshFrame(cr.mesh, end.sub(new Point(0, CRATE.height + 0.25, 0)), f, new Point(0, 1, 0));
      }
    }
  }

  // ------------------------------------------------------------- drawing
  /** Cable, sparks, blasts. Call before scene.drawFrom(camera). */
  draw(scene) {
    const w = this.winch;
    if (w.length > 0.3) {
      const a = this.hookAnchor(), e = this.hookEnd();
      scene.beginPath();
      scene.moveTo(a.x, a.y, a.z); scene.lineTo(e.x, e.y, e.z);
      scene.stroke({ stroke: "#1b1f24", lineWidth: 2.5 });
      scene.beginPath(); // hook
      scene.moveTo(e.x - 0.25, e.y, e.z); scene.lineTo(e.x + 0.25, e.y, e.z);
      scene.moveTo(e.x, e.y, e.z - 0.25); scene.lineTo(e.x, e.y, e.z + 0.25);
      scene.moveTo(e.x, e.y, e.z); scene.lineTo(e.x, e.y - 0.35, e.z);
      scene.stroke({ stroke: "#ffb43a", lineWidth: 3 });
    }
    // Cutting: sparks running around the hatch edge.
    const a = this.action;
    if (a && a.kind === "cut") this.drawCutSparks(scene, a.hatch, a.t);
    this._drawBlasts(scene);
  }

  /** Sparks running around hatch h's edge, t seconds into cutting (also another player's). */
  drawCutSparks(scene, h, t) {
    const car = this.train.cars.find((cc) => cc.hatches.includes(h));
    if (!car) return;
    const u = (t / this.specs.cutTime) * 4, side = Math.floor(u) % 4, f = u - Math.floor(u), s = h.half;
    const corners = [[-s, -s], [s, -s], [s, s], [-s, s], [-s, -s]];
    const px = corners[side][0] + (corners[side + 1][0] - corners[side][0]) * f;
    const pz = corners[side][1] + (corners[side + 1][1] - corners[side][1]) * f;
    const p = frameWorld(car, h.x + px, h.y + 0.1, h.z + pz);
    scene.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = (k) => hash01(this.train.time * 60 + i, k) - 0.5;
      const d = car.up.scale(0.5 + r(1) + 0.5).add(car.forward.scale(r(2) * 1.6)).add(car.forward.cross(car.up).scale(r(3) * 1.6));
      scene.moveTo(p.x, p.y, p.z); scene.lineTo(p.x + d.x * 0.5, p.y + d.y * 0.5, p.z + d.z * 0.5);
    }
    scene.stroke({ stroke: "#ffd27a", lineWidth: 2 });
  }

  _drawBlasts(scene) {
    // Blasts: an expanding burst.
    for (const b of this.blasts) {
      const r = 1 + b.t * 9, fade = Math.max(0, 1 - b.t / 1.2);
      scene.beginPath();
      for (let i = 0; i < 24; i++) {
        const th = i * 2.399, ph = (i / 24) * Math.PI;
        const d = new Point(Math.cos(th) * Math.sin(ph), Math.cos(ph), Math.sin(th) * Math.sin(ph));
        const p0 = b.pos.add(d.scale(r * 0.4)), p1 = b.pos.add(d.scale(r));
        scene.moveTo(p0.x, p0.y, p0.z); scene.lineTo(p1.x, p1.y, p1.z);
      }
      scene.stroke({ stroke: `rgba(255,${150 + Math.round(fade * 80)},60,${fade.toFixed(2)})`, lineWidth: 4 });
    }
  }

  /** Prompts for the HUD: { lines: [...], progress: { label, frac } | null }. */
  prompts() {
    const c = this.crew, ctx = this.context(), lines = [];
    let progress = null;
    if (this.action) {
      const t = this.action.kind === "hack" ? this.specs.hackTime : this.specs.cutTime;
      progress = { label: this.action.kind === "hack" ? "Hacking the lock…" : "Cutting…", frac: this.action.t / t };
    }
    const charge = this.charges[0];
    if (charge) progress = { label: `Charge: ${charge.t.toFixed(1)} s`, frac: 1 - charge.t / this.specs.chargeFuse, danger: true };
    if (c.carrying) {
      lines.push(ctx.hook ? "E  hook the crate to the winch" : "E  put the crate down");
      if (!ctx.hook && this.winch.length > 1) lines.push("Carry it to the winch hook (orange) on the roof");
      if (!ctx.hook && this.winch.length <= 1) lines.push("The winch drops when nobody is flying the ship");
    } else if (ctx.crate) lines.push(`E  pick up crate ($${ctx.crate.value.toLocaleString()})`);
    if (ctx.hatch && ctx.hatch.state === "closed" && !c.carrying && !this.action) {
      lines.push("Hatch:  hold 1 hack (quiet)   hold 2 cut (noisy)   3 charge (LOUD)");
    }
    if (ctx.underOpen) lines.push("Space  climb out");
    if (ctx.hatch && ctx.hatch.state !== "closed" && !ctx.overOpen && c.plat && c.plat.kind === "car") lines.push("Walk onto the open hatch to drop inside");
    return { lines, progress };
  }
}
