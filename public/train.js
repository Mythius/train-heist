// =============================================================================
// train.js — the magnetic monorail, its rail, and the armoured Theocracy train.
// Needs 3d.js loaded first (uses Point, Mesh, normalizeStyle, DEG).
//
//   const track = new Track(points, { loop: true });
//   scene.add(buildRailMesh(track));
//   scene.add(buildSupportsMesh(track));   // struts on track.cliffSide
//   const train = new Train(track, { cars: ["engine", "gun", "cargo", "tanker"] });
//   train.addTo(scene);
//   // every frame:
//   train.update(dt);
//
// Units are metres. Y is up.
//
// ---- THE TRACK FORMAT (shared with the world / map code) ---------------------
// A track is a list of points the rail passes through, in driving order:
//
//   { x, y, z, roll }      roll is optional, in degrees:
//                            0   = train sits ON TOP of the rail (normal)
//                            180 = train is flipped and HANGS UNDER the rail
//                                  (use under cliff overhangs)
//                          Ramp roll over a few points (0 → 180) so the
//                          train turns over smoothly instead of snapping.
//
// RULE: only use roll 180 where the ONLY place the rail can be mounted is a
// ceiling (an overhang). Anywhere a cliff wall is beside the rail, mount it on
// the wall and keep roll 0.
//
// AUTOMATIC (recommended): skip roll entirely and give the Track a `probe`
// (meshProbe / heightfieldProbe below). It feels the rock every few metres and
// picks wall bracket / ceiling hanger (upside down) / ground pillar by itself.
//
// RULE: the train always rolls over AWAY from the cliff (the side its support
// struts are on), so it never swings through them. Which side the cliff is on
// comes from the Track option cliffSide ("left"/"right", seen facing the driving
// direction); for a loop it defaults to the inside of the loop. Roll values are
// always written as positive numbers — the direction is picked automatically.
//
// The 45° lean in turns is added automatically from how sharp the curve is,
// so map makers never set it by hand. Points about 20–60 m apart work best.
// =============================================================================

// -----------------------------------------------------------------------------
// Small vector helpers (Point methods return new Points).
// -----------------------------------------------------------------------------
/** Rotates vector v around unit vector axis by deg degrees (Rodrigues). */
function rotateAroundAxis(v, axis, deg) {
  const a = deg * DEG, c = Math.cos(a), s = Math.sin(a);
  return v.scale(c).add(axis.cross(v).scale(s)).add(axis.scale(axis.dot(v) * (1 - c)));
}

/** Makes `up` perpendicular to unit vector `forward` and unit length. */
function orthogonalize(up, forward) {
  return up.sub(forward.scale(up.dot(forward))).normalize();
}

/**
 * Places a mesh so its local axes line up with a frame:
 *   local +X → forward, local +Y → up, local +Z → side (= forward × up, the right side).
 * Converts the frame into the X-then-Y-then-Z degree rotation that Mesh uses.
 */
function setMeshFrame(mesh, position, forward, up) {
  const side = forward.cross(up);
  mesh.position.copy(position);
  const b = Math.asin(Math.max(-1, Math.min(1, -forward.z)));
  const a = Math.atan2(up.z, side.z);
  const c = Math.atan2(forward.y, forward.x);
  mesh.rotation.set(a / DEG, b / DEG, c / DEG);
}

// =============================================================================
// Track — a smooth rail through control points, sampled every `spacing` metres.
// frameAt(distance) tells you where the rail is and which way is "up" there.
// =============================================================================
class Track {
  /**
   * options:
   *   loop            true = the last point joins back to the first
   *   spacing         sample spacing in metres (default 1)
   *   maxLean         lean in the sharpest turns, degrees (default 45)
   *   fullLeanRadius  turns this tight (radius in m) or tighter get the full lean (default 150)
   *   leanSmoothing   lean eases in/out over about this many metres (default 40)
   *   cliffSide       "left" / "right": side the cliff + struts are on. The train
   *                   flips over away from it. Default: inside of the loop.
   *                   (Ignored when `probe` is given — then it's found automatically.)
   *
   *   AUTOMATIC MOUNTING (recommended) — give the track a way to "feel" the rock:
   *   probe           function (origin: Point, direction: unit Point, maxDistance)
   *                   → distance to rock along that ray, or null if none. Use
   *                   meshProbe([...meshes]) or heightfieldProbe(heightAt).
   *                   The track then decides, every few metres:
   *                     cliff wall beside the rail  → mount on the wall, train upright
   *                     only a ceiling above        → mount on the ceiling, train upside down
   *                     neither                     → pillar down to the ground, upright
   *                   and the train flips over away from the nearest wall.
   *                   Any `roll` written on the points is ignored.
   *   reach           how far a wall / ceiling bracket can reach, m (default 12)
   *   groundReach     longest ground pillar, m (default 300)
   *   flipLength      the train turns over across this many metres (default 80)
   *   mountStep       how often to feel for rock, m (default 4)
   *   mountFn         instead of a probe: (s, position, right) → { type, side, distance }
   *                   for worlds that already know their mounts (big levels: much faster).
   *                   type "wall" (side "left"/"right"), "ceiling", "ground", "none", or
   *                   anything else (e.g. "bridge": no strut is built there).
   */
  constructor(points, options = {}) {
    const {
      loop = true, spacing = 1, maxLean = 45, fullLeanRadius = 150, leanSmoothing = 40, cliffSide = null,
      probe = null, reach = 12, groundReach = 300, flipLength = 80, mountStep = 4, mountFn = null,
    } = options;
    if (points.length < 2) throw new Error("Track needs at least 2 points");
    this.loop = loop;
    this.maxLean = maxLean;
    this.fullLeanRadius = fullLeanRadius;
    this._cliffSideOption = cliffSide;
    this.controlPoints = points.map((p) => ({ pos: Point.from(p), roll: Math.abs(p.roll || 0) }));
    this._sample(spacing);
    this._buildBase();
    /** Mount found every few metres (only with a probe): { s, type, side, distance }. */
    this.mounts = null;
    if (probe || mountFn) this._autoMount(probe, { reach, groundReach, flipLength, mountStep, mountFn });
    else this._manualRoll();
    this._buildUp(leanSmoothing);
  }

  // Centripetal Catmull-Rom through the control points → dense samples.
  _sample(spacing) {
    const cps = this.controlPoints, n = cps.length, loop = this.loop;
    const get = (i) => {
      if (loop) return cps[((i % n) + n) % n];
      if (i < 0) return { pos: cps[0].pos.add(cps[0].pos.sub(cps[1].pos)), roll: cps[0].roll };
      if (i >= n) return { pos: cps[n - 1].pos.add(cps[n - 1].pos.sub(cps[n - 2].pos)), roll: cps[n - 1].roll };
      return cps[i];
    };
    const pos = [], roll = [];
    const segCount = loop ? n : n - 1;
    for (let i = 0; i < segCount; i++) {
      const P0 = get(i - 1).pos, P1 = get(i).pos, P2 = get(i + 1).pos, P3 = get(i + 2).pos;
      const r1 = get(i).roll, r2 = get(i + 1).roll;
      const knot = (a, b) => Math.max(1e-4, Math.sqrt(b.sub(a).length()));
      const t0 = 0, t1 = t0 + knot(P0, P1), t2 = t1 + knot(P1, P2), t3 = t2 + knot(P2, P3);
      const steps = Math.max(2, Math.ceil(P2.sub(P1).length() / spacing));
      const last = !loop && i === segCount - 1;
      for (let k = 0; k < steps + (last ? 1 : 0); k++) {
        const u = k / steps, t = t1 + (t2 - t1) * u;
        const A1 = P0.scale((t1 - t) / (t1 - t0)).add(P1.scale((t - t0) / (t1 - t0)));
        const A2 = P1.scale((t2 - t) / (t2 - t1)).add(P2.scale((t - t1) / (t2 - t1)));
        const A3 = P2.scale((t3 - t) / (t3 - t2)).add(P3.scale((t - t2) / (t3 - t2)));
        const B1 = A1.scale((t2 - t) / (t2 - t0)).add(A2.scale((t - t0) / (t2 - t0)));
        const B2 = A2.scale((t3 - t) / (t3 - t1)).add(A3.scale((t - t1) / (t3 - t1)));
        pos.push(B1.scale((t2 - t) / (t2 - t1)).add(B2.scale((t - t1) / (t2 - t1))));
        roll.push(r1 + (r2 - r1) * u);
      }
    }
    const dist = [0];
    for (let i = 1; i < pos.length; i++) dist.push(dist[i - 1] + pos[i].sub(pos[i - 1]).length());
    this.length = dist[dist.length - 1] + (loop ? pos[0].sub(pos[pos.length - 1]).length() : 0);
    this._pos = pos;
    this._roll = roll;
    this._dist = dist;
  }

  _idx(i) {
    const n = this._pos.length;
    return this.loop ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i));
  }

  // Tangent, plain "up" and raw lean (from curvature) for every sample.
  _buildBase() {
    const pos = this._pos, n = pos.length;
    const idx = (i) => this._idx(i);
    const Y = new Point(0, 1, 0);

    const fwd = [], baseUp = [];
    let prevUp = Y;
    for (let i = 0; i < n; i++) {
      const T = pos[idx(i + 1)].sub(pos[idx(i - 1)]).normalize();
      let U = Y.sub(T.scale(T.y));
      U = U.length() > 1e-3 ? U.normalize() : orthogonalize(prevUp, T); // near-vertical rail
      fwd.push(T);
      baseUp.push(U);
      prevUp = U;
    }

    // Signed curvature (+ = turning left) → lean toward the inside of the turn.
    const rawLean = new Array(n);
    let turning = 0;
    for (let i = 0; i < n; i++) {
      const a = fwd[idx(i - 1)], b = fwd[idx(i + 1)];
      const ds = Math.max(1e-3, pos[idx(i + 1)].sub(pos[idx(i - 1)]).length());
      const k = a.cross(b).dot(baseUp[i]) / ds;
      turning += k * ds;
      rawLean[i] = -Math.max(-1, Math.min(1, k * this.fullLeanRadius)) * this.maxLean;
    }
    /** Which side of the rail is the inside of the loop ("left" or "right"). */
    this.insideSide = turning >= 0 ? "left" : "right";
    /** Side the cliff and support struts are on (single-side tracks). */
    this.cliffSide = this._cliffSideOption || this.insideSide;
    this._fwd = fwd;
    this._baseUp = baseUp;
    this._rawLean = rawLean;
  }

  // Hand-written roll on the points: flip away from the one cliff side.
  // (Positive roll turns the roof toward the RIGHT.)
  _manualRoll() {
    const flipSign = this.cliffSide === "left" ? 1 : -1;
    this._roll = this._roll.map((r) => r * flipSign);
  }

  // Feels for rock around the rail and works out mounts + roll automatically.
  _autoMount(probe, { reach, groundReach, flipLength, mountStep, mountFn }) {
    const pos = this._pos, n = pos.length, d = this._dist;
    const Y = new Point(0, 1, 0), DOWN = new Point(0, -1, 0);
    const avgDs = this.length / n;
    const k = Math.max(1, Math.round(mountStep / avgDs));

    // 1. Probe every k samples.
    const mounts = [];
    for (let i = 0; i < n; i += k) {
      const o = pos[i];
      const r = this._fwd[i].cross(this._baseUp[i]);
      const right = new Point(r.x, 0, r.z).normalize();
      if (mountFn) {
        const mf = mountFn(d[i], o, right);
        mounts.push({ type: mf.type, side: mf.side || null, distance: mf.distance ?? null, s: d[i], i });
        continue;
      }
      const dl = probe(o, right.scale(-1), reach);
      const dr = probe(o, right, reach);
      let m;
      if (dl != null || dr != null) {
        const left = dr == null || (dl != null && dl <= dr);
        m = { type: "wall", side: left ? "left" : "right", distance: left ? dl : dr };
      } else {
        const du = probe(o, Y, reach);
        if (du != null) m = { type: "ceiling", side: null, distance: du };
        else {
          const dd = probe(o, DOWN, groundReach);
          m = dd != null ? { type: "ground", side: null, distance: dd } : { type: "none", side: null, distance: null };
        }
      }
      m.s = d[i];
      m.i = i;
      mounts.push(m);
    }
    const M = mounts.length;
    const mIdx = (j) => (this.loop ? ((j % M) + M) % M : Math.max(0, Math.min(M - 1, j)));

    // 2. Each mount remembers the side of the nearest wall (the train flips away from it).
    for (let j = 0; j < M; j++) {
      let side = null;
      for (let step = 0; step < M && !side; step++) {
        for (const jj of [j - step, j + step]) {
          if (!this.loop && (jj < 0 || jj >= M)) continue;
          const mm = mounts[mIdx(jj)];
          if (mm.type === "wall") { side = mm.side; break; }
        }
      }
      mounts[j].wallSide = side || this.insideSide;
    }

    // 3. Target: upside down where the ceiling is the only mount. Widen each ceiling zone by
    //    half the flip length, then average over the flip length → the train turns over
    //    smoothly and is fully upside down by the time the wall runs out.
    const half = Math.max(1, Math.round(flipLength / 2 / avgDs));
    const ceil = new Array(n);
    for (let i = 0; i < n; i++) ceil[i] = mounts[mIdx(Math.round(i / k))].type === "ceiling" ? 1 : 0;
    const widen = (src) => {
      const out = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        if (!src[i]) continue;
        for (let j = -half; j <= half; j++) {
          if (!this.loop && (i + j < 0 || i + j >= n)) continue;
          out[this._idx(i + j)] = 1;
        }
      }
      return out;
    };
    const avg = (src) => {
      const out = new Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0, c = 0;
        for (let j = -half; j <= half; j++) {
          if (!this.loop && (i + j < 0 || i + j >= n)) continue;
          s += src[this._idx(i + j)];
          c++;
        }
        out[i] = s / c;
      }
      return out;
    };
    const amount = avg(widen(ceil));
    this._roll = amount.map((a, i) => {
      const side = mounts[mIdx(Math.round(i / k))].wallSide;
      return a * 180 * (side === "left" ? 1 : -1);
    });
    this.mounts = mounts;
  }

  /** The automatic mount nearest to distance s, or null if the track has no probe. */
  mountAt(s) {
    const ms = this.mounts;
    if (!ms) return null;
    s = this.wrap(s);
    let lo = 0, hi = ms.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ms[mid].s <= s) lo = mid; else hi = mid;
    }
    return Math.abs(ms[hi].s - s) < Math.abs(ms[lo].s - s) ? ms[hi] : ms[lo];
  }

  // Lean smoothing + the final "up" for every sample.
  _buildUp(leanSmoothing) {
    const n = this._pos.length, loop = this.loop, rawLean = this._rawLean, fwd = this._fwd, baseUp = this._baseUp;
    const idx = (i) => this._idx(i);

    // Ease the lean in and out (moving average).
    const avgDs = this.length / n;
    const w = Math.max(1, Math.round(leanSmoothing / 2 / avgDs));
    const lean = new Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0, c = 0;
      for (let j = -w; j <= w; j++) {
        if (!loop && (i + j < 0 || i + j >= n)) continue;
        s += rawLean[idx(i + j)];
        c++;
      }
      lean[i] = s / c;
    }

    this._lean = lean;
    this._up = fwd.map((T, i) => rotateAroundAxis(baseUp[i], T, this._roll[i] + lean[i]));
  }

  /** Wraps (loop) or clamps (open track) a distance onto the track. */
  wrap(s) {
    if (this.loop) return ((s % this.length) + this.length) % this.length;
    return Math.max(0, Math.min(this.length, s));
  }

  /**
   * Everything about the rail at distance s (metres from the first point):
   *   position          point on the rail's centre line
   *   forward           driving direction
   *   up                which way the train's roof points (includes flip + lean)
   *   right             forward × up
   *   baseUp, baseRight the same frame with no flip and no lean (for scenery)
   *   roll, lean        degrees
   */
  frameAt(s) {
    s = this.wrap(s);
    const d = this._dist, n = d.length;
    let lo = 0, hi = n - 1;
    if (s >= d[n - 1]) lo = n - 1;
    else {
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (d[mid] <= s) lo = mid; else hi = mid;
      }
    }
    const a = lo, b = this.loop ? (lo + 1) % n : Math.min(lo + 1, n - 1);
    const segEnd = lo + 1 < n ? d[lo + 1] : this.length;
    const t = segEnd > d[lo] ? (s - d[lo]) / (segEnd - d[lo]) : 0;

    const forward = this._fwd[a].lerp(this._fwd[b], t).normalize();
    const up = orthogonalize(this._up[a].lerp(this._up[b], t), forward);
    const baseUp = orthogonalize(this._baseUp[a].lerp(this._baseUp[b], t), forward);
    return {
      position: this._pos[a].lerp(this._pos[b], t),
      forward,
      up,
      right: forward.cross(up),
      baseUp,
      baseRight: forward.cross(baseUp),
      roll: this._roll[a] + (this._roll[b] - this._roll[a]) * t,
      lean: this._lean[a] + (this._lean[b] - this._lean[a]) * t,
    };
  }
}

// =============================================================================
// Probes — let a Track "feel" the rock (see Track option `probe`).
// A probe is: (origin, unitDirection, maxDistance) → distance to rock, or null.
// =============================================================================

/**
 * Probe for worlds built from meshes (cliffs, overhangs, arches...). Pass the meshes
 * that count as solid rock. Builds a grid once, so it's fast to call many times.
 */
function meshProbe(meshes, { cellSize = 32 } = {}) {
  const tris = [];
  for (const m of meshes) {
    for (const f of m.getFaces()) {
      const p = f.points;
      if (!f.closed || p.length < 3) continue;
      for (let k = 1; k < p.length - 1; k++) {
        const a = p[0], b = p[k], c = p[k + 1];
        tris.push({
          a, e1: b.sub(a), e2: c.sub(a),
          minX: Math.min(a.x, b.x, c.x), maxX: Math.max(a.x, b.x, c.x),
          minZ: Math.min(a.z, b.z, c.z), maxZ: Math.max(a.z, b.z, c.z),
        });
      }
    }
  }
  const grid = new Map();
  const key = (i, j) => i * 100003 + j;
  tris.forEach((t, ti) => {
    for (let i = Math.floor(t.minX / cellSize); i <= Math.floor(t.maxX / cellSize); i++) {
      for (let j = Math.floor(t.minZ / cellSize); j <= Math.floor(t.maxZ / cellSize); j++) {
        const kk = key(i, j);
        if (!grid.has(kk)) grid.set(kk, []);
        grid.get(kk).push(ti);
      }
    }
  });

  return (o, d, max) => {
    const e = o.add(d.scale(max));
    const seen = new Set();
    let best = null;
    for (let i = Math.floor(Math.min(o.x, e.x) / cellSize); i <= Math.floor(Math.max(o.x, e.x) / cellSize); i++) {
      for (let j = Math.floor(Math.min(o.z, e.z) / cellSize); j <= Math.floor(Math.max(o.z, e.z) / cellSize); j++) {
        const list = grid.get(key(i, j));
        if (!list) continue;
        for (const ti of list) {
          if (seen.has(ti)) continue;
          seen.add(ti);
          const t = tris[ti];
          // Möller–Trumbore ray / triangle.
          const pv = d.cross(t.e2), det = t.e1.dot(pv);
          if (Math.abs(det) < 1e-9) continue;
          const inv = 1 / det, tv = o.sub(t.a);
          const u = tv.dot(pv) * inv;
          if (u < 0 || u > 1) continue;
          const qv = tv.cross(t.e1), v = d.dot(qv) * inv;
          if (v < 0 || u + v > 1) continue;
          const dist = t.e2.dot(qv) * inv;
          if (dist >= 0 && dist <= max && (best == null || dist < best)) best = dist;
        }
      }
    }
    return best;
  };
}

/**
 * Probe for height-map terrain (a function heightAt(x, z) → ground height).
 * Note: a height map has no overhangs, so trains on it never need to flip.
 */
function heightfieldProbe(heightAt, { step = 0.5 } = {}) {
  return (o, d, max) => {
    for (let t = 0; t <= max; t += step) {
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      if (y <= heightAt(x, z)) return t;
    }
    return null;
  };
}

// =============================================================================
// Rail + supports (static meshes in world coordinates).
// =============================================================================
const RAIL = {
  width: 1.2,          // beam width
  height: 1.6,         // beam height (rail centre line is the middle of the beam)
  steel: "#4a4f55",
  glow: "#5fe8ff",     // magnetic strip on the running surface
};

/** The single big magnetic rail beam that the train rides. */
function buildRailMesh(track, { step = 3, from = 0, to = track.length } = {}) {
  const mesh = new Mesh([], normalizeStyle({ fill: RAIL.steel }));
  const glow = normalizeStyle({ fill: RAIL.glow, shade: false });
  const hw = RAIL.width / 2, hh = RAIL.height / 2;
  const count = Math.ceil((to - from) / step);
  const ring = (i) => {
    const f = track.frameAt(track.loop ? from + i * step : Math.min(to, from + i * step));
    const c = f.position, R = f.right, U = f.up;
    return {
      tl: c.add(U.scale(hh)).sub(R.scale(hw)), tr: c.add(U.scale(hh)).add(R.scale(hw)),
      bl: c.sub(U.scale(hh)).sub(R.scale(hw)), br: c.sub(U.scale(hh)).add(R.scale(hw)),
      gl: c.add(U.scale(hh + 0.02)).sub(R.scale(0.18)), gr: c.add(U.scale(hh + 0.02)).add(R.scale(0.18)),
    };
  };
  let prev = ring(0);
  for (let i = 1; i <= count; i++) {
    const cur = ring(track.loop ? i % count : i);
    mesh.faces.push({ points: [prev.tl, prev.tr, cur.tr, cur.tl] });           // top
    mesh.faces.push({ points: [prev.bl, cur.bl, cur.br, prev.br] });           // bottom
    mesh.faces.push({ points: [prev.tl, cur.tl, cur.bl, prev.bl] });           // left
    mesh.faces.push({ points: [prev.tr, prev.br, cur.br, cur.tr] });           // right
    mesh.faces.push({ points: [prev.gl, prev.gr, cur.gr, cur.gl], style: glow }); // glow strip
    prev = cur;
  }
  return mesh.changed();
}

/**
 * Struts holding the rail onto the mountain.
 *   side         "left" / "right": which side the cliff is on (track.insideSide for a loop
 *                around a mountain)
 *   wallDistance how far the cliff face is from the rail, sideways
 *   drop         how far below the rail the bracket bends toward the cliff (m)
 *
 * Each support is an L-shaped bracket: a post out of the rail's UNDERSIDE (the side
 * away from the train), then an arm straight across to the cliff. The train is always
 * on the other side of the rail, so it clears the brackets even while leaning 45°
 * into the cliff or hanging upside down.
 */
function buildSupportsMesh(track, { every = 24, side = track.cliffSide, wallDistance = 7.5, drop = 3.0, from = 0, to = track.length } = {}) {
  const mesh = new Mesh([], normalizeStyle({ fill: "#3b3f44" }));
  const pad = normalizeStyle({ fill: "#2d3135" });
  const sign = side === "left" ? -1 : 1;

  // Square bar from p0 to p1; `ref` sets which way its flat sides face.
  const bar = (p0, p1, ref, half) => {
    const dir = p1.sub(p0).normalize();
    let u = ref.sub(dir.scale(ref.dot(dir)));
    if (u.length() < 1e-3) u = dir.cross(new Point(0, 1, 0));
    u = u.normalize().scale(half);
    const v = dir.cross(u).normalize().scale(half);
    const ring = (p) => [p.sub(u).sub(v), p.add(u).sub(v), p.add(u).add(v), p.sub(u).add(v)];
    const A = ring(p0), B = ring(p1);
    for (let k = 0; k < 4; k++) mesh.faces.push({ points: [A[k], A[(k + 1) % 4], B[(k + 1) % 4], B[k]] });
    mesh.faces.push({ points: A }, { points: B });
  };

  const plate = (center, a, b) => mesh.faces.push({
    points: [center.sub(a).sub(b), center.add(a).sub(b), center.add(a).add(b), center.sub(a).add(b)], style: pad,
  });
  const Y = new Point(0, 1, 0);

  for (let s = Math.ceil(from / every) * every; s < to; s += every) {
    const f = track.frameAt(s);
    const m = track.mountAt(s); // automatic mount, or null on hand-made tracks
    const under = f.position.sub(f.up.scale(RAIL.height / 2)); // rail underside
    const flipped = Math.abs(f.roll) > 90;

    if (!m || m.type === "wall") {
      // L-bracket: post off the underside, arm across to the cliff wall.
      const wallSide = m ? m.side : side;
      const dist = m ? m.distance : wallDistance;
      const inside = new Point(f.baseRight.x, 0, f.baseRight.z).normalize().scale(wallSide === "left" ? -1 : 1);
      const bend = f.position.sub(f.up.scale(drop));
      const toWall = dist - bend.sub(f.position).dot(inside);
      bar(under, bend, f.forward, 0.26);                              // post
      if (toWall > 0.3) {
        const anchor = bend.add(inside.scale(toWall));
        bar(bend.sub(inside.scale(0.3)), anchor, f.forward, 0.36);   // arm to the cliff
        plate(anchor.sub(inside.scale(0.15)), f.forward.scale(1.1), Y.scale(1.1));
      }
    } else if (m.type === "ceiling" && flipped) {
      // Hanger straight up into the overhang (the train hangs below).
      const top = f.position.add(Y.scale(m.distance));
      bar(under, top, f.forward, 0.3);
      plate(top.sub(Y.scale(0.15)), f.forward.scale(1.1), f.forward.cross(Y).normalize().scale(1.1));
    } else if (m.type === "ground" && !flipped) {
      // Pillar down to the ground (the train rides on top).
      const foot = f.position.sub(Y.scale(m.distance));
      bar(under, foot, f.forward, 0.55);
      plate(foot.add(Y.scale(0.15)), f.forward.scale(1.6), f.forward.cross(Y).normalize().scale(1.6));
    }
  }
  return mesh.changed();
}

// =============================================================================
// Mesh building helpers — car-local space: +X forward, +Y up (roof), +Z right.
// A "section" is a list of [y, z] corners (the shape you'd see looking along X).
// =============================================================================
class CarBuilder {
  constructor(defaultFill) {
    this.mesh = new Mesh([], normalizeStyle({ fill: defaultFill }));
    this._styles = new Map();
  }

  style(s) {
    if (!s) return undefined;
    const key = typeof s === "string" ? s : JSON.stringify(s);
    let st = this._styles.get(key);
    if (!st) this._styles.set(key, (st = normalizeStyle(s, { fill: this.mesh.style.fill })));
    return st;
  }

  face(points, s) {
    this.mesh.faces.push({ points: points.map((p) => Point.from(p)), style: this.style(s) });
  }

  /** Joins section A at x = xA to section B at x = xB (same corner count). skip = side faces to leave out. */
  loft(secA, xA, secB, xB, s, { capA = true, capB = true, skip = [] } = {}) {
    const n = secA.length;
    const P = (x, [y, z]) => new Point(x, y, z);
    for (let i = 0; i < n; i++) {
      if (skip.includes(i)) continue;
      const j = (i + 1) % n;
      this.face([P(xA, secA[i]), P(xA, secA[j]), P(xB, secB[j]), P(xB, secB[i])], s);
    }
    if (capA) this.face(secA.map((c) => P(xA, c)), s);
    if (capB) this.face(secB.map((c) => P(xB, c)), s);
  }

  /** Axis-aligned box from (x0,y0,z0) to (x1,y1,z1). */
  box(x0, x1, y0, y1, z0, z1, s) {
    const sec = [[y0, z0], [y0, z1], [y1, z1], [y1, z0]];
    this.loft(sec, x0, sec, x1, s);
  }

  /** Same box on both sides (z and -z). Give the right-side (positive z) numbers. */
  boxPair(x0, x1, y0, y1, z0, z1, s) {
    this.box(x0, x1, y0, y1, z0, z1, s);
    this.box(x0, x1, y0, y1, -z1, -z0, s);
  }

  /** Cylinder lying along X. */
  cylX(x0, x1, cy, cz, r, sides, s, caps = true) {
    const sec = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      sec.push([cy + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
    this.loft(sec, x0, sec, x1, s, { capA: caps, capB: caps });
  }

  /** Cylinder standing along Y. */
  cylY(cx, cz, y0, y1, r, sides, s) {
    const ring = (y) => {
      const out = [];
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        out.push(new Point(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r));
      }
      return out;
    };
    const lo = ring(y0), hi = ring(y1);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      this.face([lo[i], lo[j], hi[j], hi[i]], s);
    }
    this.face(hi, s);
    this.face(lo, s);
  }

  /** Flat panel on a quad face A-B-C-D: u runs A→B, t runs A→D; lifted `lift` m off it. */
  panelOn(A, B, C, D, u0, u1, t0, t1, lift, s) {
    [A, B, C, D] = [A, B, C, D].map((p) => Point.from(p));
    const n = B.sub(A).cross(D.sub(A)).normalize().scale(lift);
    const at = (u, t) => A.lerp(B, u).lerp(D.lerp(C, u), t).add(n);
    this.face([at(u0, t0), at(u1, t0), at(u1, t1), at(u0, t1)], s);
  }
}

// =============================================================================
// Train look. Theocracy colours: black and greys. Cyan = hydrogen / magnetics.
// =============================================================================
const TRAIN_COLORS = {
  hull: "#555b62",
  hullDark: "#3d4248",
  trim: "#2a2e33",
  plate: "#666d75",
  belly: "#24272b",
  glass: "#1a2832",
  tank: "#d6dbe0",
  steelTank: "#7c838a",
  glow: { fill: "#5fe8ff", shade: false },
  headlight: { fill: "#fff1c2", shade: false },
  marker: { fill: "#ff4a3a", shade: false },
};
const TC = TRAIN_COLORS; // short name used below

// Cross sections [y, z]. Floor sits at y = 1.25 (above the rail beam top at 0.8).
const HULL_SECTION = [[1.25, -2.0], [1.25, 2.0], [4.3, 2.0], [5.2, 1.4], [5.2, -1.4], [4.3, -2.0]];
const NOSE_SECTION = [[1.25, -1.7], [1.25, 1.7], [2.6, 1.7], [3.4, 1.0], [3.4, -1.0], [2.6, -1.7]];
const LOW_SECTION = [[1.25, -2.0], [1.25, 2.0], [3.2, 2.0], [3.8, 1.6], [3.8, -1.6], [3.2, -2.0]];
const BED_SECTION = [[1.25, -1.9], [1.25, 1.9], [2.2, 1.9], [2.2, -1.9]];

const CAR_GAP = 1.6; // space between cars (couplers fill it)
const HATCH = { half: 0.7, slide: 1.45, roofY: 5.2 }; // roof hatches: square opening, slides sideways to open

/** A roof hatch lid. Local: centre of the opening at the origin, lid on top (+Y). */
function buildHatchMesh() {
  const b = new CarBuilder(TC.plate), h = HATCH.half;
  b.box(-h - 0.06, h + 0.06, 0, 0.14, -h - 0.06, h + 0.06, { fill: TC.plate, stroke: TC.trim });
  b.box(-0.25, 0.25, 0.14, 0.24, 0.35, 0.45, TC.trim);         // handle
  b.box(-h + 0.1, -h + 0.35, 0.14, 0.16, -0.2, 0.2, TC.marker); // lock light
  return b.mesh.fixOverlaps();
}

/** Maglev pod wrapping the rail beam, centred at x. */
function addMaglevPod(b, x) {
  const x0 = x - 1.5, x1 = x + 1.5;
  b.box(x0, x1, -0.9, 1.25, 0.7, 1.15, TC.trim);   // right cheek
  b.box(x0, x1, -0.9, 1.25, -1.15, -0.7, TC.trim); // left cheek
  b.box(x0, x1, 0.95, 1.25, -1.15, 1.15, TC.trim); // bridge over the beam
  // Magnet glow on the cheeks' inner faces (facing the beam).
  b.face([[x0 + 0.2, -0.6, 0.69], [x1 - 0.2, -0.6, 0.69], [x1 - 0.2, 0.6, 0.69], [x0 + 0.2, 0.6, 0.69]], TC.glow);
  b.face([[x0 + 0.2, -0.6, -0.69], [x1 - 0.2, -0.6, -0.69], [x1 - 0.2, 0.6, -0.69], [x0 + 0.2, 0.6, -0.69]], TC.glow);
}

/** Coupler arm + head sticking out of one end (dir = +1 front, -1 back). */
function addCoupler(b, xEnd, dir) {
  const x1 = xEnd + dir * (CAR_GAP / 2);
  b.box(Math.min(xEnd, x1), Math.max(xEnd, x1), 1.45, 1.85, -0.25, 0.25, TC.trim);
  const h0 = x1 - dir * 0.25;
  b.box(Math.min(h0, x1), Math.max(h0, x1), 1.3, 2.0, -0.45, 0.45, TC.hullDark);
}

/** Shared underbody: belly plate, two maglev pods, couplers. */
function addUnderbody(b, L, { front = true, back = true } = {}) {
  b.box(-L / 2 + 0.4, L / 2 - 0.4, 0.95, 1.25, -1.6, 1.6, TC.belly);
  addMaglevPod(b, L / 2 - 2.3);
  addMaglevPod(b, -L / 2 + 2.3);
  if (front) addCoupler(b, L / 2, 1);
  if (back) addCoupler(b, -L / 2, -1);
}

/**
 * Rail-gun turret (looks like a modern warship gun). Local: +X = barrel direction,
 * origin = centre of the base ring, sitting on the roof.
 */
function buildTurretMesh() {
  const b = new CarBuilder(TC.hullDark);
  b.cylY(0, 0, 0, 0.4, 1.9, 10, TC.trim);
  const back = [[0.4, -1.8], [0.4, 1.8], [1.6, 1.7], [2.2, 1.1], [2.2, -1.1], [1.6, -1.7]];
  const front = [[0.4, -1.4], [0.4, 1.4], [1.4, 1.3], [1.9, 0.8], [1.9, -0.8], [1.4, -1.3]];
  b.loft(back, -2.4, front, 2.6, TC.hullDark);
  b.box(-2.7, -2.4, 0.7, 1.6, -1.2, 1.2, TC.trim);                 // rear vent block
  b.box(-1.2, 0.6, 2.2, 2.45, -0.5, 0.5, TC.trim);                 // sensor hump
  b.face([[0.62, 2.3, -0.3], [0.62, 2.3, 0.3], [0.62, 2.42, 0.3], [0.62, 2.42, -0.3]], TC.marker); // sensor eye
  b.box(2.6, 3.6, 0.95, 1.55, -0.45, 0.45, TC.trim);               // barrel sleeve
  b.box(3.6, 6.6, 1.05, 1.45, -0.2, 0.2, TC.hullDark);             // barrel
  b.box(3.8, 6.3, 1.18, 1.32, 0.2, 0.25, TC.glow);                 // rail-gun rails
  b.box(3.8, 6.3, 1.18, 1.32, -0.25, -0.2, TC.glow);
  b.box(6.3, 7.0, 0.95, 1.55, -0.32, 0.32, TC.trim);               // muzzle
  return b.mesh.fixOverlaps();
}

/**
 * Car designs. Each returns { length, mesh, turrets: [{ x, y, scale }] }.
 * x/y = where a turret sits in car-local space.
 */
const CAR_TYPES = {
  engine() {
    const L = 18, b = new CarBuilder(TC.hull);
    addUnderbody(b, L, { front: false });
    b.loft(HULL_SECTION, -L / 2, HULL_SECTION, 4.5, TC.hull, { capB: false });
    b.loft(HULL_SECTION, 4.5, NOSE_SECTION, L / 2, TC.hull);
    // Windscreen on the sloped nose top.
    b.panelOn([4.5, 5.2, -1.4], [4.5, 5.2, 1.4], [9, 3.4, 1.0], [9, 3.4, -1.0], 0.12, 0.88, 0.08, 0.45, 0.03, TC.glass);
    // Cab side slits.
    b.boxPair(1.2, 4.3, 3.5, 4.0, 2.0, 2.04, TC.glass);
    // Armour belt, nose plate, headlights, marker lights.
    b.boxPair(-L / 2, 4.5, 2.6, 2.9, 2.0, 2.1, TC.trim);
    b.box(L / 2, L / 2 + 0.15, 1.3, 2.4, -1.5, 1.5, TC.trim);
    b.box(L / 2 + 0.15, L / 2 + 0.2, 1.9, 2.3, 0.6, 1.2, TC.headlight);
    b.box(L / 2 + 0.15, L / 2 + 0.2, 1.9, 2.3, -1.2, -0.6, TC.headlight);
    b.box(L / 2 + 0.15, L / 2 + 0.2, 1.45, 1.65, -0.15, 0.15, TC.marker);
    // Water-fed hydrogen tanks on the roof, with glowing bands.
    for (const z of [-0.75, 0.75]) {
      b.cylX(-3.2, 3.2, 5.75, z, 0.55, 10, TC.tank);
      for (const x of [-2.2, 0, 2.2]) b.cylX(x - 0.12, x + 0.12, 5.75, z, 0.58, 10, TC.glow);
    }
    b.box(-2.6, -2.2, 5.2, 5.45, -1.3, 1.3, TC.trim);
    b.box(2.2, 2.6, 5.2, 5.45, -1.3, 1.3, TC.trim);
    // Hatch behind the cab.
    b.box(-5.3, -4.1, 5.2, 5.33, -0.6, 0.6, TC.plate);
    return { length: L, mesh: b.mesh.fixOverlaps(), turrets: [{ x: -7.0, y: 5.2, scale: 0.72, baseYaw: 180 }] };
  },

  cargo() {
    const L = 15, b = new CarBuilder(TC.hull);
    addUnderbody(b, L);
    // Hull without its flat roof; the roof is built in pieces around two hatch openings.
    b.loft(HULL_SECTION, -L / 2, HULL_SECTION, L / 2, TC.hull, { skip: [3] });
    const hatchX = [-4.3, 4.3], h = HATCH.half, top = HATCH.roofY, w = 1.4;
    const roof = (x0, x1, z0, z1) => b.face([[x0, top, z0], [x1, top, z0], [x1, top, z1], [x0, top, z1]], TC.hull);
    roof(-L / 2, hatchX[0] - h, -w, w);
    roof(hatchX[0] + h, hatchX[1] - h, -w, w);
    roof(hatchX[1] + h, L / 2, -w, w);
    for (const hx of hatchX) {
      roof(hx - h, hx + h, -w, -h);
      roof(hx - h, hx + h, h, w);
      // Raised rim around the opening, and the shaft walls down into the car.
      b.box(hx - h - 0.08, hx + h + 0.08, top, top + 0.06, h, h + 0.08, TC.trim);
      b.box(hx - h - 0.08, hx + h + 0.08, top, top + 0.06, -h - 0.08, -h, TC.trim);
      b.box(hx - h - 0.08, hx - h, top, top + 0.06, -h, h, TC.trim);
      b.box(hx + h, hx + h + 0.08, top, top + 0.06, -h, h, TC.trim);
      for (const [a, c] of [[[hx - h, -h], [hx + h, -h]], [[hx + h, -h], [hx + h, h]], [[hx + h, h], [hx - h, h]], [[hx - h, h], [hx - h, -h]]]) {
        b.face([[a[0], top, a[1]], [c[0], top, c[1]], [c[0], top - 0.35, c[1]], [a[0], top - 0.35, a[1]]], TC.trim);
      }
      // Hatch rails the lid slides along.
      b.box(hx - h - 0.05, hx - h + 0.05, top, top + 0.1, -h, w, TC.trim);
      b.box(hx + h - 0.05, hx + h + 0.05, top, top + 0.1, -h, w, TC.trim);
    }
    // Inside: floor plate and ceiling lights.
    b.box(-L / 2 + 0.3, L / 2 - 0.3, 1.25, 1.28, -1.9, 1.9, TC.belly);
    for (const x of [-6.2, -1.5, 1.5, 6.2]) b.box(x - 0.5, x + 0.5, 5.12, 5.18, -0.12, 0.12, TC.glow);
    // Sliding doors (both sides) with their top track and handles.
    b.boxPair(-1.6, 1.6, 1.6, 4.0, 2.0, 2.08, { fill: TC.plate, stroke: TC.trim, lineWidth: 1.5 });
    b.boxPair(-3.7, 3.7, 4.05, 4.22, 2.0, 2.13, TC.trim);
    b.boxPair(1.15, 1.35, 2.5, 3.1, 2.08, 2.16, TC.trim);
    // Armour ribs.
    for (const x of [-6.4, -4.6, -2.6, 2.6, 4.6, 6.4]) b.boxPair(x - 0.15, x + 0.15, 1.25, 4.3, 2.0, 2.1, TC.hullDark);
    return { length: L, mesh: b.mesh.fixOverlaps(), turrets: [], hatches: hatchX.map((x) => ({ x })) };
  },

  gun() {
    const L = 12, b = new CarBuilder(TC.hullDark);
    addUnderbody(b, L);
    b.loft(LOW_SECTION, -L / 2, LOW_SECTION, L / 2, TC.hullDark);
    b.boxPair(-L / 2, L / 2, 2.2, 2.5, 2.0, 2.1, TC.trim);           // armour belt
    for (const x of [-4.8, -3.3, 3.3, 4.8]) b.box(x - 0.6, x + 0.6, 3.8, 4.3, -1.0, 1.0, TC.plate); // ammo lockers
    b.box(-L / 2 + 0.3, -L / 2 + 1.3, 3.8, 4.0, -0.6, 0.6, TC.plate); // access hatch
    return { length: L, mesh: b.mesh.fixOverlaps(), turrets: [{ x: 0, y: 3.8, scale: 1 }] };
  },

  tanker() {
    const L = 14, b = new CarBuilder(TC.steelTank);
    addUnderbody(b, L);
    b.loft(BED_SECTION, -L / 2, BED_SECTION, L / 2, TC.hullDark);
    for (const x of [-4.5, 0, 4.5]) b.box(x - 0.4, x + 0.4, 2.2, 2.8, -1.4, 1.4, TC.trim); // saddles
    b.cylX(-6.2, 6.2, 3.95, 0, 1.75, 12, TC.steelTank);
    for (const x of [-4.5, 0, 4.5]) b.cylX(x - 0.15, x + 0.15, 3.95, 0, 1.82, 12, TC.trim); // bands
    b.box(-6.2, 6.2, 5.68, 5.76, -0.45, 0.45, TC.trim);               // roof walkway
    b.box(6.2, 7.0, 5.0, 5.2, -0.6, 0.6, TC.trim);                    // end catwalks
    b.box(-7.0, -6.2, 5.0, 5.2, -0.6, 0.6, TC.trim);
    b.box(-0.5, 0.5, 5.7, 6.1, -0.5, 0.5, TC.plate);                  // valve housing
    b.cylY(0, 0, 6.1, 6.35, 0.3, 8, TC.glow);                         // pump port
    b.box(-6.6, -6.2, 2.2, 5.7, -0.3, 0.3, TC.trim);                  // end ladders
    b.box(6.2, 6.6, 2.2, 5.7, -0.3, 0.3, TC.trim);
    return { length: L, mesh: b.mesh.fixOverlaps(), turrets: [] };
  },
};

// =============================================================================
// Train — a chain of cars riding a Track. Fully determined by `distance`, so
// every player in a multiplayer game sees the same train from (distance, speed).
// =============================================================================
class Train {
  /**
   * options:
   *   cars      list of car types, front first (default: engine, gun, cargo, tanker, cargo, gun)
   *   speed     metres per second (default 28 ≈ 100 km/h)
   *   distance  where the FRONT of the engine is along the track (metres)
   */
  constructor(track, { cars = ["engine", "gun", "cargo", "tanker", "cargo", "gun"], speed = 28, distance = 0 } = {}) {
    this.track = track;
    this.speed = speed;
    this.distance = distance;
    this.time = 0;
    this.cars = cars.map((type) => {
      const make = CAR_TYPES[type];
      if (!make) throw new Error(`Unknown car type "${type}". Known: ${Object.keys(CAR_TYPES).join(", ")}`);
      const def = make();
      // Heat vision: the engine (hydrogen burners) runs hot; cargo cars are cold steel.
      def.mesh.heat = { engine: 0.55, gun: 0.25, tanker: 0.08, cargo: 0.12 }[type] ?? 0.15;
      return {
        type,
        length: def.length,
        mesh: def.mesh,
        turrets: def.turrets.map((t) => {
          const mesh = buildTurretMesh();
          mesh.scale.set(t.scale, t.scale, t.scale);
          mesh.heat = 0.32;
          return { ...t, mesh, yaw: 0 };
        }),
        // Roof hatches: state "closed" | "open" | "blown"; open = 0..1 how far slid.
        // `loose` is set when a hatch is blown off (gameplay code moves it then).
        hatches: (def.hatches || []).map((h) => ({ x: h.x, y: HATCH.roofY, z: 0, half: HATCH.half, state: "closed", open: 0, loose: null, mesh: buildHatchMesh() })),
        // Updated by place():
        position: new Point(), forward: new Point(1, 0, 0), up: new Point(0, 1, 0), centerDistance: 0,
      };
    });
    this.place();
  }

  /** Total length front to back, metres. */
  get length() {
    return this.cars.reduce((s, c) => s + c.length, 0) + CAR_GAP * (this.cars.length - 1);
  }

  addTo(scene) {
    for (const car of this.cars) {
      scene.add(car.mesh);
      for (const t of car.turrets) scene.add(t.mesh);
      for (const h of car.hatches) scene.add(h.mesh);
    }
  }

  removeFrom(scene) {
    for (const car of this.cars) {
      scene.remove(car.mesh);
      for (const t of car.turrets) scene.remove(t.mesh);
      for (const h of car.hatches) scene.remove(h.mesh);
    }
  }

  /** Advance by dt seconds. */
  update(dt) {
    this.time += dt;
    this.distance = this.track.wrap(this.distance + this.speed * dt);
    this.place();
  }

  /** Puts every car (and turret) where it belongs for the current distance. */
  place() {
    let front = this.distance;
    this.cars.forEach((car, ci) => {
      const center = front - car.length / 2;
      const reach = car.length / 2 - 2.3; // the two maglev pods
      const fa = this.track.frameAt(center + reach), fb = this.track.frameAt(center - reach);
      const F = fa.position.sub(fb.position).normalize();
      const U = orthogonalize(fa.up.add(fb.up), F);
      const P = fa.position.lerp(fb.position, 0.5);
      setMeshFrame(car.mesh, P, F, U);
      car.position = P;
      car.forward = F;
      car.up = U;
      car.centerDistance = this.track.wrap(center);

      const S = F.cross(U);
      car.turrets.forEach((t, ti) => {
        // Idle scan until gameplay code takes over (set t.manual = true and t.yaw yourself).
        if (!t.manual) t.yaw = (t.baseYaw || 0) + Math.sin(this.time * 0.35 + ci * 1.7 + ti) * 70;
        const a = t.yaw * DEG;
        const tf = F.scale(Math.cos(a)).add(S.scale(Math.sin(a)));
        setMeshFrame(t.mesh, P.add(F.scale(t.x)).add(U.scale(t.y)), tf, U);
      });
      for (const h of car.hatches) {
        if (h.loose) continue;
        const lift = Math.min(1, h.open * 4) * 0.1; // rises onto its rails, then slides
        setMeshFrame(h.mesh, P.add(F.scale(h.x)).add(U.scale(h.y + lift)).add(S.scale(h.z + h.open * HATCH.slide)), F, U);
      }
      front = center - car.length / 2 - CAR_GAP;
    });
  }
}
