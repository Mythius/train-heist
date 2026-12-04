// =============================================================================
// crew-test.js — walk on the moving train in magnetic boots (open /crew-test.html).
// World: test-world.js. Click to grab the mouse.
//   Mouse: look    W/A/S/D: walk    Shift: run    Space: jump    Right-click / G: grapple
//   V: first / third person    R: back onto the train    F: fullscreen
// URL: ?at=330 puts the train just before the upside-down section, ?car=3 picks a car.
// =============================================================================

const carPlatforms = makeCarPlatforms(train);
const crew = new CrewMember({ platforms: carPlatforms, solid: meshProbe([cliff, ground, hill]), cloth: params.get("cloth") || "halfcape" });
crew.orbit = true;
const helmet = new Helmet(scene, canvas);
crew.addTo(scene);
const startCar = Math.min(train.cars.length - 1, Number(params.get("car") ?? 2));
crew.placeOn(carPlatforms[startCar]);
if (params.get("view") === "third") crew.view = "third";
const camera = new FreeCamera();

// ---- input ----
const keys = {};
let jumpPressed = false;
function enterGame() {
  if (!document.fullscreenElement) { const r = scene.toggleFullscreen(); if (r && r.catch) r.catch(() => {}); }
  canvas.requestPointerLock();
}
addEventListener("keydown", (e) => {
  if (e.code === "F1") { e.preventDefault(); crew.placeOn(carPlatforms[startCar]); return; }
  if (e.code === "F2") { // top of the ski hill, skis on
    e.preventDefault(); crew.grapple = null; crew.plat = null; crew._frame = null; crew.dead = false;
    crew.mode = "air"; crew._airTime = 1; crew.velocity = new Point(0, 0, 0);
    crew.position = HILL.top.position; crew.look = HILL.top.forward; crew.camLook = HILL.top.forward; crew.skis = true; return;
  }
  if (e.code === "KeyK" && !e.repeat) crew.toggleSkis();
  if (e.code === "Escape") { if (document.fullscreenElement) document.exitFullscreen(); else enterGame(); }
  if (!keys[e.code] && e.code === "Space") jumpPressed = true;
  keys[e.code] = true;
  if (e.code === "Space") e.preventDefault();
  if (e.code === "KeyV") crew.view = crew.view === "first" ? "third" : "first";
  if (e.code === "KeyG") crew.fireGrapple();
  if (e.code === "KeyL" && !e.repeat && crew.view === "first") helmet.cycle();
  if (e.code === "KeyB" && !e.repeat) crew.setCloth(CLOTH_STYLES[(CLOTH_STYLES.indexOf(crew.rig.clothStyle) + 1) % CLOTH_STYLES.length]);
  if (e.code === "KeyF") scene.toggleFullscreen();
});
addEventListener("keyup", (e) => { keys[e.code] = false; });
canvas.addEventListener("mousedown", (e) => {
  if (document.pointerLockElement !== canvas) { enterGame(); return; }
  if (e.button === 2) crew.fireGrapple();
});
canvas.addEventListener("wheel", (e) => { e.preventDefault(); crew.zoom(Math.sign(e.deltaY)); }, { passive: false });
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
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
    crouch: k("KeyC"),
  });
  jumpPressed = false;

  crew.cameraView(camera);
  helmet.apply(crew.view === "first" && !crew.dead, dt);
  drawSnow(camera, dt);
  drawGrapple(crew);
  scene.drawFrom(camera);
  drawHud();
  requestAnimationFrame(frame);
}

// ---- grapple line ----
function drawGrapple(c) {
  const line = c.grappleLine();
  if (!line) return;
  scene.beginPath();
  scene.moveTo(line[0].x, line[0].y, line[0].z);
  scene.lineTo(line[1].x, line[1].y, line[1].z);
  scene.stroke({ stroke: "#1b1f24", lineWidth: 3 });
}

// ---- HUD ----
function drawHud() {
  const ctx = scene.ctx, W = canvas.width, H = canvas.height;
  helmet.drawOverlay(ctx, W, H);
  const car = crew.plat && crew.plat.kind === "car" ? train.cars[crew.plat.ci] : null;
  const where = crew.mode === "deck" ? `boots locked on the ${crew.plat.name}${car ? ` (car ${crew.plat.ci + 1} of ${train.cars.length})` : ""}`
    : crew.mode === "zip" ? "on the grapple line" : crew.mode === "air" ? "in the air" : "on the rock";
  const upsideDown = car && car.up.y < 0 ? "   UPSIDE DOWN" : "";
  const tilt = car ? Math.acos(Math.max(-1, Math.min(1, car.up.y))) / DEG : 0;

  ctx.font = "14px monospace";
  ctx.fillStyle = "rgba(10,14,20,0.55)";
  ctx.fillRect(10, 10, 720, 130);
  ctx.fillStyle = "#e8f6ff";
  const lines = [
    `${where}`,
    `train ${(train.speed * 3.6).toFixed(0)} km/h   car tilt ${tilt.toFixed(0)}°${upsideDown}`,
    `${fps.toFixed(0)} fps   view: ${crew.view} person`,
    `Mouse look  Wheel zoom  W/A/S/D walk  Shift run  C crouch (running: slide)  K skis (Shift: boosters)  Space jump (again in the air: boost)  Right-click/G grapple`,
    `V view  B cloth (${crew.rig.clothStyle})  L lens  F1 back onto the train  F2 ski hill  Esc leave fullscreen`,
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
  else if (document.pointerLockElement !== canvas && !params.has("nolock")) banner("Click to play", "Goes fullscreen and grabs the mouse — Esc gets you out");
}

requestAnimationFrame(frame);
