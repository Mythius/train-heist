// =============================================================================
// canvas3d — a tiny 3D renderer on top of the plain Canvas 2D API.
//
// Coordinate system: right-handed, Y is UP.  +X is right, +Z points "toward"
// the camera when orbitAngle = 0.  All angles in the public API are DEGREES.
//
// How it draws: every shape is broken into flat faces (polygons) or line
// segments, projected to the screen, sorted back-to-front by depth
// ("painter's algorithm") and filled with ctx.fill().  No z-buffer, so very
// large polygons can sort wrong — that's why Platform splits itself into tiles.
// =============================================================================

const DEG = Math.PI / 180;

// -----------------------------------------------------------------------------
// Point — a 3D point / vector.
// Math helpers (add, sub, scale, ...) return NEW points; set/copy mutate.
// -----------------------------------------------------------------------------
class Point {
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }

  /** Accepts a Point, {x,y,z}, [x,y,z] or (x, y, z) and returns a new Point. */
  static from(x, y, z) {
    if (Array.isArray(x)) return new Point(x[0], x[1], x[2]);
    if (x && typeof x === "object") return new Point(x.x, x.y, x.z);
    return new Point(x, y, z);
  }

  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(p) { this.x = p.x; this.y = p.y; this.z = p.z; return this; }
  clone() { return new Point(this.x, this.y, this.z); }

  add(p) { return new Point(this.x + p.x, this.y + p.y, this.z + p.z); }
  sub(p) { return new Point(this.x - p.x, this.y - p.y, this.z - p.z); }
  scale(s) { return new Point(this.x * s, this.y * s, this.z * s); }
  dot(p) { return this.x * p.x + this.y * p.y + this.z * p.z; }
  cross(p) {
    return new Point(
      this.y * p.z - this.z * p.y,
      this.z * p.x - this.x * p.z,
      this.x * p.y - this.y * p.x
    );
  }
  length() { return Math.hypot(this.x, this.y, this.z); }
  normalize() { const l = this.length() || 1; return this.scale(1 / l); }
  lerp(p, t) {
    return new Point(this.x + (p.x - this.x) * t, this.y + (p.y - this.y) * t, this.z + (p.z - this.z) * t);
  }
}

// -----------------------------------------------------------------------------
// Camera — orbits around focusPoint.
//
//   camera.focusPoint = player.position;   // follow the player (same object, so
//                                          // it tracks automatically)
//   camera.orbitalControls(canvas);        // drag to orbit, wheel to zoom
// -----------------------------------------------------------------------------
class Camera {
  constructor() {
    this.focusPoint = new Point(0, 0, 0);

    // 0 = level with the focus point (viewing it straight on), negative =
    // looking DOWN at it (camera above), positive = looking UP at it.
    // Clamped to ±89.9 so the camera never flips over the top.
    this.updownAngleDegrees = -30;

    this.fov = 60;            // vertical field of view in degrees
    this.orbitDistance = 15;  // radius of the orbit circle around focusPoint
    this.orbitAngle = 0;      // degrees around the Y axis; 0 = camera sits on the +Z side
    this.rotation = 0;        // roll in degrees (180 = upside down)
    this.near = 0.1;          // anything closer than this to the camera gets clipped
    this.far = 10000;         // anything farther than this is not drawn (WebGL)

    // Computed by update(): world position + orientation vectors.
    this.position = new Point();
    this.forward = new Point(0, 0, -1);
    this.right = new Point(1, 0, 0);
    this.up = new Point(0, 1, 0);
    this.update();
  }

  /** Recomputes position/orientation from the orbit parameters. Called by Scene.drawFrom. */
  update() {
    const pitch = Math.max(-89.9, Math.min(89.9, this.updownAngleDegrees)) * DEG;
    const yaw = this.orbitAngle * DEG;
    const f = this.focusPoint;
    const d = this.orbitDistance;

    this.position.set(
      f.x + Math.sin(yaw) * Math.cos(pitch) * d,
      f.y - Math.sin(pitch) * d,
      f.z + Math.cos(yaw) * Math.cos(pitch) * d
    );

    const forward = new Point(f.x, f.y, f.z).sub(this.position).normalize();
    let right = forward.cross(new Point(0, 1, 0)).normalize();
    let up = right.cross(forward);

    if (this.rotation) {
      const r = this.rotation * DEG, c = Math.cos(r), s = Math.sin(r);
      const r2 = right.scale(c).add(up.scale(s));
      up = up.scale(c).sub(right.scale(s));
      right = r2;
    }
    this.forward = forward;
    this.right = right;
    this.up = up;
  }

  /** Focal length in pixels for a canvas of the given height. */
  focalLength(height) {
    return (height / 2) / Math.tan((this.fov * DEG) / 2);
  }

  /**
   * Projects a world point to screen pixels. Returns {x, y, depth} or null if
   * the point is behind the camera. Handy for drawing 2D labels over 3D things.
   */
  project(p, width, height) {
    const dx = p.x - this.position.x, dy = p.y - this.position.y, dz = p.z - this.position.z;
    const z = dx * this.forward.x + dy * this.forward.y + dz * this.forward.z;
    if (z < this.near) return null;
    const x = dx * this.right.x + dy * this.right.y + dz * this.right.z;
    const y = dx * this.up.x + dy * this.up.y + dz * this.up.z;
    const fl = this.focalLength(height);
    return { x: width / 2 + (x * fl) / z, y: height / 2 - (y * fl) / z, depth: z };
  }

  /** The camera's forward direction flattened onto the ground (for WASD movement). */
  get flatForward() {
    const yaw = this.orbitAngle * DEG;
    return new Point(-Math.sin(yaw), 0, -Math.cos(yaw));
  }

  /** The camera's right direction flattened onto the ground. */
  get flatRight() {
    const yaw = this.orbitAngle * DEG;
    return new Point(Math.cos(yaw), 0, -Math.sin(yaw));
  }

  /**
   * Mouse/touch orbit controls around the current focusPoint:
   *   drag left/right → orbitAngle, drag up/down → updownAngleDegrees,
   *   scroll → orbitDistance.
   * Returns a function that removes the controls. Calling again replaces them.
   */
  orbitalControls(canvas, options = {}) {
    const {
      rotateSpeed = 0.3,  // degrees per pixel dragged
      zoomSpeed = 0.001,
      minDistance = 2,
      maxDistance = 500,
      minAngle = -89,     // limits for updownAngleDegrees
      maxAngle = 89,
      button = 0,         // 0 = left, 1 = middle, 2 = right mouse button
    } = options;

    if (this._removeControls) this._removeControls();
    if (!canvas) canvas = document.querySelector("canvas");

    let dragging = false, lastX = 0, lastY = 0;

    const onDown = (e) => {
      if (e.pointerType === "mouse" && e.button !== button) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = "grabbing";
    };
    const onMove = (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      this.orbitAngle -= dx * rotateSpeed;
      this.updownAngleDegrees = Math.max(minAngle, Math.min(maxAngle, this.updownAngleDegrees - dy * rotateSpeed));
    };
    const onUp = (e) => {
      dragging = false;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      canvas.style.cursor = "grab";
    };
    const onWheel = (e) => {
      e.preventDefault();
      this.orbitDistance = Math.max(minDistance, Math.min(maxDistance, this.orbitDistance * Math.exp(e.deltaY * zoomSpeed)));
    };
    const onContextMenu = (e) => { if (button === 2) e.preventDefault(); };

    canvas.style.cursor = "grab";
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);

    this._removeControls = () => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      canvas.style.cursor = "";
      this._removeControls = null;
    };
    return this._removeControls;
  }
}

// -----------------------------------------------------------------------------
// Styles. Every shape accepts a style object (or just a fill color string):
//   fill        CSS color or null
//   stroke      CSS color or null (outline)
//   lineWidth   outline width in px
//   cull        true = hide the face when seen from behind (solid objects)
//   shade       false = ignore scene lighting for this shape
//   depthBias   draw as if this many units closer to the camera (decals, shadows)
// -----------------------------------------------------------------------------
function normalizeStyle(style, defaults = {}) {
  if (typeof style === "string") style = { fill: style };
  return Object.assign(
    { fill: null, stroke: null, lineWidth: 1, cull: false, shade: true, depthBias: 0 },
    defaults,
    style || {}
  );
}

// -----------------------------------------------------------------------------
// Polygon — a flat face given by world-space points (3 or more, coplanar).
// -----------------------------------------------------------------------------
class Polygon {
  constructor(points, style) {
    this.points = points.map((p) => Point.from(p));
    this.style = normalizeStyle(style, { fill: "#888" });
    this.visible = true;
  }
  getFaces() {
    return [{ points: this.points, style: this.style, closed: true }];
  }
}

// -----------------------------------------------------------------------------
// Line — a single 3D line segment.
// -----------------------------------------------------------------------------
class Line {
  constructor(a, b, style) {
    this.a = Point.from(a);
    this.b = Point.from(b);
    this.style = normalizeStyle(typeof style === "string" ? { stroke: style } : style, { stroke: "#000" });
    this.visible = true;
  }
  getFaces() {
    return [{ points: [this.a, this.b], style: this.style, closed: false }];
  }
}

// -----------------------------------------------------------------------------
// Mesh — a list of faces in LOCAL coordinates plus position/rotation/scale.
// Box and Platform are meshes; in phase 2 an STL/OBJ loader will produce one.
//
//   mesh.faces = [{ points: [Point...], style: {...} (optional per-face) }]
// -----------------------------------------------------------------------------
class Mesh {
  constructor(faces = [], style) {
    this.faces = faces;
    this.style = normalizeStyle(style, { fill: "#888" });
    this.position = new Point(0, 0, 0);
    this.rotation = new Point(0, 0, 0); // degrees around X, then Y, then Z
    this.scale = new Point(1, 1, 1);
    this.visible = true;
    this._version = 0;
  }

  /**
   * Call after editing faces or styles of a mesh that is already in a scene.
   * (The WebGL renderer uploads each mesh to the GPU once and reuses it;
   * position / rotation / scale changes don't need this.)
   */
  changed() { this._version++; return this; }

  /** World-space axis-aligned bounding box: { min: Point, max: Point }. */
  getBoundingBox() {
    const min = new Point(Infinity, Infinity, Infinity), max = new Point(-Infinity, -Infinity, -Infinity);
    for (const f of this.getFaces()) {
      for (const p of f.points) {
        min.set(Math.min(min.x, p.x), Math.min(min.y, p.y), Math.min(min.z, p.z));
        max.set(Math.max(max.x, p.x), Math.max(max.y, p.y), Math.max(max.z, p.z));
      }
    }
    return { min, max };
  }

  /** Bounding box of the LOCAL geometry (before position/rotation/scale). */
  localBounds() {
    const min = new Point(Infinity, Infinity, Infinity), max = new Point(-Infinity, -Infinity, -Infinity);
    for (const f of this.faces) {
      for (const p of f.points) {
        min.set(Math.min(min.x, p.x), Math.min(min.y, p.y), Math.min(min.z, p.z));
        max.set(Math.max(max.x, p.x), Math.max(max.y, p.y), Math.max(max.z, p.z));
      }
    }
    return { min, max, size: max.sub(min) };
  }

  /**
   * Moves the local geometry so position becomes a sensible anchor:
   * centered in x/z, and at the "center" or "bottom" of the model in y.
   * Handy for models whose Blender origin is somewhere random. Returns this.
   */
  recenter(anchor = "center") {
    const { min, max } = this.localBounds();
    const off = new Point(
      (min.x + max.x) / 2,
      anchor === "bottom" ? min.y : (min.y + max.y) / 2,
      (min.z + max.z) / 2
    );
    const moved = new Set(); // points may be shared between faces
    for (const f of this.faces) {
      for (const p of f.points) {
        if (moved.has(p)) continue;
        moved.add(p);
        p.x -= off.x; p.y -= off.y; p.z -= off.z;
      }
    }
    return this.changed();
  }

  /** Adds a face from local-space points. Returns the face so you can style it. */
  addFace(points, style) {
    const face = { points: points.map((p) => Point.from(p)) };
    if (style) face.style = normalizeStyle(style, this.style);
    this.faces.push(face);
    this.changed();
    return face;
  }

  /**
   * Overlap check: finds faces that lie in the same plane and cover each other
   * (e.g. a box pressed flat against a wall). Those flicker ("z-fighting")
   * because the depth buffer can't tell which is in front. Fixes them:
   *   - a face completely covered by other faces in its plane is hidden anyway
   *     (it's pressed against something) → removed;
   *   - a face only partly covered is pushed a hair into its own object, so the
   *     surface it touches wins.
   * Run it once after building a mesh. Returns this; the counts are kept in
   * mesh.overlaps = { removed, pushed }.
   */
  fixOverlaps({ tolerance = 0.002, push = 0.006 } = {}) {
    const faces = this.faces;
    const info = faces.map((f) => {
      if (f.points.length < 3) return null;
      const n = newellNormal(f.points);
      if (!n.x && !n.y && !n.z) return null;
      // One direction per plane (so a wall and a box's back face, which point
      // opposite ways, land together).
      const big = Math.abs(n.x) > Math.abs(n.y) ? (Math.abs(n.x) > Math.abs(n.z) ? n.x : n.z) : (Math.abs(n.y) > Math.abs(n.z) ? n.y : n.z);
      const s = big < 0 ? -1 : 1;
      const N = new Point(n.x * s, n.y * s, n.z * s);
      const p0 = f.points[0];
      // 2-D axes in the plane.
      const ref = Math.abs(N.x) < 0.9 ? new Point(1, 0, 0) : new Point(0, 1, 0);
      const U = ref.cross(N).normalize(), V = N.cross(U);
      const flat = f.points.map((p) => [p.dot(U), p.dot(V)]);
      let area = 0;
      for (let i = 0; i < flat.length; i++) {
        const a = flat[i], b = flat[(i + 1) % flat.length];
        area += a[0] * b[1] - b[0] * a[1];
      }
      return { N, d: p0.dot(N), U, V, flat, area: Math.abs(area) / 2 };
    });

    // Group by plane: same direction, then same distance (within tolerance).
    const byDir = new Map();
    info.forEach((f, i) => {
      if (!f || f.area < 1e-6) return;
      const key = `${f.N.x.toFixed(3)},${f.N.y.toFixed(3)},${f.N.z.toFixed(3)}`;
      if (!byDir.has(key)) byDir.set(key, []);
      byDir.get(key).push(i);
    });
    const groups = [];
    for (const list of byDir.values()) {
      list.sort((a, b) => info[a].d - info[b].d);
      let g = [list[0]];
      for (let k = 1; k < list.length; k++) {
        if (info[list[k]].d - info[g[g.length - 1]].d <= tolerance) g.push(list[k]);
        else { if (g.length > 1) groups.push(g); g = [list[k]]; }
      }
      if (g.length > 1) groups.push(g);
    }
    if (!groups.length) { this.overlaps = { removed: 0, pushed: 0 }; return this; }

    const inside = (q, poly) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if ((yi > q[1]) !== (yj > q[1]) && q[0] < ((xj - xi) * (q[1] - yi)) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    // Sample points just inside a face: centre, near each corner, near each edge middle.
    const samples = (f, U, V) => {
      const pts = faces[f].points.map((p) => [p.dot(U), p.dot(V)]);
      const c = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length], [0, 0]);
      const towards = (p, t) => [c[0] + (p[0] - c[0]) * t, c[1] + (p[1] - c[1]) * t];
      const out = [c];
      pts.forEach((p, i) => {
        const q = pts[(i + 1) % pts.length];
        out.push(towards(p, 0.97), towards([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], 0.97), towards(p, 0.5));
      });
      return out;
    };

    // Which faces touch which (shared corners) — tells us which side a face's object is on.
    const corner = new Map();
    const ck = (p) => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)},${Math.round(p.z * 1000)}`;
    faces.forEach((f, i) => { for (const p of f.points) { const k = ck(p); if (!corner.has(k)) corner.set(k, []); corner.get(k).push(i); } });

    const removed = new Set();
    let pushed = 0;
    for (const g of groups) {
      g.sort((a, b) => info[a].area - info[b].area); // smaller faces lose
      for (let gi = 0; gi < g.length; gi++) {
        const a = g[gi];
        // Smaller faces were already settled, so only compare with bigger ones.
        const others = g.slice(gi + 1);
        if (!others.length) continue;
        const { U, V } = info[a];
        const polys = others.map((b) => faces[b].points.map((p) => [p.dot(U), p.dot(V)]));
        const mine = faces[a].points.map((p) => [p.dot(U), p.dot(V)]);
        const s = samples(a, U, V);
        const hits = s.filter((q) => polys.some((poly) => inside(q, poly))).length;
        if (hits === s.length) { removed.add(a); continue; }
        // Bigger faces can still poke into this one without covering its sample points.
        if (!hits && !others.some((b) => samples(b, U, V).some((q) => inside(q, mine)))) continue;
        // Push this face a hair into its own object (towards the faces it touches).
        const N = info[a].N;
        let side = 0;
        const near = new Set();
        for (const p of faces[a].points) for (const b of corner.get(ck(p)) || []) if (b !== a && !g.includes(b)) near.add(b);
        for (const b of near) {
          const pts = faces[b].points;
          const c = pts.reduce((s2, p) => s2.add(p.scale(1 / pts.length)), new Point(0, 0, 0));
          side += c.dot(N) - info[a].d;
        }
        if (Math.abs(side) < 1e-9) continue; // a lone flat decal — leave it
        const off = N.scale(Math.sign(side) * push);
        faces[a].points = faces[a].points.map((p) => p.add(off));
        pushed++;
      }
    }
    if (removed.size) this.faces = faces.filter((f, i) => !removed.has(i));
    this.overlaps = { removed: removed.size, pushed };
    return this.changed();
  }

  /** Returns a function mapping a local Point to a new world Point. */
  worldTransform() {
    const { position: P, rotation: R, scale: S } = this;
    const cx = Math.cos(R.x * DEG), sx = Math.sin(R.x * DEG);
    const cy = Math.cos(R.y * DEG), sy = Math.sin(R.y * DEG);
    const cz = Math.cos(R.z * DEG), sz = Math.sin(R.z * DEG);
    const rotated = R.x || R.y || R.z;

    const toWorld = (p) => {
      let x = p.x * S.x, y = p.y * S.y, z = p.z * S.z;
      if (rotated) {
        let t;
        t = y * cx - z * sx; z = y * sx + z * cx; y = t;   // around X
        t = x * cy + z * sy; z = -x * sy + z * cy; x = t;  // around Y
        t = x * cz - y * sz; y = x * sz + y * cz; x = t;   // around Z
      }
      return new Point(x + P.x, y + P.y, z + P.z);
    };
    return toWorld;
  }

  getFaces() {
    const toWorld = this.worldTransform();
    return this.faces.map((f) => ({
      points: f.points.map(toWorld),
      style: f.style || this.style,
      closed: f.points.length > 2,
    }));
  }
}

// Splits quad a-b-c-d (in order) into an nu × nv grid of smaller quads,
// keeping the same winding.
function subdivideQuad(a, b, c, d, nu, nv) {
  const out = [];
  const at = (u, v) => a.lerp(d, u).lerp(b.lerp(c, u), v);
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const u0 = i / nu, u1 = (i + 1) / nu, v0 = j / nv, v1 = (j + 1) / nv;
      out.push({ points: [at(u0, v0), at(u0, v1), at(u1, v1), at(u1, v0)], i, j });
    }
  }
  return out;
}

// -----------------------------------------------------------------------------
// Box — a solid box centered on its position.
//   new Box({ position: [0, 1, 0], width: 1, height: 1, depth: 1, fill: "tomato" })
// -----------------------------------------------------------------------------
class Box extends Mesh {
  constructor({ position = [0, 0, 0], width = 1, height = 1, depth = 1, ...style } = {}) {
    super([], normalizeStyle(style, { fill: "#e74c3c", cull: true }));
    this.position = Point.from(position);
    this.width = width;
    this.height = height;
    this.depth = depth;

    const x = width / 2, y = height / 2, z = depth / 2;
    // Each face is wound counter-clockwise when seen from outside (needed for culling).
    const q = (...pts) => this.faces.push({ points: pts.map((p) => new Point(p[0] * x, p[1] * y, p[2] * z)) });
    q([-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]);     // top
    q([-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]); // bottom
    q([-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]);     // front (+z)
    q([1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]); // back (-z)
    q([1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]);     // right (+x)
    q([-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]); // left (-x)
  }
}

// -----------------------------------------------------------------------------
// Platform — a flat horizontal rectangle whose TOP surface is at position.y,
// centered on position.x / position.z. Split into tiles (tileSize) so depth
// sorting works.
//
//   new Platform({ position: [0, 0, 0], width: 10, depth: 6, fill: "#4a7",
//                  fill2: "#396", thickness: 0.5, sideFill: "#2a5" })
//
// fill2 → checkerboard. thickness > 0 → adds side walls so it looks like a slab
// (thickness 0 = a pure 2D plane floating in space).
// -----------------------------------------------------------------------------
class Platform extends Mesh {
  constructor({
    position = [0, 0, 0], width = 4, depth = 4, tileSize = 1,
    fill2 = null, thickness = 0, sideFill = null, ...style
  } = {}) {
    // depthBias -0.75: platforms sort slightly *behind* things standing on them,
    // which hides the classic painter's-algorithm glitch at the player's feet.
    super([], normalizeStyle(style, { fill: "#5a8", depthBias: -0.75 }));
    this.position = Point.from(position);
    this.width = width;
    this.depth = depth;

    const hx = width / 2, hz = depth / 2;
    const nx = Math.max(1, Math.round(width / tileSize));
    const nz = Math.max(1, Math.round(depth / tileSize));
    const altStyle = fill2 ? normalizeStyle({ ...this.style, fill: fill2 }) : null;

    // Top surface, counter-clockwise when seen from above.
    const top = subdivideQuad(
      new Point(-hx, 0, -hz), new Point(-hx, 0, hz), new Point(hx, 0, hz), new Point(hx, 0, -hz), nx, nz
    );
    for (const t of top) {
      const face = { points: t.points };
      if (altStyle && (t.i + t.j) % 2) face.style = altStyle;
      this.faces.push(face);
    }

    if (thickness > 0) {
      const sideStyle = normalizeStyle({ ...this.style, fill: sideFill || this.style.fill, cull: true });
      const b = -thickness;
      // Side wall from bottom edge a→c (seen from outside, a is bottom-left).
      const side = (ax, az, cx, cz, length) => {
        const n = Math.max(1, Math.round(length / tileSize));
        const quads = subdivideQuad(
          new Point(ax, b, az), new Point(cx, b, cz), new Point(cx, 0, cz), new Point(ax, 0, az), 1, n
        );
        for (const s of quads) this.faces.push({ points: s.points, style: sideStyle });
      };
      side(-hx, hz, hx, hz, width);    // front (+z)
      side(hx, -hz, -hx, -hz, width);  // back (-z)
      side(hx, hz, hx, -hz, depth);    // right (+x)
      side(-hx, -hz, -hx, hz, depth);  // left (-x)
      this.faces.push({ // bottom
        points: [new Point(-hx, b, -hz), new Point(hx, b, -hz), new Point(hx, b, hz), new Point(-hx, b, hz)],
        style: sideStyle,
      });
    }
  }

  /** Axis-aligned bounds of the top surface, for collision. (Ignores rotation.) */
  get bounds() {
    const p = this.position;
    return {
      minX: p.x - this.width / 2, maxX: p.x + this.width / 2,
      minZ: p.z - this.depth / 2, maxZ: p.z + this.depth / 2,
      top: p.y,
    };
  }

  /** True if (x, z) is directly above/below the platform's top surface. */
  contains(x, z) {
    const b = this.bounds;
    return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
  }
}

// -----------------------------------------------------------------------------
// Color helper (for shading). Any CSS color works.
// -----------------------------------------------------------------------------
const _colorCache = new Map();
let _colorCtx = null;
function parseColor(css) {
  let c = _colorCache.get(css);
  if (c) return c;
  if (!_colorCtx) _colorCtx = document.createElement("canvas").getContext("2d");
  _colorCtx.fillStyle = "#000";
  _colorCtx.fillStyle = css; // browser normalizes to "#rrggbb" or "rgba(r, g, b, a)"
  const s = _colorCtx.fillStyle;
  if (s[0] === "#") {
    c = { r: parseInt(s.slice(1, 3), 16), g: parseInt(s.slice(3, 5), 16), b: parseInt(s.slice(5, 7), 16), a: 1 };
  } else {
    const m = s.match(/[\d.]+/g).map(Number);
    c = { r: m[0], g: m[1], b: m[2], a: m[3] ?? 1 };
  }
  _colorCache.set(css, c);
  return c;
}

// -----------------------------------------------------------------------------
// Scene — holds shapes and draws them from a camera.
//
// Retained mode:  scene.add(new Platform({...}))   — drawn every frame
// Pen mode:       scene.beginPath(); scene.moveTo(0,0,0); scene.lineTo(1,0,0);
//                 scene.lineTo(1,1,0); scene.closePath(); scene.fill("red");
//                 — like ctx; drawn on the NEXT drawFrom() call, then forgotten,
//                 so call it every frame (good for things that change).
// -----------------------------------------------------------------------------
class Scene {
  /**
   * options.renderer: "webgl" (default; correct overlaps via a depth buffer)
   *                   or "canvas" (the original Canvas 2D painter's renderer).
   * Falls back to "canvas" if WebGL isn't available.
   *
   * scene.ctx is always a 2D context for HUD text etc. drawn AFTER drawFrom().
   * With WebGL it belongs to a transparent canvas laid over the 3D canvas.
   */
  constructor(canvas, options = {}) {
    this.canvas = canvas || document.querySelector("canvas");
    this.thingsToDraw = [];

    this.renderer = "canvas";
    if ((options.renderer || "webgl") === "webgl") {
      try {
        this._webgl = new WebGLRenderer(this.canvas);
        this.ctx = this._webgl.overlayCtx;
        this.renderer = "webgl";
      } catch (e) {
        console.warn("WebGL unavailable, using the Canvas 2D renderer.", e);
      }
    }
    if (this.renderer === "canvas") this.ctx = this.canvas.getContext("2d");

    this.background = "#87ceeb";       // null = transparent
    this.shading = true;               // simple directional light; false = flat colors
    this.lightDirection = new Point(0.5, 1, 0.3).normalize(); // points TOWARD the light
    this.ambient = 0.5;                // brightness of faces facing away from the light
    this.fixSeams = true;              // canvas renderer: hides hairline gaps between tiles

    this._frameFaces = [];  // pen-mode shapes for the next frame
    this._subpaths = [];
    this._current = null;
  }

  add(...things) { this.thingsToDraw.push(...things); return things[0]; }
  remove(thing) {
    const i = this.thingsToDraw.indexOf(thing);
    if (i >= 0) this.thingsToDraw.splice(i, 1);
  }
  clear() { this.thingsToDraw.length = 0; }
  /** Removes a mesh and frees its GPU memory (use for things that won't come back). */
  dispose(thing) {
    this.remove(thing);
    if (this._webgl && thing instanceof Mesh) this._webgl.dispose(thing);
  }

  /** Same as camera.orbitalControls(scene.canvas, options). */
  orbitalControls(camera, options) {
    return camera.orbitalControls(this.canvas, options);
  }

  /**
   * Enters/leaves fullscreen. While fullscreen the canvas is resized to fill
   * the screen (not just stretched); its old size comes back on exit.
   * Must be called from a user action (key press, click).
   */
  toggleFullscreen() {
    if (document.fullscreenElement) return document.exitFullscreen();
    const canvas = this.canvas;
    // With WebGL, fullscreen the wrapper so the HUD overlay comes along.
    const el = this._webgl ? canvas.parentElement : canvas;

    if (!this._fullscreenSetup) {
      this._fullscreenSetup = true;
      const saved = { w: canvas.width, h: canvas.height, cssW: canvas.style.width, cssH: canvas.style.height };
      const fit = () => {
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
      };
      document.addEventListener("fullscreenchange", () => {
        if (document.fullscreenElement === el) {
          canvas.style.width = "100%";
          canvas.style.height = "100%";
          fit();
        } else {
          canvas.width = saved.w;
          canvas.height = saved.h;
          canvas.style.width = saved.cssW;
          canvas.style.height = saved.cssH;
        }
      });
      window.addEventListener("resize", () => { if (document.fullscreenElement === el) fit(); });
    }
    return el.requestFullscreen();
  }

  // ---- pen API -------------------------------------------------------------
  beginPath() { this._subpaths = []; this._current = null; }
  moveTo(x, y, z) {
    this._current = [Point.from(x, y, z)];
    this._subpaths.push(this._current);
  }
  lineTo(x, y, z) {
    if (!this._current) return this.moveTo(x, y, z);
    this._current.push(Point.from(x, y, z));
  }
  closePath() { if (this._current) this._current.closed = true; }

  /** Fills every subpath (≥3 points) of the current path. style: color or style object. */
  fill(style) {
    const s = normalizeStyle(style);
    if (!s.fill) s.fill = "#000";
    for (const sp of this._subpaths) {
      if (sp.length >= 3) this._frameFaces.push({ points: sp.slice(), style: s, closed: true });
    }
  }

  /** Outlines every subpath of the current path. style: color or style object. */
  stroke(style) {
    const s = normalizeStyle(typeof style === "string" ? { stroke: style } : style, { stroke: "#000" });
    for (const sp of this._subpaths) {
      const n = sp.length;
      const segs = sp.closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        this._frameFaces.push({ points: [sp[i], sp[(i + 1) % n]], style: s, closed: false });
      }
    }
  }

  // ---- rendering -----------------------------------------------------------
  drawFrom(camera) {
    camera.update();
    if (this.renderer === "webgl") {
      const dynamic = [];
      const meshes = [];
      for (const thing of this.thingsToDraw) {
        if (thing.visible === false) continue;
        if (thing instanceof Mesh) meshes.push(thing);
        else for (const f of thing.getFaces()) dynamic.push(f);
      }
      for (const f of this._frameFaces) dynamic.push(f);
      this._frameFaces = [];
      this._webgl.render(this, camera, meshes, dynamic);
      return;
    }
    this._drawCanvas2D(camera);
  }

  // The original painter's-algorithm renderer (renderer: "canvas").
  _drawCanvas2D(camera) {
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height;

    if (this.background) {
      ctx.fillStyle = this.background;
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.clearRect(0, 0, W, H);
    }

    const faces = [];
    for (const thing of this.thingsToDraw) {
      if (thing.visible === false) continue;
      for (const f of thing.getFaces()) faces.push(f);
    }
    for (const f of this._frameFaces) faces.push(f);
    this._frameFaces = [];

    const camPos = camera.position, R = camera.right, U = camera.up, F = camera.forward;
    const near = camera.near, fl = camera.focalLength(H), cx = W / 2, cy = H / 2;
    const L = this.lightDirection;
    const drawList = [];

    for (const face of faces) {
      const pts = face.points, style = face.style, n = pts.length;
      if (n < 2) continue;

      // Normal (Newell's method) — needed for culling and shading.
      let normal = null;
      if (face.closed && (style.cull || (this.shading && style.shade))) {
        let nx = 0, ny = 0, nz = 0;
        for (let i = 0; i < n; i++) {
          const a = pts[i], b = pts[(i + 1) % n];
          nx += (a.y - b.y) * (a.z + b.z);
          ny += (a.z - b.z) * (a.x + b.x);
          nz += (a.x - b.x) * (a.y + b.y);
        }
        const len = Math.hypot(nx, ny, nz) || 1;
        normal = { x: nx / len, y: ny / len, z: nz / len };
        if (style.cull) {
          const p = pts[0];
          if ((camPos.x - p.x) * normal.x + (camPos.y - p.y) * normal.y + (camPos.z - p.z) * normal.z <= 0) continue;
        }
      }

      // World → camera space.
      let cam = new Array(n), zSum = 0, behind = 0;
      for (let i = 0; i < n; i++) {
        const p = pts[i];
        const dx = p.x - camPos.x, dy = p.y - camPos.y, dz = p.z - camPos.z;
        const z = dx * F.x + dy * F.y + dz * F.z;
        cam[i] = { x: dx * R.x + dy * R.y + dz * R.z, y: dx * U.x + dy * U.y + dz * U.z, z };
        zSum += z;
        if (z < near) behind++;
      }
      if (behind === n) continue;
      if (behind) cam = clipNear(cam, near, face.closed);
      if (cam.length < 2) continue;

      // Camera space → screen.
      const screen = new Array(cam.length);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < cam.length; i++) {
        const c = cam[i];
        const x = cx + (c.x * fl) / c.z, y = cy - (c.y * fl) / c.z;
        screen[i] = { x, y };
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (maxX < 0 || minX > W || maxY < 0 || minY > H) continue; // off screen

      let fill = style.fill;
      if (fill && normal && this.shading && style.shade) {
        const c = parseColor(fill);
        let d = normal.x * L.x + normal.y * L.y + normal.z * L.z;
        d = style.cull ? Math.max(0, d) : Math.abs(d);
        const k = this.ambient + (1 - this.ambient) * d;
        fill = `rgba(${(c.r * k) | 0},${(c.g * k) | 0},${(c.b * k) | 0},${c.a})`;
      }

      drawList.push({ screen, key: zSum / n - style.depthBias, fill, style, closed: face.closed });
    }

    // Painter's algorithm: draw far things first, near things on top.
    drawList.sort((a, b) => b.key - a.key);

    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const d of drawList) {
      const s = d.screen;
      ctx.beginPath();
      ctx.moveTo(s[0].x, s[0].y);
      for (let i = 1; i < s.length; i++) ctx.lineTo(s[i].x, s[i].y);
      if (d.closed) {
        ctx.closePath();
        if (d.fill) {
          ctx.fillStyle = d.fill;
          ctx.fill();
          if (this.fixSeams && !d.style.stroke && parseColor(d.style.fill).a === 1) {
            ctx.strokeStyle = d.fill;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }
      if (d.style.stroke) {
        ctx.strokeStyle = d.style.stroke;
        ctx.lineWidth = d.style.lineWidth;
        ctx.stroke();
      }
    }
  }
}

// Clips camera-space points against the near plane (keeps z >= near).
function clipNear(pts, near, closed) {
  const cut = (a, b) => {
    const t = (near - a.z) / (b.z - a.z);
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: near };
  };
  if (!closed) {
    let [a, b] = pts;
    if (a.z < near) a = cut(a, b);
    if (b.z < near) b = cut(b, a);
    return [a, b];
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const aIn = a.z >= near, bIn = b.z >= near;
    if (aIn) out.push(a);
    if (aIn !== bIn) out.push(cut(a, b));
  }
  return out;
}

// =============================================================================
// OBJ loading (+ MTL colors). Blender: File ▸ Export ▸ Wavefront (.obj).
//
//   const model = await loadOBJ("Test.obj");   // also loads the .mtl it names
//   model.position.set(0, 1, 0);
//   scene.add(model);
//
// Colors come from, in order: the material's Base Color (MTL "Kd"), Blender
// vertex colors ("v x y z r g b", export with Geometry ▸ Colors), or options.fill.
//
// NOTE: browsers block fetch() from file:// pages, so serve the folder:
//   python3 -m http.server   → open http://localhost:8000
// (or use VS Code's "Live Server" extension). parseOBJ() works without a server.
// =============================================================================

/**
 * Loads an .obj (and its .mtl) and returns a Mesh.
 * options: fill, stroke, lineWidth, cull, shade (default style for the model),
 *          flip (reverse face winding — for inside-out exports),
 *          loadMaterials (default true),
 *          linearColors (default true: treat MTL colors as Blender's linear values).
 */
async function loadOBJ(url, options = {}) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`loadOBJ: could not load ${url} (${res.status})`);
  const text = await res.text();

  let materials = {};
  const mtlName = (text.match(/^mtllib\s+(.+)$/m) || [])[1];
  if (mtlName && options.loadMaterials !== false) {
    const mtlUrl = new URL(mtlName.trim(), new URL(url, location.href)).href;
    try {
      const mtlRes = await fetch(mtlUrl);
      if (mtlRes.ok) materials = parseMTL(await mtlRes.text(), { linear: options.linearColors !== false });
    } catch (e) {
      console.warn(`loadOBJ: could not load material file ${mtlUrl}`, e);
    }
  }
  // Texture: options.texture (url), or the first map_Kd in the .mtl. Each face
  // takes the image color at the center of its UVs (flat per-face color).
  let texUrl = options.texture;
  if (!texUrl && options.loadMaterials !== false) {
    const m = Object.values(materials).find((m) => m.image);
    if (m) texUrl = new URL(m.image, new URL(url, location.href)).href;
  }
  if (texUrl && options.texture !== false) {
    try {
      options = { ...options, textureData: await loadImagePixels(texUrl) };
    } catch (e) {
      console.warn(`loadOBJ: could not load texture ${texUrl}`, e);
    }
  }
  return parseOBJ(text, materials, options);
}

/** Loads an image and returns { width, height, data } (RGBA pixels). */
async function loadImagePixels(url) {
  const img = new Image();
  // Cache-bust so a re-exported texture shows up on a normal reload.
  img.src = url + (url.includes("?") ? "&" : "?") + "v=" + Date.now();
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  return { width: c.width, height: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data };
}

/**
 * Parses .mtl text into { materialName: { fill, image } }.
 * Blender writes Kd in *linear* color, so by default it's converted to sRGB to
 * match the color you picked in Blender. Pass { linear: false } to use it raw.
 */
function parseMTL(text, { linear = true } = {}) {
  const materials = {};
  let current = null;
  const toSRGB = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  const to255 = (v) => {
    let c = Math.min(1, Math.max(0, Number(v)));
    if (linear) c = toSRGB(c);
    return Math.round(c * 255);
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line[0] === "#") continue;
    const [key, ...rest] = line.split(/\s+/);
    if (key === "newmtl") {
      current = materials[rest.join(" ")] = { r: 200, g: 200, b: 200, a: 1, image: null };
    } else if (!current) {
      continue;
    } else if (key === "Kd") {
      [current.r, current.g, current.b] = rest.slice(0, 3).map(to255);
    } else if (key === "d") {
      current.a = Number(rest[0]);
    } else if (key === "Tr") {
      current.a = 1 - Number(rest[0]);
    } else if (key === "map_Kd") {
      current.image = rest[rest.length - 1]; // texture file name, for phase 2
    }
  }
  for (const m of Object.values(materials)) m.fill = `rgba(${m.r},${m.g},${m.b},${m.a})`;
  return materials;
}

/** Parses .obj text into a Mesh. materials comes from parseMTL (optional). */
function parseOBJ(text, materials = {}, options = {}) {
  const { flip = false, loadMaterials, linearColors, texture, textureData, ...style } = options;
  const mesh = new Mesh([], normalizeStyle(style, { fill: "#aaa", cull: false }));
  const verts = [], colors = [], uvs = [];
  const styleCache = {};
  let material = null;

  const index = (i, length) => (i < 0 ? length + i : i - 1); // OBJ is 1-based; negatives count back

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line[0] === "#") continue;
    const parts = line.split(/\s+/);
    const key = parts[0];

    if (key === "v") {
      verts.push(new Point(+parts[1], +parts[2], +parts[3]));
      colors.push(parts.length >= 7 ? [+parts[4], +parts[5], +parts[6]] : null);
    } else if (key === "vt") {
      uvs.push([+parts[1], +parts[2]]);
    } else if (key === "usemtl") {
      material = materials[parts.slice(1).join(" ")] || null;
    } else if (key === "f") {
      const corners = parts.slice(1).map((c) => c.split("/"));
      const vi = corners.map((c) => index(+c[0], verts.length));
      if (flip) vi.reverse();

      const face = { points: vi.map((i) => verts[i].clone()) };
      if (corners[0][1]) {
        const ti = corners.map((c) => index(+c[1], uvs.length));
        if (flip) ti.reverse();
        face.uvs = ti.map((i) => uvs[i]); // kept for image mapping later
      }

      let fill = null;
      if (textureData && face.uvs) {
        const t = textureData;
        let u = 0, v = 0;
        for (const uv of face.uvs) { u += uv[0]; v += uv[1]; }
        u /= face.uvs.length; v /= face.uvs.length;
        const x = Math.min(t.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * t.width)));
        const y = Math.min(t.height - 1, Math.max(0, Math.floor((1 - (v - Math.floor(v))) * t.height)));
        const k = (y * t.width + x) * 4;
        fill = `rgb(${t.data[k]},${t.data[k + 1]},${t.data[k + 2]})`;
      } else if (material) {
        fill = material.fill;
      } else if (colors[vi[0]]) {
        // Average the vertex colors (they're 0..1 floats).
        const sum = [0, 0, 0];
        for (const i of vi) for (let k = 0; k < 3; k++) sum[k] += colors[i][k];
        const c = sum.map((s) => Math.round((s / vi.length) * 255));
        fill = `rgb(${c[0]},${c[1]},${c[2]})`;
      }
      if (fill) face.style = styleCache[fill] ||= normalizeStyle({ ...mesh.style, fill });
      mesh.faces.push(face);
    }
  }
  return mesh;
}

// =============================================================================
// WebGL renderer (the default). Same shapes, same API — but the GPU keeps a
// per-pixel depth buffer, so intersecting / overlapping faces always draw
// correctly. Meshes are uploaded to the GPU once (see Mesh.changed()).
//
// Draw order each frame:
//   1. opaque faces (any order — the depth buffer sorts them out)
//   2. outlines / lines (drawn as screen-space quads so lineWidth works)
//   3. transparent faces, sorted back to front
// depthBias and fixSeams only matter for the canvas renderer and are ignored here.
// =============================================================================

// Heat-vision palette: cold black/blue → purple → red → orange → yellow-white.
const _THERMAL_GLSL = `
vec3 thermalColor(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.02, 0.02, 0.08), c1 = vec3(0.12, 0.05, 0.45), c2 = vec3(0.65, 0.05, 0.45);
  vec3 c3 = vec3(0.95, 0.3, 0.05), c4 = vec3(1.0, 0.85, 0.2), c5 = vec3(1.0, 1.0, 0.92);
  if (t < 0.2) return mix(c0, c1, t / 0.2);
  if (t < 0.45) return mix(c1, c2, (t - 0.2) / 0.25);
  if (t < 0.65) return mix(c2, c3, (t - 0.45) / 0.2);
  if (t < 0.85) return mix(c3, c4, (t - 0.65) / 0.2);
  return mix(c4, c5, (t - 0.85) / 0.15);
}`;

const _FACE_VS = `
attribute vec3 aPos; attribute vec3 aNormal; attribute vec4 aColor; attribute float aMode;
uniform mat4 uModel, uViewProj; uniform mat3 uNormalMat;
uniform vec3 uLight; uniform float uAmbient, uShading, uThermal, uHeat, uFog;
varying vec4 vColor; varying float vDepth; varying float vFog;
${_THERMAL_GLSL}
void main() {
  gl_Position = uViewProj * uModel * vec4(aPos, 1.0);
  vDepth = 1.0 + max(gl_Position.w, 0.0);
  float fd = max(gl_Position.w, 0.0) * uFog;   // scene.fog: exp² falloff with distance
  vFog = 1.0 - exp(-fd * fd);
  float k = 1.0;
  if (uShading > 0.5 && aMode > 0.5) {         // aMode: 0 unshaded, 1 two-sided, 2 one-sided
    float d = dot(normalize(uNormalMat * aNormal), uLight);
    d = aMode > 1.5 ? max(d, 0.0) : abs(d);
    k = uAmbient + (1.0 - uAmbient) * d;
  }
  vColor = vec4(aColor.rgb * k, aColor.a);
  if (uThermal > 0.5) {
    // Heat vision: colour by how hot the object is; lights (unshaded) run hotter.
    float t = uHeat + (aMode < 0.5 ? 0.22 : 0.0) + (k - 0.7) * 0.12;
    vColor = vec4(thermalColor(t), aColor.a);
  }
}`;

const _LINE_VS = `
attribute vec3 aA; attribute vec3 aB; attribute vec3 aParams; attribute vec4 aColor;
uniform mat4 uModel, uView, uProj; uniform vec2 uViewport; uniform float uNear, uThermal, uHeat, uFog;
varying vec4 vColor; varying float vDepth; varying float vFog;
${_THERMAL_GLSL}
void main() {
  vColor = aColor;
  vFog = 0.0;
  if (uThermal > 0.5) vColor = vec4(thermalColor(uHeat * 0.85 + 0.05), aColor.a);
  vDepth = 1.0;
  vec4 a = uView * uModel * vec4(aA, 1.0), b = uView * uModel * vec4(aB, 1.0);
  if (a.z > -uNear && b.z > -uNear) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // behind camera
  if (a.z > -uNear) a = mix(a, b, (a.z + uNear) / (a.z - b.z));                          // clip to near plane
  if (b.z > -uNear) b = mix(b, a, (b.z + uNear) / (b.z - a.z));
  vec4 ca = uProj * a, cb = uProj * b;
  vec2 half_ = uViewport * 0.5;
  vec2 sa = ca.xy / ca.w * half_, sb = cb.xy / cb.w * half_;
  vec2 d = sb - sa; float len = length(d);
  vec2 dir = len > 1e-5 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float isEnd = aParams.x, side = aParams.y, w = aParams.z * 0.5;
  vec4 c = isEnd < 0.5 ? ca : cb;
  vec2 offset = nrm * side * w + dir * (isEnd < 0.5 ? -w : w);   // square caps join corners
  c.xy += offset / half_ * c.w;
  gl_Position = c;
  vDepth = 1.0 + max(c.w, 0.0);
  float fd = max(c.w, 0.0) * uFog;
  vFog = 1.0 - exp(-fd * fd);
}`;

const _FS = `
precision mediump float;
varying vec4 vColor; varying float vDepth; varying float vFog;
uniform vec3 uFogColor;
void main() { gl_FragColor = vec4(mix(vColor.rgb, uFogColor, vFog), vColor.a); }`;

// Logarithmic depth (when the GPU supports EXT_frag_depth): the normal depth
// buffer is very precise up close but coarse far away, so surfaces a few cm
// apart flicker at a distance (e.g. a floor plate just above a hull bottom).
// Storing log(distance) spreads the precision evenly — near and far both work.
// Faces are pushed back a hair so their outlines win, more where the face is
// seen edge-on (uSlope × how fast depth changes per pixel) — the same thing
// polygonOffset(1, 1) does for the plain depth buffer, which a shader that writes
// its own depth doesn't get.
const _FS_LOG = `#extension GL_EXT_frag_depth : enable
#extension GL_OES_standard_derivatives : enable
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec4 vColor; varying float vDepth; varying float vFog;
uniform float uLogC, uBias, uSlope;
uniform vec3 uFogColor;
void main() {
  gl_FragColor = vec4(mix(vColor.rgb, uFogColor, vFog), vColor.a);
  float d = log2(vDepth) * uLogC;
  gl_FragDepthEXT = d + uBias + uSlope * fwidth(d);
}`;

class WebGLRenderer {
  constructor(canvas) {
    const gl = canvas.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: false });
    if (!gl) throw new Error("WebGL not supported");
    this.gl = gl;
    this.canvas = canvas;

    // Transparent 2D canvas on top for HUD drawing (scene.ctx).
    const wrap = document.createElement("div");
    wrap.style.position = "relative";
    wrap.style.display = "inline-block";
    wrap.style.lineHeight = "0";
    canvas.parentNode.insertBefore(wrap, canvas);
    wrap.appendChild(canvas);
    const overlay = document.createElement("canvas");
    overlay.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;";
    wrap.appendChild(overlay);
    this.overlay = overlay;
    this.overlayCtx = overlay.getContext("2d");

    // Logarithmic depth if available (see _FS_LOG); otherwise the plain depth buffer.
    this.logDepth = !!gl.getExtension("EXT_frag_depth") && !!gl.getExtension("OES_standard_derivatives");
    const fs = this.logDepth ? _FS_LOG : _FS;
    this.faceProg = this._program(_FACE_VS, fs, ["aPos", "aNormal", "aColor", "aMode"]);
    this.lineProg = this._program(_LINE_VS, fs, ["aA", "aB", "aParams", "aColor"]);
    // A couple of depth-buffer steps: enough for outlines to win over their own faces.
    this.faceBias = 2 / Math.pow(2, gl.getParameter(gl.DEPTH_BITS) || 16);
    this.dynamicBuffer = gl.createBuffer();
    this.meshCache = new WeakMap();

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.polygonOffset(1, 1); // pushes faces back a hair so their outlines win
  }

  _program(vsSrc, fsSrc, attribs) {
    const gl = this.gl;
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    const p = { prog, attribs: {}, uniforms: {} };
    for (const a of attribs) p.attribs[a] = gl.getAttribLocation(prog, a);
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(prog, i).name;
      p.uniforms[name] = gl.getUniformLocation(prog, name);
    }
    return p;
  }

  // Binds interleaved float attributes: layout = [[name, size], ...].
  _bind(p, buffer, layout) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const stride = layout.reduce((s, [, n]) => s + n, 0) * 4;
    let offset = 0;
    for (const [name, size] of layout) {
      const loc = p.attribs[name];
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
      offset += size * 4;
    }
  }

  // ---- geometry building ---------------------------------------------------

  // Appends a face's triangles: per vertex pos(3) normal(3) color(4) mode(1).
  static pushFace(out, pts, normal, color, mode) {
    for (const [a, b, c] of triangulate(pts, normal)) {
      for (const p of [pts[a], pts[b], pts[c]]) {
        out.push(p.x, p.y, p.z, normal.x, normal.y, normal.z, color[0], color[1], color[2], color[3], mode);
      }
    }
  }

  // Appends a line segment as 6 vertices: A(3) B(3) params(3) color(4).
  static pushLine(out, a, b, color, width) {
    for (const [end, side] of [[0, -1], [0, 1], [1, 1], [0, -1], [1, 1], [1, -1]]) {
      out.push(a.x, a.y, a.z, b.x, b.y, b.z, end, side, width, color[0], color[1], color[2], color[3]);
    }
  }

  // Splits faces into opaque triangles, transparent faces, and line segments.
  static build(faces, shading) {
    const tris = [], lines = [], transparent = [];
    for (const f of faces) {
      const st = f.style, pts = f.points;
      if (f.closed && pts.length >= 3) {
        const normal = newellNormal(pts);
        if (st.fill) {
          const c = rgba01(st.fill);
          const mode = st.shade === false ? 0 : st.cull ? 2 : 1;
          if (c[3] < 1) transparent.push({ face: f, normal, color: c, mode });
          else WebGLRenderer.pushFace(tris, pts, normal, c, mode);
        }
      }
      if (st.stroke) {
        const c = rgba01(st.stroke);
        const n = pts.length, segs = f.closed ? n : n - 1;
        for (let i = 0; i < segs; i++) WebGLRenderer.pushLine(lines, pts[i], pts[(i + 1) % n], c, st.lineWidth || 1);
      }
    }
    return { tris, lines, transparent };
  }

  _meshData(mesh) {
    const gl = this.gl;
    let c = this.meshCache.get(mesh);
    const sig = mesh._version + "|" + mesh.faces.length + "|" + mesh.style.fill + "|" + mesh.style.stroke;
    if (c && c.sig === sig) return c;
    if (c) { gl.deleteBuffer(c.triBuf); gl.deleteBuffer(c.lineBuf); }

    const local = mesh.faces.map((f) => ({ points: f.points, style: f.style || mesh.style, closed: f.points.length > 2 }));
    const { tris, lines, transparent } = WebGLRenderer.build(local);
    c = { sig, transparent, triCount: tris.length / 11, lineCount: lines.length / 13 };
    c.triBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, c.triBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(tris), gl.STATIC_DRAW);
    c.lineBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, c.lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.STATIC_DRAW);
    this.meshCache.set(mesh, c);
    return c;
  }

  _upload(data) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dynamicBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    return this.dynamicBuffer;
  }

  // ---- frame ---------------------------------------------------------------

  render(scene, camera, meshes, dynamicFaces) {
    const gl = this.gl, canvas = this.canvas;
    const W = canvas.width, H = canvas.height;

    // Keep the HUD overlay matched to the canvas and clear it for this frame.
    if (this.overlay.width !== W || this.overlay.height !== H) {
      this.overlay.width = W;
      this.overlay.height = H;
    }
    this.overlayCtx.clearRect(0, 0, W, H);

    gl.viewport(0, 0, W, H);
    const bg = scene.background ? rgba01(scene.background) : [0, 0, 0, 0];
    gl.clearColor(bg[0], bg[1], bg[2], bg[3]);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const view = viewMatrix(camera);
    const proj = perspectiveMatrix(camera.fov, W / H, camera.near, camera.far);
    const viewProj = mul4(proj, view);
    const identity4 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const identity3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const L = scene.lightDirection;

    // Off-screen culling: a mesh with mesh.cullSphere = { center, radius } (world space)
    // is skipped when the sphere is behind the camera, outside the view or past camera.far.
    const planes = frustumPlanes(camera, W / H);
    const visible = meshes.filter((m) => {
      const cs = m.cullSphere;
      if (!cs) return true;
      for (const pl of planes) if (pl.n.x * cs.center.x + pl.n.y * cs.center.y + pl.n.z * cs.center.z - pl.d < -cs.radius) return false;
      return true;
    });
    // Sky meshes (mesh.sky = true): drawn first, behind everything, never fogged.
    const skyInfo = [], meshInfo = [];
    for (const m of visible) (m.sky ? skyInfo : meshInfo).push({ mesh: m, data: this._meshData(m), ...modelMatrices(m) });
    const dyn = WebGLRenderer.build(dynamicFaces);
    // Fog (scene.fog = { color, density }): exp² — density 1/1000 ≈ half hidden at 830 m.
    const fog = scene.fog && !scene.thermal ? scene.fog : null;
    const fogColor = fog ? rgba01(fog.color) : [0, 0, 0, 0], fogDensity = fog ? fog.density : 0;
    const fogOf = (mesh) => (mesh.fog === false ? 0 : fogDensity * (mesh.fogScale ?? 1));

    // 1. Opaque faces.
    const fp = this.faceProg, layoutF = [["aPos", 3], ["aNormal", 3], ["aColor", 4], ["aMode", 1]];
    gl.useProgram(fp.prog);
    gl.uniformMatrix4fv(fp.uniforms.uViewProj, false, viewProj);
    gl.uniform3f(fp.uniforms.uLight, L.x, L.y, L.z);
    gl.uniform1f(fp.uniforms.uAmbient, scene.ambient);
    gl.uniform1f(fp.uniforms.uShading, scene.shading ? 1 : 0);
    const logC = 1 / Math.log2(camera.far + 1);
    gl.uniform1f(fp.uniforms.uLogC, logC);
    gl.uniform1f(fp.uniforms.uBias, this.faceBias);
    gl.uniform1f(fp.uniforms.uSlope, 1);
    // Heat vision (scene.thermal): each mesh is coloured by mesh.heat (0 cold … 1 hot).
    const thermal = scene.thermal ? 1 : 0;
    gl.uniform1f(fp.uniforms.uThermal, thermal);
    gl.uniform3f(fp.uniforms.uFogColor, fogColor[0], fogColor[1], fogColor[2]);
    if (skyInfo.length) this._drawSky(skyInfo, fp, layoutF, identity4, identity3);
    gl.disable(gl.BLEND);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    for (const m of meshInfo) {
      if (!m.data.triCount) continue;
      gl.uniform1f(fp.uniforms.uFog, fogOf(m.mesh));
      gl.uniformMatrix4fv(fp.uniforms.uModel, false, m.model);
      gl.uniform1f(fp.uniforms.uHeat, m.mesh.heat || 0);
      gl.uniformMatrix3fv(fp.uniforms.uNormalMat, false, m.normal);
      this._bind(fp, m.data.triBuf, layoutF);
      gl.drawArrays(gl.TRIANGLES, 0, m.data.triCount);
    }
    if (dyn.tris.length) {
      gl.uniform1f(fp.uniforms.uFog, fogDensity);
      gl.uniformMatrix4fv(fp.uniforms.uModel, false, identity4);
      gl.uniformMatrix3fv(fp.uniforms.uNormalMat, false, identity3);
      gl.uniform1f(fp.uniforms.uHeat, scene.dynamicHeat ?? 0.35);
      this._bind(fp, this._upload(dyn.tris), layoutF);
      gl.drawArrays(gl.TRIANGLES, 0, dyn.tris.length / 11);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);

    // 2. Lines (blended, they don't write depth).
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    const lp = this.lineProg, layoutL = [["aA", 3], ["aB", 3], ["aParams", 3], ["aColor", 4]];
    gl.useProgram(lp.prog);
    gl.uniformMatrix4fv(lp.uniforms.uView, false, view);
    gl.uniformMatrix4fv(lp.uniforms.uProj, false, proj);
    gl.uniform2f(lp.uniforms.uViewport, W, H);
    gl.uniform1f(lp.uniforms.uNear, camera.near);
    gl.uniform1f(lp.uniforms.uLogC, logC);
    gl.uniform1f(lp.uniforms.uBias, 0);
    gl.uniform1f(lp.uniforms.uSlope, 0);
    gl.uniform1f(lp.uniforms.uThermal, thermal);
    gl.uniform3f(lp.uniforms.uFogColor, fogColor[0], fogColor[1], fogColor[2]);
    for (const m of meshInfo) {
      if (!m.data.lineCount) continue;
      gl.uniform1f(lp.uniforms.uFog, fogOf(m.mesh));
      gl.uniformMatrix4fv(lp.uniforms.uModel, false, m.model);
      gl.uniform1f(lp.uniforms.uHeat, m.mesh.heat || 0);
      this._bind(lp, m.data.lineBuf, layoutL);
      gl.drawArrays(gl.TRIANGLES, 0, m.data.lineCount);
    }
    if (dyn.lines.length) {
      gl.uniform1f(lp.uniforms.uFog, fogDensity * 0.6); // snow / tracers: fade a bit slower
      gl.uniformMatrix4fv(lp.uniforms.uModel, false, identity4);
      gl.uniform1f(lp.uniforms.uHeat, scene.dynamicHeat ?? 0.35);
      this._bind(lp, this._upload(dyn.lines), layoutL);
      gl.drawArrays(gl.TRIANGLES, 0, dyn.lines.length / 13);
    }

    // 3. Transparent faces, back to front, in world space.
    const trans = dyn.transparent.slice();
    for (const m of meshInfo) {
      if (!m.data.transparent.length) continue;
      const toWorld = m.mesh.worldTransform();
      for (const t of m.data.transparent) {
        const points = t.face.points.map(toWorld);
        trans.push({ face: { points }, normal: newellNormal(points), color: t.color, mode: t.mode });
      }
    }
    if (trans.length) {
      const cp = camera.position, F = camera.forward;
      for (const t of trans) {
        let z = 0;
        for (const p of t.face.points) z += (p.x - cp.x) * F.x + (p.y - cp.y) * F.y + (p.z - cp.z) * F.z;
        t.depth = z / t.face.points.length;
      }
      trans.sort((a, b) => b.depth - a.depth);
      const data = [];
      for (const t of trans) WebGLRenderer.pushFace(data, t.face.points, t.normal, t.color, t.mode);
      gl.useProgram(fp.prog);
      gl.uniform1f(fp.uniforms.uFog, fogDensity);
      gl.uniform1f(fp.uniforms.uHeat, 0.8); // see-through things: glass, jets
      gl.uniformMatrix4fv(fp.uniforms.uModel, false, identity4);
      gl.uniformMatrix3fv(fp.uniforms.uNormalMat, false, identity3);
      this._bind(fp, this._upload(data), layoutF);
      gl.drawArrays(gl.TRIANGLES, 0, data.length / 11);
    }
    gl.depthMask(true);
  }

  // Sky meshes: no depth test or fog, drawn in the order added (opaque faces, then
  // see-through faces such as glows and light rays, in face order).
  _drawSky(skyInfo, fp, layoutF, identity4, identity3) {
    const gl = this.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.uniform1f(fp.uniforms.uFog, 0);
    for (const m of skyInfo) {
      gl.uniform1f(fp.uniforms.uHeat, m.mesh.heat || 0);
      if (m.data.triCount) {
        gl.disable(gl.BLEND);
        gl.uniformMatrix4fv(fp.uniforms.uModel, false, m.model);
        gl.uniformMatrix3fv(fp.uniforms.uNormalMat, false, m.normal);
        this._bind(fp, m.data.triBuf, layoutF);
        gl.drawArrays(gl.TRIANGLES, 0, m.data.triCount);
      }
      if (m.data.transparent.length) {
        gl.enable(gl.BLEND);
        const toWorld = m.mesh.worldTransform(), data = [];
        for (const t of m.data.transparent) {
          const points = t.face.points.map(toWorld);
          WebGLRenderer.pushFace(data, points, newellNormal(points), t.color, t.mode);
        }
        gl.uniformMatrix4fv(fp.uniforms.uModel, false, identity4);
        gl.uniformMatrix3fv(fp.uniforms.uNormalMat, false, identity3);
        this._bind(fp, this._upload(data), layoutF);
        gl.drawArrays(gl.TRIANGLES, 0, data.length / 11);
      }
    }
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
  }

  /** Frees a mesh's GPU buffers now (for meshes you throw away, e.g. streamed terrain). */
  dispose(mesh) {
    const c = this.meshCache.get(mesh);
    if (!c) return;
    this.gl.deleteBuffer(c.triBuf);
    this.gl.deleteBuffer(c.lineBuf);
    this.meshCache.delete(mesh);
  }
}

// The camera's 5 culling planes (left, right, top, bottom, far): { n, d }, inside where n·p ≥ d.
function frustumPlanes(camera, aspect) {
  const F = camera.forward, R = camera.right, U = camera.up, P = camera.position;
  const ty = Math.tan((camera.fov * DEG) / 2), tx = ty * aspect;
  const plane = (n) => { n = n.normalize(); return { n, d: n.dot(P) }; };
  return [
    plane(R.scale(-1).add(F.scale(tx))), plane(R.add(F.scale(tx))),
    plane(U.scale(-1).add(F.scale(ty))), plane(U.add(F.scale(ty))),
    { n: F.scale(-1), d: -(F.dot(P) + camera.far) },
  ];
}

// ---- small math helpers for the WebGL renderer --------------------------------

function rgba01(css) {
  const c = parseColor(css);
  return [c.r / 255, c.g / 255, c.b / 255, c.a];
}

function newellNormal(pts) {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    nx += (a.y - b.y) * (a.z + b.z);
    ny += (a.z - b.z) * (a.x + b.x);
    nz += (a.x - b.x) * (a.y + b.y);
  }
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

/** Splits a flat polygon into triangles (index triples). Handles concave shapes. */
function triangulate(pts, normal) {
  const n = pts.length;
  if (n === 3) return [[0, 1, 2]];
  // Flatten to 2D by dropping the normal's biggest axis.
  const ax = Math.abs(normal.x), ay = Math.abs(normal.y), az = Math.abs(normal.z);
  const [u, v] = az >= ax && az >= ay ? ["x", "y"] : ax >= ay ? ["y", "z"] : ["z", "x"];
  const P = pts.map((p) => [p[u], p[v]]);
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = P[i], b = P[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sign = area >= 0 ? 1 : -1;
  const cross = (a, b, c) =>
    ((P[b][0] - P[a][0]) * (P[c][1] - P[a][1]) - (P[b][1] - P[a][1]) * (P[c][0] - P[a][0])) * sign;

  const fan = (idx) => {
    const out = [];
    for (let i = 1; i < idx.length - 1; i++) out.push([idx[0], idx[i], idx[i + 1]]);
    return out;
  };
  const all = [...Array(n).keys()];
  let convex = true;
  for (let i = 0; i < n && convex; i++) if (cross((i + n - 1) % n, i, (i + 1) % n) < -1e-12) convex = false;
  if (convex) return fan(all);

  // Ear clipping for concave polygons.
  const idx = all, tris = [];
  const inside = (p, a, b, c) => {
    const s = (x, y, q) => ((P[y][0] - P[x][0]) * (q[1] - P[x][1]) - (P[y][1] - P[x][1]) * (q[0] - P[x][0])) * sign;
    return s(a, b, p) >= 0 && s(b, c, p) >= 0 && s(c, a, p) >= 0;
  };
  while (idx.length > 3) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length];
      if (cross(a, b, c) <= 1e-12) continue;
      let blocked = false;
      for (const j of idx) {
        if (j !== a && j !== b && j !== c && inside(P[j], a, b, c)) { blocked = true; break; }
      }
      if (blocked) continue;
      tris.push([a, b, c]);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) return tris.concat(fan(idx)); // degenerate leftovers
  }
  tris.push(idx);
  return tris;
}

// 4x4 matrices are column-major Float32Arrays (what WebGL expects).
function mul4(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  return out;
}

function viewMatrix(cam) {
  const R = cam.right, U = cam.up, F = cam.forward, P = cam.position;
  return new Float32Array([
    R.x, U.x, -F.x, 0,
    R.y, U.y, -F.y, 0,
    R.z, U.z, -F.z, 0,
    -(R.x * P.x + R.y * P.y + R.z * P.z), -(U.x * P.x + U.y * P.y + U.z * P.z), F.x * P.x + F.y * P.y + F.z * P.z, 1,
  ]);
}

function perspectiveMatrix(fovDeg, aspect, near, far) {
  const f = 1 / Math.tan((fovDeg * DEG) / 2);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ]);
}

// Model matrix (translate · rotZ · rotY · rotX · scale) and its normal matrix,
// matching Mesh.worldTransform().
function modelMatrices(mesh) {
  const R = mesh.rotation, S = mesh.scale, P = mesh.position;
  const cx = Math.cos(R.x * DEG), sx = Math.sin(R.x * DEG);
  const cy = Math.cos(R.y * DEG), sy = Math.sin(R.y * DEG);
  const cz = Math.cos(R.z * DEG), sz = Math.sin(R.z * DEG);
  const m3 = (a, b) => {
    const o = new Array(9);
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    return o;
  };
  const A = m3([cz, -sz, 0, sz, cz, 0, 0, 0, 1], m3([cy, 0, sy, 0, 1, 0, -sy, 0, cy], [1, 0, 0, 0, cx, -sx, 0, sx, cx]));
  const sc = [S.x, S.y, S.z];
  const model = new Float32Array(16), normal = new Float32Array(9);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) {
      model[c * 4 + r] = A[r * 3 + c] * sc[c];
      normal[c * 3 + r] = A[r * 3 + c] / (sc[c] || 1);
    }
  model[12] = P.x; model[13] = P.y; model[14] = P.z; model[15] = 1;
  return { model, normal };
}
