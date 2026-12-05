// =============================================================================
// suit.js — the crew suit: a jointed, animated character model.
//
// Sleek tactical hex-carbon suit (raiders white, Theocracy black/grey), helmet
// with two round goggles and a respirator (twin gas filters), antenna, ear
// modules and lamp; hydrogen generator on the back with a backpack on top,
// side water canisters, twin jump boosters under the backpack, belt pouches,
// thigh holster, wrist display, magnetic boots with glowing soles, a weapon (weapons.js) on a
// swinging power cord from the generator — and cloth (scarf, half cape or long cloak) that flaps in the wind.
//
// Animated: walk / run cycle, aiming (head and gun follow the look), sword
// swings, grenade throws, jumping, crouching / sneaking, sliding, boost jets, hanging on the grapple line,
// carrying a crate, downed, sitting (mode "sit", for the menu's bench).
//
//   const rig = new SuitRig(SUIT_COLORS.raider, { cloth: "halfcape" });
//   rig.addTo(scene);
//   rig.update(dt, feetPosition, forward, up, { visible, speed, mode, carrying, aim, boost, dead, weapon, crouch, slide });
//   (weapon: { id, swing: { p, type } | null, throwP, anim } — see Arsenal.publish)
//
// Body-local space: +X forward, +Y up, +Z right, feet at y = 0.
// Needs: 3d.js, train.js (CarBuilder, setMeshFrame, rotateAroundAxis), weapons.js.
// =============================================================================

const SUIT_COLORS = {
  raider: {
    suit: "#e9edf1", plate: "#d3d9df", hex: { fill: "#c4ccd3", stroke: "#a9b2ba", lineWidth: 1 },
    joint: "#8e979f", dark: "#3a4047", steel: "#7c848c",
    glow: { fill: "#5fe8ff", shade: false }, goggle: { fill: "#ff3b30", shade: false },
    lamp: { fill: "#fff1c2", shade: false }, cloth: "#3fd4ea",
  },
  theocracy: {
    suit: "#25282c", plate: "#9aa1a8", hex: { fill: "#7f878f", stroke: "#5b6269", lineWidth: 1 },
    joint: "#141618", dark: "#0e0f11", steel: "#4a5057",
    glow: { fill: "#ff3b30", shade: false }, goggle: { fill: "#ff3b30", shade: false },
    lamp: { fill: "#ffd0c8", shade: false }, cloth: "#b3261e",
  },
};
const CLOTH_STYLES = ["scarf", "halfcape", "cloak"];

// ---- building helpers --------------------------------------------------------

/** Tube along Y through rings [y, rx, rz] (rx = front/back, rz = side to side). */
function suitTube(b, rings, s, { cx = 0, cz = 0, sides = 8, caps = true } = {}) {
  const ring = ([y, rx, rz]) => {
    const out = [];
    for (let i = 0; i < sides; i++) {
      const a = ((i + 0.5) / sides) * Math.PI * 2;
      out.push(new Point(cx + Math.cos(a) * rx, y, cz + Math.sin(a) * rz));
    }
    return out;
  };
  const R = rings.map(ring);
  for (let k = 0; k + 1 < R.length; k++) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      b.face([R[k][i], R[k][j], R[k + 1][j], R[k + 1][i]], s);
    }
  }
  if (caps) { b.face(R[0], s); b.face(R[R.length - 1], s); }
}

/** Hexagon carbon plating on a flat rectangle (centre C, in-plane axes U/V, normal N). */
function hexPlate(b, C, U, V, N, w, h, r, s) {
  const dx = 1.5 * r, dy = Math.sqrt(3) * r;
  for (let i = -30; i <= 30; i++) {
    for (let j = -30; j <= 30; j++) {
      const cx = i * dx, cy = j * dy + (i & 1 ? dy / 2 : 0);
      if (Math.abs(cx) > w / 2 + r || Math.abs(cy) > h / 2 + r) continue;
      const pts = [];
      let ok = true;
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3, px = cx + Math.cos(a) * r * 0.84, py = cy + Math.sin(a) * r * 0.84;
        if (Math.abs(px) > w / 2 || Math.abs(py) > h / 2) { ok = false; break; }
        pts.push(C.add(U.scale(px)).add(V.scale(py)).add(N.scale(0.004)));
      }
      if (ok) b.face(pts, s);
    }
  }
}

/** Box with hex plating on the listed faces ("x+", "x-", "z+", "z-", "y+"). */
function platedBox(b, x0, x1, y0, y1, z0, z1, c, faces, r = 0.022) {
  b.box(x0, x1, y0, y1, z0, z1, c.plate);
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, mz = (z0 + z1) / 2, m = 0.012;
  const X = new Point(1, 0, 0), Y = new Point(0, 1, 0), Z = new Point(0, 0, 1);
  for (const f of faces) {
    if (f === "x+") hexPlate(b, new Point(x1, my, mz), Z, Y, X, z1 - z0 - m, y1 - y0 - m, r, c.hex);
    if (f === "x-") hexPlate(b, new Point(x0, my, mz), Z, Y, X.scale(-1), z1 - z0 - m, y1 - y0 - m, r, c.hex);
    if (f === "z+") hexPlate(b, new Point(mx, my, z1), X, Y, Z, x1 - x0 - m, y1 - y0 - m, r, c.hex);
    if (f === "z-") hexPlate(b, new Point(mx, my, z0), X, Y, Z.scale(-1), x1 - x0 - m, y1 - y0 - m, r, c.hex);
    if (f === "y+") hexPlate(b, new Point(mx, y1, mz), X, Z, Y, x1 - x0 - m, z1 - z0 - m, r, c.hex);
  }
}

const lo = (a, b) => Math.min(a, b), hi = (a, b) => Math.max(a, b);

// ---- body parts (each in its own space, origin at its joint) ------------------

/** Hips + belt. Origin: hip joint height (0.93 m), centre. */
function buildSuitPelvis(c) {
  const b = new CarBuilder(c.suit);
  suitTube(b, [[-0.13, 0.1, 0.13], [-0.02, 0.13, 0.17], [0.06, 0.13, 0.17]], c.suit);
  suitTube(b, [[0.0, 0.14, 0.18], [0.08, 0.14, 0.18]], c.dark);                       // belt
  b.box(0.135, 0.16, 0.01, 0.07, -0.035, 0.035, c.steel);                            // buckle
  b.box(0.16, 0.163, 0.03, 0.05, -0.018, 0.018, c.glow);                             // buckle light
  for (const s of [-1, 1]) {
    b.box(0.08, 0.15, -0.04, 0.07, lo(s * 0.06, s * 0.13), hi(s * 0.06, s * 0.13), c.plate); // front pouches
    b.box(0.15, 0.155, 0.0, 0.06, lo(s * 0.07, s * 0.12), hi(s * 0.07, s * 0.12), c.joint);  // pouch flaps
    b.box(-0.07, 0.05, -0.05, 0.07, lo(s * 0.17, s * 0.21), hi(s * 0.17, s * 0.21), c.dark); // side pouches
  }
  b.box(-0.16, -0.1, -0.02, 0.07, -0.08, 0.08, c.plate);                             // back pouch
  return b.mesh.fixOverlaps();
}

/** Chest, back, generator, backpack. Origin: waist (0.98 m). */
function buildSuitTorso(c) {
  const b = new CarBuilder(c.suit);
  // Abdomen: flexible bands that move like chainmail.
  const bands = [[0.0, 0.135, 0.165], [0.05, 0.145, 0.175], [0.1, 0.14, 0.17], [0.15, 0.15, 0.185]];
  for (let k = 0; k + 1 < bands.length; k++) suitTube(b, [bands[k], [bands[k + 1][0] - 0.008, bands[k][1] + 0.006, bands[k][2] + 0.006]], k % 2 ? c.joint : c.suit);
  // Chest (athletic V shape).
  suitTube(b, [[0.15, 0.14, 0.18], [0.3, 0.15, 0.23], [0.42, 0.14, 0.245], [0.5, 0.11, 0.2]], c.suit);
  // Hex carbon plates: chest, abdomen, back.
  platedBox(b, 0.12, 0.17, 0.24, 0.43, -0.15, 0.15, c, ["x+"], 0.024);
  platedBox(b, 0.12, 0.155, 0.04, 0.17, -0.09, 0.09, c, ["x+"], 0.02);
  b.box(-0.155, -0.12, 0.18, 0.44, -0.16, 0.16, c.plate);
  // Chest lights, harness straps.
  b.box(0.17, 0.176, 0.445, 0.46, -0.06, 0.06, c.glow);
  b.boxPair(0.168, 0.174, 0.3, 0.36, 0.115, 0.13, c.glow);
  b.boxPair(0.125, 0.165, 0.43, 0.53, 0.07, 0.105, c.dark);
  b.boxPair(-0.16, 0.0, 0.5, 0.53, 0.07, 0.105, c.dark);
  // Collar.
  suitTube(b, [[0.48, 0.095, 0.125], [0.56, 0.085, 0.105]], c.joint);
  // Generator: hydrogen core with glowing bands, cooling fins, mount.
  b.box(-0.175, -0.15, 0.06, 0.44, -0.12, 0.12, c.dark);
  suitTube(b, [[0.08, 0.085, 0.085], [0.42, 0.085, 0.085]], c.steel, { cx: -0.25 });
  for (const y of [0.15, 0.24, 0.33]) suitTube(b, [[y, 0.092, 0.092], [y + 0.025, 0.092, 0.092]], c.glow, { cx: -0.25 });
  for (const y of [0.12, 0.18, 0.24, 0.3, 0.36]) b.boxPair(-0.31, -0.19, y, y + 0.018, 0.085, 0.135, c.dark);
  b.box(-0.27, -0.23, 0.05, 0.09, 0.07, 0.11, c.glow);                               // power port (cord)
  // Water canisters either side.
  for (const s of [-1, 1]) {
    suitTube(b, [[0.1, 0.038, 0.038], [0.36, 0.038, 0.038]], c.plate, { cx: -0.22, cz: s * 0.19 });
    suitTube(b, [[0.36, 0.025, 0.025], [0.39, 0.025, 0.025]], c.glow, { cx: -0.22, cz: s * 0.19 });
  }
  // Backpack on top of the generator, with flap and buckle.
  b.box(-0.34, -0.14, 0.42, 0.62, -0.16, 0.16, c.plate);
  b.box(-0.35, -0.34, 0.47, 0.62, -0.14, 0.14, c.joint);
  b.box(-0.356, -0.35, 0.5, 0.54, -0.025, 0.025, c.steel);
  b.box(-0.3, -0.18, 0.62, 0.64, -0.12, 0.12, c.dark);                               // rolled mat
  // Jump boosters: two little thruster bells under the backpack's corners (boost jump).
  for (const s of [-1, 1]) {
    b.box(-0.32, -0.28, 0.4, 0.44, lo(s * 0.15, s * 0.2), hi(s * 0.15, s * 0.2), c.steel); // bracket
    suitTube(b, [[0.42, 0.024, 0.024], [0.385, 0.028, 0.028], [0.35, 0.036, 0.036]], c.dark, { cx: -0.3, cz: s * 0.2, caps: false });
    suitTube(b, [[0.43, 0.026, 0.026], [0.42, 0.026, 0.026]], c.joint, { cx: -0.3, cz: s * 0.2 });
    suitTube(b, [[0.362, 0.026, 0.026], [0.356, 0.026, 0.026]], c.glow, { cx: -0.3, cz: s * 0.2 }); // glowing throat
  }
  // Shoulder lights.
  b.boxPair(-0.04, 0.04, 0.5, 0.515, 0.2, 0.235, c.glow);
  return b.mesh.fixOverlaps();
}

/** Helmet, goggles, respirator. Origin: base of the neck. */
function buildSuitHead(c) {
  const b = new CarBuilder(c.suit);
  suitTube(b, [[0.0, 0.06, 0.06], [0.09, 0.065, 0.065]], c.joint);                  // neck
  const cy = 0.2, sec = (h, w) => {
    const out = [];
    for (let i = 0; i < 8; i++) { const a = ((i + 0.5) / 8) * Math.PI * 2; out.push([cy + Math.sin(a) * h, Math.cos(a) * w]); }
    return out;
  };
  const S = [[-0.13, sec(0.09, 0.085)], [-0.08, sec(0.14, 0.128)], [0.03, sec(0.15, 0.135)], [0.1, sec(0.13, 0.12)], [0.135, sec(0.085, 0.09)]];
  for (let k = 0; k + 1 < S.length; k++) b.loft(S[k][1], S[k][0], S[k + 1][1], S[k + 1][0], c.suit, { capA: k === 0, capB: k === S.length - 2 });
  // Visor band, goggles (two round glowing lenses with rims).
  b.box(0.095, 0.128, 0.18, 0.26, -0.11, 0.11, c.dark);
  for (const z of [-0.047, 0.047]) {
    b.cylX(0.11, 0.142, 0.222, z, 0.04, 10, c.dark);
    b.cylX(0.14, 0.15, 0.222, z, 0.031, 10, c.goggle);
  }
  // Respirator mask + twin gas filters.
  b.box(0.1, 0.16, 0.07, 0.16, -0.06, 0.06, c.joint);
  b.box(0.16, 0.165, 0.09, 0.14, -0.035, 0.035, c.dark);
  for (const z of [-0.075, 0.075]) {
    b.cylX(0.11, 0.19, 0.1, z, 0.032, 8, c.plate);
    b.cylX(0.19, 0.2, 0.1, z, 0.024, 8, c.dark);
  }
  // Crest, ear modules, lamp (right), antenna (left).
  b.box(-0.11, 0.08, 0.345, 0.37, -0.016, 0.016, c.plate);
  for (const s of [-1, 1]) {
    b.box(-0.05, 0.04, 0.15, 0.25, lo(s * 0.125, s * 0.16), hi(s * 0.125, s * 0.16), c.dark);
    b.box(-0.015, 0.015, 0.185, 0.215, lo(s * 0.16, s * 0.165), hi(s * 0.16, s * 0.165), c.glow);
  }
  b.box(0.0, 0.1, 0.26, 0.305, 0.125, 0.16, c.dark);
  b.box(0.1, 0.105, 0.267, 0.298, 0.13, 0.155, c.lamp);
  b.box(-0.085, -0.068, 0.24, 0.52, -0.148, -0.131, c.dark);
  b.box(-0.09, -0.063, 0.52, 0.545, -0.153, -0.126, c.goggle);
  return b.mesh.fixOverlaps();
}

/** Upper arm with shoulder pauldron. Origin: shoulder joint, arm hangs along -Y. s = +1 right, -1 left. */
function buildSuitUpperArm(c, s) {
  const b = new CarBuilder(c.suit);
  suitTube(b, [[0.03, 0.062, 0.062], [-0.14, 0.058, 0.058], [-0.29, 0.05, 0.05]], c.suit);
  // Slim shoulder plate: angled cap with hex plating, dark rim, accent light.
  const z0 = -s * 0.02, z1 = s * 0.085;
  b.loft([[-0.03, lo(z0, z1)], [-0.03, hi(z0, z1)], [0.05, hi(z0, z1) - (s > 0 ? 0.025 : 0)], [0.05, lo(z0, z1) + (s < 0 ? 0.025 : 0)]], -0.08,
         [[-0.03, lo(z0, z1)], [-0.03, hi(z0, z1)], [0.05, hi(z0, z1) - (s > 0 ? 0.025 : 0)], [0.05, lo(z0, z1) + (s < 0 ? 0.025 : 0)]], 0.08, c.plate);
  hexPlate(b, new Point(0, 0.05, (z0 + z1) / 2 - s * 0.0125), new Point(1, 0, 0), new Point(0, 0, 1), new Point(0, 1, 0), 0.15, 0.07, 0.018, c.hex);
  b.box(-0.082, 0.082, -0.04, -0.028, lo(z0, z1), hi(z0, z1), c.dark);
  b.box(-0.03, 0.03, -0.02, 0.02, lo(s * 0.085, s * 0.09), hi(s * 0.085, s * 0.09), c.glow);
  b.box(-0.03, 0.03, -0.21, -0.1, lo(s * 0.045, s * 0.062), hi(s * 0.045, s * 0.062), c.plate);    // bicep plate
  return b.mesh.fixOverlaps();
}

/** Forearm, gauntlet, wrist display, glove. Origin: elbow. */
function buildSuitForearm(c) {
  const b = new CarBuilder(c.suit);
  suitTube(b, [[0.02, 0.05, 0.05], [-0.26, 0.044, 0.044]], c.suit);
  b.box(-0.075, -0.03, -0.035, 0.04, -0.045, 0.045, c.plate);                       // elbow pad
  platedBox(b, -0.056, 0.056, -0.24, -0.08, -0.056, 0.056, c, ["z+", "z-"], 0.018);  // gauntlet
  b.box(0.056, 0.064, -0.2, -0.12, -0.03, 0.03, c.glow);                             // wrist display
  b.box(-0.04, 0.045, -0.35, -0.255, -0.04, 0.04, c.dark);                           // glove
  b.box(0.0, 0.04, -0.4, -0.35, -0.035, 0.035, c.dark);                              // fingers
  b.box(0.02, 0.06, -0.33, -0.29, -0.05, -0.03, c.dark);                             // thumb
  return b.mesh.fixOverlaps();
}

/** Thigh. Origin: hip joint. s = +1 right (holster), -1 left. */
function buildSuitThigh(c, s) {
  const b = new CarBuilder(c.suit);
  suitTube(b, [[0.02, 0.088, 0.088], [-0.2, 0.08, 0.08], [-0.42, 0.064, 0.064]], c.suit);
  platedBox(b, 0.055, 0.095, -0.33, -0.06, -0.058, 0.058, c, ["x+"], 0.02);
  if (s > 0) {
    b.box(-0.06, 0.07, -0.29, -0.11, 0.075, 0.12, c.dark);                         // holster
    b.box(-0.05, 0.06, -0.15, -0.135, 0.07, 0.125, c.steel);                        // strap
    b.box(0.0, 0.05, -0.12, -0.05, 0.085, 0.11, c.joint);                           // grip
  } else {
    b.box(-0.05, 0.06, -0.26, -0.13, -0.115, -0.07, c.plate);                       // leg pouch
    b.box(0.06, 0.064, -0.21, -0.17, -0.105, -0.08, c.glow);
  }
  return b.mesh.fixOverlaps();
}

/** Shin + knee pad. Origin: knee. */
function buildSuitShin(c) {
  const b = new CarBuilder(c.suit);
  suitTube(b, [[0.03, 0.066, 0.066], [-0.2, 0.06, 0.058], [-0.4, 0.05, 0.05]], c.suit);
  platedBox(b, 0.04, 0.1, -0.05, 0.065, -0.058, 0.058, c, ["x+"], 0.019);             // knee pad
  platedBox(b, 0.04, 0.075, -0.34, -0.08, -0.046, 0.046, c, ["x+"], 0.018);           // shin guard
  return b.mesh.fixOverlaps();
}

/** Magnetic boot. Origin: ankle; sole at y = -0.12. */
function buildSuitBoot(c) {
  const b = new CarBuilder(c.joint);
  suitTube(b, [[-0.02, 0.07, 0.07], [0.09, 0.064, 0.064]], c.plate);                 // ankle cuff
  b.box(-0.09, 0.11, -0.1, 0.02, -0.066, 0.066, c.joint);
  b.loft([[-0.1, -0.062], [-0.1, 0.062], [-0.02, 0.062], [-0.02, -0.062]], 0.11,
         [[-0.1, -0.055], [-0.1, 0.055], [-0.065, 0.055], [-0.065, -0.055]], 0.195, c.joint); // toe cap
  b.box(-0.105, 0.2, -0.12, -0.1, -0.072, 0.072, c.dark);                            // magnet sole
  b.boxPair(-0.085, 0.18, -0.113, -0.104, 0.072, 0.077, c.glow);                     // sole glow
  b.box(-0.13, -0.09, -0.08, -0.03, -0.03, 0.03, c.dark);                            // heel thruster
  b.box(-0.134, -0.13, -0.07, -0.04, -0.02, 0.02, c.glow);
  return b.mesh.fixOverlaps();
}

/** A ski, clipped under a boot. Origin: ankle (same as the boot). */
function buildSuitSki(c) {
  const b = new CarBuilder(c.dark);
  const y0 = -0.145, y1 = -0.12;
  b.box(-0.8, 1.05, y0, y1, -0.055, 0.055, c.dark);                                 // ski (long: you see the tips in first person)
  b.loft([[y0, -0.055], [y0, 0.055], [y1, 0.055], [y1, -0.055]], 1.05,             // upturned tip
         [[y0 + 0.09, -0.04], [y0 + 0.09, 0.04], [y1 + 0.09, 0.04], [y1 + 0.09, -0.04]], 1.25, c.dark);
  b.box(-0.65, 0.95, y1, y1 + 0.004, -0.014, 0.014, c.glow);                        // glow stripe
  b.box(-0.13, 0.22, y1, y1 + 0.03, -0.06, 0.06, c.steel);                          // binding
  return b.mesh.fixOverlaps();
}

/** Boost jet under a boot (scaled along -Y by strength). */
function buildSuitFlame(c) {
  const b = new CarBuilder(c.glow.fill);
  const col = c.glow.fill === "#5fe8ff" ? "rgba(95,232,255,0.75)" : "rgba(255,90,60,0.75)";
  suitTube(b, [[0, 0.04, 0.04], [-0.1, 0.034, 0.034], [-0.32, 0.004, 0.004]], { fill: col, shade: false });
  return b.mesh;
}

/** Scarf wrap around the neck (the tails are cloth). Origin: waist (torso space). */
function buildScarfWrap(c) {
  const b = new CarBuilder(c.cloth);
  suitTube(b, [[0.47, 0.13, 0.15], [0.52, 0.125, 0.14], [0.57, 0.1, 0.115]], c.cloth);
  return b.mesh;
}

// ---- cloth ----------------------------------------------------------------------
// Strips of cloth hanging from anchor points on the torso, simulated with
// verlet points: gravity, air drag (so it streams behind you on a moving
// train), flutter, and a capsule around the body so it doesn't pass through.

const CLOTH_LAYOUTS = {
  scarf: [
    { anchors: [[-0.13, 0.52, 0.0], [-0.13, 0.52, 0.065]], rows: 7, len: 0.62, widen: 0.1 },
    { anchors: [[-0.12, 0.5, -0.02], [-0.12, 0.5, -0.08]], rows: 6, len: 0.48, widen: 0.1 },
  ],
  halfcape: [
    { anchors: [[0.04, 0.5, -0.25], [-0.07, 0.53, -0.2], [-0.14, 0.52, -0.09], [-0.15, 0.49, 0.03]], rows: 6, len: 0.62, widen: 0.25 },
  ],
  cloak: [
    { anchors: [[0.02, 0.5, -0.25], [-0.1, 0.53, -0.17], [-0.15, 0.53, 0.0], [-0.1, 0.53, 0.17], [0.02, 0.5, 0.25]], rows: 9, len: 1.0, widen: 0.35 },
  ],
};

class SuitCloth {
  constructor(color) {
    this.mesh = new Mesh([], normalizeStyle({ fill: color }));
    this.color = color;
    this.setStyle("halfcape");
    this.time = Math.random() * 10;
  }

  setStyle(style) {
    this.style = style;
    this.strips = (CLOTH_LAYOUTS[style] || []).map((L) => ({ ...L, p: null, prev: null }));
    this.mesh.faces = [];
    this.mesh.changed();
    this._ready = false;
  }

  _build() {
    const faces = [];
    for (const st of this.strips) {
      for (let r = 0; r + 1 < st.rows; r++) {
        for (let j = 0; j + 1 < st.anchors.length; j++) {
          faces.push({ points: [st.p[r][j], st.p[r][j + 1], st.p[r + 1][j + 1], st.p[r + 1][j]] });
        }
      }
    }
    this.mesh.faces = faces;
  }

  /** torso: frame {o, F, U, S}; body: { o, U } (feet + up, for the leg capsule). */
  update(dt, torso, body) {
    if (!this.strips.length) return;
    const at = (a) => torso.o.add(torso.F.scale(a[0])).add(torso.U.scale(a[1])).add(torso.S.scale(a[2]));
    const anchorsNow = this.strips.map((st) => st.anchors.map(at));

    // First time, or teleported: hang straight down behind the back.
    const jumped = this._ready && anchorsNow[0][0].sub(this.strips[0].p[0][0]).length() > 1.5;
    if (!this._ready || jumped) {
      this.strips.forEach((st, si) => {
        const seg = st.len / (st.rows - 1);
        st.p = []; st.prev = [];
        for (let r = 0; r < st.rows; r++) {
          st.p.push(anchorsNow[si].map((a) => a.sub(torso.U.scale(r * seg)).sub(torso.F.scale(r * 0.02))));
          st.prev.push(st.p[r].map((q) => new Point(q.x, q.y, q.z)));
        }
      });
      this._build();
      this._ready = true;
      this._lastAnchors = anchorsNow;
    }
    if (dt <= 0) { this.mesh.changed(); return; }

    this.time += dt;
    const steps = Math.min(4, Math.max(1, Math.ceil(dt / (1 / 90)))), h = dt / steps;
    const drag = 6, g = -9.8;
    const neck = at([0, 0.5, 0]), waist = torso.o, knee = body.o.add(body.U.scale(0.35));
    const capsule = (q, a, b, r) => {
      const ab = b.sub(a), t = Math.max(0, Math.min(1, q.sub(a).dot(ab) / ab.dot(ab)));
      const c = a.add(ab.scale(t)), d = q.sub(c), len = d.length();
      if (len < r && len > 1e-6) { const p = c.add(d.scale(r / len)); q.set(p.x, p.y, p.z); }
    };
    for (let k = 1; k <= steps; k++) {
      const f = k / steps;
      this.strips.forEach((st, si) => {
        const seg = st.len / (st.rows - 1);
        // Anchors follow the body (eased between last frame and now).
        st.anchors.forEach((_, j) => {
          const a = this._lastAnchors[si][j].lerp(anchorsNow[si][j], f);
          st.p[0][j].set(a.x, a.y, a.z); st.prev[0][j].set(a.x, a.y, a.z);
        });
        // Free points: verlet + gravity + air drag + flutter.
        for (let r = 1; r < st.rows; r++) {
          for (let j = 0; j < st.p[r].length; j++) {
            const p = st.p[r][j], q = st.prev[r][j];
            const vx = (p.x - q.x) / h, vy = (p.y - q.y) / h, vz = (p.z - q.z) / h;
            const speed = Math.hypot(vx, vy, vz);
            const fl = Math.min(30, speed * 1.1) * (r / st.rows);
            const ph = this.time * 14 + r * 0.9 + j * 1.7;
            const ax = -drag * vx + torso.S.x * Math.sin(ph) * fl + torso.U.x * Math.cos(ph * 1.3) * fl * 0.6;
            const ay = g - drag * vy + torso.S.y * Math.sin(ph) * fl + torso.U.y * Math.cos(ph * 1.3) * fl * 0.6;
            const az = -drag * vz + torso.S.z * Math.sin(ph) * fl + torso.U.z * Math.cos(ph * 1.3) * fl * 0.6;
            const nx = p.x + (p.x - q.x) * 0.995 + ax * h * h;
            const ny = p.y + (p.y - q.y) * 0.995 + ay * h * h;
            const nz = p.z + (p.z - q.z) * 0.995 + az * h * h;
            q.set(p.x, p.y, p.z); p.set(nx, ny, nz);
          }
        }
        // Keep the cloth together (lengths) and off the body.
        for (let it = 0; it < 5; it++) {
          for (let r = 1; r < st.rows; r++) {
            const wide = 1 + st.widen * (r / (st.rows - 1));
            for (let j = 0; j < st.p[r].length; j++) {
              this._link(st.p[r - 1][j], st.p[r][j], seg, r - 1 === 0);
              if (j > 0) this._link(st.p[r][j - 1], st.p[r][j], this._rest(st, j) * wide, false);
            }
          }
          for (let r = 1; r < st.rows; r++) {
            for (const p of st.p[r]) { capsule(p, waist, neck, 0.2); capsule(p, knee, waist, 0.15); }
          }
        }
      });
    }
    this._lastAnchors = anchorsNow;
    this.mesh.changed();
  }

  _rest(st, j) {
    if (!st._d) st._d = st.anchors.map((a, i) => (i ? Math.hypot(a[0] - st.anchors[i - 1][0], a[1] - st.anchors[i - 1][1], a[2] - st.anchors[i - 1][2]) : 0));
    return st._d[j];
  }

  _link(a, b, rest, aFixed) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, d = Math.hypot(dx, dy, dz) || 1e-6;
    const diff = (d - rest) / d;
    if (aFixed) { b.set(b.x - dx * diff, b.y - dy * diff, b.z - dz * diff); return; }
    const h = diff * 0.5;
    a.set(a.x + dx * h, a.y + dy * h, a.z + dz * h);
    b.set(b.x - dx * h, b.y - dy * h, b.z - dz * h);
  }
}

// ---- the rig --------------------------------------------------------------------

const _frameAt = (fr, x, y, z) => fr.o.add(fr.F.scale(x)).add(fr.U.scale(y)).add(fr.S.scale(z));
/** Child frame: offset (in parent space), then roll about F, then pitch about S (+ = swing forward / look up). */
function _child(fr, x, y, z, pitch = 0, roll = 0) {
  let F = fr.F, U = fr.U, S = fr.S;
  if (roll) { U = rotateAroundAxis(U, F, roll); S = rotateAroundAxis(S, F, roll); }
  if (pitch) { F = rotateAroundAxis(F, S, pitch); U = rotateAroundAxis(U, S, pitch); }
  return { o: _frameAt(fr, x, y, z), F, U, S };
}
const _place = (mesh, fr) => setMeshFrame(mesh, fr.o, fr.F, fr.U);

class SuitRig {
  constructor(colors = SUIT_COLORS.raider, { cloth = "halfcape" } = {}) {
    const c = (this.colors = colors);
    this.pelvis = buildSuitPelvis(c);
    this.torso = buildSuitTorso(c);
    this.head = buildSuitHead(c);
    this.upperArm = [buildSuitUpperArm(c, -1), buildSuitUpperArm(c, 1)]; // [left, right]
    this.forearm = [buildSuitForearm(c), buildSuitForearm(c)];
    this.thigh = [buildSuitThigh(c, -1), buildSuitThigh(c, 1)];
    this.shin = [buildSuitShin(c), buildSuitShin(c)];
    this.boot = [buildSuitBoot(c), buildSuitBoot(c)];
    this.ski = [buildSuitSki(c), buildSuitSki(c)];
    this.weaponId = "rifle";
    this.weapon = new WeaponModel("rifle", c);
    this.flame = [buildSuitFlame(c), buildSuitFlame(c)];
    this.scarfWrap = buildScarfWrap(c);
    this.cloth = new SuitCloth(c.cloth);
    this.cloth.setStyle(cloth);
    // Heat vision: people are hot, the generator's glow hottest; cloth and rifle cooler.
    for (const m of [this.pelvis, this.torso, this.head, ...this.upperArm, ...this.forearm, ...this.thigh, ...this.shin, ...this.boot]) m.heat = 0.78;
    this.cloth.mesh.heat = 0.5; this.scarfWrap.heat = 0.55;
    for (const f of this.flame) f.heat = 1;
    // Power cord from the generator to the weapon: swings, sags, stays off the body.
    this.cord = new PowerCord({ points: 14, width: 3 });
    this.phase = 0;
    this.ang = null;
    this.time = Math.random() * 10;
  }

  get clothStyle() { return this.cloth.style; }
  setCloth(style) { this.cloth.setStyle(style); }

  get meshes() {
    return [this.pelvis, this.torso, this.head, ...this.upperArm, ...this.forearm, ...this.thigh, ...this.shin,
      ...this.boot, ...this.ski, ...this.weapon.meshes, ...this.flame, this.scarfWrap, this.cloth.mesh, this.cord.mesh];
  }
  addTo(scene) { this._scene = scene; for (const m of this.meshes) scene.add(m); }
  removeFrom(scene) { this._scene = null; for (const m of this.meshes) scene.remove(m); }

  /** Swap the weapon in the hands (rifle, scatter, lance, blade, drone, grenade). */
  setWeapon(id) {
    if (id === this.weaponId || !WEAPON_BUILDERS[id]) return;
    if (this._scene) this.weapon.removeFrom(this._scene);
    this.weaponId = id;
    this.weapon = new WeaponModel(id, this.colors);
    if (this._scene) this.weapon.addTo(this._scene);
  }

  /** Joint angles (degrees) for the current state. */
  _targets(dt, st) {
    const T = { bob: 0, lean: 0, twist: 0, head: 0, th: [0, 0], sh: [-5, -5], bt: [0, 0], ua: [0, 0], out: [6, 6], fa: [10, 10], rifle: "hold" };
    const w = st.weapon || {}, kind = WEAPON_KIND[w.id || this.weaponId] || "gun";
    const aim = Math.max(-70, Math.min(70, st.aim || 0));
    const speed = st.speed || 0;
    this.time += dt;

    if (st.dead) {
      T.ua = [15, 30]; T.out = [45, 30]; T.fa = [15, 25]; T.th = [6, -4]; T.sh = [-12, -6]; T.head = -15; T.rifle = "back";
      return T;
    }

    // Arms: hold the rifle at the ready (aim follows the look).
    const holdArms = (lean) => {
      const rel = aim - lean * 0.0;
      T.ua = [48 + rel * 0.75, 22 + rel * 0.75]; T.out = [-20, 12]; T.fa = [58, 82];
    };

    if (st.mode === "sit") {
      // Sitting on a bench: thighs level, shins straight down, hands resting on the knees,
      // weapon slung. st.sitHeight = how high the seat is above the feet (m).
      const breathe = Math.sin(this.time * 1.6) * 0.008;
      T.th = [86, 90]; T.sh = [-84, -92]; T.bt = [-2, 2];
      T.bob = (st.sitHeight ?? 0.45) + 0.08 - 0.93 + breathe; T.lean = -6;
      T.ua = [24, 20]; T.out = [14, 14]; T.fa = [62, 66]; T.rifle = "back";
      T.head = aim;
      return T;
    }
    if (st.mode === "zip") {
      const sway = Math.sin(this.time * 3) * 8;
      T.ua = [150, 168]; T.out = [10, -4]; T.fa = [20, 8];
      T.th = [12 + sway, -6 - sway]; T.sh = [-25, -15]; T.bt = [10, 5]; T.rifle = "back";
      T.head = 25;
      return T;
    }
    if (st.mode === "air") {
      if (st.boost > 0.05) { T.th = [8, -6]; T.sh = [-12, -8]; T.bt = [-10, -10]; }
      else { T.th = [38, 12]; T.sh = [-65, -35]; T.bt = [15, 10]; }
      T.lean = -5;
    } else if (st.skiing) {
      // Skiing: knees bent, skis parallel and flat; a deep tuck when crouched.
      const cr = st.crouch || 0, th = 28 + 34 * cr, sh = -52 - 60 * cr;
      T.th = [th, th]; T.sh = [sh, sh]; T.bt = [-(th + sh), -(th + sh)];
      T.bob = -0.05 - 0.28 * cr; T.lean = 12 + 22 * cr;
    } else if (st.slide) {
      // Slide: low, leaning back, left leg out in front, right leg folded under.
      T.th = [72, 28]; T.sh = [-8, -128]; T.bt = [-30, 10];
      T.bob = -0.55; T.lean = -22;
    } else {
      // Walk / run cycle (crouched: knees bent, short sneaking steps).
      const cr = st.crouch || 0;
      const a = Math.min(1, speed / (cr ? 2.0 : 4.2)), run = cr ? 0 : Math.max(0, Math.min(1, (speed - 4.4) / 3));
      this.phase += (2 * Math.PI * speed * dt) / (1.35 + 0.22 * speed - 0.5 * cr);
      const s = Math.sin(this.phase), co = Math.cos(this.phase);
      const sw = (26 + 16 * run) * (1 - 0.45 * cr), k = (42 + 38 * run) * (1 - 0.6 * cr);
      T.th = [60 * cr + s * sw * a, 60 * cr - s * sw * a];
      T.sh = [-110 * cr - (6 + Math.max(0, co) * k * a), -110 * cr - (6 + Math.max(0, -co) * k * a)];
      T.bt = [-(T.th[0] + T.sh[0]) * (0.85 + 0.15 * cr), -(T.th[1] + T.sh[1]) * (0.85 + 0.15 * cr)];
      T.bob = -0.35 * cr - 0.035 * a * Math.abs(s) - 0.05 * run + Math.sin(this.time * 1.9) * 0.004;
      T.lean = 3 * a + 10 * run + 16 * cr;
    }
    T.head = aim;
    if (st.carrying) {
      T.ua = [42, 42]; T.out = [8, 8]; T.fa = [52, 52]; T.rifle = "back";
    } else if (kind === "gun") {
      holdArms(T.lean);
    } else if (kind === "blade") {
      // Right hand: the sword (ready, or a swing: wind up → strike → back). Left: guard.
      // [upper arm, out, forearm, torso twist]
      const ready = [25 + aim * 0.5, 18, 75, 0];
      const keys = [[[160, 50, 25, -25], [25, -30, 30, 30]], [[75, -45, 70, 35], [85, 70, 15, -35]], [[175, 10, 45, 0], [45, 5, 10, 0]]];
      let k = ready;
      if (w.swing) {
        const [wu, sk] = keys[w.swing.type], p = w.swing.p, sm = (t) => t * t * (3 - 2 * t);
        const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
        k = p < 0.22 ? mix(ready, wu, sm(p / 0.22)) : p < 0.5 ? mix(wu, sk, sm((p - 0.22) / 0.28)) : mix(sk, ready, sm((p - 0.5) / 0.5));
        if (w.swing.type === 2) T.lean += 15 * Math.sin(Math.PI * Math.min(1, p / 0.6));
      }
      T.ua = [30, k[0]]; T.out = [15, k[1]]; T.fa = [50, k[2]]; T.twist = k[3];
    } else if (kind === "pad") {
      T.ua = [38, 38]; T.out = [-14, -10]; T.fa = [84, 84];
    } else { // grenade: held at the chest; throw = arm back, then over the top
      const idle = [30, 15, 85, 25, 40], back = [-45, 25, 100, 80, 10], release = [150, 10, 10, 30, 30];
      let k = idle;
      const p = w.throwP;
      if (p >= 0) {
        const sm = (t) => t * t * (3 - 2 * t), mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
        k = p < 0.4 ? mix(idle, back, sm(p / 0.4)) : p < 0.55 ? mix(back, release, sm((p - 0.4) / 0.15)) : mix(release, idle, sm((p - 0.55) / 0.45));
        T.twist = p < 0.4 ? -25 * sm(p / 0.4) : p < 0.55 ? 20 : 20 * (1 - sm((p - 0.55) / 0.45));
      }
      T.ua = [k[3], k[0]]; T.out = [10, k[1]]; T.fa = [k[4], k[2]];
    }
    return T;
  }

  update(dt, pos, F, U, st) {
    if (st.weapon && st.weapon.id !== this.weaponId) this.setWeapon(st.weapon.id);
    const vis = !!st.visible;
    for (const m of this.meshes) m.visible = vis;
    const c = this.colors;
    this.scarfWrap.visible = vis && this.cloth.style === "scarf";
    const boost = Math.max(0, Math.min(1, st.boost || 0));
    for (const fl of this.flame) fl.visible = vis && boost > 0.02;
    const skisOnly = !vis && !!st.fpSkis; // first person: you can look down at your skis
    for (const sk of this.ski) sk.visible = (vis || skisOnly) && !!st.skis;
    if (!vis && !skisOnly && this.ang) { this._lastPos = pos; return; } // hidden: skip the work

    // Ease joints toward the pose.
    const T = this._targets(dt, st);
    if (!this.ang) this.ang = JSON.parse(JSON.stringify(T));
    const fast = st.weapon && (st.weapon.swing || st.weapon.throwP >= 0);
    const e = dt > 0 ? 1 - Math.exp(-(fast ? 40 : 14) * dt) : 1;
    const ease = (cur, tgt) => (Array.isArray(tgt) ? tgt.map((t, i) => cur[i] + (t - cur[i]) * e) : typeof tgt === "number" ? cur + (tgt - cur) * e : tgt);
    for (const key of Object.keys(T)) this.ang[key] = ease(this.ang[key], T[key]);
    const A = this.ang;

    // Frames, from the feet up.
    const body = { o: st.dead ? pos.add(F.scale(0.0)).add(U.scale(0)) : pos, F, U, S: F.cross(U) };
    const pelvis = _child(body, 0, 0.93 + A.bob, 0);
    const torsoPitch = -A.lean + (st.dead ? 0 : (A.head || 0) * 0.2);
    const torso = _child(pelvis, 0, 0.05, 0, torsoPitch);
    if (A.twist) { torso.F = rotateAroundAxis(torso.F, torso.U, A.twist); torso.S = rotateAroundAxis(torso.S, torso.U, A.twist); }
    this.torsoFrame = torso;
    const head = _child(torso, 0, 0.55, 0, Math.max(-55, Math.min(55, A.head - torsoPitch)));
    _place(this.pelvis, pelvis);
    _place(this.torso, torso);
    _place(this.head, head);
    _place(this.scarfWrap, torso);

    let rightFore = null;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1;
      const ua = _child(torso, 0, 0.46, s * 0.235, A.ua[i] - torsoPitch * 0.0, -s * A.out[i]);
      const fa = _child(ua, 0, -0.29, 0, A.fa[i]);
      if (i) rightFore = fa;
      _place(this.upperArm[i], ua);
      _place(this.forearm[i], fa);
      const th = _child(pelvis, 0, 0, s * 0.1, A.th[i], -s * 2);
      const sh = _child(th, 0, -0.42, 0, A.sh[i]);
      const bt = _child(sh, 0, -0.4, 0, A.bt[i]);
      _place(this.thigh[i], th);
      _place(this.shin[i], sh);
      _place(this.boot[i], bt);
      _place(this.ski[i], bt);
      // Boost jet out of the backpack booster on this side, angled down and back.
      _place(this.flame[i], _child(torso, -0.3, 0.35, s * 0.2, -18));
      this.flame[i].scale.set(1, 0.3 + 2.2 * boost, 1);
    }

    // Weapon: in the hands, or slung on the back.
    const w = st.weapon || {}, kind = WEAPON_KIND[this.weaponId] || "gun";
    const anim = w.anim ? { ...w.anim } : { time: this.time, spin: this.time * 150 };
    let rf;
    if (A.rifle === "hold" && kind === "gun") {
      const aimRel = (st.aim || 0) - torsoPitch;
      rf = _child(_child(torso, 0, 0.33, 0.11, aimRel), 0.34 - 0.06 * (anim.kick || 0), -0.08, 0);
    } else if (A.rifle === "hold" && kind === "blade") {
      const fa = rightFore; // fist grip: the blade leans a little past the knuckles
      rf = { o: _frameAt(fa, 0.0, -0.31, 0), F: rotateAroundAxis(fa.F, fa.S, -20), U: rotateAroundAxis(fa.U, fa.S, -20) };
    } else if (A.rifle === "hold" && kind === "grenade") {
      const fa = rightFore;
      rf = { o: _frameAt(fa, 0.0, -0.3, 0), F: fa.U.scale(-1), U: fa.F };
    } else if (A.rifle === "hold" && kind === "pad") {
      rf = _child(torso, 0.4, 0.36, 0, 40);
    } else {
      const F2 = rotateAroundAxis(torso.U, torso.F, 35);
      rf = { o: _frameAt(torso, -0.37, 0.27, 0), F: F2, U: torso.F.scale(-1) };
      if (kind === "blade") anim.extend = 0;
      if (kind === "grenade" || kind === "pad") anim.hidden = true;
    }
    if (!vis) anim.hidden = true;
    this.weapon.place(rf, anim);
    this.rifleFrame = rf;

    // Power cord: generator port → the weapon's socket (or clipped to the belt), swinging.
    const spec = WEAPON_SPECS[this.weaponId];
    const port = _frameAt(torso, -0.25, 0.07, 0.11);
    const corded = spec.corded && !anim.hidden;
    const end = corded ? this.weapon.socket : _frameAt(pelvis, -0.06, 0.0, 0.2);
    const neck = _frameAt(torso, 0, 0.5, 0), knee = body.o.add(body.U.scale(0.35));
    this.cord.update(dt, port, end, corded ? spec.cord : 0.55, [[pelvis.o, neck, 0.19], [knee, pelvis.o, 0.13]]);

    // Cloth.
    this.cloth.update(dt, torso, body);
  }
}
