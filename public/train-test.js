// =============================================================================
// train-test.js — watch the train (open /train-test.html). World: test-world.js.
// URL options: ?at=360&car=2&paused&zoom=40&angle=20
// =============================================================================

// -----------------------------------------------------------------------------
// Camera, controls, HUD.
// -----------------------------------------------------------------------------
const camera = new Camera();
camera.orbitDistance = Number(params.get("zoom")) || 45;
camera.updownAngleDegrees = -12;
camera.orbitalControls(canvas, { maxDistance: 1500 });

let focus = Math.max(0, Math.min(train.cars.length - 1, (Number(params.get("car")) || 1) - 1));
let paused = params.has("paused"), spin = false;

// Start the camera out over the drop, a little ahead of the watched car, looking back at it.
{
  const car = train.cars[focus];
  const f = track.frameAt(car.centerDistance);
  const out = new Point(f.baseRight.x, 0, f.baseRight.z).normalize().scale(side === "left" ? 1 : -1);
  const dir = out.scale(0.8).add(new Point(f.forward.x, 0, f.forward.z).normalize().scale(0.6));
  camera.orbitAngle = Math.atan2(dir.x, dir.z) / DEG + (Number(params.get("angle")) || 0);
}

addEventListener("keydown", (e) => {
  if (e.code === "Space") { paused = !paused; e.preventDefault(); }
  if (e.code === "ArrowUp") { train.speed = Math.min(90, train.speed + 4); e.preventDefault(); }
  if (e.code === "ArrowDown") { train.speed = Math.max(0, train.speed - 4); e.preventDefault(); }
  if (e.code === "KeyC") focus = (focus + 1) % train.cars.length;
  if (e.code === "KeyV") spin = !spin;
  if (e.code === "KeyF") scene.toggleFullscreen();
});

let last = performance.now(), fps = 60;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;

  if (!paused) train.update(dt);
  if (spin) camera.orbitAngle += 6 * dt;

  const car = train.cars[focus];
  camera.focusPoint.copy(car.position.add(car.up.scale(3)));

  drawSnow(camera, dt, paused);

  scene.drawFrom(camera);

  // HUD
  const ctx = scene.ctx, eng = track.frameAt(train.distance);
  ctx.font = "14px monospace";
  ctx.fillStyle = "rgba(10,14,20,0.55)";
  ctx.fillRect(10, 10, 360, 128);
  ctx.fillStyle = "#e8f6ff";
  const lines = [
    `Speed ${(train.speed * 3.6).toFixed(0)} km/h   ${paused ? "[PAUSED]" : ""}`,
    `Watching car ${focus + 1}/${train.cars.length}: ${car.type}`,
    `Engine roll ${eng.roll.toFixed(0)}°  lean ${eng.lean.toFixed(0)}°  mount: ${(track.mountAt(train.distance) || {}).type}`,
    `Track ${(track.length / 1000).toFixed(2)} km   ${fps.toFixed(0)} fps`,
    `Drag: orbit  Wheel: zoom  C: next car`,
    `Up/Down: speed  Space: pause  V: spin  F: full`,
  ];
  lines.forEach((t, i) => ctx.fillText(t, 20, 32 + i * 19));

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
