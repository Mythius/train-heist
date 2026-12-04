// =============================================================================
// weapons.js — the crew's arsenal. Every gun and the blade draw power from the
// suit's back generator through a swinging power cord.
//
//   4  PULSE RIFLE     full auto, 20-shot cell. Spinning coils, kicking bolt,
//                      heat vents that open when it runs hot.
//   5  SCATTER CANNON  9-pellet blast, 6-shot drum that turns each shot, pump
//                      fore-end that racks, barrel that glows with heat.
//   6  RAIL LANCE      HOLD to charge, RELEASE to fire: one beam that pierces
//                      every enemy in a line. Rails split open as it charges.
//   7  ARC BLADE       plasma sword. Click to swing (3-hit combo); a swing
//                      knocks enemy bolts back where they came from.
//   8  HUNTER DRONE    click to launch / recall. Rides beside you; holds fire
//                      while it's quiet, attacks once the alarm is up.
//                      Drains power while it's out.
//   9  MAG GRENADE     click to throw. Sticks to steel (train cars, guards),
//                      blows after 2.2 s, throws guards off the train.
//                      4 carried; the generator charges a new one every 10 s.
//   Q cycles weapons. R reloads.
//
// Models: built in code, weapon-local space +X = barrel, +Y = up, +Z = right,
// origin = the hand grip. Each model is a set of parts that move (spin, slide,
// open, extend) — see WeaponModel.place().
//
// Needs: 3d.js, train.js (CarBuilder, setMeshFrame, rotateAroundAxis).
// The Arsenal (bottom) also needs combat.js / crew.js / heist.js.
// =============================================================================

const WEAPON_SPECS = {
  rifle:   { name: "Pulse rifle",    short: "Rifle",    key: "4", corded: true,  cord: 0.95, damage: 20, interval: 0.16, power: 5, range: 160, spread: 0.4, cell: 20, reloadTime: 1.6 },
  scatter: { name: "Scatter cannon", short: "Scatter", key: "5", corded: true,  cord: 0.95, pellets: 9, damage: 11, interval: 0.8, power: 14, range: 45, spread: 4.5, cell: 6, reloadTime: 2.2 },
  lance:   { name: "Rail lance",     short: "Lance",    key: "6", corded: true,  cord: 1.05, damage: 140, chargeTime: 1.0, minCharge: 0.3, interval: 0.5, power: 30, range: 450, cell: 4, reloadTime: 2.6 },
  blade:   { name: "Arc blade",      short: "Blade",    key: "7", corded: true,  cord: 1.35, damage: 45, reach: 2.9, swingTime: 0.42, comboReset: 0.9, power: 6, ignite: 0.3 },
  drone:   { name: "Hunter drone",   short: "Drone",    key: "8", corded: false, cord: 0.8, damage: 8, interval: 0.32, range: 55, drain: 2.5, boltSpeed: 140, spread: 1.2 },
  grenade: { name: "Mag grenade",    short: "Grenade",  key: "9", corded: false, cord: 0.8, damage: 110, radius: 7, fuse: 2.2, throwSpeed: 19, power: 20, cell: 4, rechargeTime: 10, throwTime: 0.55 },
};
const WEAPON_ORDER = ["rifle", "scatter", "lance", "blade", "drone", "grenade"];
const WEAPON_KIND = { rifle: "gun", scatter: "gun", lance: "gun", blade: "blade", drone: "pad", grenade: "grenade" };

// ---- model building ------------------------------------------------------------

const _GLOW_RGB = (c) => (c.glow.fill === "#5fe8ff" ? "95,232,255" : "255,70,50");
const _halo = (c, a) => ({ fill: `rgba(${_GLOW_RGB(c)},${a})`, shade: false });
const _hot = { fill: "#ffb43a", shade: false };
const _white = { fill: "#effdff", shade: false };

/**
 * A part: its own mesh, built around a pivot (weapon-local). draw(b) uses
 * coordinates RELATIVE to the pivot. axis: what it spins about ("x" | "y" | "z").
 */
function _part(name, pivot, draw, { axis = "x", heat = 0.5, fill = "#888" } = {}) {
  const b = new CarBuilder(fill);
  draw(b);
  const mesh = b.mesh;
  mesh.heat = heat;
  return { name, pivot, axis, mesh };
}

/** Ring of `n` small boxes around the X axis (makes a spinning ring readable). */
function _notches(b, x0, x1, r, n, s, t = 0.008) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, y = Math.cos(a) * r, z = Math.sin(a) * r;
    b.box(x0, x1, y - t, y + t, z - t, z + t, s);
  }
}

const WEAPON_BUILDERS = {
  rifle(c) {
    return {
      socket: [-0.15, -0.03, 0], muzzle: [0.64, 0.02, 0],
      parts: [
        _part("body", [0, 0, 0], (b) => {
          b.box(-0.12, 0.22, -0.03, 0.06, -0.03, 0.03, c.dark);                      // receiver
          b.box(0.14, 0.36, -0.015, 0.055, -0.036, 0.036, c.plate);                  // shroud
          b.boxPair(-0.08, 0.2, 0.0, 0.012, 0.03, 0.034, c.glow);                     // side light strips
          b.cylX(0.36, 0.6, 0.02, 0, 0.017, 8, c.steel);                              // barrel
          b.box(0.58, 0.64, 0.0, 0.04, -0.026, 0.026, c.dark);                        // muzzle brake
          b.box(0.6, 0.62, 0.005, 0.035, -0.027, 0.027, c.glow);
          b.box(-0.32, -0.12, -0.05, 0.04, -0.024, 0.024, c.plate);                   // stock
          b.box(-0.34, -0.32, -0.06, 0.05, -0.026, 0.026, c.dark);                    // butt pad
          b.box(-0.02, 0.03, -0.13, -0.03, -0.019, 0.019, c.joint);                   // grip
          b.box(-0.03, 0.12, 0.06, 0.1, -0.017, 0.017, c.joint);                      // scope
          b.box(0.12, 0.125, 0.065, 0.095, -0.012, 0.012, c.goggle);
          b.cylX(-0.17, -0.12, -0.03, 0, 0.018, 8, c.steel);                          // cord socket
          b.box(-0.175, -0.17, -0.04, -0.02, -0.01, 0.01, c.glow);
        }, { fill: c.dark }),
        _part("coils", [0.44, 0.02, 0], (b) => {
          for (const x of [-0.04, 0, 0.04]) b.cylX(x, x + 0.016, 0, 0, 0.027, 8, c.glow);
          _notches(b, -0.045, 0.06, 0.03, 3, c.dark, 0.006);
        }),
        _part("coilHalo", [0.44, 0.02, 0], (b) => b.cylX(-0.05, 0.065, 0, 0, 0.042, 10, _halo(c, 0.22)), { heat: 0.9 }),
        _part("bolt", [0.05, 0.062, 0], (b) => { b.box(-0.05, 0.03, 0, 0.018, -0.012, 0.012, c.steel); b.box(-0.05, -0.035, 0, 0.018, 0.012, 0.04, c.steel); }),
        _part("cell", [0.08, -0.07, 0], (b) => b.box(-0.03, 0.03, -0.04, 0.04, -0.022, 0.022, c.glow), { heat: 0.9 }),
        _part("cellHalo", [0.08, -0.07, 0], (b) => b.box(-0.04, 0.04, -0.05, 0.05, -0.032, 0.032, _halo(c, 0.25)), { heat: 0.9 }),
        _part("ventL", [0.2, 0.055, -0.03], (b) => b.box(-0.06, 0.06, 0, 0.004, -0.03, 0, c.plate)),
        _part("ventR", [0.2, 0.055, 0.03], (b) => b.box(-0.06, 0.06, 0, 0.004, 0, 0.03, c.plate)),
        _part("ventGlow", [0.2, 0.058, 0], (b) => b.box(-0.055, 0.055, -0.003, 0.002, -0.026, 0.026, _hot), { heat: 1 }),
      ],
    };
  },

  scatter(c) {
    return {
      socket: [-0.2, -0.04, 0], muzzle: [0.62, 0.02, 0],
      parts: [
        _part("body", [0, 0, 0], (b) => {
          b.box(-0.1, 0.24, -0.04, 0.08, -0.045, 0.045, c.plate);                     // receiver
          b.box(-0.08, 0.22, 0.08, 0.1, -0.03, 0.03, c.dark);                         // top rib
          b.boxPair(-0.06, 0.2, 0.02, 0.03, 0.045, 0.05, c.glow);                     // side strips
          b.cylX(0.24, 0.56, 0.02, 0, 0.032, 8, c.dark);                              // barrel
          b.box(0.54, 0.62, -0.02, 0.06, -0.04, 0.04, c.steel);                       // muzzle brake
          b.boxPair(0.565, 0.595, -0.01, 0.05, 0.04, 0.044, c.dark);                  //   ports
          b.box(-0.26, -0.1, -0.06, 0.05, -0.03, 0.03, c.dark);                       // stock
          b.box(-0.02, 0.035, -0.14, -0.04, -0.021, 0.021, c.joint);                  // grip
          b.box(0.02, 0.1, 0.1, 0.13, -0.012, 0.012, c.joint);                        // sight
          b.box(0.098, 0.102, 0.11, 0.125, -0.006, 0.006, c.goggle);
          b.cylX(-0.22, -0.18, -0.04, 0, 0.02, 8, c.steel);                           // cord socket
        }, { fill: c.plate }),
        _part("drum", [0.14, -0.005, 0], (b) => {
          b.cylX(-0.05, 0.05, 0, 0, 0.068, 6, c.steel);
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2 + Math.PI / 6, y = Math.cos(a) * 0.055, z = Math.sin(a) * 0.055;
            b.cylX(-0.052, 0.052, y, z, 0.014, 6, c.glow);
          }
        }, { heat: 0.7 }),
        _part("pump", [0.36, -0.035, 0], (b) => {
          b.box(-0.07, 0.07, -0.025, 0.02, -0.035, 0.035, c.dark);
          for (const x of [-0.05, -0.02, 0.01, 0.04]) b.box(x, x + 0.012, -0.03, 0.025, -0.038, 0.038, c.joint);
        }),
        _part("heatHalo", [0.4, 0.02, 0], (b) => b.cylX(-0.15, 0.15, 0, 0, 0.045, 10, { fill: "rgba(255,170,60,0.35)", shade: false }), { heat: 1 }),
        _part("heatRings", [0.4, 0.02, 0], (b) => { for (const x of [-0.1, -0.04, 0.02, 0.08]) b.cylX(x, x + 0.014, 0, 0, 0.035, 8, _hot); }, { heat: 1 }),
      ],
    };
  },

  lance(c) {
    return {
      socket: [-0.36, -0.03, 0], muzzle: [1.08, 0.02, 0],
      parts: [
        _part("body", [0, 0, 0], (b) => {
          b.box(-0.14, 0.24, -0.03, 0.05, -0.028, 0.028, c.plate);                    // receiver
          b.box(-0.36, -0.14, -0.05, 0.04, -0.022, 0.022, c.dark);                    // stock
          b.box(-0.38, -0.36, -0.07, 0.05, -0.025, 0.025, c.plate);
          b.box(-0.02, 0.03, -0.13, -0.03, -0.019, 0.019, c.joint);                   // grip
          b.box(0.24, 0.3, -0.02, 0.06, -0.04, 0.04, c.dark);                         // rail mount
          b.box(-0.06, 0.16, 0.06, 0.1, -0.022, 0.022, c.dark);                       // long scope
          b.cylX(0.16, 0.18, 0.08, 0, 0.026, 8, c.dark);
          b.box(0.18, 0.183, 0.065, 0.095, -0.015, 0.015, c.goggle);
          b.boxPair(-0.12, 0.22, 0.01, 0.02, 0.028, 0.032, c.glow);
          b.box(0.06, 0.13, -0.09, -0.03, -0.024, 0.024, c.glow);                     // capacitor cell
          b.box(0.3, 1.0, 0.016, 0.024, -0.006, 0.006, c.dark);                       // spine
          b.cylX(-0.4, -0.36, -0.02, 0, 0.018, 8, c.steel);                           // cord socket
        }, { fill: c.plate }),
        _part("railTop", [0.3, 0.04, 0], (b) => { b.box(0, 0.78, 0, 0.018, -0.022, 0.022, c.steel); b.box(0.02, 0.76, -0.003, 0.0, -0.012, 0.012, c.glow); }),
        _part("railBot", [0.3, 0.0, 0], (b) => { b.box(0, 0.78, -0.018, 0, -0.022, 0.022, c.steel); b.box(0.02, 0.76, 0.0, 0.003, -0.012, 0.012, c.glow); }),
        _part("core", [0.32, 0.02, 0], (b) => b.box(0, 0.74, -0.006, 0.006, -0.006, 0.006, _white), { heat: 1 }),
        _part("coreHalo", [0.32, 0.02, 0], (b) => b.box(0, 0.74, -0.02, 0.02, -0.02, 0.02, _halo(c, 0.3)), { heat: 1 }),
        _part("rings", [0.32, 0.02, 0], (b) => {
          for (const x of [0.02, 0.07, 0.12]) b.cylX(x, x + 0.018, 0, 0, 0.05, 8, c.plate);
          _notches(b, 0.0, 0.16, 0.054, 4, c.glow, 0.007);
        }),
      ],
    };
  },

  blade(c) {
    return {
      socket: [-0.17, 0, 0], muzzle: [1.15, 0, 0], tip: [1.17, 0, 0], base: [0.2, 0, 0],
      parts: [
        _part("hilt", [0, 0, 0], (b) => {
          b.cylX(-0.12, 0.1, 0, 0, 0.022, 8, c.dark);                                 // grip
          for (const x of [-0.08, -0.03, 0.02, 0.07]) b.cylX(x, x + 0.012, 0, 0, 0.025, 8, c.plate);
          b.cylX(-0.16, -0.12, 0, 0, 0.028, 8, c.steel);                              // pommel
          b.cylX(-0.172, -0.16, 0, 0, 0.018, 8, c.glow);
          b.cylX(0.1, 0.17, 0, 0, 0.03, 8, c.steel);                                  // emitter
          b.cylX(0.17, 0.19, 0, 0, 0.024, 8, c.glow);
          b.boxPair(0.11, 0.16, -0.01, 0.01, 0.028, 0.034, c.glow);
        }, { fill: c.dark }),
        _part("vaneA", [0.12, 0.03, 0], (b) => { b.box(0, 0.06, 0, 0.07, -0.006, 0.006, c.plate); b.box(0.045, 0.055, 0.01, 0.06, -0.008, 0.008, c.glow); }, { axis: "z" }),
        _part("vaneB", [0.12, -0.03, 0], (b) => { b.box(0, 0.06, -0.07, 0, -0.006, 0.006, c.plate); b.box(0.045, 0.055, -0.06, -0.01, -0.008, 0.008, c.glow); }, { axis: "z" }),
        _part("edge", [0.19, 0, 0], (b) => {
          b.box(0, 0.9, -0.016, 0.016, -0.005, 0.005, _white);
          b.loft([[-0.016, -0.005], [-0.016, 0.005], [0.016, 0.005], [0.016, -0.005]], 0.9, [[-0.002, -0.002], [-0.002, 0.002], [0.002, 0.002], [0.002, -0.002]], 0.98, _white);
        }, { heat: 1 }),
        _part("glow", [0.19, 0, 0], (b) => b.box(0, 0.98, -0.04, 0.04, -0.016, 0.016, _halo(c, 0.35)), { heat: 1 }),
        _part("aura", [0.19, 0, 0], (b) => b.box(-0.02, 1.02, -0.075, 0.075, -0.035, 0.035, _halo(c, 0.12)), { heat: 1 }),
      ],
    };
  },

  drone(c) { // the wrist-slate that flies the drone
    return {
      socket: [-0.05, 0, 0], muzzle: [0.15, 0, 0],
      parts: [
        _part("slate", [0, 0, 0], (b) => {
          b.box(-0.04, 0.14, -0.012, 0.008, -0.08, 0.08, c.plate);
          b.box(-0.025, 0.125, 0.008, 0.011, -0.065, 0.065, c.dark);
          b.box(-0.015, 0.115, 0.011, 0.013, -0.055, 0.055, _halo(c, 0.7));          // screen
          b.box(0.03, 0.06, 0.013, 0.015, -0.015, 0.015, c.glow);                     // drone blip
          b.box(0.11, 0.13, 0.008, 0.03, 0.05, 0.06, c.dark);                         // antenna base
        }, { fill: c.plate }),
        _part("dish", [0.12, 0.05, 0.055], (b) => { b.cylY(0, 0, 0, 0.006, 0.022, 8, c.steel); b.box(-0.003, 0.003, -0.03, 0.006, -0.003, 0.003, c.dark); b.box(-0.004, 0.004, 0.006, 0.014, -0.004, 0.004, c.glow); }, { axis: "y" }),
      ],
    };
  },

  grenade(c) {
    return {
      socket: [0, 0, 0], muzzle: [0.06, 0, 0],
      parts: [
        _part("core", [0.06, 0, 0], (b) => {
          const r = 0.045, sec = (k) => Array.from({ length: 8 }, (_, i) => { const a = ((i + 0.5) / 8) * Math.PI * 2; return [Math.cos(a) * k, Math.sin(a) * k]; });
          b.loft(sec(r * 0.55), -r, sec(r), -r * 0.45, c.dark, { capB: false });
          b.loft(sec(r), -r * 0.45, sec(r), r * 0.45, c.dark, { capA: false, capB: false });
          b.loft(sec(r), r * 0.45, sec(r * 0.55), r, c.dark, { capA: false });
          b.cylX(-0.01, 0.01, 0, 0, r + 0.004, 8, c.glow);                            // glow band
          b.cylX(r - 0.004, r + 0.01, 0, 0, 0.012, 6, c.steel);                      // magnet nub
        }, { fill: c.dark, heat: 0.8 }),
        _part("ring", [0.06, 0, 0], (b) => {
          const R = 0.062;
          for (let i = 0; i < 10; i++) {
            const a0 = (i / 10) * Math.PI * 2, a1 = ((i + 1) / 10) * Math.PI * 2;
            const p = (a, r, x) => new Point(x, Math.cos(a) * r, Math.sin(a) * r);
            b.face([p(a0, R, -0.006), p(a1, R, -0.006), p(a1, R, 0.006), p(a0, R, 0.006)], i % 2 ? c.plate : c.glow);
          }
        }, { axis: "y", heat: 0.8 }),
        _part("light", [0.06, 0.048, 0], (b) => b.box(-0.008, 0.008, 0, 0.01, -0.008, 0.008, c.goggle), { heat: 1 }),
      ],
    };
  },

  hunter(c) { // the drone itself (flies on its own)
    const arms = [[0.22, 0.22], [0.22, -0.22], [-0.22, 0.22], [-0.22, -0.22]];
    return {
      socket: [0, 0, 0], muzzle: [0.24, -0.06, 0],
      parts: [
        _part("body", [0, 0, 0], (b) => {
          b.box(-0.14, 0.16, -0.05, 0.05, -0.1, 0.1, c.plate);
          b.box(-0.1, 0.12, 0.05, 0.08, -0.07, 0.07, c.suit || c.plate);
          b.box(0.16, 0.19, -0.03, 0.03, -0.05, 0.05, c.dark);                        // eye housing
          b.box(0.19, 0.195, -0.015, 0.015, -0.035, 0.035, c.glow);                   // eye
          b.cylX(0.1, 0.24, -0.06, 0, 0.012, 6, c.steel);                             // gun
          b.box(-0.08, 0.08, -0.055, -0.05, -0.06, 0.06, c.glow);                     // belly light
          for (const [x, z] of arms) {
            b.box(Math.min(0, x), Math.max(0, x), -0.012, 0.012, z - 0.012 * Math.sign(z), z + 0.012 * Math.sign(z), c.dark);
            b.cylY(x, z, -0.02, 0.03, 0.03, 8, c.dark);
          }
          b.box(-0.14, 0.16, -0.012, 0.012, -0.012, 0.012, c.dark);
        }, { fill: c.plate, heat: 0.7 }),
        ...arms.map(([x, z], i) => _part(`rotor${i}`, [x, 0.035, z], (bb) => {
          bb.box(-0.12, 0.12, 0, 0.006, -0.012, 0.012, c.steel);
          bb.box(-0.012, 0.012, 0, 0.006, -0.12, 0.12, c.steel);
        }, { axis: "y" })),
        ...arms.map(([x, z], i) => _part(`disc${i}`, [x, 0.036, z], (bb) => bb.cylY(0, 0, 0, 0.003, 0.125, 12, { fill: "rgba(220,235,245,0.18)", shade: false }), { axis: "y" })),
        _part("thrust", [0, -0.06, 0], (b) => b.cylY(0, 0, -0.04, 0, 0.09, 10, _halo(c, 0.3)), { heat: 1 }),
      ],
    };
  },
};

/** Point in frame `fr` ({o, F, U, S}) at local (x, y, z). */
function frameAtPoint(fr, x, y, z) { return fr.o.add(fr.F.scale(x)).add(fr.U.scale(y)).add(fr.S.scale(z)); }

/**
 * A built weapon model. place(frame, anim) puts every part in the world and
 * moves the moving parts. anim (all optional, 0..1 unless noted):
 *   time (s)  kick (recoil)  heat  charge  pump  drum (deg)  extend (blade)
 *   spin (deg, rotors)  blink (bool)  hidden (bool)
 */
class WeaponModel {
  constructor(id, colors) {
    const def = WEAPON_BUILDERS[id](colors);
    this.id = id;
    this.parts = def.parts;
    this.def = def;
    this.meshes = this.parts.map((p) => p.mesh);
    this.byName = Object.fromEntries(this.parts.map((p) => [p.name, p]));
    this.frame = null;
  }

  addTo(scene) { for (const m of this.meshes) scene.add(m); }
  removeFrom(scene) { for (const m of this.meshes) scene.remove(m); }
  set visible(v) { for (const m of this.meshes) m.visible = v; }

  /** World point at a weapon-local spot (after the last place()). */
  point(local) { const k = this.frame.scale || 1; return frameAtPoint(this.frame, local[0] * k, local[1] * k, local[2] * k); }
  get socket() { return this.point(this.def.socket); }
  get muzzle() { return this.point(this.def.muzzle); }

  place(fr, a = {}) {
    if (!fr.S) fr = { ...fr, S: fr.F.cross(fr.U) };
    this.frame = fr;
    const t = a.time || 0, k = fr.scale || 1;
    for (const p of this.parts) {
      const m = this.motion(p.name, a, t);
      const [px, py, pz] = p.pivot;
      const pos = frameAtPoint(fr, k * (px + (m.dx || 0)), k * (py + (m.dy || 0)), k * (pz + (m.dz || 0)));
      let F = fr.F, U = fr.U;
      if (m.spin) {
        const ax = p.axis === "x" ? fr.F : p.axis === "y" ? fr.U : fr.S;
        F = rotateAroundAxis(F, ax, m.spin); U = rotateAroundAxis(U, ax, m.spin);
      }
      setMeshFrame(p.mesh, pos, F, U);
      const s = m.scale || [1, 1, 1];
      p.mesh.scale.set(s[0] * k, s[1] * k, s[2] * k);
      p.mesh.visible = !a.hidden && m.visible !== false && s[0] > 0.01;
    }
  }

  /** How each moving part moves right now → { dx, dy, dz, spin, scale, visible }. */
  motion(name, a, t) {
    const kick = a.kick || 0, heat = a.heat || 0, charge = a.charge || 0;
    const pulse = 1 + 0.08 * Math.sin(t * 9);
    switch (this.id + "." + name) {
      // Rifle
      case "rifle.coils": return { spin: a.spin || 0 };
      case "rifle.coilHalo": { const k = 0.8 + heat * 0.6 + kick * 0.5; return { scale: [1, k * pulse, k * pulse] }; }
      case "rifle.bolt": return { dx: -0.05 * kick };
      case "rifle.cellHalo": { const k = (1 + kick * 0.5) * pulse; return { scale: [k, k, k] }; }
      case "rifle.ventL": return { spin: -55 * heat };
      case "rifle.ventR": return { spin: 55 * heat };
      case "rifle.ventGlow": return { visible: heat > 0.15, scale: [1, 1, Math.max(0.05, heat)] };
      // Scatter cannon
      case "scatter.drum": return { spin: a.drum || 0 };
      case "scatter.pump": return { dx: -0.1 * (a.pump || 0) };
      case "scatter.heatHalo": return { visible: heat > 0.05, scale: [1, 0.6 + heat * 0.9, 0.6 + heat * 0.9] };
      case "scatter.heatRings": return { visible: heat > 0.2 };
      // Rail lance
      case "lance.railTop": return { dy: 0.035 * charge };
      case "lance.railBot": return { dy: -0.035 * charge };
      case "lance.core": return { scale: [Math.max(0.001, charge), 1 + charge, 1 + charge], visible: charge > 0.02 };
      case "lance.coreHalo": { const k = (0.6 + charge * 1.4) * (1 + 0.15 * Math.sin(t * 40) * charge); return { scale: [Math.max(0.001, charge), k, k], visible: charge > 0.02 }; }
      case "lance.rings": return { spin: a.spin || 0 };
      // Arc blade
      case "blade.vaneA": return { spin: -10 - 45 * (a.extend || 0) };
      case "blade.vaneB": return { spin: 10 + 45 * (a.extend || 0) };
      case "blade.edge": return { scale: [a.extend || 0, 1, 1] };
      case "blade.glow": { const f = 1 + 0.12 * Math.sin(t * 31) + 0.08 * Math.sin(t * 57); return { scale: [a.extend || 0, f, f] }; }
      case "blade.aura": { const f = 1 + 0.2 * Math.sin(t * 23) + (a.swing ? 0.5 : 0); return { scale: [a.extend || 0, f, f] }; }
      // Drone slate
      case "drone.dish": return { spin: t * 240 };
      // Grenade
      case "grenade.ring": return { spin: a.spin || t * 400 };
      case "grenade.light": return { visible: a.blink !== false };
      // Hunter drone
      case "hunter.thrust": { const k = 0.8 + 0.3 * Math.sin(t * 30); return { scale: [k, k * (0.6 + (a.thrust || 0.5)), k] }; }
    }
    if (this.id === "hunter" && name.startsWith("rotor")) return { spin: (a.spin || 0) * (name.endsWith("0") || name.endsWith("3") ? 1 : -1) };
    if (this.id === "hunter" && name.startsWith("disc")) return {};
    return {};
  }
}

// ---- the power cord --------------------------------------------------------------
// A chain of points (verlet): gravity, drag, fixed length, kept off the body.
// Both ends are pinned (generator port, weapon socket); the rest swings.

class PowerCord {
  constructor({ points = 14, color = "#1b1f24", width = 3 } = {}) {
    this.n = points;
    this.p = Array.from({ length: points }, () => new Point(0, 0, 0));
    this.prev = this.p.map(() => new Point(0, 0, 0));
    this.mesh = new Mesh(this.p.slice(1).map((q, i) => ({ points: [this.p[i], q] })), normalizeStyle({ stroke: color, lineWidth: width }));
    this.mesh.heat = 0.6;
    this._ready = false;
    this._lastA = null;
  }

  set visible(v) { this.mesh.visible = v; }

  /**
   * a, b: the two ends (world). length: cord length (m). capsules: [[p0, p1, r]...]
   * to keep it out of. up: which way is up for gravity (world up by default).
   */
  update(dt, a, b, length, capsules = [], { gravity = new Point(0, -9.8, 0) } = {}) {
    const n = this.n, seg = Math.max(a.sub(b).length() * 1.001, length) / (n - 1);
    const teleported = this._lastA && this._lastA.sub(a).length() > 2;
    if (!this._ready || teleported || dt <= 0) {
      const mid = a.lerp(b, 0.5).add(gravity.normalize().scale(length * 0.25));
      this.p.forEach((q, i) => {
        const t = i / (n - 1), r = a.scale((1 - t) * (1 - t)).add(mid.scale(2 * t * (1 - t))).add(b.scale(t * t));
        q.set(r.x, r.y, r.z); this.prev[i].set(r.x, r.y, r.z);
      });
      this._ready = true;
      this._lastA = a; this._lastB = b;
      this.mesh.changed();
      return;
    }
    // How the whole body moved this frame (so riding a 100 km/h train doesn't blow the cord back).
    const carry = a.sub(this._lastA).lerp(b.sub(this._lastB), 0.5);
    const steps = Math.min(4, Math.max(1, Math.ceil(dt / (1 / 90)))), h = dt / steps;
    for (let k = 1; k <= steps; k++) {
      const f = k / steps;
      const A = this._lastA.lerp(a, f), B = this._lastB.lerp(b, f);
      for (let i = 1; i < n - 1; i++) {
        const p = this.p[i], q = this.prev[i];
        // Velocity relative to the body, damped, plus the body's own motion.
        const rv = p.sub(q).sub(carry.scale(1 / steps)).scale(0.97);
        const np = p.add(rv).add(carry.scale(1 / steps)).add(gravity.scale(h * h));
        q.set(p.x, p.y, p.z); p.set(np.x, np.y, np.z);
      }
      this.p[0].set(A.x, A.y, A.z); this.p[n - 1].set(B.x, B.y, B.z);
      for (let it = 0; it < 8; it++) {
        for (let i = 0; i + 1 < n; i++) this._link(this.p[i], this.p[i + 1], seg, i === 0, i + 1 === n - 1);
        for (let i = 1; i < n - 1; i++) for (const [c0, c1, r] of capsules) this._push(this.p[i], c0, c1, r);
      }
    }
    this.prev[0].set(a.x, a.y, a.z); this.prev[n - 1].set(b.x, b.y, b.z);
    this._lastA = a; this._lastB = b;
    this.mesh.changed();
  }

  _link(a, b, rest, aFixed, bFixed) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, d = Math.hypot(dx, dy, dz) || 1e-6;
    if (d <= rest) return; // a cord only pulls, it doesn't push
    const diff = (d - rest) / d;
    const wa = aFixed ? 0 : bFixed ? 1 : 0.5, wb = bFixed ? 0 : aFixed ? 1 : 0.5;
    a.set(a.x + dx * diff * wa, a.y + dy * diff * wa, a.z + dz * diff * wa);
    b.set(b.x - dx * diff * wb, b.y - dy * diff * wb, b.z - dz * diff * wb);
  }

  _push(q, a, b, r) {
    const ab = b.sub(a), t = Math.max(0, Math.min(1, q.sub(a).dot(ab) / ab.dot(ab)));
    const c = a.add(ab.scale(t)), d = q.sub(c), len = d.length();
    if (len < r && len > 1e-6) { const p = c.add(d.scale(r / len)); q.set(p.x, p.y, p.z); }
  }

  /** Point at fraction u (0 = generator end, 1 = weapon end) along the cord. */
  at(u) {
    const x = Math.max(0, Math.min(1, u)) * (this.n - 1), i = Math.min(this.n - 2, Math.floor(x));
    return this.p[i].lerp(this.p[i + 1], x - i);
  }
}

// =============================================================================
// Arsenal — the player's weapons: switching, firing, effects, the hunter drone,
// grenades, first-person models and cord. Owned by Combat.
// =============================================================================

class Arsenal {
  constructor(combat) {
    this.combat = combat;
    this.crew = combat.crew;
    this.specs = WEAPON_SPECS;
    this.id = "rifle";
    this.time = 0;
    this.drawT = 0;               // > 0 while bringing a weapon up (can't fire yet)
    this.cooldown = 0;
    this._wasFiring = false;
    this.ammo = { rifle: 20, scatter: 6, lance: 4, grenade: 4 };
    this.reloading = 0;
    this.kick = 0; this.heat = 0; this.spin = 0;
    this.drum = 0; this.drumTarget = 0; this.pumpT = 1;
    this.charge = 0;              // rail lance
    this.extend = 0;              // arc blade (0 sheathed … 1 lit)
    this.swing = null;            // { p (0..1), type, hit }
    this.combo = 0; this._lastSwing = -9;
    this.throwP = -1;             // grenade throw animation (−1 = none)
    this.grenadeTimer = 0;
    this.grenades = [];           // thrown: { pos, vel, t, stuck }
    this.bolts = [];              // drone bolts: { pos, vel, life }
    this.fx = { tracers: [], beams: [], flashes: [], trail: [], rings: [], pulses: [] };
    this._trickle = 0;
    const raider = SUIT_COLORS.raider;
    this.fp = Object.fromEntries(WEAPON_ORDER.map((id) => [id, new WeaponModel(id, raider)]));
    this.fpCord = new PowerCord({ points: 12, width: 5 });
    this.drone = { state: "docked", model: new WeaponModel("hunter", raider), pos: null, vel: new Point(0, 0, 0), orbit: 0, cooldown: 0, look: new Point(1, 0, 0), target: null };
    this.drone.model.visible = false;
    this.publish();
  }

  get spec() { return this.specs[this.id]; }

  addTo(scene) {
    this.scene = scene;
    for (const m of Object.values(this.fp)) { m.addTo(scene); m.visible = false; }
    scene.add(this.fpCord.mesh);
    this.drone.model.addTo(scene);
  }

  // ---------------------------------------------------------------- choosing
  select(id) {
    if (!this.specs[id] || id === this.id) return false;
    if (this.throwP >= 0 || (this.swing && this.swing.p < 0.6)) return false; // finish the move first
    this.id = id;
    this.drawT = 0.3;
    this.reloading = 0;
    this.charge = 0;
    this.swing = null;
    if (id === "blade") this.extend = 0;
    this.combat.heist.say(`${this.spec.name}${this.ammo[id] != null ? `  (${this.ammo[id]}/${this.spec.cell})` : ""}`);
    this.publish();
    return true;
  }
  next(dir = 1) {
    const i = WEAPON_ORDER.indexOf(this.id);
    this.select(WEAPON_ORDER[(i + dir + WEAPON_ORDER.length) % WEAPON_ORDER.length]);
  }

  reload() {
    const sp = this.spec;
    if (!sp.reloadTime || this.reloading > 0 || this.ammo[this.id] >= sp.cell) return;
    this.reloading = sp.reloadTime;
    this.charge = 0;
  }

  /** HUD text for a weapon's ammo. */
  ammoText(id = this.id) {
    const sp = this.specs[id];
    if (id === this.id && this.reloading > 0) return "reloading";
    if (id === "blade") return "∞";
    if (id === "drone") return this.drone.state === "out" ? "OUT" : this.drone.state === "returning" ? "back…" : "docked";
    return `${this.ammo[id]}/${sp.cell}`;
  }

  // ------------------------------------------------------------------ update
  update(dt, firing) {
    const cb = this.combat, c = this.crew, sp = this.spec;
    this.time += dt;
    const pressed = firing && !this._wasFiring, released = !firing && this._wasFiring;
    this._wasFiring = firing;
    const able = cb.crewOnFoot && !c.carrying && c.mode !== "zip";
    this.cooldown -= dt;
    this.drawT = Math.max(0, this.drawT - dt);
    this.kick = Math.max(0, this.kick - dt * 6);
    this.heat = Math.max(0, this.heat - dt * 0.35);
    this.spin += dt * (90 + 900 * this.heat + (this.id === "lance" ? 1500 * this.charge : 0));
    this.drum += (this.drumTarget - this.drum) * (1 - Math.exp(-18 * dt));
    this.pumpT = Math.min(1, this.pumpT + dt / 0.4);

    // Reload.
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) { this.reloading = 0; this.ammo[this.id] = sp.cell; }
    }
    // Grenades: the generator charges a new one now and then.
    if (this.ammo.grenade < this.specs.grenade.cell) {
      this.grenadeTimer += dt;
      if (this.grenadeTimer >= this.specs.grenade.rechargeTime) { this.grenadeTimer = 0; this.ammo.grenade++; }
    } else this.grenadeTimer = 0;
    // Blade lights up while it's out.
    const bladeOut = this.id === "blade" && able;
    this.extend = Math.max(0, Math.min(1, this.extend + (bladeOut ? dt / this.specs.blade.ignite : -dt / 0.2)));

    if (able && this.drawT <= 0) {
      if (WEAPON_KIND[this.id] === "gun" && firing && this.ammo[this.id] <= 0) this.reload();
      if (this.id === "rifle" && firing) this._fireRifle();
      if (this.id === "scatter" && firing) this._fireScatter();
      if (this.id === "lance") this._updateLance(dt, firing, released);
      if (this.id === "blade" && firing && !this.swing) this._startSwing();
      if (this.id === "drone" && pressed) this._toggleDrone();
      if (this.id === "grenade" && firing && this.throwP < 0) this._startThrow(pressed);
    } else if (!able) { this.charge = 0; }
    if (firing && able && !c.carrying) c.aimLock = Math.max(c.aimLock || 0, 0.8); // third person: face the aim

    this._updateSwing(dt);
    this._updateThrow(dt);
    this._updateGrenades(dt);
    this._updateDrone(dt);
    this._updateBolts(dt);
    this._updateFx(dt);
    this.publish();
    this._placeFirstPerson(dt);
  }

  /** Tell the suit rig what to show (third person). */
  publish() {
    this.crew.weaponState = {
      id: this.id,
      swing: this.swing ? { p: this.swing.p, type: this.swing.type } : null,
      throwP: this.throwP,
      anim: this._anim(),
      drone: this.drone.state === "docked",
    };
  }

  _anim() {
    return { time: this.time, kick: this.kick, heat: this.heat, spin: this.spin, charge: this.charge, drum: this.drum,
      pump: Math.sin(Math.PI * Math.max(0, Math.min(1, this.pumpT))), extend: this.extend, swing: !!this.swing,
      blink: Math.sin(this.time * 12) > 0, hidden: this.id === "grenade" && this.throwP > 0.45 && this.throwP < 0.85 };
  }

  _usePower(cost) {
    if (this.combat.power < cost) return false;
    this.combat.power -= cost;
    this._pulse(1);
    return true;
  }
  _pulse(strength) { this.fx.pulses.push({ t: 0, s: strength }); }

  _aim() { const c = this.crew; return c.aimRay ? c.aimRay() : { o: c.eye, d: c.look }; }

  /** Where shots come out of: the visible model's muzzle. */
  _muzzle() {
    const c = this.crew;
    if (c.view === "first") return this.fp[this.id].frame ? this.fp[this.id].muzzle : c.eye;
    const w = c.rig.weapon;
    return w && w.frame ? w.muzzle : c.eye;
  }

  /** Visual effects ride with the train car you're standing on. */
  _ref() { const c = this.crew; return c.mode === "deck" ? c.plat : null; }
  _rel(p, ref = this._ref()) { return ref ? { ref, l: frameLocal(ref, p) } : { ref: null, l: p }; }
  _abs(q) { return q.ref ? frameWorld(q.ref, q.l.x, q.l.y, q.l.z) : q.l; }

  // -------------------------------------------------------------- the guns
  _fireRifle() {
    const sp = this.specs.rifle;
    if (this.cooldown > 0 || this.reloading > 0 || this.ammo.rifle <= 0 || !this._usePower(sp.power)) return;
    this.ammo.rifle--;
    this.cooldown = sp.interval;
    this.kick = 1; this.heat = Math.min(1, this.heat + 0.06);
    const ray = this._aim(), dir = spreadDir(ray.d, sp.spread);
    const hit = this.combat.rayFirst(ray.o, dir, sp.range);
    const muzzle = this._muzzle();
    this.fx.tracers.push({ a: this._rel(muzzle), b: this._rel(hit.at), t: 0, color: "#5fe8ff", w: 2 });
    this.fx.flashes.push({ p: this._rel(muzzle), t: 0, r: 0.18, color: "#bff6ff" });
    this.combat.applyHit(hit, sp.damage);
  }

  _fireScatter() {
    const sp = this.specs.scatter;
    if (this.cooldown > 0 || this.reloading > 0 || this.ammo.scatter <= 0 || !this._usePower(sp.power)) return;
    this.ammo.scatter--;
    this.cooldown = sp.interval;
    this.kick = 1; this.heat = Math.min(1, this.heat + 0.3);
    this.drumTarget += 60; this.pumpT = -0.35; // pump racks a moment after the shot
    const ray = this._aim(), muzzle = this._muzzle();
    for (let i = 0; i < sp.pellets; i++) {
      const dir = spreadDir(ray.d, sp.spread), hit = this.combat.rayFirst(ray.o, dir, sp.range);
      this.fx.tracers.push({ a: this._rel(muzzle), b: this._rel(hit.at), t: 0, color: i % 2 ? "#ffd27a" : "#5fe8ff", w: 1.5 });
      this.combat.applyHit(hit, sp.damage, { quietSparks: i > 3 });
    }
    this.fx.flashes.push({ p: this._rel(muzzle), t: 0, r: 0.4, color: "#ffe2a8" });
  }

  _updateLance(dt, firing, released) {
    const sp = this.specs.lance;
    const ready = this.cooldown <= 0 && this.reloading <= 0 && this.ammo.lance > 0 && this.combat.power >= sp.power;
    if (firing && ready) {
      const before = this.charge;
      this.charge = Math.min(1, this.charge + dt / sp.chargeTime);
      if (before < 1 && this.charge >= 1) this._pulse(0.6);
      this.heat = Math.max(this.heat, this.charge * 0.5);
    }
    if (released && this.charge > 0) {
      if (this.charge >= sp.minCharge && ready) this._fireLance();
      else this.charge = 0;
    }
    if (!firing && !released) this.charge = Math.max(0, this.charge - dt * 3);
  }

  _fireLance() {
    const sp = this.specs.lance, power = this.charge;
    this._usePower(sp.power);
    this.ammo.lance--;
    this.cooldown = sp.interval;
    this.kick = 1; this.heat = 1;
    const ray = this._aim();
    const hits = this.combat.rayPierce(ray.o, ray.d, sp.range);
    const dmg = sp.damage * (0.3 + 0.7 * power);
    for (const h of hits.enemies) this.combat.applyHit(h, dmg);
    const muzzle = this._muzzle();
    this.fx.beams.push({ a: this._rel(muzzle), b: this._rel(hits.end), t: 0, power });
    this.fx.flashes.push({ p: this._rel(muzzle), t: 0, r: 0.5, color: "#ffffff" });
    this.fx.rings.push({ p: this._rel(hits.end), t: 0, r: 1.5 + 2 * power, color: "95,232,255" });
    if (hits.blocker) this.combat.sparks.push({ pos: hits.end, t: 0, big: true });
    this.charge = 0;
    this._pulse(1.5);
  }

  // -------------------------------------------------------------- the blade
  _startSwing() {
    const sp = this.specs.blade;
    if (this.cooldown > 0 || this.extend < 0.6 || !this._usePower(sp.power)) return;
    if (this.time - this._lastSwing > sp.comboReset) this.combo = 0;
    this.swing = { p: 0, type: this.combo % 3, hit: false };
    this.combo++;
    this._lastSwing = this.time;
    this.fx.trail = [];
    this.crew.aimLock = Math.max(this.crew.aimLock || 0, 0.6);
  }

  _updateSwing(dt) {
    const s = this.swing;
    if (!s) return;
    const sp = this.specs.blade;
    s.p += dt / (sp.swingTime * (s.type === 2 ? 1.25 : 1));
    if (!s.hit && s.p >= 0.38) { s.hit = true; this._bladeHit(); }
    // Trail: where the blade edge is (riding along with the car).
    const m = this.crew.view === "first" ? this.fp.blade : this.crew.rig.weapon;
    if (m && m.frame && s.p > 0.18 && s.p < 0.7) {
      this.fx.trail.push({ a: this._rel(m.point([0.25, 0, 0])), b: this._rel(m.point(m.def.tip)), t: 0 });
    }
    if (s.p >= 1) { this.swing = null; this.cooldown = 0.04; }
  }

  /** Is a swing happening right now that can knock a bolt back? */
  deflecting(shot) {
    const s = this.swing;
    if (!s || s.p < 0.1 || s.p > 0.75 || this.id !== "blade") return false;
    const c = this.crew;
    return shot.vel.normalize().dot(c.heading) < -0.2; // coming at your front
  }

  _bladeHit() {
    const sp = this.specs.blade, c = this.crew, cb = this.combat;
    const center = c.position.add(c.up.scale(1.1)), H = c.heading;
    const front = (p, reach) => {
      const rel = p.sub(center), d = rel.length();
      return d < reach && (d < 0.8 || rel.scale(1 / d).dot(H) > 0.15);
    };
    const dmg = sp.damage * (this.swing.type === 2 ? 1.6 : 1);
    let any = false;
    for (const g of cb.guards) if (!g.dead && front(g.m.position.add(g.m.up.scale(1)), sp.reach)) { cb.applyHit({ g, at: g.m.position.add(g.m.up.scale(1.1)) }, dmg); any = true; }
    for (const d of cb.drones) if (!d.dead && front(d.pos, sp.reach + 0.6)) { cb.applyHit({ d, at: d.pos }, dmg); any = true; }
    for (const tu of cb.turrets) {
      if (tu.dead) continue;
      const p = cb._turretPos(tu).add(tu.car.up.scale(1.0 * tu.t.scale));
      if (front(p, sp.reach + 1.6 * tu.t.scale)) { cb.applyHit({ tu, at: p }, dmg); any = true; }
    }
    if (any) { this._pulse(1); this.kick = 1; }
  }

  // ------------------------------------------------------------ the grenade
  _startThrow(pressed) {
    const sp = this.specs.grenade;
    if (this.ammo.grenade <= 0) { if (pressed) this.combat.heist.say("No grenades — the generator is charging one"); return; }
    if (this.cooldown > 0) return;
    if (this.combat.power < sp.power) return;
    this.throwP = 0;
    this.crew.aimLock = Math.max(this.crew.aimLock || 0, 0.8);
  }

  _updateThrow(dt) {
    if (this.throwP < 0) return;
    const sp = this.specs.grenade, before = this.throwP;
    this.throwP += dt / sp.throwTime;
    if (before < 0.45 && this.throwP >= 0.45 && this.ammo.grenade > 0 && this._usePower(sp.power)) {
      this.ammo.grenade--;
      const m = this.crew.view === "first" ? this.fp.grenade : this.crew.rig.weapon;
      const from = m && m.frame ? m.point([0.06, 0, 0]) : this.crew.eye;
      const vel = this._throwVelocity();
      this.grenades.push({ pos: from, vel, t: 0, stuck: null, spin: Math.random() * 360 });
    }
    if (this.throwP >= 1) { this.throwP = -1; this.cooldown = 0.15; }
  }

  _crewVelocity() { const c = this.crew; return c.mode === "deck" ? c.plat.velocity() : c.velocity; }

  _throwVelocity() {
    const ray = this._aim(), c = this.crew;
    return ray.d.scale(this.specs.grenade.throwSpeed).add(c.up.scale(3.5)).add(this._crewVelocity());
  }

  _updateGrenades(dt) {
    const sp = this.specs.grenade, cb = this.combat;
    for (const g of this.grenades) {
      g.t += dt;
      g.spin += dt * 900;
      if (g.stuck) {
        const s = g.stuck;
        if (s.car) g.pos = frameWorld(s.car, s.l.x, s.l.y, s.l.z);
        else if (s.guard) g.pos = s.guard.m.position.add(s.off);
      } else {
        const p0 = g.pos;
        g.vel = g.vel.add(new Point(0, -9.8 * dt, 0));
        const p1 = p0.add(g.vel.scale(dt));
        // Sticks to: a guard, a train car, rock.
        let best = null;
        const consider = (t, what) => { if (t != null && (!best || t < best.t)) best = { t, what }; };
        for (const gu of cb.guards) if (!gu.dead) consider(segSphere(p0, p1, gu.m.position.add(gu.m.up.scale(1)), 0.5), { guard: gu });
        consider(cb._hitCars(p0, p1), { car: true });
        if (cb.solid) { const len = p1.sub(p0).length(); if (len > 1e-6) { const r = cb.solid(p0, p1.sub(p0).scale(1 / len), len); if (r != null) consider(r / len, { rock: true }); } }
        if (best && g.t > 0.08) {
          const at = p0.add(p1.sub(p0).scale(best.t));
          g.pos = at;
          if (best.what.guard) g.stuck = { guard: best.what.guard, off: at.sub(best.what.guard.m.position) };
          else if (best.what.car) {
            let car = null, bd = Infinity;
            for (const cc of cb.train.cars) { const d = cc.position.sub(at).length(); if (d < bd) { bd = d; car = cc; } }
            g.stuck = { car, l: frameLocal(car, at) };
          } else g.stuck = { rock: true };
          this.fx.flashes.push({ p: this._rel(at), t: 0, r: 0.15, color: "#bff6ff" });
        } else g.pos = p1;
      }
      if (g.t >= sp.fuse) { this._explode(g.pos); g.done = true; }
    }
    this.grenades = this.grenades.filter((g) => !g.done);
  }

  _explode(pos) {
    const sp = this.specs.grenade, cb = this.combat, c = this.crew;
    cb.heist.blasts.push({ pos, t: 0 });
    this.fx.rings.push({ p: { ref: null, l: pos }, t: 0, r: sp.radius, color: "95,232,255" });
    const fall = (d) => Math.max(0, 1 - d / sp.radius);
    let hurt = false;
    for (const g of cb.guards) {
      if (g.dead) continue;
      const rel = g.m.position.add(g.m.up.scale(1)).sub(pos), d = rel.length(), k = fall(d);
      if (k <= 0) continue;
      cb.applyHit({ g, at: g.m.position.add(g.m.up.scale(1)) }, sp.damage * k, { noSpark: true });
      hurt = true;
      if (!g.dead && d < sp.radius * 0.6 && g.m.mode === "deck") g.m._leave(g.m.plat, rel.scale(1 / Math.max(0.3, d)).scale(9).add(g.m.up.scale(7)));
      else if (g.dead && g.m.mode === "deck" && d < sp.radius * 0.7) g.m._leave(g.m.plat, rel.scale(1 / Math.max(0.3, d)).scale(7).add(g.m.up.scale(6)));
    }
    for (const d of cb.drones) { if (d.dead) continue; const k = fall(d.pos.sub(pos).length()); if (k > 0) { cb.applyHit({ d, at: d.pos }, sp.damage * k, { noSpark: true }); hurt = true; } }
    for (const tu of cb.turrets) {
      if (tu.dead) continue;
      const k = fall(Math.max(0, cb._turretPos(tu).sub(pos).length() - 1.5 * tu.t.scale));
      if (k > 0) { cb.applyHit({ tu, at: cb._turretPos(tu) }, sp.damage * k, { noSpark: true }); hurt = true; }
    }
    if (!hurt) cb.raiseAlarm("BOOM — the alarm is going off!");
    // Too close yourself: hurt and thrown.
    if (cb.crewOnFoot) {
      const away = c.position.add(c.up.scale(1)).sub(pos), d = away.length();
      if (d < sp.radius * 0.7) cb.hurtCrew(sp.damage * 0.5 * fall(d));
      if (d < 3 && c.mode === "deck" && !cb.downed) {
        if (c.carrying) cb.heist.interact();
        c._leave(c.plat, away.scale(1 / Math.max(d, 0.3)).scale(8).add(c.up.scale(5)));
        cb.heist.say("Too close to your own grenade!");
      }
    }
  }

  // ------------------------------------------------------- the hunter drone
  _toggleDrone() {
    const d = this.drone, c = this.crew;
    if (d.state === "out") { d.state = "returning"; this.combat.heist.say("Drone: coming back"); return; }
    if (this.combat.power < 10) { this.combat.heist.say("Drone: not enough power"); return; }
    d.state = "out";
    d.pos = this._dockPoint() || c.position.add(c.up.scale(1.6));
    d.vel = this._crewVelocity().add(c.up.scale(4));
    this.combat.heist.say(this.combat.active ? "Drone out — hunting" : "Drone out — holding fire while it's quiet");
  }

  _dockPoint() {
    const c = this.crew, tf = c.rig.torsoFrame;
    if (!tf) return null;
    return frameAtPoint(tf, -0.25, 0.7, 0);
  }

  _updateDrone(dt) {
    const d = this.drone, c = this.crew, cb = this.combat, sp = this.specs.drone;
    const m = d.model;
    if (d.state === "docked") {
      const tf = c.rig.torsoFrame, show = tf && c.view !== "first" && !c.hidden && !cb.piloting && !c.dead;
      if (show) m.place({ o: frameAtPoint(tf, -0.25, 0.675, 0), F: tf.F.scale(-1), U: tf.U, S: tf.S.scale(-1), scale: 0.6 }, { time: this.time, spin: 0, thrust: 0 });
      m.visible = !!show;
      if (show) { m.byName.thrust.mesh.visible = false; for (let i = 0; i < 4; i++) m.byName[`disc${i}`].mesh.visible = false; }
      return;
    }
    if (!cb.crewOnFoot && d.state === "out") d.state = "returning";
    if (d.state === "out") {
      cb.power -= sp.drain * dt;
      if (cb.power <= 2) { d.state = "returning"; cb.heist.say("Drone: low power, coming back"); }
    }
    const cv = this._crewVelocity();
    let spot;
    if (d.state === "returning") {
      spot = this._dockPoint() || c.position.add(c.up.scale(1.4));
      if (spot.sub(d.pos).length() < 0.6 || c.dead) { d.state = "docked"; return; }
    } else {
      d.orbit += dt * 0.7;
      const H = c.heading, S = H.cross(c.up);
      spot = c.position.add(c.up.scale(2.5 + 0.3 * Math.sin(this.time * 1.3))).add(S.scale(Math.cos(d.orbit) * 1.8)).add(H.scale(Math.sin(d.orbit) * 1.2 - 0.6));
    }
    let want = cv.add(spot.sub(d.pos).scale(d.state === "returning" ? 6 : 4));
    const rel = want.sub(cv);
    if (rel.length() > 25) want = cv.add(rel.normalize().scale(25));
    const dv = want.sub(d.vel), maxDv = 70 * dt;
    d.vel = d.vel.add(dv.length() > maxDv ? dv.normalize().scale(maxDv) : dv);
    d.pos = d.pos.add(d.vel.scale(dt));

    // Pick a target: the nearest living enemy in range. Holds fire until the alarm.
    d.target = null;
    if (d.state === "out") {
      let best = sp.range;
      const consider = (pos, what) => { const dist = pos.sub(d.pos).length(); if (dist < best) { best = dist; d.target = { pos, what }; } };
      for (const g of cb.guards) if (!g.dead) consider(g.m.position.add(g.m.up.scale(1.1)), { g });
      for (const dr of cb.drones) if (!dr.dead) consider(dr.pos, { d: dr });
      for (const tu of cb.turrets) if (!tu.dead && cb.active) consider(cb._turretPos(tu).add(tu.car.up.scale(1.3 * tu.t.scale)), { tu });
    }
    const lookWant = d.target ? d.target.pos.sub(d.pos).normalize() : c.heading;
    d.look = d.look.lerp(lookWant, 1 - Math.exp(-8 * dt)).normalize();
    const flat = d.look.sub(c.up.scale(d.look.dot(c.up)));
    const F = flat.length() > 0.05 ? flat.normalize() : c.heading;
    const tilt = d.vel.sub(cv).scale(0.02);           // leans into its motion
    const U = c.up.sub(tilt).normalize();
    m.place({ o: d.pos, F: F.sub(U.scale(F.dot(U))).normalize(), U }, { time: this.time, spin: this.time * 2600, thrust: Math.min(1, d.vel.sub(cv).length() / 10) });
    m.visible = true;

    d.cooldown -= dt;
    if (d.target && cb.active && d.state === "out" && d.cooldown <= 0) {
      d.cooldown = sp.interval * (0.8 + Math.random() * 0.4);
      const from = m.point(m.def.muzzle);
      const dir = spreadDir(d.target.pos.sub(from).normalize(), sp.spread);
      this.bolts.push({ pos: from, vel: dir.scale(sp.boltSpeed).add(d.vel), life: sp.range / sp.boltSpeed + 0.2 });
      this.fx.flashes.push({ p: this._rel(from), t: 0, r: 0.12, color: "#bff6ff" });
    }
  }

  _updateBolts(dt) {
    const cb = this.combat, sp = this.specs.drone;
    for (const b of this.bolts) {
      const p0 = b.pos, p1 = b.pos.add(b.vel.scale(dt));
      b.life -= dt;
      const len = p1.sub(p0).length();
      const hit = cb.rayFirst(p0, p1.sub(p0).scale(1 / len), len, { headshots: false });
      if (hit.hit) { cb.applyHit(hit, b.damage || sp.damage); b.life = 0; }
      else b.pos = p1;
    }
    this.bolts = this.bolts.filter((b) => b.life > 0);
  }

  /** Bounce an enemy bolt off the blade: it flies back as yours. */
  deflect(shot) {
    const back = shot.vel.scale(-1).normalize();
    const dir = spreadDir(back, 3);
    const m = this.crew.view === "first" ? this.fp.blade : this.crew.rig.weapon;
    const from = m && m.frame ? m.point([0.6, 0, 0]) : shot.pos;
    this.bolts.push({ pos: from, vel: dir.scale(180).add(this._crewVelocity()), life: 1.2, damage: 30 });
    this.fx.flashes.push({ p: this._rel(from), t: 0, r: 0.35, color: "#ffffff" });
    this._pulse(0.7);
  }

  // --------------------------------------------------------------- effects
  _updateFx(dt) {
    const fx = this.fx;
    for (const k of Object.keys(fx)) for (const e of fx[k]) e.t += dt;
    fx.tracers = fx.tracers.filter((e) => e.t < 0.07);
    fx.beams = fx.beams.filter((e) => e.t < 0.45);
    fx.flashes = fx.flashes.filter((e) => e.t < 0.07);
    fx.trail = fx.trail.filter((e) => e.t < 0.16);
    fx.rings = fx.rings.filter((e) => e.t < 0.5);
    fx.pulses = fx.pulses.filter((e) => e.t < 0.5);
    // Idle trickle of power down the cord.
    this._trickle -= dt;
    if (this._trickle <= 0) { this._trickle = 1.1 + Math.random() * 0.5; this.fx.pulses.push({ t: 0, s: 0.35 }); }
  }

  // ------------------------------------------------- first-person models
  _placeFirstPerson(dt) {
    const c = this.crew, cb = this.combat;
    const show = cb.crewOnFoot && c.view === "first" && c.mode !== "zip" && !c.carrying;
    for (const [id, m] of Object.entries(this.fp)) if (id !== this.id || !show) m.visible = false;
    this.fpCord.visible = show && this.spec.corded;
    if (!show) { this.fpCord._ready = false; return; }
    const L = c.look, U0 = orthogonalize(c.up, L), R = L.cross(U0), eye = c.eye;
    const at = (r, u, f) => eye.add(R.scale(r)).add(U0.scale(u)).add(L.scale(f));
    const dir = (r, u, f) => R.scale(r).add(U0.scale(u)).add(L.scale(f)).normalize();
    const bob = Math.sin(this.time * 7) * 0.006 * Math.min(1, (c.moveSpeed || 0) / 3);
    const dip = this.drawT > 0 ? this.drawT / 0.3 * 0.25 : 0;
    const rl = this.reloading > 0 && this.spec.reloadTime ? Math.sin(Math.PI * (1 - this.reloading / this.spec.reloadTime)) * 0.22 : 0;
    const anim = this._anim();
    const m = this.fp[this.id];
    let o, F, Uw;
    const kind = WEAPON_KIND[this.id];
    if (kind === "gun") {
      const off = { rifle: [0.19, -0.21, 0.46], scatter: [0.2, -0.23, 0.44], lance: [0.18, -0.21, 0.52] }[this.id];
      const shake = this.id === "lance" && this.charge >= 1 ? 0.002 : 0;
      o = at(off[0] + (Math.random() - 0.5) * shake, off[1] - dip - rl + bob + (Math.random() - 0.5) * shake, off[2] - this.kick * (this.id === "rifle" ? 0.04 : 0.09));
      F = dir(-0.03, 0.02 + this.kick * (this.id === "rifle" ? 0.03 : 0.12) - rl * 0.6, 1);
      Uw = U0;
    } else if (kind === "blade") {
      // Ready: blade up and forward. Swings: from one key pose to the next.
      const ready = { o: [0.3, -0.36, 0.6], d: [-0.3, 0.8, 0.55] };
      const keys = [
        [{ o: [0.5, 0.0, 0.45], d: [0.5, 0.75, -0.3] }, { o: [-0.3, -0.4, 0.65], d: [-0.8, -0.35, 0.6] }],
        [{ o: [-0.35, -0.25, 0.5], d: [-0.9, 0.1, 0.3] }, { o: [0.5, -0.15, 0.65], d: [0.9, 0.2, 0.5] }],
        [{ o: [0.1, 0.15, 0.4], d: [0.0, 0.8, -0.4] }, { o: [0.05, -0.45, 0.7], d: [0.0, -0.55, 0.9] }],
      ];
      let A = ready;
      if (this.swing) {
        const [w, s] = keys[this.swing.type], p = this.swing.p;
        const mix = (a, b, t) => ({ o: a.o.map((v, i) => v + (b.o[i] - v) * t), d: a.d.map((v, i) => v + (b.d[i] - v) * t) });
        const sm = (t) => t * t * (3 - 2 * t);
        A = p < 0.22 ? mix(ready, w, sm(p / 0.22)) : p < 0.5 ? mix(w, s, sm((p - 0.22) / 0.28)) : mix(s, ready, sm((p - 0.5) / 0.5));
      }
      o = at(A.o[0], A.o[1] - dip + bob, A.o[2]);
      F = dir(...A.d);
      Uw = orthogonalize(L, F).cross(F); // flat of the blade faces you
    } else if (kind === "pad") {
      o = at(0.05, -0.3 - dip + bob, 0.45);
      F = dir(0, 0.35, 1);
      Uw = orthogonalize(L.scale(-1).add(U0.scale(1.2)), F);
    } else {
      const p = this.throwP;
      let off = [0.24, -0.26, 0.45];
      if (p >= 0) {
        const sm = (t) => t * t * (3 - 2 * t);
        off = p < 0.4 ? [0.24 + 0.1 * sm(p / 0.4), -0.26 + 0.12 * sm(p / 0.4), 0.45 - 0.25 * sm(p / 0.4)]
          : p < 0.5 ? [0.3, -0.05, 0.7] : [0.24, -0.6 + 0.34 * sm((p - 0.5) / 0.5), 0.45];
      }
      o = at(off[0], off[1] - dip + bob, off[2]);
      F = dir(-0.2, 0.2, 1);
      Uw = U0;
      if (this.ammo.grenade <= 0 && p < 0) anim.hidden = true;
    }
    m.place({ o, F, U: orthogonalize(Uw, F) }, anim);
    // The cord comes up from the generator (below the view) to the weapon's socket.
    if (this.spec.corded) {
      const a = at(0.32, -0.95, -0.15);
      this.fpCord.update(dt, a, m.socket, 1.15, [], { gravity: c.up.scale(-9.8) });
    }
  }

  // ------------------------------------------------------------------ draw
  draw(scene) {
    const fx = this.fx, A = (q) => this._abs(q);
    const line = (a, b) => { scene.moveTo(a.x, a.y, a.z); scene.lineTo(b.x, b.y, b.z); };
    // Tracers.
    for (const color of ["#5fe8ff", "#ffd27a"]) {
      const list = fx.tracers.filter((t) => t.color === color);
      if (!list.length) continue;
      scene.beginPath(); for (const t of list) line(A(t.a), A(t.b));
      scene.stroke({ stroke: color, lineWidth: 2 });
    }
    // Lance beams: wide soft glow + white-hot core, fading.
    for (const b of fx.beams) {
      const k = 1 - b.t / 0.45, a = A(b.a), e = A(b.b);
      scene.beginPath(); line(a, e); scene.stroke({ stroke: `rgba(95,232,255,${(0.25 * k).toFixed(2)})`, lineWidth: 6 + 16 * b.power * k });
      scene.beginPath(); line(a, e); scene.stroke({ stroke: `rgba(95,232,255,${(0.6 * k).toFixed(2)})`, lineWidth: 3 + 5 * b.power * k });
      scene.beginPath(); line(a, e); scene.stroke({ stroke: `rgba(255,255,255,${k.toFixed(2)})`, lineWidth: 1.5 + 2 * k });
      // Spiral around the beam.
      const dir = e.sub(a), len = dir.length(), D = dir.scale(1 / len);
      const P = Math.abs(D.y) < 0.9 ? D.cross(new Point(0, 1, 0)).normalize() : D.cross(new Point(1, 0, 0)).normalize(), Q = D.cross(P);
      scene.beginPath();
      const n = Math.min(160, Math.floor(len * 2));
      for (let i = 0; i <= n; i++) {
        const u = i / n, th = u * len * 3 + b.t * 30, r = 0.12 + b.t * 0.8;
        const p = a.add(D.scale(u * len)).add(P.scale(Math.cos(th) * r)).add(Q.scale(Math.sin(th) * r));
        if (i === 0) scene.moveTo(p.x, p.y, p.z); else scene.lineTo(p.x, p.y, p.z);
      }
      scene.stroke({ stroke: `rgba(180,245,255,${(0.7 * k).toFixed(2)})`, lineWidth: 1.5 });
    }
    // Muzzle flashes: little stars.
    for (const f of fx.flashes) {
      const p = A(f.p), r = f.r * (1 + f.t * 8);
      scene.beginPath();
      for (const d of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.7, 0.7, 0], [0.7, 0, 0.7], [0, 0.7, -0.7]]) {
        scene.moveTo(p.x - d[0] * r, p.y - d[1] * r, p.z - d[2] * r); scene.lineTo(p.x + d[0] * r, p.y + d[1] * r, p.z + d[2] * r);
      }
      scene.stroke({ stroke: f.color, lineWidth: 3 });
    }
    // Blade trail: a fading glowing ribbon.
    if (fx.trail.length > 1) {
      for (let i = 0; i + 1 < fx.trail.length; i++) {
        const s0 = fx.trail[i], s1 = fx.trail[i + 1], k = Math.max(0, 1 - s1.t / 0.16);
        const a0 = A(s0.a), b0 = A(s0.b), a1 = A(s1.a), b1 = A(s1.b);
        scene.beginPath();
        scene.moveTo(a0.x, a0.y, a0.z); scene.lineTo(b0.x, b0.y, b0.z); scene.lineTo(b1.x, b1.y, b1.z); scene.lineTo(a1.x, a1.y, a1.z); scene.closePath();
        scene.fill({ fill: `rgba(95,232,255,${(0.32 * k).toFixed(2)})`, shade: false });
        scene.beginPath(); line(b0, b1); scene.stroke({ stroke: `rgba(230,253,255,${(0.9 * k).toFixed(2)})`, lineWidth: 3 });
      }
    }
    // Shockwave rings.
    for (const r of fx.rings) {
      const p = A(r.p), k = r.t / 0.5, rad = r.r * (0.2 + 0.8 * Math.sqrt(k));
      scene.beginPath();
      for (const [ax, bx] of [[[1, 0, 0], [0, 0, 1]], [[1, 0, 0], [0, 1, 0]], [[0, 1, 0], [0, 0, 1]]]) {
        for (let i = 0; i <= 24; i++) {
          const th = (i / 24) * Math.PI * 2, x = p.x + (ax[0] * Math.cos(th) + bx[0] * Math.sin(th)) * rad,
            y = p.y + (ax[1] * Math.cos(th) + bx[1] * Math.sin(th)) * rad, z = p.z + (ax[2] * Math.cos(th) + bx[2] * Math.sin(th)) * rad;
          if (i === 0) scene.moveTo(x, y, z); else scene.lineTo(x, y, z);
        }
      }
      scene.stroke({ stroke: `rgba(${r.color},${(1 - k).toFixed(2)})`, lineWidth: 3 });
    }
    // Drone bolts.
    if (this.bolts.length) {
      scene.beginPath();
      for (const b of this.bolts) { const tail = b.pos.sub(b.vel.normalize().scale(1.4)); line(b.pos, tail); }
      scene.stroke({ stroke: "#9ff4ff", lineWidth: 3 });
    }
    // Grenades: blinking light (faster as the fuse runs out) + spinning ring.
    for (const g of this.grenades) {
      const left = this.specs.grenade.fuse - g.t, on = Math.sin(g.t * (8 + 40 / Math.max(0.3, left))) > 0;
      const p = g.pos, r = 0.07;
      scene.beginPath();
      for (let i = 0; i <= 8; i++) {
        const th = (i / 8) * Math.PI * 2 + g.spin * DEG;
        const x = p.x + Math.cos(th) * r * 1.3, z = p.z + Math.sin(th) * r * 1.3;
        if (i === 0) scene.moveTo(x, p.y, z); else scene.lineTo(x, p.y, z);
      }
      scene.stroke({ stroke: "#5fe8ff", lineWidth: 3 });
      scene.beginPath();
      for (const d of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) { scene.moveTo(p.x - d[0] * r, p.y - d[1] * r, p.z - d[2] * r); scene.lineTo(p.x + d[0] * r, p.y + d[1] * r, p.z + d[2] * r); }
      scene.stroke({ stroke: on ? "#ff3b30" : "#2a2d31", lineWidth: on ? 7 : 5 });
    }
    // Grenade in hand: show where it will fly (dotted arc).
    const c = this.crew;
    if (this.id === "grenade" && this.combat.crewOnFoot && this.ammo.grenade > 0 && !c.carrying && this.throwP < 0) {
      const m = c.view === "first" ? this.fp.grenade : c.rig.weapon;
      let p = m && m.frame ? m.point([0.06, 0, 0]) : c.eye;
      let v = this._throwVelocity().sub(this._crewVelocity());   // as seen riding along
      scene.beginPath();
      for (let i = 0; i < 40; i++) {
        const q = p.add(v.scale(0.03)); v = v.add(new Point(0, -9.8 * 0.03, 0));
        if (i % 2 === 0) line(p, q);
        p = q;
      }
      scene.stroke({ stroke: "rgba(95,232,255,0.55)", lineWidth: 2 });
    }
    // Power pulses running down the cord (generator → weapon).
    const cord = c.view === "first" ? (this.fpCord.mesh.visible ? this.fpCord : null)
      : (!c.hidden && this.combat.crewOnFoot && this.spec.corded ? c.rig.cord : null);
    if (cord && cord._ready) {
      for (const pu of this.fx.pulses) {
        const u = pu.t / 0.22, k = Math.max(0, 1 - pu.t / 0.5);
        if (u > 1.15) continue;
        scene.beginPath();
        const n = 5;
        for (let i = 0; i <= n; i++) { const q = cord.at(u - 0.16 + (0.16 * i) / n); if (i === 0) scene.moveTo(q.x, q.y, q.z); else scene.lineTo(q.x, q.y, q.z); }
        scene.stroke({ stroke: `rgba(95,232,255,${Math.min(1, 0.4 + 0.6 * pu.s * k).toFixed(2)})`, lineWidth: c.view === "first" ? 7 : 4 });
      }
    }
  }
}
