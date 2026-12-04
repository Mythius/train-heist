// =============================================================================
// ship-test.js — fly the tiltrotor and catch the train (open /ship-test.html).
// World: test-world.js. Click to grab the mouse.
//   Mouse: turn + look up/down    W/S: forward/back    A/D: slide sideways
//   Space/Shift: up/down    Q: boost    V: cockpit/chase view    R: restart
// =============================================================================

// Start behind the train, out over the drop, pointing the way it's going.
function spawnShip() {
  const f = track.frameAt(train.distance - 260);
  const out = new Point(f.baseRight.x, 0, f.baseRight.z).normalize().scale(side === "left" ? 1 : -1);
  const pos = f.position.add(out.scale(45)).add(new Point(0, 35, 0));
  return { position: pos, yaw: Math.atan2(-f.forward.x, -f.forward.z) / DEG };
}
const ship = new Ship(spawnShip());
ship.addTo(scene);
const camera = new FreeCamera();
if (params.get("view") === "cockpit") ship.setView("cockpit");

// ---- collisions: rock (cliff + ground) and the train's cars ----
const rock = meshProbe([cliff, ground]);
const DIRS = [];
for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
  [1, 0, 1], [1, 0, -1], [-1, 0, 1], [-1, 0, -1]]) DIRS.push(new Point(x, y, z).normalize());

function collide(pos, r) {
  let p = pos, moved = false;
  for (const d of DIRS) {
    const hit = rock(p, d, r);
    if (hit != null && hit < r) { p = p.sub(d.scale(r - hit)); moved = true; }
  }
  // Train cars as boxes (in each car's own frame): push out along the shallowest side.
  for (const car of train.cars) {
    const F = car.forward, U = car.up, S = F.cross(U);
    const rel = p.sub(car.position);
    const x = rel.dot(F), y = rel.dot(U), z = rel.dot(S);
    const hx = car.length / 2 + r, y0 = -1.2 - r, y1 = 6.4 + r, hz = 2.2 + r;
    if (Math.abs(x) < hx && y > y0 && y < y1 && Math.abs(z) < hz) {
      const pens = [[hx - Math.abs(x), F.scale(Math.sign(x) || 1)], [y1 - y, U], [y - y0, U.scale(-1)], [hz - Math.abs(z), S.scale(Math.sign(z) || 1)]];
      pens.sort((a, b) => a[0] - b[0]);
      p = p.add(pens[0][1].scale(pens[0][0]));
      moved = true;
    }
  }
  return moved ? p : null;
}

// ---- input ----
const keys = {};
let mouseTurn = 0;
addEventListener("keydown", (e) => {
  keys[e.code] = true;
  if (e.code === "Space") e.preventDefault();
  if (e.code === "KeyV") ship.setView(ship.view === "cockpit" ? "chase" : "cockpit");
  if (e.code === "KeyR") {
    const s = spawnShip();
    ship.position = s.position; ship.yaw = s.yaw; ship.velocity = new Point(0, 0, 0);
    ship._yawRate = 0; ship._pendingYaw = 0; ship._stick = { forward: 0, strafe: 0, lift: 0 };
  }
  if (e.code === "KeyF") scene.toggleFullscreen();
});
addEventListener("keyup", (e) => { keys[e.code] = false; });
canvas.addEventListener("click", () => { if (document.pointerLockElement !== canvas) canvas.requestPointerLock(); });
document.addEventListener("mousemove", (e) => {
  if (document.pointerLockElement !== canvas) return;
  mouseTurn -= e.movementX * 0.12;
  ship.lookPitch = Math.max(-70, Math.min(50, ship.lookPitch - e.movementY * 0.12));
});

// ---- loop ----
let last = performance.now(), fps = 60;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;

  train.update(dt);
  const k = (c) => (keys[c] ? 1 : 0);
  ship.update(dt, {
    forward: k("KeyW") - k("KeyS"),
    strafe: k("KeyD") - k("KeyA"),
    lift: k("Space") - (k("ShiftLeft") || k("ShiftRight")),
    turn: k("ArrowLeft") - k("ArrowRight"),
    boost: k("KeyQ"),
    mouseTurn,
  }, collide);
  mouseTurn = 0;

  ship.cameraView(camera);
  drawSnow(camera, dt);
  scene.drawFrom(camera);
  drawHud(dt);
  requestAnimationFrame(frame);
}

// ---- HUD ----
function drawHud() {
  const ctx = scene.ctx, W = canvas.width, H = canvas.height;

  // Nearest train car + how fast we're closing on it.
  let near = null, nearD = Infinity;
  for (const car of train.cars) {
    const d = car.position.sub(ship.position).length();
    if (d < nearD) { nearD = d; near = car; }
  }
  const trainVel = train.cars[0].forward.scale(train.speed);
  const toTrain = near.position.sub(ship.position).normalize();
  const closing = ship.velocity.sub(trainVel).dot(toTrain);

  ctx.font = "14px monospace";
  ctx.fillStyle = "rgba(10,14,20,0.55)";
  ctx.fillRect(10, 10, 390, 150);
  ctx.fillStyle = "#e8f6ff";
  const lines = [
    `Speed ${(ship.velocity.length() * 3.6).toFixed(0)} km/h   train ${(train.speed * 3.6).toFixed(0)} km/h`,
    `Height ${ship.position.y.toFixed(0)} m   engines ${ship.tilt.toFixed(0)}°`,
    `Train ${nearD.toFixed(0)} m away   closing ${(closing * 3.6).toFixed(0)} km/h`,
    `${fps.toFixed(0)} fps   view: ${ship.view}`,
    `Mouse turn/look  W/S fwd/back  A/D slide`,
    `Space/Shift up/down  Q boost  V view  R restart`,
  ];
  lines.forEach((t, i) => ctx.fillText(t, 20, 32 + i * 21));

  // Marker on the nearest car.
  const p = camera.project(near.position.add(near.up.scale(3)), W, H);
  if (p) {
    const s = Math.max(14, Math.min(60, 1800 / Math.max(1, p.depth)));
    ctx.strokeStyle = "#ffb43a";
    ctx.lineWidth = 2;
    ctx.strokeRect(p.x - s, p.y - s, s * 2, s * 2);
    ctx.fillStyle = "#ffb43a";
    ctx.fillText(`${near.type} ${nearD.toFixed(0)} m`, p.x - s, p.y - s - 6);
  }

  // Crosshair.
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 7, H / 2); ctx.lineTo(W / 2 + 7, H / 2);
  ctx.moveTo(W / 2, H / 2 - 7); ctx.lineTo(W / 2, H / 2 + 7);
  ctx.stroke();

  if (document.pointerLockElement !== canvas && !params.has("nolock")) {
    ctx.fillStyle = "rgba(10,16,26,0.7)";
    ctx.fillRect(0, H / 2 - 50, W, 100);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.font = "700 28px sans-serif";
    ctx.fillText("Click to fly", W / 2, H / 2 - 12);
    ctx.font = "16px sans-serif";
    ctx.fillText("Esc releases the mouse", W / 2, H / 2 + 22);
    ctx.textAlign = "left";
  }
}

requestAnimationFrame(frame);
