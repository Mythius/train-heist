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
//
// Not shared yet (each player has their own): enemies, hatches, crates, loot.
//
// Needs: 3d.js, train.js, ship.js, suit.js, crew.js, net.js.
// =============================================================================

const MP_SEND_HZ = 15;
const MP_FX_COLORS = ["#5fe8ff", "#ffd27a", "#ffffff", "#ffe2a8"];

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
  remove() { this.rig.removeFrom(this.scene); }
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
    this.bolts = [];           // remote ship bolts: { pos, vel, life }
    net.onRelay = (from, d) => this._receive(from, d);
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
    if (this.net.isHost) this._trainT = 0; // tell newcomers where the train is right away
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
    } else if (d.k === "hold" && this.ownsShip) {
      this.hooks.toggleHold();
      this.heist.say(`${this.net.nameOf(from)} switched the autopilot`);
    }
  }

  _addFx(f) {
    if (f[0] === "b") this.bolts.push({ pos: _p(f[1]), vel: _p(f[2]), life: f[3] });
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
    if (this.net.isHost) {
      this._trainT -= dt;
      if (this._trainT <= 0) { this._trainT = 1; this.net.relay({ k: "train", d: this.train.distance, s: this.train.speed }); }
    }
    for (const r of this.remotes.values()) this._updateRemote(r, dt);
    // Remote shots.
    for (const f of this.fx) f.t += dt;
    this.fx = this.fx.filter((f) => f.t < f.life);
    for (const b of this.bolts) { b.life -= dt; b.pos = b.pos.add(b.vel.scale(dt)); }
    this.bolts = this.bolts.filter((b) => b.life > 0);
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
    if (this._outFx.length > 40) this._outFx.splice(0, this._outFx.length - 40);
  }

  _sendMe() {
    const c = this.crew, w = c.weaponState || {};
    const id = c.mode === "deck" ? this._platId(c.plat) : null;
    const d = {
      k: "me", pil: this.hooks.piloting(), hid: !!c.hidden, mode: c.mode, dead: !!c.dead,
      look: _v(c.look), up: _v(c.up),
      st: {
        speed: +(c.moveSpeed || 0).toFixed(2), crouch: c.crouching ? 1 : 0, slide: !!c.slide, skis: !!c.skis,
        skiing: !!c.skis && c.mode === "ground", carrying: !!c.carrying, boost: +((c.boostFlash || 0) / 0.35).toFixed(2),
        aim: +(Math.asin(Math.max(-1, Math.min(1, c.look.dot(c.up)))) / DEG).toFixed(1),
        weapon: w.id ? { id: w.id, swing: w.swing, throwP: w.throwP, anim: w.anim } : null,
        cloth: c.rig.clothStyle,
      },
    };
    if (id) { d.plat = id; d.l = [+c.x.toFixed(3), +c.foot.toFixed(3), +c.z.toFixed(3)]; }
    else { d.pos = _v(c.position); d.vel = _v(c.velocity || new Point(0, 0, 0)); }
    if (this.ownsShip) {
      const s = this.ship;
      d.ship = { p: _v(s.position), v: _v(s.velocity), yaw: +s.yaw.toFixed(2), pitch: +s.pitch.toFixed(2), roll: +s.roll.toFixed(2),
        tilt: +s.tilt.toFixed(1), ramp: +s.rampOpen.toFixed(3), rampT: s.rampTarget, dead: !!s.destroyed, hull: Math.round(this.combat.shipHealth) };
    }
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
    s._rotorAngle = (s._rotorAngle + ROTOR.revsPerSecond * 360 * dt) % 360;
    this.combat.shipHealth = n.hull;
    if (n.dead && !s.destroyed) {
      s.destroyed = true;
      for (const m of s.meshes) scorch(m);
      this.heist.say("The ship has been shot down!");
    }
    s.place();
  }

  /** On foot, not the owner: ask the owner's game to switch hover / keep pace. */
  requestHold() { this.net.relay({ k: "hold" }); }

  // --------------------------------------------------------------------- draw
  /** Remote shots (before scene.drawFrom). */
  draw(scene) {
    for (const f of this.fx) {
      scene.beginPath(); scene.moveTo(f.a.x, f.a.y, f.a.z); scene.lineTo(f.b.x, f.b.y, f.b.z);
      scene.stroke({ stroke: f.color, lineWidth: f.w });
    }
    if (this.bolts.length) {
      scene.beginPath();
      for (const b of this.bolts) {
        const tail = b.pos.sub(b.vel.normalize().scale(7));
        scene.moveTo(b.pos.x, b.pos.y, b.pos.z); scene.lineTo(tail.x, tail.y, tail.z);
      }
      scene.stroke({ stroke: "#ffd27a", lineWidth: 3 });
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
