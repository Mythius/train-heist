// =============================================================================
// multiplayer.js — play the heist together (co-op, up to 4).
//
// Each player simulates their own crew member and sends its state ~15 times a
// second through the server (net.js → "relay"). Everyone else draws them.
//
//   PLAYERS   position (stuck to the car / ship you stand on, so it doesn't
//             wobble), look, pose, weapon, skis, cloth, name tag.
//   SHIP      one shared ship. Whoever last took the controls "owns" it: their
//             game flies it (or runs its autopilot) and sends where it is; the
//             others follow. Only one pilot at a time.
//   TRAIN     the room's host sends where the train is; the others ease to it.
//   ALARM     goes off for everyone.
//   SHOTS     you see each other's shots (tracers, beams, ship gun bolts).
//   ENEMIES   the room's host runs them (guards, drones, turrets) and they go
//             after whichever player is nearest. Everyone else sees the host's
//             enemies; hitting one tells the host's game. Enemy shots go to
//             everyone, and each player takes their own hits.
//   HEIST     hatches opened, charges planted, crates picked up / put down /
//             hooked to the winch: everyone sees it. Late joiners get caught up.
//   MONEY     the host's game counts the loot and everyone shows that total.
//   NOISE     the loudest player's noise is everyone's.
//   SHIP KIT  back hatch, landing gear, lights (owner sends them); flares (whoever
//             fires them; they fool the host's enemies too); the top gun's aim
//             and bolts (whoever mans it — one gunner at a time).
//   GEAR      grapple lines, hatch-cutting sparks, the hunter drone (on your
//             back or flying) and its shots, thrown grenades and their blasts.
//
// RULE: every new feature has to be shared here too (see the designer's notes).
//
// Needs: 3d.js, train.js, ship.js, suit.js, crew.js, net.js.
// =============================================================================

const MP_SEND_HZ = 15;
const MP_FX_COLORS = ["#5fe8ff", "#ffd27a", "#ffffff", "#ffe2a8", "#9ff4ff"];

const _v = (p) => [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)];
const _p = (a) => new Point(a[0], a[1], a[2]);

class RemotePlayer {
  constructor(id, scene) {
    this.id = id;
    this.rig = new SuitRig(SUIT_COLORS.raider, { cloth: "halfcape" });
    this.rig.addTo(scene);
    this.scene = scene;
    this.s = null;          // latest state
    this.at = 0;            // when it arrived (seconds)
    this.pos = null;        // smoothed world position (feet)
    this.local = null;      // smoothed position on a platform
    this.platId = null;
    this.look = new Point(1, 0, 0);
    this.up = new Point(0, 1, 0);
  }
  remove() { this.rig.removeFrom(this.scene); if (this.drone) this.drone.removeFrom(this.scene); }
}

class Multiplayer {
  /**
   * net: a Net. world: { scene, train, ship, crew, combat, heist, carPlatforms }.
   * hooks: { piloting() → bool, leaveControls(), toggleHold(), name() }.
   */
  constructor(net, world, hooks) {
    this.net = net;
    Object.assign(this, world);
    this.hooks = hooks;
    this.remotes = new Map();
    this.shipOwner = null;     // player id whose game flies the ship
    this.time = 0;
    this._sendT = 0;
    this._trainT = 0;
    this._trainErr = 0;
    this._shipNet = null;      // latest ship state from its owner
    this._alarmSent = false;
    this._seen = new WeakSet(); // fx already sent
    this._outFx = [];
    this.fx = [];              // remote shots to draw: { a, b, t, life, color, w }
    this.bolts = [];           // remote ship / drone bolts: { pos, vel, life, color, len }
    this.rings = [];           // remote blast rings: { p, r, color, t }
    this._outShots = [];
    this._foesT = 0;
    this._knownIds = new Set();
    net.onRelay = (from, d) => this._receive(from, d);
    // Enemies: the host's game runs them.
    this.combat.net = {
      authority: () => !this.active || this.net.isHost,
      remoteCrew: () => this._remoteCrew(),
      shot: (sh) => { if (this.active) this._outShots.push([_v(sh.pos), _v(sh.vel), +sh.life.toFixed(2), sh.crew, sh.ship, sh.color]); },
      damage: (kind, i, dmg) => { if (i >= 0) this.net.relay({ k: "dmg", kind, i, dmg }); },
    };
    // Heist: hatches and crates.
    this.heist.send = (ev) => { if (this.active) this.net.relay({ k: "ev", ev }); };
    this.heist.poseOf = (id) => this.poseOf(id);
    const prevRoom = net.onRoom;
    net.onRoom = (room) => { prevRoom(room); this._roomChanged(room); };
  }

  /** In a room with at least one other player? */
  get active() { return this.net.inRoom; }
  get ownsShip() { return !this.active || this.shipOwner === this.net.id; }

  /** Name of another player who's flying the ship right now, or null. */
  remotePilot() {
    for (const r of this.remotes.values()) if (r.s && r.s.pil && this.time - r.at < 3) return this.net.nameOf(r.id);
    return null;
  }

  /** Name of another player who's on the top gun right now, or null. */
  remoteGunner() {
    for (const r of this.remotes.values()) if (r.s && r.s.tg && this.time - r.at < 3) return this.net.nameOf(r.id);
    return null;
  }

  /** I'm taking the controls: the ship is mine now. */
  claimShip() {
    this.shipOwner = this.net.id;
    this.net.relay({ k: "own" });
  }

  // -------------------------------------------------------------- room changes
  _roomChanged(room) {
    if (!room) { // left: everyone else disappears, the ship is ours again
      for (const r of this.remotes.values()) r.remove();
      this.remotes.clear();
      this.shipOwner = this.net.id;
      return;
    }
    const ids = new Set(room.players.map((p) => p.id));
    for (const [id, r] of this.remotes) if (!ids.has(id)) { r.remove(); this.remotes.delete(id); }
    // Ship owner gone (or nobody yet): the host has it.
    if (!this.shipOwner || !ids.has(this.shipOwner)) this.shipOwner = room.players[0].id;
    // Joined someone else's game while sitting in the pilot's seat: step into the cabin.
    if (!this.ownsShip && this.hooks.piloting()) this.hooks.leaveControls();
    const fresh = room.players.some((p) => p.id !== this.net.id && !this._knownIds.has(p.id));
    this._knownIds = ids;
    if (this.net.isHost) {
      this._trainT = 0; // tell newcomers where the train is right away
      if (fresh) this.net.relay({ k: "world", w: this.heist.worldState() });
    }
  }

  // ------------------------------------------------------------------ receive
  _receive(from, d) {
    if (!d || typeof d !== "object") return;
    if (d.k === "me") {
      let r = this.remotes.get(from);
      if (!r) { r = new RemotePlayer(from, this.scene); this.remotes.set(from, r); }
      r.s = d; r.at = this.time;
      if (d.ship && (from === this.shipOwner || d.pil)) { this.shipOwner = from; this._shipNet = { ...d.ship, at: this.time }; }
      for (const f of d.fx || []) this._addFx(f);
    } else if (d.k === "own") {
      this.shipOwner = from;
      if (this.hooks.piloting()) this.hooks.leaveControls(); // two grabbed it at once: they win
    } else if (d.k === "train" && !this.net.isHost) {
      const tr = this.train, len = tr.track.length;
      const want = d.d + d.s * Math.min(1, this.net.rtt / 2);
      let err = want - tr.distance;
      if (len) err = ((((err + len / 2) % len) + len) % len) - len / 2; // the short way round the loop
      tr.speed = d.s;
      if (Math.abs(err) > 25) { tr.distance = tr.track.wrap(tr.distance + err); tr.place(); this._trainErr = 0; }
      else this._trainErr = err;
    } else if (d.k === "alarm") {
      if (!this.heist.alarm) {
        this.heist.alarm = true; this.heist.noise = 100;
        this.heist.say(`${this.net.nameOf(from)} set off the alarm!`);
      }
      this._alarmSent = true;
    } else if (d.k === "ev" && d.ev) {
      this.heist.applyEvent(from, this.net.nameOf(from), { ...d.ev, age: this.net.rtt / 2 });
    } else if (d.k === "world" && !this.net.isHost) {
      this.heist.applyWorldState(d.w);
    } else if (d.k === "foes" && !this.net.isHost) {
      const age = Math.min(0.3, this.net.rtt / 2);
      this.combat.applySnapshot(d, age);
      if (d.loot != null) { this.heist.loot = d.loot; this.heist.stowed = d.stowed; }
      for (const [p, v, life, crew, ship, color] of d.shots || []) {
        const vel = _p(v);
        this.combat.shots.push({ pos: _p(p).add(vel.scale(age)), vel, life: life - age, crew, ship, color });
      }
    } else if (d.k === "dmg" && this.net.isHost) {
      this.combat.remoteDamage(d.kind, d.i, d.dmg);
    } else if (d.k === "ramp" && this.ownsShip) {
      this.ship.rampTarget = this.ship.rampTarget ? 0 : 1;
      this.heist.say(`${this.net.nameOf(from)} ${this.ship.rampTarget ? "opened" : "closed"} the back hatch`);
    } else if (d.k === "hold" && this.ownsShip) {
      this.hooks.toggleHold();
      this.heist.say(`${this.net.nameOf(from)} switched the autopilot`);
    }
  }

  _addFx(f) {
    if (f[0] === "b") this.bolts.push({ pos: _p(f[1]), vel: _p(f[2]), life: f[3], color: "#ffd27a", len: 7 });
    else if (f[0] === "db") this.bolts.push({ pos: _p(f[1]), vel: _p(f[2]), life: f[3], color: "#9ff4ff", len: 1.4 });
    else if (f[0] === "fl") { const fl = { pos: _p(f[1]), vel: _p(f[2]), life: f[3], remote: true }; this._seen.add(fl); this.combat.flares.push(fl); }
    else if (f[0] === "ring") this.rings.push({ p: _p(f[1]), r: f[2], color: f[3], t: 0 });
    else this.fx.push({ a: _p(f[1]), b: _p(f[2]), t: 0, life: f[0] === "beam" ? 0.35 : 0.08, color: MP_FX_COLORS[f[3]] || "#fff", w: f[0] === "beam" ? 4 : 2 });
  }

  // ------------------------------------------------------------------- update
  /** Call every frame after the crew, combat and ship have updated. */
  update(dt) {
    this.time += dt;
    if (!this.active) return;
    // Train: ease out the difference from the host's train.
    if (this._trainErr) {
      const step = this._trainErr * (1 - Math.exp(-2 * dt));
      this.train.distance = this.train.track.wrap(this.train.distance + step);
      this._trainErr -= step;
      if (Math.abs(this._trainErr) < 0.01) this._trainErr = 0;
      this.train.place();
    }
    if (this.heist.alarm && !this._alarmSent) { this._alarmSent = true; this.net.relay({ k: "alarm" }); }
    this._collectFx();
    this._sendT -= dt;
    if (this._sendT <= 0) { this._sendT = 1 / MP_SEND_HZ; this._sendMe(); }
    this.heist.myId = this.net.id;
    this.heist.lootFromHost = !this.net.isHost;
    if (this.net.isHost) {
      this._foesT -= dt;
      if (this._foesT <= 0) {
        this._foesT = 1 / MP_SEND_HZ;
        this.net.relay({ k: "foes", ...this.combat.snapshot(), shots: this._outShots, loot: this.heist.loot, stowed: this.heist.stowed });
        this._outShots = [];
      }
      this._trainT -= dt;
      if (this._trainT <= 0) { this._trainT = 1; this.net.relay({ k: "train", d: this.train.distance, s: this.train.speed }); }
    }
    for (const r of this.remotes.values()) this._updateRemote(r, dt);
    // Remote shots.
    for (const f of this.fx) f.t += dt;
    this.fx = this.fx.filter((f) => f.t < f.life);
    for (const b of this.bolts) { b.life -= dt; b.pos = b.pos.add(b.vel.scale(dt)); }
    this.bolts = this.bolts.filter((b) => b.life > 0);
    for (const r of this.rings) r.t += dt;
    this.rings = this.rings.filter((r) => r.t < 0.5);
    // Noise: the loudest player sets it for everyone.
    for (const r of this.remotes.values()) if (r.s && r.s.n > this.heist.noise && this.time - r.at < 1) this.heist.noise = r.s.n;
  }

  _platId(p) {
    if (!p) return null;
    if (p === this.ship.platform) return "s";
    if (p.kind === "car") return `c${p.ci}`;
    if (p.kind === "inside") return `i${p.ci}`;
    return null;
  }
  _plat(id) {
    if (!id) return null;
    if (id === "s") return this.ship.platform;
    const n = Number(id.slice(1));
    if (id[0] === "c") return this.carPlatforms[n] || null;
    if (id[0] === "i") return this.heist.interiors[n] || null;
    return null;
  }

  _collectFx() {
    const fx = this.combat.arsenal.fx, ar = this.combat.arsenal;
    const col = (c) => Math.max(0, MP_FX_COLORS.indexOf(c));
    for (const t of fx.tracers) if (!this._seen.has(t)) { this._seen.add(t); this._outFx.push(["t", _v(ar._abs(t.a)), _v(ar._abs(t.b)), col(t.color)]); }
    for (const b of fx.beams) if (!this._seen.has(b)) { this._seen.add(b); this._outFx.push(["beam", _v(ar._abs(b.a)), _v(ar._abs(b.b)), 2]); }
    for (const b of this.combat.bolts) if (!this._seen.has(b)) { this._seen.add(b); this._outFx.push(["b", _v(b.pos), _v(b.vel), +b.life.toFixed(2)]); }
    for (const b of ar.bolts) if (!this._seen.has(b)) { this._seen.add(b); this._outFx.push(["db", _v(b.pos), _v(b.vel), +(b.life || 0.6).toFixed(2)]); }
    for (const f of this.combat.flares) if (!this._seen.has(f)) { this._seen.add(f); this._outFx.push(["fl", _v(f.pos), _v(f.vel), +f.life.toFixed(2)]); }
    for (const r of fx.rings) if (!this._seen.has(r)) { this._seen.add(r); this._outFx.push(["ring", _v(ar._abs(r.p)), r.r, r.color]); }
    if (this._outFx.length > 40) this._outFx.splice(0, this._outFx.length - 40);
  }

  _sendMe() {
    const c = this.crew, w = c.weaponState || {};
    const id = c.mode === "deck" ? this._platId(c.plat) : null;
    const d = {
      k: "me", pil: this.hooks.piloting(), hid: !!c.hidden, mode: c.mode, dead: !!c.dead, dn: !!this.combat.downed && !this.combat.failed, // dn: downed, can be revived
      look: _v(c.look), up: _v(c.up),
      st: {
        speed: +(c.moveSpeed || 0).toFixed(2), crouch: c.crouching ? 1 : 0, slide: !!c.slide, skis: !!c.skis,
        skiing: !!c.skis && c.mode === "ground", carrying: !!c.carrying, boost: +((c.boostFlash || 0) / 0.35).toFixed(2),
        aim: +(Math.asin(Math.max(-1, Math.min(1, c.look.dot(c.up)))) / DEG).toFixed(1),
        weapon: w.id ? { id: w.id, swing: w.swing, throwP: w.throwP, anim: w.anim } : null,
        cloth: c.rig.clothStyle,
      },
    };
    d.n = Math.round(this.heist.noise);
    const gl = c.grappleLine();
    if (gl) d.gl = [_v(gl[0]), _v(gl[1])];
    const act = this.heist.action;
    if (act && act.kind === "cut") { const hid = this.heist._hatchId(act.hatch); if (hid) d.cut = [hid[0], hid[1], +act.t.toFixed(2)]; }
    const ar = this.combat.arsenal, dr = ar.drone;
    if (dr.state !== "docked" && dr.pos) d.dr = [_v(dr.pos), _v(dr.look || new Point(1, 0, 0))];
    else if (!c.dead) d.dr = 1; // on the back
    if (ar.grenades.length) d.gr = ar.grenades.map((g) => [..._v(g.pos), +g.t.toFixed(2)]);
    if (id) { d.plat = id; d.l = [+c.x.toFixed(3), +c.foot.toFixed(3), +c.z.toFixed(3)]; }
    else { d.pos = _v(c.position); d.vel = _v(c.velocity || new Point(0, 0, 0)); }
    if (this.ownsShip) {
      const s = this.ship;
      d.ship = { p: _v(s.position), v: _v(s.velocity), yaw: +s.yaw.toFixed(2), pitch: +s.pitch.toFixed(2), roll: +s.roll.toFixed(2),
        tilt: +s.tilt.toFixed(1), ramp: +s.rampOpen.toFixed(3), rampT: s.rampTarget, dead: !!s.destroyed, hull: Math.round(this.combat.shipHealth),
        gear: +s.gear.toFixed(3), gearT: s.gearTarget, lt: s.lights ? 1 : 0 };
    }
    if (this.hooks.gunning && this.hooks.gunning()) d.tg = [+this.ship.topYaw.toFixed(1), +this.ship.topPitch.toFixed(1)];
    if (this._outFx.length) { d.fx = this._outFx; this._outFx = []; }
    this.net.relay(d);
  }

  _updateRemote(r, dt) {
    const s = r.s;
    if (!s) return;
    const k = 1 - Math.exp(-14 * dt);
    // Where they are: on a platform (local coordinates, glued to it), or in the world.
    const plat = this._plat(s.plat);
    let target;
    if (plat && s.l) {
      if (r.platId !== s.plat || !r.local) r.local = _p(s.l);
      else r.local = r.local.lerp(_p(s.l), k);
      r.platId = s.plat;
      target = frameWorld(plat, r.local.x, r.local.y, r.local.z);
      r.pos = target;
    } else if (s.pos) {
      r.platId = null; r.local = null;
      const age = Math.min(0.25, this.time - r.at);
      target = _p(s.pos).add(_p(s.vel || [0, 0, 0]).scale(age));
      r.pos = !r.pos || r.pos.sub(target).length() > 6 ? target : r.pos.lerp(target, k);
    }
    // On our top gun: point it where they point it.
    if (s.tg && this.time - r.at < 3) {
      const g = this.ship, kk = 1 - Math.exp(-12 * dt);
      g.topYaw += (((((s.tg[0] - g.topYaw) % 360) + 540) % 360) - 180) * kk;
      g.topPitch += (s.tg[1] - g.topPitch) * kk;
    }
    if (!r.pos) return;
    r.look = r.look.lerp(_p(s.look), k).normalize();
    r.up = r.up.lerp(_p(s.up), k).normalize();
    if (s.st.cloth && s.st.cloth !== r.rig.clothStyle) r.rig.setCloth(s.st.cloth);
    const U = r.up;
    let h = r.look.sub(U.scale(r.look.dot(U)));
    h = h.length() > 1e-4 ? h.normalize() : U.cross(new Point(0, 0, 1)).normalize();
    const st = { ...s.st, visible: !s.pil && !s.hid, mode: s.mode, dead: s.dead };
    const stale = this.time - r.at > 5;
    if (stale) st.visible = false;
    if (s.dead) r.rig.update(dt, r.pos.add(U.scale(0.17)), U.scale(-1), h.scale(-1), st);
    else r.rig.update(dt, r.pos, h, U, st);
    // Their hunter drone: on their back, or flying.
    if (!r.drone) { r.drone = new WeaponModel("hunter", SUIT_COLORS.raider); r.drone.addTo(this.scene); }
    const m = r.drone;
    if (Array.isArray(s.dr) && !stale) {
      const at = _p(s.dr[0]);
      r.dronePos = r.dronePos && r.dronePos.sub(at).length() < 8 ? r.dronePos.lerp(at, k) : at;
      const F = _p(s.dr[1]), Uy = new Point(0, 1, 0), Ff = F.sub(Uy.scale(F.dot(Uy)));
      m.place({ o: r.dronePos, F: Ff.length() > 1e-3 ? Ff.normalize() : new Point(1, 0, 0), U: Uy }, { time: this.time, spin: this.time * 2600, thrust: 0.5 });
      m.visible = true;
    } else if (s.dr === 1 && st.visible && r.rig.torsoFrame) {
      const tf = r.rig.torsoFrame;
      m.place({ o: frameAtPoint(tf, -0.25, 0.675, 0), F: tf.F.scale(-1), U: tf.U, S: tf.S.scale(-1), scale: 0.6 }, { time: this.time, spin: 0, thrust: 0 });
      m.visible = true;
      m.byName.thrust.mesh.visible = false;
      for (let i = 0; i < 4; i++) m.byName[`disc${i}`].mesh.visible = false;
      r.dronePos = null;
    } else m.visible = false;
  }

  /**
   * Not the ship's owner: follow where the owner says it is (call instead of
   * ship.update / ship.autopilot).
   */
  followShip(dt) {
    const n = this._shipNet, s = this.ship;
    if (!n) { s.place(); return; }
    const age = Math.min(0.5, this.time - n.at + this.net.rtt / 2);
    const want = _p(n.p).add(_p(n.v).scale(age));
    s.velocity = _p(n.v);
    s.position = s.position.add(s.velocity.scale(dt)); // keep moving with it, then ease out what's left
    const err = want.sub(s.position);
    s.position = err.length() > 30 ? want : s.position.add(err.scale(1 - Math.exp(-8 * dt)));
    const dy = ((((n.yaw - s.yaw) % 360) + 540) % 360) - 180;
    s.yaw += dy * (1 - Math.exp(-10 * dt));
    s.pitch = n.pitch; s.roll = n.roll; s.tilt = n.tilt;
    s.rampTarget = n.rampT;
    s.rampOpen += (n.ramp - s.rampOpen) * (1 - Math.exp(-10 * dt));
    if (n.ramp >= 1 || n.ramp <= 0) s.rampOpen = n.ramp;
    if (n.gear != null) { s.gearTarget = n.gearT; s.gear += (n.gear - s.gear) * (1 - Math.exp(-10 * dt)); if (n.gear >= 1 || n.gear <= 0) s.gear = n.gear; }
    if (n.lt != null) s.lights = !!n.lt;
    s._time += dt;
    s._rotorAngle = (s._rotorAngle + ROTOR.revsPerSecond * 360 * dt) % 360;
    this.combat.shipHealth = n.hull;
    if (n.dead && !s.destroyed) {
      s.destroyed = true;
      for (const m of s.meshes) scorch(m);
      this.heist.say("The ship has been shot down!");
    }
    s.place();
  }

  /** The other players who are out on foot, as enemy targets. */
  _remoteCrew() {
    const out = [];
    for (const r of this.remotes.values()) {
      const s = r.s;
      if (!s || !r.pos || s.pil || s.hid || s.dead || this.time - r.at > 3) continue;
      const plat = this._plat(s.plat), cr = s.st.crouch || 0;
      out.push({
        kind: "crew", id: r.id,
        pos: r.pos.add(r.up.scale(1.1 - 0.45 * cr)),
        vel: plat ? plat.velocity() : _p(s.vel || [0, 0, 0]),
        sneaking: !!cr && !s.st.slide && (s.mode === "deck" || s.mode === "ground"),
      });
    }
    return out;
  }

  /** Where another player is: { position, heading, up } (or null). */
  poseOf(id) {
    const r = this.remotes.get(id);
    if (!r || !r.pos) return null;
    const U = r.up;
    let h = r.look.sub(U.scale(r.look.dot(U)));
    h = h.length() > 1e-4 ? h.normalize() : U.cross(new Point(0, 0, 1)).normalize();
    return { position: r.pos, heading: h, up: U };
  }

  /** On foot, not the owner: ask the owner's game to switch hover / keep pace. */
  requestHold() { this.net.relay({ k: "hold" }); }
  /** Not the owner: ask the owner's game to open / close the back hatch. */
  requestRamp() { this.net.relay({ k: "ramp" }); }

  // --------------------------------------------------------------------- draw
  /** Remote shots (before scene.drawFrom). */
  draw(scene) {
    for (const f of this.fx) {
      scene.beginPath(); scene.moveTo(f.a.x, f.a.y, f.a.z); scene.lineTo(f.b.x, f.b.y, f.b.z);
      scene.stroke({ stroke: f.color, lineWidth: f.w });
    }
    for (const b of this.bolts) {
      const tail = b.pos.sub(b.vel.normalize().scale(b.len));
      scene.beginPath(); scene.moveTo(b.pos.x, b.pos.y, b.pos.z); scene.lineTo(tail.x, tail.y, tail.z);
      scene.stroke({ stroke: b.color, lineWidth: 3 });
    }
    // Blast rings (grenades, lance hits).
    for (const r of this.rings) {
      const k = r.t / 0.5, rad = r.r * (0.2 + 0.8 * Math.sqrt(k)), p = r.p;
      scene.beginPath();
      for (const [ax, bx] of [[[1, 0, 0], [0, 0, 1]], [[1, 0, 0], [0, 1, 0]], [[0, 1, 0], [0, 0, 1]]]) {
        for (let i = 0; i <= 24; i++) {
          const th = (i / 24) * Math.PI * 2, c = Math.cos(th), sn = Math.sin(th);
          const x = p.x + (ax[0] * c + bx[0] * sn) * rad, y = p.y + (ax[1] * c + bx[1] * sn) * rad, z = p.z + (ax[2] * c + bx[2] * sn) * rad;
          if (i === 0) scene.moveTo(x, y, z); else scene.lineTo(x, y, z);
        }
      }
      scene.stroke({ stroke: `rgba(${r.color},${(1 - k).toFixed(2)})`, lineWidth: 3 });
    }
    for (const r of this.remotes.values()) {
      const s = r.s;
      if (!s || this.time - r.at > 3) continue;
      // Grapple line: from their hand (where they are now) to the hook.
      if (s.gl && r.pos) {
        const hand = r.pos.add(r.up.scale(1.25)), hook = _p(s.gl[1]);
        scene.beginPath(); scene.moveTo(hand.x, hand.y, hand.z); scene.lineTo(hook.x, hook.y, hook.z);
        scene.stroke({ stroke: "#1b1f24", lineWidth: 2 });
      }
      // Cutting a hatch.
      if (s.cut) {
        const car = this.train.cars[s.cut[0]], h = car && car.hatches[s.cut[1]];
        if (h && h.state === "closed") this.heist.drawCutSparks(scene, h, s.cut[2] + (this.time - r.at));
      }
      // Thrown grenades: blinking red light.
      for (const g of s.gr || []) {
        const p = new Point(g[0], g[1], g[2]), on = Math.sin((g[3] + this.time - r.at) * 14) > 0, q = 0.07;
        scene.beginPath();
        for (const d of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) { scene.moveTo(p.x - d[0] * q, p.y - d[1] * q, p.z - d[2] * q); scene.lineTo(p.x + d[0] * q, p.y + d[1] * q, p.z + d[2] * q); }
        scene.stroke({ stroke: on ? "#ff3b30" : "#2a2d31", lineWidth: on ? 7 : 5 });
      }
    }
  }

  /** Name tags over the other players (HUD, after drawFrom). */
  drawTags(ctx, camera, W, H) {
    if (!this.active) return;
    ctx.font = "bold 13px sans-serif"; ctx.textAlign = "center";
    for (const r of this.remotes.values()) {
      if (!r.s || !r.pos || this.time - r.at > 5) continue;
      const name = this.net.nameOf(r.id);
      const where = r.s.pil ? this.ship.position.add(new Point(0, 4, 0)) : r.pos.add(r.up.scale(2.2));
      const p = camera.project(where, W, H);
      if (!p) continue;
      const label = r.s.pil ? `${name} (flying)` : r.s.dead ? `${name} (down)` : name;
      ctx.fillStyle = "rgba(5,20,28,0.6)";
      const w = ctx.measureText(label).width + 10;
      ctx.fillRect(p.x - w / 2, p.y - 16, w, 18);
      ctx.fillStyle = r.s.dead ? "#ff8a7a" : "#5fe8ff";
      ctx.fillText(label, p.x, p.y - 3);
    }
    ctx.textAlign = "left";
  }
}
