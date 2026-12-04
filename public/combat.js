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
//   You: a pulse rifle corded to your suit's generator (left mouse). Each shot
//   uses power; power refills. Health refills slowly when you're not being hit.
//   0 health = DOWNED: you bleed out unless a crewmate revives you (AI crew comes
//   later, so solo = mission failed when the timer runs out).
//   The ship has hull health; shot down = mission failed.
//
// Needs: 3d.js, train.js, ship.js, crew.js, heist.js.
// =============================================================================

const COMBAT_SPECS = {
  crewHealth: 100, regenDelay: 4, regenRate: 8, bleedOut: 30,
  shipHealth: 600,
  power: 100, powerRegen: 14,
  rifle: { damage: 20, interval: 0.16, power: 5, range: 160, spread: 0.4, cell: 20, reloadTime: 1.6 }, // cell = shots per charge cell (R reloads)
  turret: { health: 150, turnRate: 50, interval: 5, speed: 260, spread: 0.7, range: 350, crew: 35, ship: 14 },
  guard: { health: 60, max: 6, total: 14, every: 20, speed: 120, spread: 2.5, range: 70, crew: 5, ship: 2 },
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

function buildRifleMesh() {
  const b = new CarBuilder("#d9dee3");
  b.box(-0.12, 0.3, -0.05, 0.05, -0.035, 0.035, "#d9dee3");               // body
  b.box(0.3, 0.6, -0.022, 0.022, -0.022, 0.022, "#2a2e33");               // barrel
  b.box(-0.08, 0.26, 0.05, 0.065, -0.012, 0.012, { fill: "#5fe8ff", shade: false }); // power line
  b.box(0.0, 0.06, -0.16, -0.05, -0.025, 0.025, "#2a2e33");               // grip
  b.box(-0.14, -0.12, -0.04, 0.03, -0.02, 0.02, "#2a2e33");               // cord socket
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
    this._fireCooldown = 0;
    this.ammo = specs.rifle.cell;   // shots left in the rifle's charge cell
    this.reloading = 0;             // seconds left of a reload (0 = not reloading)
    this.turrets = train.cars.flatMap((car) => car.turrets.map((t) => ({ car, t, health: specs.turret.health * t.scale, cooldown: 2 + Math.random() * 3, dead: false })));
    this.guards = [];
    this.drones = [];
    this.shots = [];            // enemy projectiles
    this.tracers = [];          // your rifle shots (instant) — for drawing
    this.sparks = [];           // impact flashes
    this._guardTimer = 0; this._guardsSpawned = 0; this._guardQueue = 0;
    this._droneTimer = 0; this._dronesSpawned = 0; this._droneQueue = 0;
    this.rifle = buildRifleMesh();
  }

  addTo(scene) { this.scene = scene; scene.add(this.rifle); }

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
      out.push({ kind: "crew", pos: c.position.add(c.up.scale(1.1)), vel });
    }
    if (!this.ship.destroyed) out.push({ kind: "ship", pos: this.ship.position, vel: this.ship.velocity });
    return out;
  }

  _fire(from, shooterVel, target, sp, color) {
    const dist = target.pos.sub(from).length();
    const lead = target.pos.add(target.vel.sub(shooterVel).scale(dist / sp.speed));
    const dir = spreadDir(lead.sub(from).normalize(), sp.spread);
    this.shots.push({ pos: from, vel: dir.scale(sp.speed).add(shooterVel), life: sp.range / sp.speed + 0.5, crew: sp.crew, ship: sp.ship, color });
  }

  // ------------------------------------------------------------------ damage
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
  /** input: firing (left mouse held, on foot). */
  update(dt, { firing = false } = {}) {
    const sp = this.specs;
    this.time += dt;
    this.flash = Math.max(0, this.flash - dt * 1.5);
    if (this.heist.alarm && !this.active) this._wake();

    // Health / power / bleeding / failure.
    this.power = Math.min(sp.power, this.power + sp.powerRegen * dt);
    if (!this.downed && this.time - this._lastHit > sp.regenDelay) this.crewHealth = Math.min(sp.crewHealth, this.crewHealth + sp.regenRate * dt);
    if (this.downed && !this.failed) {
      this.bleed -= dt;
      if (this.bleed <= 0) this.failed = "You bled out — no crewmate to revive you.";
    }
    if (this.crew.dead && !this.downed && !this.failed) this.failed = "You fell to your death.";

    if (this.active) {
      this._updateSpawns(dt);
      this._updateTurrets(dt);
      this._updateGuards(dt);
      this._updateDrones(dt);
    }
    this._updateShots(dt);
    this._updateRifle(dt, firing);
    for (const s of this.sparks) s.t += dt;
    this.sparks = this.sparks.filter((s) => s.t < 0.25);
    for (const t of this.tracers) t.t += dt;
    this.tracers = this.tracers.filter((t) => t.t < 0.08);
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
    const sp = this.specs.guard, c = this.crew;
    for (const g of this.guards) {
      const m = g.m;
      if (g.dead) { m.update(dt, {}); continue; }
      let target = null;
      if (this.crewOnFoot) target = { kind: "crew", pos: c.position.add(c.up.scale(1.1)), vel: c.mode === "deck" ? c.plat.velocity() : c.velocity };
      else if (!this.ship.destroyed && this.ship.position.sub(m.position).length() < 90) target = { kind: "ship", pos: this.ship.position, vel: this.ship.velocity };
      let forward = 0, strafe = 0;
      if (target) {
        const to = target.pos.sub(m.eye), dist = to.length();
        m.look = to.scale(1 / dist);
        if (target.kind === "crew") forward = dist > 14 ? 1 : dist < 6 ? -0.6 : 0;
        strafe = Math.sin(this.time * 0.8 + g.seed) * 0.5;
        g.cooldown -= dt;
        if (g.cooldown <= 0 && dist < sp.range && m.mode === "deck") {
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
      const target = targets.find((t) => t.kind === "crew") || targets[0];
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
        consider(segSphere(p0, p1, c.position.add(c.up.scale(1.0)), 0.5), "crew");
        consider(segSphere(p0, p1, c.position.add(c.up.scale(1.65)), 0.3), "crew");
      }
      if (!this.ship.destroyed) for (const x of [4, 0, -4]) consider(segSphere(p0, p1, this.ship.toWorld(x, 0, 0), 2.3), "ship");
      consider(this._hitCars(p0, p1), "train");
      if (this.solid) {
        const len = p1.sub(p0).length(), r = this.solid(p0, p1.sub(p0).scale(1 / len), len);
        if (r != null) consider(r / len, "rock");
      }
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

  // ------------------------------------------------------------- your rifle
  /** R: put a fresh charge cell in the rifle. */
  reload() {
    if (this.reloading > 0 || this.ammo >= this.specs.rifle.cell) return;
    this.reloading = this.specs.rifle.reloadTime;
  }

  _updateRifle(dt, firing) {
    const sp = this.specs.rifle, c = this.crew;
    this._fireCooldown -= dt;
    const show = this.crewOnFoot && c.view === "first" && c.mode !== "zip";
    this.rifle.visible = show;
    if (!this.crewOnFoot) return;
    const right = c.heading.cross(c.up), eye = c.eye;
    const gunPos = eye.add(right.scale(0.22)).sub(c.up.scale(0.2)).add(c.look.scale(0.5));
    const recoil = Math.max(0, this._fireCooldown) * 0.4;
    // Reloading: the rifle dips while a fresh cell goes in.
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) { this.reloading = 0; this.ammo = sp.cell; }
    }
    const dip = this.reloading > 0 ? Math.sin(Math.PI * (1 - this.reloading / sp.reloadTime)) * 0.25 : 0;
    setMeshFrame(this.rifle, gunPos.sub(c.look.scale(recoil)).sub(c.up.scale(dip)), c.look, c.up);
    if (firing && this.ammo <= 0) this.reload(); // empty: reload by itself
    if (firing && !c.carrying) c.aimLock = Math.max(c.aimLock || 0, 0.8); // third person: turn to face the aim
    if (!firing || this._fireCooldown > 0 || this.reloading > 0 || this.ammo <= 0 || this.power < sp.power || c.carrying) return;
    this.ammo--;
    this._fireCooldown = sp.interval;
    this.power -= sp.power;

    // Shoot along the crosshair (the camera's line in third person).
    const ray = c.aimRay ? c.aimRay() : { o: eye, d: c.look };
    const dir = spreadDir(ray.d, sp.spread), end = ray.o.add(dir.scale(sp.range));
    let hitT = null, hit = null;
    const consider = (t, what) => { if (t != null && (hitT == null || t < hitT)) { hitT = t; hit = what; } };
    for (const g of this.guards) {
      if (g.dead) continue;
      consider(segSphere(ray.o, end, g.m.position.add(g.m.up.scale(1.0)), 0.45), { g, dmg: sp.damage });
      consider(segSphere(ray.o, end, g.m.position.add(g.m.up.scale(1.65)), 0.3), { g, dmg: sp.damage * 2 }); // headshot
    }
    for (const d of this.drones) if (!d.dead) consider(segSphere(ray.o, end, d.pos, 0.9), { d });
    for (const tu of this.turrets) if (!tu.dead) consider(segSphere(ray.o, end, this._turretPos(tu).add(tu.car.up.scale(1.3 * tu.t.scale)), 2.2 * tu.t.scale), { tu });
    consider(this._hitCars(ray.o, end), { train: true });
    if (this.solid) { const r = this.solid(ray.o, dir, sp.range); if (r != null) consider(r / sp.range, { rock: true }); }

    const at = hitT == null ? end : ray.o.add(dir.scale(sp.range * hitT));
    const rf = c.view === "third" && c.rig && c.rig.rifleFrame;
    const muzzle = rf ? rf.o.add(rf.F.scale(0.55)) : gunPos.add(c.look.scale(0.6));
    this.tracers.push({ a: muzzle, b: at, t: 0 });
    if (hitT != null) this.sparks.push({ pos: at, t: 0 });
    if (!hit || hit.rock) return;
    if (!this.heist.alarm) { this.heist.alarm = true; this.heist.noise = 100; this.heist.say("Shots fired — the alarm is going off!"); }
    if (hit.g) {
      hit.g.health -= hit.dmg;
      if (hit.g.health <= 0) { hit.g.dead = true; hit.g.m.dead = true; this.heist.say("Guard down."); }
    }
    if (hit.d) {
      hit.d.health -= sp.damage;
      if (hit.d.health <= 0) { hit.d.dead = true; scorch(hit.d.mesh); this.heist.say("Drone down."); }
    }
    if (hit.tu) {
      hit.tu.health -= sp.damage;
      if (hit.tu.health <= 0) { hit.tu.dead = true; scorch(hit.tu.t.mesh); this.heist.blasts.push({ pos: at, t: 0 }); this.heist.say("Turret destroyed!"); }
    }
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
    if (this.tracers.length) {
      scene.beginPath();
      for (const t of this.tracers) { scene.moveTo(t.a.x, t.a.y, t.a.z); scene.lineTo(t.b.x, t.b.y, t.b.z); }
      scene.stroke({ stroke: "#5fe8ff", lineWidth: 2 });
    }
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
