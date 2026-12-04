// =============================================================================
// crew-test.js — walk on the moving train in magnetic boots (open /crew-test.html).
// World: test-world.js. Click to grab the mouse.
//   Mouse: look    W/A/S/D: walk    Shift: run    Space: jump
//   V: first / third person    R: back onto the train    F: fullscreen
// URL: ?at=330 puts the train just before the upside-down section, ?car=3 picks a car.
// =============================================================================

const crew = new CrewMember({ train, solid: meshProbe([cliff, ground]) });
crew.addTo(scene);
const startCar = Math.min(train.cars.length - 1, Number(params.get("car") ?? 2));
crew.placeOnCar(startCar, 0, 0);
if (params.get("view") === "third") crew.view = "third";
const camera = new FreeCamera();

// ---- input ----
const keys = {};
let jumpPressed = false;
addEventListener("keydown", (e) => {
  if (!keys[e.code] && e.code === "Space") jumpPressed = true;
  keys[e.code] = true;
  if (e.code === "Space") e.preventDefault();
  if (e.code === "KeyV") crew.view = crew.view === "first" ? "third" : "first";
  if (e.code === "KeyR") crew.placeOnCar(startCar, 0, 0);
  if (e.code === "KeyF") scene.toggleFullscreen();
});
addEventListener("keyup", (e) => { keys[e.code] = false; });
canvas.addEventListener("click", () => { if (document.pointerLockElement !== canvas) canvas.requestPointerLock(); });
document.addEventListener("mousemove", (e) => {
  if (document.pointerLockElement !== canvas) return;
  crew.turnHead(-e.movementX * 0.12, -e.movementY * 0.12);
});

// ---- loop ----
let last = performance.now(), fps = 60;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;

  train.update(dt);
  const k = (c) => (keys[c] ? 1 : 0);
  crew.update(dt, {
    forward: k("KeyW") - k("KeyS"),
    strafe: k("KeyD") - k("KeyA"),
    run: k("ShiftLeft") || k("ShiftRight"),
    jump: jumpPressed ? 1 : 0,
  });
  jumpPressed = false;

  crew.cameraView(camera);
  drawSnow(camera, dt);
  scene.drawFrom(camera);
  drawHud();
  requestAnimationFrame(frame);
}

// ---- HUD ----
function drawHud() {
  const ctx = scene.ctx, W = canvas.width, H = canvas.height;
  const car = crew.carObj;
  const where = crew.mode === "deck" ? `boots locked on the ${car.type} car (car ${crew.car + 1} of ${train.cars.length})`
    : crew.mode === "air" ? "in the air" : "on the rock";
  const upsideDown = car && car.up.y < 0 ? "   UPSIDE DOWN" : "";
  const tilt = car ? Math.acos(Math.max(-1, Math.min(1, car.up.y))) / DEG : 0;

  ctx.font = "14px monospace";
  ctx.fillStyle = "rgba(10,14,20,0.55)";
  ctx.fillRect(10, 10, 470, 130);
  ctx.fillStyle = "#e8f6ff";
  const lines = [
    `${where}`,
    `train ${(train.speed * 3.6).toFixed(0)} km/h   car tilt ${tilt.toFixed(0)}°${upsideDown}`,
    `${fps.toFixed(0)} fps   view: ${crew.view} person`,
    `Mouse look  W/A/S/D walk  Shift run  Space jump`,
    `V view  R back onto the train  F fullscreen`,
  ];
  lines.forEach((t, i) => ctx.fillText(t, 20, 32 + i * 21));

  // Crosshair.
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 7, H / 2); ctx.lineTo(W / 2 + 7, H / 2);
  ctx.moveTo(W / 2, H / 2 - 7); ctx.lineTo(W / 2, H / 2 + 7);
  ctx.stroke();

  const banner = (title, sub) => {
    ctx.fillStyle = "rgba(10,16,26,0.7)";
    ctx.fillRect(0, H / 2 - 50, W, 100);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.font = "700 28px sans-serif";
    ctx.fillText(title, W / 2, H / 2 - 12);
    ctx.font = "16px sans-serif";
    ctx.fillText(sub, W / 2, H / 2 + 22);
    ctx.textAlign = "left";
  };
  if (crew.dead) banner("You fell", "Press R to get back on the train");
  else if (document.pointerLockElement !== canvas && !params.has("nolock")) banner("Click to play", "Esc releases the mouse");
}

requestAnimationFrame(frame);
