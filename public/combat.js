// =============================================================================
// combat.js — Step 4: the Theocracy fights back.
//
//   Everything is ASLEEP until the alarm (heist.alarm) goes off — blowing a
//   hatch, or shooting at the Theocracy. Then:
//     TURRETS  the train's rail guns turn and fire slugs (prefer the ship)
//     GUARDS   black-suited soldiers climb out of the gun cars' hatches and
//              fight on the roof (magnetic boots, like you)
//     DRONES   launch from the engine, circle and shoot
//
//   You: the arsenal in weapons.js (rifle, scatter cannon, rail lance, arc
//   blade, hunter drone, mag grenades), corded to your suit's generator. Every
//   shot / swing / throw uses power; power refills. Health refills slowly when you're not being hit.
//   0 health = DOWNED: you bleed out unless a crewmate revives you (AI crew comes
//   later, so solo = mission failed when the timer runs out).
//   The ship has hull health; shot down = mission failed.
//
// Needs: 3d.js, train.js, ship.js, crew.js, heist.js, weapons.js.
// =============================================================================

const COMBAT_SPECS = {
  crewHealth: 100, regenDelay: 4, regenRate: 8, bleedOut: 30,
  shipHealth: 600,
  power: 100, powerRegen: 14,
  turret: { health: 150, turnRate: 50, interval: 5, speed: 260, spread: 0.7, range: 350, crew: 35, ship: 14 },
  guard: { health: 60, max: 6, total: 14, every: 20, speed: 120, spread: 2.5, range: 70, sneakRange: 0.5, crew: 5, ship: 2 },
  drone: { health: 30, max: 4, total: 10, every: 25, speed: 110, spread: 1.6, range: 60, crew: 5, ship: 2, top: 45 },
};

// Hit spheres for the train cars' solid bodies (local y range below the roof surface).
const CAR_SOLID_TOP = { engine: 5.1, cargo: 5.1, gun: 3.7, tanker: 5.6 };

/** Segment p0→p1 against a sphere → fraction along the segment (0..1) or null. */
function segSphere(p0, p1, c, r) {
  const d = p1.sub(p0), f = p0.sub(c);
  const a = d.dot(d), b = 2 * f.dot(d), cc = f.dot(f) - r * r;
  if (cc <= 0) return 0;
  const disc = b * b - 4 * a * cc;
  if (disc < 0 || a < 1e-9) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}

/** Random direction near `dir`, within about `deg` degrees. */
function spreadDir(dir, deg) {
  const r = () => (Math.random() * 2 - 1) * deg * DEG;
  return dir.add(new Point(r(), r(), r())).normalize();
}

/** Scorch every face of a mesh (destroyed things). */
function scorch(mesh) {
  const st = normalizeStyle({ fill: "#1c1d1f", stroke: "#0b0b0c" });
  for (const f of mesh.faces) f.style = st;
  mesh.changed();
}

function buildDroneMesh() {
  const b = new CarBuilder("#2a2d31");
  b.box(-0.45, 0.45, -0.15, 0.15, -0.45, 0.45, "#2a2d31");
  b.box(0.45, 0.5, -0.06, 0.06, -0.12, 0.12, { fill: "#ff3b30", shade: false }); // eye
  b.box(-0.7, 0.7, -0.04, 0.04, -0.05, 0.05, "#3d4248"); // arms
  b.box(-0.05, 0.05, -0.04, 0.04, -0.7, 0.7, "#3d4248");
  for (const [x, z] of [[0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]]) {
    b.cylY(x, z, 0.04, 0.1, 0.06, 6, "#2a2d31");                                       // motor
    b.cylY(x, z, 0.1, 0.12, 0.38, 10, { fill: "rgba(200,210,220,0.25)", shade: false }); // rotor disc
  }
  b.box(-0.2, 0.2, -0.22, -0.15, -0.2, 0.2, { fill: "#ff3b30", shade: false });
  return b.mesh.fixOverlaps();
}

class Combat {
  constructor({ train, ship, crew, heist, carPlatforms, solid, specs = COMBAT_SPECS }) {
    Object.assign(this, { train, ship, crew, heist, carPlatforms, solid, specs });
    this.scene = null;
    this.active = false;        // the alarm has woken everything up
    this.time = 0;
    this.piloting = true;       // set by the page: is the player in the pilot's seat?
    this.crewHealth = specs.crewHealth;
    this.power = specs.power;
    this.shipHealth = specs.shipHealth;
    this.downed = false;
    this.bleed = specs.bleedOut;
    this.failed = null;         // reason text once the mission has failed
    this.flash = 0;             // red screen flash when hit
    this._lastHit = -99;
    this.turrets = train.cars.flatMap((car) => car.turrets.map((t) => ({ car, t, health: specs.turret.health * t.scale, cooldown: 2 + Math.random() * 3, dead: false })));
    this.guards = [];
    this.drones = [];
    this.shots = [];            // enemy projectiles
    this.sparks = [];           // impact flashes
    this._guardTimer = 0; this._guardsSpawned = 0; this._guardQueue = 0;
    this._droneTimer = 0; this._dronesSpawned = 0; this._droneQueue = 0;
    this.arsenal = new Arsenal(this); // your weapons (weapons.js)
    // The ship's front guns (SHIP_GUNS in ship.js).
    this.gunHeat = 0; this.gunLocked = false; this._gunCool = 0; this._gunBarrel = 0;
    this.bolts = [];
    // The top gun (TOP_GUN in ship.js), manned by a passenger.
    this.topHeat = 0; this.topLocked = false; this._topCool = 0; this._topBarrel = 0;
    // Flares (FLARES in ship.js): { pos, vel, life, remote }.
    this.flares = [];
    this.flareSalvos = FLARES.salvos; this._flareRecharge = 0; this._flareCool = 0;
    // Multiplayer (multiplayer.js sets this): { authority() → bool (my game runs the
    // enemies), remoteCrew() → [{ kind, pos, vel, sneaking }], shot(s), damage(kind, i, dmg, at) }.
    this.net = null;
  }

  /** Does my game run the enemies? (solo: yes; multiplayer: the room's host). */
  get authority() { return !this.net || this.net.authority(); }

  addTo(scene) { this.scene = scene; this.arsenal.addTo(scene); }

  get crewOnFoot() { return !this.piloting && !this.crew.dead && !this.downed; }
  get aliveGuards() { return this.guards.filter((g) => !g.dead).length; }
  get aliveDrones() { return this.drones.filter((d) => !d.dead).length; }
  get aliveTurrets() { return this.turrets.filter((t) => !t.dead).length; }

  // -------------------------------------------------------------- waking up
  _wake() {
    this.active = true;
    this._guardQueue = 3; this._guardTimer = 1.5;
    this._droneQueue = 3; this._droneTimer = 2.5;
    for (const tu of this.turrets) tu.t.manual = true;
  }

  _spawnGuard() {
    const gunCars = this.carPlatforms.filter((p) => this.train.cars[p.ci].type === "gun");
    if (!gunCars.length) return;
    const plat = gunCars[this._guardsSpawned % gunCars.length], car = this.train.cars[plat.ci];
    const g = new CrewMember({ platforms: this.carPlatforms, solid: this.solid, colors: SUIT_COLORS.theocracy,
      cloth: CLOTH_STYLES[Math.floor(Math.random() * CLOTH_STYLES.length)] });
    g.view = "third";
    g.placeOn(plat, -car.length / 2 + 0.8, 0); // the gun car's access hatch
    g.foot -= 1.6;                             // climbs up out of it
    if (this.scene) g.addTo(this.scene);
    this.guards.push({ m: g, health: this.specs.guard.health, cooldown: 1.5 + Math.random(), burst: 0, seed: Math.random() * 10, dead: false });
    this._guardsSpawned++;
  }

  _spawnDrone() {
    const eng = this.train.cars[0];
    const mesh = buildDroneMesh();
    mesh.heat = 0.62;
    if (this.scene) this.scene.add(mesh);
    const pos = eng.position.add(eng.up.scale(6)).add(new Point((Math.random() - 0.5) * 4, 0, (Math.random() - 0.5) * 4));
    this.drones.push({ mesh, pos, vel: eng.forward.scale(this.train.speed).add(new Point(0, 8, 0)), health: this.specs.drone.health, cooldown: 2 + Math.random(), orbit: Math.random() * 6.28, dead: false, deadTime: 0 });
    this._dronesSpawned++;
  }

  // ---------------------------------------------------------------- targets
  /** What enemies can shoot: { kind, pos (aim point), vel }. */
  _targets() {
    const out = [];
    if (this.crewOnFoot) {
      const c = this.crew;
      const vel = c.mode === "deck" ? c.plat.velocity() : c.velocity;
      out.push({ kind: "crew", pos: c.position.add(c.up.scale(1.1 - 0.45 * (c.crouchAmt || 0))), vel, sneaking: c.sneaking });
    }
    if (this.net) out.push(...this.net.remoteCrew()); // the other players
    if (!this.ship.destroyed) out.push(this._shipTarget());
    return out;
  }

  /** Where enemies aim at the ship: the ship, or a burning flare near it (decoy). */
  _shipTarget() {
    const ship = this.ship;
    for (let i = this.flares.length - 1; i >= 0; i--) { // newest first
      const f = this.flares[i];
      if (f.life > 0.8 && f.pos.sub(ship.position).length() < FLARES.decoyRange) return { kind: "ship", pos: f.pos, vel: f.vel, decoy: true };
    }
    return { kind: "ship", pos: ship.position, vel: ship.velocity };
  }

  /** F (pilot): throw a salvo of flares out of the tail. → false if none left / too soon. */
  launchFlares() {
    const ship = this.ship;
    if (ship.destroyed || this._flareCool > 0 || this.flareSalvos <= 0) return false;
    this.flareSalvos--; this._flareCool = FLARES.cooldown;
    if (this.flareSalvos < FLARES.salvos && this._flareRecharge <= 0) this._flareRecharge = FLARES.recharge;
    const { forward: F, up: U, right: S } = ship.frame;
    for (let i = 0; i < FLARES.perSalvo; i++) {
      const side = i % 2 ? 1 : -1, k = Math.floor(i / 2);
      const pos = ship.toWorld(-5.5, -0.6, side * 1.0);
      const vel = ship.velocity.scale(0.75).add(S.scale(side * (9 + k * 5))).add(U.scale(3 - k * 3)).sub(F.scale(6 + Math.random() * 4));
      this.flares.push({ pos, vel, life: FLARES.life + Math.random() * 0.8 });
    }
    return true;
  }

  _updateFlares(dt) {
    this._flareCool = Math.max(0, this._flareCool - dt);
    if (this.flareSalvos < FLARES.salvos) {
      this._flareRecharge -= dt;
      if (this._flareRecharge <= 0) { this.flareSalvos++; this._flareRecharge = this.flareSalvos < FLARES.salvos ? FLARES.recharge : 0; }
    }
    const drag = Math.exp(-0.7 * dt);
    for (const f of this.flares) {
      f.life -= dt;
      f.vel = f.vel.scale(drag).add(new Point(0, -5 * dt, 0));
      f.pos = f.pos.add(f.vel.scale(dt));
    }
    this.flares = this.flares.filter((f) => f.life > 0);
  }

  _fire(from, shooterVel, target, sp, color) {
    const dist = target.pos.sub(from).length();
    const lead = target.pos.add(target.vel.sub(shooterVel).scale(dist / sp.speed));
    const dir = spreadDir(lead.sub(from).normalize(), sp.spread);
    const shot = { pos: from, vel: dir.scale(sp.speed).add(shooterVel), life: sp.range / sp.speed + 0.5, crew: sp.crew, ship: sp.ship, color };
    this.shots.push(shot);
    if (this.net) this.net.shot(shot); // everyone sees (and can be hit by) it
  }

  // ------------------------------------------------------------------ damage
  /** A crewmate got you back up (multiplayer: they held E next to you). */
  revive(health = 35) {
    if (!this.downed || this.failed) return;
    this.downed = false;
    this.crewHealth = health;
    this.bleed = this.specs.bleedOut;
    this._lastHit = this.time; // no instant regen
    this.crew.dead = false;
    this.heist.say("You're back up!");
  }

  hurtCrew(dmg) {
    if (!this.crewOnFoot) return;
    this.crewHealth -= dmg;
    this._lastHit = this.time;
    this.flash = Math.min(0.6, this.flash + 0.25 + dmg / 100);
    if (this.crewHealth <= 0) {
      this.crewHealth = 0;
      this.downed = true;
      this.bleed = this.specs.bleedOut;
      const c = this.crew;
      if (c.carrying && c.mode === "deck") this.heist.interact(); // drop the crate
      c.grapple = null;
      c.dead = true; // lies down
      this.heist.say("You're DOWN!");
    }
  }

  hurtShip(dmg) {
    if (this.ship.destroyed) return;
    if (this.shipDamageAllowed && !this.shipDamageAllowed()) return; // multiplayer: the ship's owner's game decides
    this.shipHealth -= dmg;
    if (this.piloting) this.flash = Math.min(0.5, this.flash + 0.12);
    if (this.shipHealth <= 0) {
      this.shipHealth = 0;
      this.ship.destroyed = true;
      for (const m of this.ship.meshes) scorch(m);
      this.heist.blasts.push({ pos: this.ship.position, t: 0 });
      this.heist.say("The ship has been shot down!");
      this.failed = this.piloting ? "Your ship was shot down." : "Your ship was shot down — you're stranded on the train.";
    }
  }

  // ------------------------------------------------------------------ update
  /**
   * input: firing (left mouse held, on foot), shipFiring (left mouse held, flying),
   * shipAim { o, d } (the aimer's line: from the nose, along where the pilot aims).
   */
  update(dt, { firing = false, shipFiring = false, shipAim = null, topFiring = false, topAim = null } = {}) {
    this._updateTopGun(dt, topFiring, topAim);
    this._updateShipGuns(dt, shipFiring, shipAim);
    this._updateFlares(dt);
    const sp = this.specs;
    this.time += dt;
    this.flash = Math.max(0, this.flash - dt * 1.5);
    if (this.heist.alarm && !this.active) this._wake();

    // Health / power / bleeding / failure.
    this.power = Math.min(sp.power, this.power + sp.powerRegen * dt);
    if (!this.downed && this.time - this._lastHit > sp.regenDelay) this.crewHealth = Math.min(sp.crewHealth, this.crewHealth + sp.regenRate * dt);
    if (this.downed && !this.failed) {
      this.bleed -= dt;
      if (this.bleed <= 0) this.failed = "You bled out — nobody got to you in time.";
    }
    if (this.crew.dead && !this.downed && !this.failed) this.failed = "You fell to your death.";

    if (this.active && this.authority) {
      this._updateSpawns(dt);
      this._updateTurrets(dt);
      this._updateGuards(dt);
      this._updateDrones(dt);
    } else if (!this.authority) this._updatePuppets(dt); // the host's game runs them: show what it says
    this._updateShots(dt);
    this.arsenal.update(dt, firing);
    for (const s of this.sparks) s.t += dt;
    this.sparks = this.sparks.filter((s) => s.t < 0.25);
  }

  _updateSpawns(dt) {
    const g = this.specs.guard, d = this.specs.drone;
    this._guardTimer -= dt;
    if (this._guardTimer <= 0) {
      if (this._guardQueue > 0 && this.aliveGuards < g.max && this._guardsSpawned < g.total) { this._spawnGuard(); this._guardQueue--; this._guardTimer = 1.2; }
      else { this._guardQueue += 2; this._guardTimer = g.every; }
    }
    this._droneTimer -= dt;
    if (this._droneTimer <= 0) {
      if (this._droneQueue > 0 && this.aliveDrones < d.max && this._dronesSpawned < d.total) { this._spawnDrone(); this._droneQueue--; this._droneTimer = 1.0; }
      else { this._droneQueue += 2; this._droneTimer = d.every; }
    }
  }

  _turretPos(tu) {
    const { car, t } = tu;
    return car.position.add(car.forward.scale(t.x)).add(car.up.scale(t.y));
  }

  _updateTurrets(dt) {
    const sp = this.specs.turret;
    const targets = this._targets();
    for (const tu of this.turrets) {
      if (tu.dead) continue;
      const base = this._turretPos(tu), car = tu.car;
      // Prefer the ship (big, dangerous); else whatever is in range.
      let target = null, best = Infinity;
      for (const tg of targets) {
        const d = tg.pos.sub(base).length() * (tg.kind === "ship" ? 0.5 : 1);
        if (d < best && d < sp.range) { best = d; target = tg; }
      }
      if (!target) continue;
      const S = car.forward.cross(car.up), rel = target.pos.sub(base);
      const want = Math.atan2(rel.dot(S), rel.dot(car.forward)) / DEG;
      const err = ((((want - tu.t.yaw) % 360) + 540) % 360) - 180;
      tu.t.yaw += Math.max(-sp.turnRate * dt, Math.min(sp.turnRate * dt, err));
      tu.cooldown -= dt;
      if (Math.abs(err) < 4 && tu.cooldown <= 0) {
        tu.cooldown = sp.interval + Math.random() * 1.5;
        const a = tu.t.yaw * DEG, s = tu.t.scale;
        const dir = car.forward.scale(Math.cos(a)).add(S.scale(Math.sin(a)));
        const muzzle = base.add(dir.scale(7 * s)).add(car.up.scale(1.25 * s));
        this._fire(muzzle, car.forward.scale(this.train.speed), target, sp, "#9ff4ff");
        this.sparks.push({ pos: muzzle, t: 0, big: true });
      }
    }
  }

  _updateGuards(dt) {
    const sp = this.specs.guard;
    const crewTargets = this._targets().filter((t) => t.kind === "crew");
    for (const g of this.guards) {
      const m = g.m;
      if (g.dead) { m.update(dt, {}); continue; }
      // The nearest crew member on foot (you or another player), else the ship if it's close.
      let target = null, bestD = Infinity;
      for (const t of crewTargets) { const dd = t.pos.sub(m.position).length(); if (dd < bestD) { bestD = dd; target = t; } }
      if (!target && !this.ship.destroyed && this.ship.position.sub(m.position).length() < 90) target = this._shipTarget();
      let forward = 0, strafe = 0;
      if (target) {
        const to = target.pos.sub(m.eye), dist = to.length();
        m.look = to.scale(1 / dist);
        if (target.kind === "crew") forward = dist > 14 ? 1 : dist < 6 ? -0.6 : 0;
        strafe = Math.sin(this.time * 0.8 + g.seed) * 0.5;
        g.cooldown -= dt;
        // Sneaking (crouched, not sliding): they only open up when you're close.
        const range = target.kind === "crew" && target.sneaking ? sp.range * sp.sneakRange : sp.range;
        if (g.cooldown <= 0 && dist < range && m.mode === "deck") {
          const muzzle = m.eye.sub(m.up.scale(0.3)).add(m.look.scale(0.6));
          this._fire(muzzle, m.plat.velocity(), target, { ...sp, spread: sp.spread + dist * 0.03 }, "#ff5a4a");
          g.burst++;
          if (g.burst >= 3) { g.burst = 0; g.cooldown = 2.5 + Math.random(); } else g.cooldown = 0.15;
        }
      }
      m.update(dt, { forward, strafe });
      if (m.dead) g.dead = true; // fell off
    }
  }

  _updateDrones(dt) {
    const sp = this.specs.drone, targets = this._targets();
    for (const d of this.drones) {
      if (d.dead) {
        d.deadTime += dt;
        d.vel = d.vel.add(new Point(0, -9.8 * dt, 0));
        d.pos = d.pos.add(d.vel.scale(dt));
        setMeshFrame(d.mesh, d.pos, new Point(1, 0, 0), new Point(Math.sin(d.deadTime * 5), 1, 0).normalize());
        if (d.deadTime > 4) d.mesh.visible = false;
        continue;
      }
      // Chase the crew member if they're out, else the ship.
      let target = null, bestD = Infinity;
      for (const t of targets) if (t.kind === "crew") { const dd = t.pos.sub(d.pos).length(); if (dd < bestD) { bestD = dd; target = t; } }
      target = target || targets[0];
      if (!target) continue;
      d.orbit += dt * 0.5;
      const spot = target.pos.add(new Point(Math.cos(d.orbit) * 16, 7, Math.sin(d.orbit) * 16));
      let want = target.vel.add(spot.sub(d.pos).scale(1.2));
      const rel = want.sub(target.vel);
      if (rel.length() > 35) want = target.vel.add(rel.normalize().scale(35));
      const dv = want.sub(d.vel), maxDv = 30 * dt;
      d.vel = d.vel.add(dv.length() > maxDv ? dv.normalize().scale(maxDv) : dv);
      d.pos = d.pos.add(d.vel.scale(dt));
      if (this.solid) { const below = this.solid(d.pos, new Point(0, -1, 0), 3); if (below != null) d.vel = new Point(d.vel.x, Math.max(d.vel.y, 6), d.vel.z); }
      const look = target.pos.sub(d.pos), flatLook = new Point(look.x, 0, look.z);
      setMeshFrame(d.mesh, d.pos, flatLook.length() > 0.1 ? flatLook.normalize() : new Point(1, 0, 0), new Point(0, 1, 0));
      d.cooldown -= dt;
      if (d.cooldown <= 0 && look.length() < sp.range) {
        d.cooldown = 0.9 + Math.random() * 0.5;
        this._fire(d.pos, d.vel, target, sp, "#ff5a4a");
      }
    }
  }

  /** Does a segment hit a train car's solid body? → fraction or null. */
  _hitCars(p0, p1) {
    let best = null;
    const len = p1.sub(p0).length();
    if (len < 1e-6) return null;
    for (const car of this.train.cars) {
      if (car.position.sub(p0).length() > len + car.length) continue;
      const o = frameLocal(car, p0), e = frameLocal(car, p1);
      const d = { x: (e.x - o.x) / len, y: (e.y - o.y) / len, z: (e.z - o.z) / len };
      const t = rayBounds(o, d, { x0: -car.length / 2, x1: car.length / 2, y0: 0.9, y1: CAR_SOLID_TOP[car.type] || 5, z: 1.95 });
      if (t != null && t <= len && (best == null || t / len < best)) best = t / len;
    }
    return best;
  }

  _updateShots(dt) {
    for (const s of this.shots) {
      const p0 = s.pos, p1 = s.pos.add(s.vel.scale(dt));
      s.life -= dt;
      let hitT = null, hit = null;
      const consider = (t, what) => { if (t != null && (hitT == null || t < hitT)) { hitT = t; hit = what; } };
      if (this.crewOnFoot) {
        const c = this.crew;
        const cr = c.crouchAmt || 0; // crouched / sliding: a smaller, lower target
        consider(segSphere(p0, p1, c.position.add(c.up.scale(1.0 - 0.4 * cr)), 0.5 - 0.12 * cr), "crew");
        consider(segSphere(p0, p1, c.position.add(c.up.scale(1.65)), 0.3), "crew");
      }
      if (!this.ship.destroyed) for (const x of [4, 0, -4]) consider(segSphere(p0, p1, this.ship.toWorld(x, 0, 0), 2.3), "ship");
      consider(this._hitCars(p0, p1), "train");
      if (this.solid) {
        const len = p1.sub(p0).length(), r = this.solid(p0, p1.sub(p0).scale(1 / len), len);
        if (r != null) consider(r / len, "rock");
      }
      if (hit === "crew" && this.arsenal.deflecting(s)) { this.arsenal.deflect(s); s.life = 0; continue; } // the blade knocks it back
      if (hit) {
        const at = p0.add(p1.sub(p0).scale(hitT));
        this.sparks.push({ pos: at, t: 0 });
        if (hit === "crew") this.hurtCrew(s.crew);
        if (hit === "ship") this.hurtShip(s.ship);
        s.life = 0;
      } else s.pos = p1;
    }
    this.shots = this.shots.filter((s) => s.life > 0);
  }

  // ------------------------------------------------------- the ship's guns
  _updateShipGuns(dt, firing, aim) {
    const G = SHIP_GUNS, ship = this.ship;
    this.gunHeat = Math.max(0, this.gunHeat - G.cool * dt);
    if (this.gunLocked && this.gunHeat <= G.unlock) this.gunLocked = false;
    this._gunCool -= dt;
    if (firing && aim && !this.gunLocked && !ship.destroyed) {
      // Where the crosshair is: the first thing on its line (or far along it).
      const h = this.rayFirst(aim.o, aim.d, G.range);
      let target = h.hit ? h.at : aim.o.add(aim.d.scale(G.range * 0.7));
      // Aim help: a drone near the aimer's line (within G.assist degrees) is targeted,
      // leading it so the bolts arrive where it will be.
      const drone = h.d || this._droneNearLine(aim.o, aim.d, G.range, G.assist);
      if (drone) {
        const tFly = drone.pos.sub(aim.o).length() / G.speed;
        target = drone.pos.add((drone.vel || new Point(0, 0, 0)).sub(ship.velocity).scale(tFly));
      }
      const F = aim.d, cosCone = Math.cos(G.cone * DEG); // guns swivel to the aimer, then bend a little toward what's on its line
      while (this._gunCool <= 0 && !this.gunLocked) {
        this._gunCool += 1 / G.rate;
        const m = G.muzzles[this._gunBarrel++ % G.muzzles.length];
        const from = ship.toWorld(m[0], m[1], m[2]);
        let dir = target.sub(from).normalize();
        const c = dir.dot(F);
        if (c < cosCone) { // too far off the nose: as far as the guns swing
          const side = dir.sub(F.scale(c)).normalize();
          dir = F.scale(cosCone).add(side.scale(Math.sin(G.cone * DEG)));
        }
        dir = spreadDir(dir, G.spread);
        this.bolts.push({ pos: from, vel: dir.scale(G.speed).add(ship.velocity), life: G.range / G.speed });
        this.gunHeat += G.heatPerShot;
        if (this.gunHeat >= 100) { this.gunHeat = 100; this.gunLocked = true; this.heist.say("Guns overheated - let them cool"); }
      }
    }
    if (this._gunCool < 0) this._gunCool = 0;
    // Bolts fly; the first enemy / car / rock on their path this frame takes the hit.
    for (const b of this.bolts) {
      const step = b.vel.scale(dt), len = step.length();
      b.life -= dt;
      const h = len > 1e-6 ? this._rayAll(b.pos, step.scale(1 / len), len, { headshots: false, droneR: G.droneHitR })[0] : null;
      if (h) { this.applyHit(h, b.dmg || G.damage); b.life = 0; } else b.pos = b.pos.add(step);
    }
    this.bolts = this.bolts.filter((b) => b.life > 0);
  }

  /** The live drone closest to the line o + dir·t (within maxDeg degrees and range), or null. */
  _droneNearLine(o, dir, range, maxDeg) {
    let best = null, bestA = maxDeg * DEG;
    for (const d of this.drones) {
      if (d.dead) continue;
      const v = d.pos.sub(o), dist = v.length();
      if (dist < 1 || dist > range) continue;
      const a = Math.acos(Math.max(-1, Math.min(1, v.dot(dir) / dist)));
      if (a < bestA) { bestA = a; best = d; }
    }
    return best;
  }

  /** The top gun: fires along its barrels, bending a little toward the crosshair. */
  _updateTopGun(dt, firing, aim) {
    const T = TOP_GUN, ship = this.ship;
    this.topHeat = Math.max(0, this.topHeat - T.cool * dt);
    if (this.topLocked && this.topHeat <= T.unlock) this.topLocked = false;
    this._topCool -= dt;
    if (firing && aim && !this.topLocked && !ship.destroyed) {
      const h = this.rayFirst(aim.o, aim.d, T.range);
      const target = h.hit ? h.at : aim.o.add(aim.d.scale(T.range * 0.7));
      const B = ship.topFrame.forward, cosCone = Math.cos(T.cone * DEG);
      while (this._topCool <= 0 && !this.topLocked) {
        this._topCool += 1 / T.rate;
        const from = ship.topMuzzle(this._topBarrel++);
        let dir = target.sub(from).normalize();
        const c = dir.dot(B);
        if (c < cosCone) { const side = dir.sub(B.scale(c)); dir = side.length() > 1e-6 ? B.scale(cosCone).add(side.normalize().scale(Math.sin(T.cone * DEG))) : B; }
        dir = spreadDir(dir, T.spread);
        this.bolts.push({ pos: from, vel: dir.scale(T.speed).add(ship.velocity), life: T.range / T.speed, dmg: T.damage });
        this.topHeat += T.heatPerShot;
        if (this.topHeat >= 100) { this.topHeat = 100; this.topLocked = true; this.heist.say("Top gun overheated - let it cool"); }
      }
    }
    if (this._topCool < 0) this._topCool = 0;
  }

  // --------------------------------------------------- your weapons hitting
  /** R: reload the weapon in your hands. */
  reload() { this.arsenal.reload(); }

  raiseAlarm(msg = "Shots fired — the alarm is going off!") {
    if (this.heist.alarm) return;
    this.heist.alarm = true; this.heist.noise = 100; this.heist.say(msg);
  }

  /** Everything along a ray, nearest first: [{ t, at, g | d | tu | train | rock, mult }]. */
  _rayAll(o, dir, range, { headshots = true, droneR = 0.9 } = {}) {
    const end = o.add(dir.scale(range)), list = [];
    const add = (t, h) => { if (t != null) list.push({ t, at: o.add(dir.scale(range * t)), ...h }); };
    for (const g of this.guards) {
      if (g.dead) continue;
      const tb = segSphere(o, end, g.m.position.add(g.m.up.scale(1.0)), 0.45);
      const th = headshots ? segSphere(o, end, g.m.position.add(g.m.up.scale(1.65)), 0.3) : null;
      if (th != null && (tb == null || th <= tb)) add(th, { g, mult: 2 }); else add(tb, { g, mult: 1 }); // headshot = double
    }
    for (const d of this.drones) if (!d.dead) add(segSphere(o, end, d.pos, droneR), { d });
    for (const tu of this.turrets) if (!tu.dead) add(segSphere(o, end, this._turretPos(tu).add(tu.car.up.scale(1.3 * tu.t.scale)), 2.2 * tu.t.scale), { tu });
    add(this._hitCars(o, end), { train: true });
    if (this.solid) { const r = this.solid(o, dir, range); if (r != null) add(r / range, { rock: true }); }
    return list.sort((a, b) => a.t - b.t);
  }

  /** First thing a shot hits → { hit, at, ... } (hit false = nothing, at = the end of the range). */
  rayFirst(o, dir, range, opts) {
    const h = this._rayAll(o, dir, range, opts)[0];
    return h ? { ...h, hit: true } : { hit: false, at: o.add(dir.scale(range)) };
  }

  /** The enemy a grapple line along this ray would catch → { t, name, at(), vel(), drop } or null. */
  grappleTarget(o, d, range) {
    const h = this._rayAll(o, d, range).find((x) => x.g || x.d || x.tu);
    if (!h) return null;
    const t = h.at.sub(o).length();
    if (h.g) {
      const m = h.g.m;
      return { t, name: "guard", drop: true, at: () => (h.g.dead ? null : m.position.add(m.up.scale(1.2))), vel: () => (m.plat ? m.plat.velocity() : m.velocity) };
    }
    if (h.d) return { t, name: "drone", at: () => (h.d.dead ? null : h.d.pos), vel: () => h.d.vel };
    const car = h.tu.car;
    return { t, name: "rail gun", at: () => this._turretPos(h.tu).add(car.up.scale(1.3 * h.tu.t.scale)), vel: () => car.forward.scale(this.train.speed) };
  }

  /** A piercing beam: every enemy up to the first solid thing → { enemies, end, blocker }. */
  rayPierce(o, dir, range) {
    const enemies = [];
    for (const h of this._rayAll(o, dir, range)) {
      if (h.train || h.rock) return { enemies, end: h.at, blocker: true };
      enemies.push(h);
    }
    return { enemies, end: o.add(dir.scale(range)), blocker: false };
  }

  /** Damage whatever `hit` is ({ g | d | tu | train | rock, at, mult }). Hitting the Theocracy sets off the alarm. */
  applyHit(hit, dmg, { noSpark = false, quietSparks = false } = {}) {
    if (!hit || hit.hit === false) return;
    if (!noSpark && !quietSparks && hit.at) this.sparks.push({ pos: hit.at, t: 0 });
    if (!hit.g && !hit.d && !hit.tu && !hit.train) return; // rock
    this.raiseAlarm();
    dmg *= hit.mult || 1;
    if (!this.authority && this.net) { // the host's game keeps the enemies' health: tell it
      if (hit.g) this.net.damage("g", this.guards.indexOf(hit.g), dmg);
      if (hit.d) this.net.damage("d", this.drones.indexOf(hit.d), dmg);
      if (hit.tu) this.net.damage("t", this.turrets.indexOf(hit.tu), dmg);
      return;
    }
    if (hit.g && !hit.g.dead) {
      hit.g.health -= dmg;
      if (hit.g.health <= 0) { hit.g.dead = true; hit.g.m.dead = true; this.heist.say("Guard down."); }
    }
    if (hit.d && !hit.d.dead) {
      hit.d.health -= dmg;
      if (hit.d.health <= 0) { hit.d.dead = true; scorch(hit.d.mesh); this.heist.say("Drone down."); }
    }
    if (hit.tu && !hit.tu.dead) {
      hit.tu.health -= dmg;
      if (hit.tu.health <= 0) { hit.tu.dead = true; scorch(hit.tu.t.mesh); this.heist.blasts.push({ pos: hit.at || this._turretPos(hit.tu), t: 0 }); this.heist.say("Turret destroyed!"); }
    }
  }

  // ------------------------------------------------------------ multiplayer
  /** Host: where every enemy is (sent ~15x/s). */
  snapshot() {
    const r = (v) => Math.round(v * 1000) / 1000;
    return {
      a: this.active ? 1 : 0,
      g: this.guards.map(({ m, dead }) => {
        const plat = m.mode === "deck" && m.plat ? m.plat.ci : -1;
        const P = plat >= 0 ? [r(m.x), r(m.foot), r(m.z)] : [r(m.position.x), r(m.position.y), r(m.position.z)];
        return [plat, ...P, r(m.look.x), r(m.look.y), r(m.look.z), r(m.moveSpeed || 0), dead ? 1 : 0];
      }),
      d: this.drones.map((d) => [r(d.pos.x), r(d.pos.y), r(d.pos.z), r(d.vel.x), r(d.vel.y), r(d.vel.z), d.dead ? 1 : 0]),
      t: this.turrets.map((tu) => [Math.round(tu.t.yaw * 10) / 10, tu.dead ? 1 : 0]),
    };
  }

  /** Not the host: take the host's snapshot (age = how old it is, seconds). */
  applySnapshot(s, age = 0) {
    if (s.a && !this.active) this._wake();
    while (this.guards.length < s.g.length) this._spawnGuard();
    while (this.drones.length < s.d.length) this._spawnDrone();
    s.g.forEach((v, i) => {
      const g = this.guards[i];
      g.net = { plat: v[0] >= 0 ? this.carPlatforms[v[0]] : null, p: new Point(v[1], v[2], v[3]), look: new Point(v[4], v[5], v[6]), speed: v[7] };
      if (v[8] && !g.dead) { g.dead = true; g.m.dead = true; this.heist.say("Guard down."); }
    });
    s.d.forEach((v, i) => {
      const d = this.drones[i];
      if (v[6]) { if (!d.dead) { d.dead = true; scorch(d.mesh); this.heist.say("Drone down."); } return; }
      d.vel = new Point(v[3], v[4], v[5]);
      d.net = new Point(v[0], v[1], v[2]).add(d.vel.scale(age));
    });
    s.t.forEach((v, i) => {
      const tu = this.turrets[i];
      if (!tu) return;
      tu.netYaw = v[0];
      if (v[1] && !tu.dead) { tu.dead = true; scorch(tu.t.mesh); this.heist.blasts.push({ pos: this._turretPos(tu), t: 0 }); this.heist.say("Turret destroyed!"); }
    });
  }

  /** Not the host: move the enemies to where the host says (smoothly), no AI. */
  _updatePuppets(dt) {
    const k = 1 - Math.exp(-12 * dt);
    for (const g of this.guards) {
      const m = g.m, n = g.net;
      if (g.dead || !n) { m.update(dt, {}); continue; }
      if (n.plat) {
        if (m.plat !== n.plat || m.mode !== "deck") { m.mode = "deck"; m.plat = n.plat; m.x = n.p.x; m.foot = n.p.y; m.z = n.p.z; }
        m.x += (n.p.x - m.x) * k; m.foot += (n.p.y - m.foot) * k; m.z += (n.p.z - m.z) * k;
        m.up = m.up.add(n.plat.up.sub(m.up).scale(k)).normalize();
        m.position = frameWorld(n.plat, m.x, m.foot, m.z);
      } else { m.mode = "air"; m.plat = null; m.position = m.position.lerp(n.p, k); }
      m.look = m.look.add(n.look.sub(m.look).scale(k)).normalize();
      m.moveSpeed = n.speed;
      m._syncMesh(dt);
    }
    for (const d of this.drones) {
      if (d.dead) {
        d.deadTime += dt;
        d.vel = d.vel.add(new Point(0, -9.8 * dt, 0));
        d.pos = d.pos.add(d.vel.scale(dt));
        setMeshFrame(d.mesh, d.pos, new Point(1, 0, 0), new Point(Math.sin(d.deadTime * 5), 1, 0).normalize());
        if (d.deadTime > 4) d.mesh.visible = false;
        continue;
      }
      if (d.net) {
        d.net = d.net.add(d.vel.scale(dt));
        d.pos = d.pos.add(d.vel.scale(dt));
        d.pos = d.pos.sub(d.net).length() > 20 ? d.net : d.pos.lerp(d.net, k);
      }
      const fl = new Point(d.vel.x, 0, d.vel.z);
      setMeshFrame(d.mesh, d.pos, fl.length() > 0.5 ? fl.normalize() : new Point(1, 0, 0), new Point(0, 1, 0));
    }
    for (const tu of this.turrets) {
      if (tu.dead || tu.netYaw == null) continue;
      const err = ((((tu.netYaw - tu.t.yaw) % 360) + 540) % 360) - 180;
      tu.t.yaw += err * k;
    }
  }

  /** Host: another player hit enemy `kind` number `i`. */
  remoteDamage(kind, i, dmg) {
    const list = kind === "g" ? this.guards : kind === "d" ? this.drones : this.turrets;
    const e = list[i];
    if (!e) return;
    this.applyHit(kind === "g" ? { g: e, mult: 1 } : kind === "d" ? { d: e, at: e.pos } : { tu: e }, dmg, { noSpark: true });
  }

  // ------------------------------------------------------------------ draw
  draw(scene) {
    if (this.shots.length) {
      for (const color of ["#9ff4ff", "#ff5a4a"]) {
        scene.beginPath();
        for (const s of this.shots) {
          if (s.color !== color) continue;
          const tail = s.pos.sub(s.vel.normalize().scale(color === "#9ff4ff" ? 9 : 2.5));
          scene.moveTo(s.pos.x, s.pos.y, s.pos.z); scene.lineTo(tail.x, tail.y, tail.z);
        }
        scene.stroke({ stroke: color, lineWidth: color === "#9ff4ff" ? 4 : 3 });
      }
    }
    if (this.bolts.length) { // ship gun bolts: hot yellow streaks
      scene.beginPath();
      for (const b of this.bolts) {
        const tail = b.pos.sub(b.vel.normalize().scale(7));
        scene.moveTo(b.pos.x, b.pos.y, b.pos.z); scene.lineTo(tail.x, tail.y, tail.z);
      }
      scene.stroke({ stroke: "#ffd27a", lineWidth: 3 });
    }
    if (this.flares.length) { // flares: white-hot cores, orange glow, a short smoke trail
      for (const [color, w, r] of [["rgba(255,180,60,0.55)", 7, 1.1], ["#fff6d0", 3, 0.6]]) {
        scene.beginPath();
        for (const f of this.flares) {
          const p = f.pos, fl = 0.7 + 0.3 * Math.sin(f.life * 37);
          for (const d of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
            scene.moveTo(p.x - d[0] * r * fl, p.y - d[1] * r * fl, p.z - d[2] * r * fl);
            scene.lineTo(p.x + d[0] * r * fl, p.y + d[1] * r * fl, p.z + d[2] * r * fl);
          }
        }
        scene.stroke({ stroke: color, lineWidth: w });
      }
      scene.beginPath();
      for (const f of this.flares) {
        const v = f.vel.length(), tail = v > 0.5 ? f.pos.sub(f.vel.scale(4 / v)) : f.pos.add(new Point(0, 2, 0));
        scene.moveTo(f.pos.x, f.pos.y, f.pos.z); scene.lineTo(tail.x, tail.y, tail.z);
      }
      scene.stroke({ stroke: "rgba(220,225,230,0.35)", lineWidth: 5 });
    }
    this.arsenal.draw(scene);
    if (this.sparks.length) {
      scene.beginPath();
      for (const s of this.sparks) {
        const r = (s.big ? 1.2 : 0.35) * (1 + s.t * 6);
        for (const d of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.7, 0.7, 0], [0.7, 0, 0.7], [0, 0.7, -0.7]]) {
          scene.moveTo(s.pos.x - d[0] * r, s.pos.y - d[1] * r, s.pos.z - d[2] * r);
          scene.lineTo(s.pos.x + d[0] * r, s.pos.y + d[1] * r, s.pos.z + d[2] * r);
        }
      }
      scene.stroke({ stroke: "#ffe2a8", lineWidth: 2 });
    }
  }
}
