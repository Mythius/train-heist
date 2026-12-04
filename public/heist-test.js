// =============================================================================
// heist-test.js — the boarding loop (open /heist-test.html):
//   fly up beside the train → E: leave the controls (autopilot holds the spot,
//   ramp opens) → walk off the ramp or grapple down → walk the train →
//   grapple back onto the ramp → E at the front of the cabin: fly again.
// World: test-world.js. Click to grab the mouse.
// =============================================================================

const solid = meshProbe([cliff, ground]);
const collide = makeShipCollider(solid, train);

// Start behind the train, out over the drop, pointing the way it's going.
function spawnShip() {
  const f = track.frameAt(train.distance - 140);
  const out = new Point(f.baseRight.x, 0, f.baseRight.z).normalize().scale(side === "left" ? 1 : -1);
  return { position: f.position.add(out.scale(30)).add(new Point(0, 25, 0)), yaw: Math.atan2(-f.forward.x, -f.forward.z) / DEG };
}
const ship = new Ship(spawnShip());
ship.addTo(scene);
const carPlatforms = makeCarPlatforms(train);
const crew = new CrewMember({ platforms: [...carPlatforms, ship.platform], solid });
crew.addTo(scene);
const camera = new FreeCamera();

let piloting = true;      // you're in the pilot's seat (else: on foot, autopilot flies)
let hold = null;          // what the autopilot holds
let pilotView = params.get("view") === "cockpit" ? "cockpit" : "chase";
ship.setView(pilotView);
crew.hidden = true;

const flat = (v) => new Point(v.x, 0, v.z).normalize();
const yawOf = (v) => Math.atan2(-v.x, -v.z) / DEG;

function nearestCar(pos) {
  let best = null, bestD = Infinity;
  train.cars.forEach((car, ci) => {
    const d = car.position.sub(pos).length();
    if (d < bestD) { bestD = d; best = ci; }
  });
  return { ci: best, d: bestD };
}

/** Autopilot: hold this spot relative to the nearest car, or hover if the train is far. */
function makeHold() {
  const { ci, d } = nearestCar(ship.position);
  if (d > 250) return { fixed: ship.position, yaw: ship.yaw };
  const car = train.cars[ci], Ff = flat(car.forward), Rf = Ff.cross(new Point(0, 1, 0));
  const rel = ship.position.sub(car.position);
  return { ci, along: rel.dot(Ff), side: rel.dot(Rf), height: rel.y, yawOff: ship.yaw - yawOf(Ff) };
}
function holdTarget() {
  if (hold.fixed) return { position: hold.fixed, velocity: new Point(0, 0, 0), yaw: hold.yaw };
  const car = train.cars[hold.ci], Ff = flat(car.forward), Rf = Ff.cross(new Point(0, 1, 0));
  return {
    position: car.position.add(Ff.scale(hold.along)).add(Rf.scale(hold.side)).add(new Point(0, hold.height, 0)),
    velocity: car.forward.scale(train.speed),
    yaw: yawOf(Ff) + hold.yawOff,
  };
}

function leaveControls() {
  piloting = false;
  hold = makeHold();
  ship.rampTarget = 1;
  pilotView = ship.view;
  ship.setView("chase");      // show the hull: we're inside it now
  crew.hidden = false;
  crew.placeOn(ship.platform, 3.8, 0, ship.frame.forward.scale(-1)); // standing up, facing the ramp
}
function takeControls() {
  piloting = true;
  hold = null;
  ship.rampTarget = 0;
  ship.setView(pilotView);
  crew.hidden = true;
}
const nearCockpit = () => crew.mode === "deck" && crew.plat === ship.platform && crew.x > 2.5;

function restart() {
  const s = spawnShip();
  ship.position = s.position; ship.yaw = s.yaw; ship.velocity = new Point(0, 0, 0);
  ship._yawRate = 0; ship._pendingYaw = 0; ship._stick = { forward: 0, strafe: 0, lift: 0 };
  ship.rampOpen = 0; ship.rampTarget = 0;
  takeControls();
  crew.dead = false; crew.grapple = null;
}

// ?onfoot: start in the cabin, the ship already holding beside the cargo car.
if (params.has("onfoot")) {
  const c = train.cars[2], Ff = flat(c.forward), out = Ff.cross(new Point(0, 1, 0)).scale(side === "left" ? 1 : -1);
  ship.position = c.position.add(out.scale(14)).add(new Point(0, 10, 0));
  ship.yaw = yawOf(Ff);
  ship.velocity = c.forward.scale(train.speed);
  leaveControls();
  ship.rampOpen = 1;
  if (params.get("view") === "third") crew.view = "third";
  crew.look = rotateAroundAxis(crew.look, crew.up, Number(params.get("turn") || 0));
}

// ---- input ----
const keys = {};
let mouseTurn = 0, jumpPressed = false;
addEventListener("keydown", (e) => {
  if (!keys[e.code] && e.code === "Space") jumpPressed = true;
  keys[e.code] = true;
  if (e.code === "Space") e.preventDefault();
  if (e.code === "KeyE") {
    if (piloting) leaveControls();
    else if (nearCockpit()) takeControls();
  }
  if (e.code === "KeyV") {
    if (piloting) ship.setView(ship.view === "cockpit" ? "chase" : "cockpit");
    else crew.view = crew.view === "first" ? "third" : "first";
  }
  if (e.code === "KeyG" && !piloting) crew.fireGrapple();
  if (e.code === "KeyR") restart();
  if (e.code === "KeyF") scene.toggleFullscreen();
});
addEventListener("keyup", (e) => { keys[e.code] = false; });
canvas.addEventListener("mousedown", (e) => {
  if (document.pointerLockElement !== canvas) { canvas.requestPointerLock(); return; }
  if (e.button === 2 && !piloting) crew.fireGrapple();
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
document.addEventListener("mousemove", (e) => {
  if (document.pointerLockElement !== canvas) return;
  if (piloting) {
    mouseTurn -= e.movementX * 0.12;
    ship.lookPitch = Math.max(-70, Math.min(50, ship.lookPitch - e.movementY * 0.12));
  } else {
    crew.turnHead(-e.movementX * 0.12, -e.movementY * 0.12);
  }
});

// ---- loop ----
let last = performance.now(), fps = 60;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
  const k = (c) => (keys[c] ? 1 : 0);

  train.update(dt);
  if (piloting) {
    ship.update(dt, {
      forward: k("KeyW") - k("KeyS"),
      strafe: k("KeyD") - k("KeyA"),
      lift: k("Space") - (k("ShiftLeft") || k("ShiftRight")),
      turn: k("ArrowLeft") - k("ArrowRight"),
      boost: k("KeyQ"),
      mouseTurn,
    }, collide);
    ship.cameraView(camera);
  } else {
    ship.autopilot(dt, holdTarget(), collide);
    crew.update(dt, {
      forward: k("KeyW") - k("KeyS"),
      strafe: k("KeyD") - k("KeyA"),
      run: k("ShiftLeft") || k("ShiftRight"),
      jump: jumpPressed ? 1 : 0,
    });
    crew.cameraView(camera);
  }
  mouseTurn = 0;
  jumpPressed = false;

  drawSnow(camera, dt);
  drawGrapple();
  scene.drawFrom(camera);
  drawHud();
  requestAnimationFrame(frame);
}

function drawGrapple() {
  const line = crew.grappleLine();
  if (!line) return;
  scene.beginPath();
  scene.moveTo(line[0].x, line[0].y, line[0].z);
  scene.lineTo(line[1].x, line[1].y, line[1].z);
  scene.stroke({ stroke: "#1b1f24", lineWidth: 3 });
}

// ---- HUD ----
function drawHud() {
  const ctx = scene.ctx, W = canvas.width, H = canvas.height;
  const lines = [];
  const near = nearestCar(piloting ? ship.position : crew.position);
  const nearCar = train.cars[near.ci];

  if (piloting) {
    const closing = ship.velocity.sub(nearCar.forward.scale(train.speed)).dot(nearCar.position.sub(ship.position).normalize());
    lines.push(
      `PILOT   speed ${(ship.velocity.length() * 3.6).toFixed(0)} km/h   train ${(train.speed * 3.6).toFixed(0)} km/h`,
      `Train ${near.d.toFixed(0)} m away   closing ${(closing * 3.6).toFixed(0)} km/h`,
      `Mouse turn/look  W/S fwd/back  A/D slide  Space/Shift up/down  Q boost`,
      `E  leave the controls (autopilot holds this spot, ramp opens)`,
      `V view  R restart  F fullscreen`,
    );
  } else {
    const where = crew.dead ? "dead" : crew.mode === "deck" ? `on the ${crew.plat.name}`
      : crew.mode === "zip" ? "on the grapple line" : crew.mode === "air" ? "in the air" : "on the rock";
    const ap = hold.fixed ? "hovering here" : `holding beside the ${train.cars[hold.ci].type} car`;
    const err = holdTarget().position.sub(ship.position).length();
    lines.push(
      `ON FOOT  ${where}`,
      `Autopilot: ${ap} (${err.toFixed(1)} m off)   ramp ${ship.rampOpen >= 1 ? "open" : ship.rampOpen <= 0 ? "shut" : "moving"}`,
      `Mouse look  W/A/S/D walk  Shift run  Space jump  Right-click/G grapple`,
      nearCockpit() ? `E  take the controls` : `Walk to the front of the cabin and press E to fly`,
      `V view  R restart  F fullscreen`,
    );
  }
  ctx.font = "14px monospace";
  ctx.fillStyle = "rgba(10,14,20,0.55)";
  ctx.fillRect(10, 10, 600, 32 + lines.length * 21 - 10);
  ctx.fillStyle = "#e8f6ff";
  lines.forEach((t, i) => ctx.fillText(t, 20, 32 + i * 21));

  // Pilot: box on the nearest car.
  if (piloting) {
    const p = camera.project(nearCar.position.add(nearCar.up.scale(3)), W, H);
    if (p) {
      const s = Math.max(14, Math.min(60, 1800 / Math.max(1, p.depth)));
      ctx.strokeStyle = "#ffb43a"; ctx.lineWidth = 2;
      ctx.strokeRect(p.x - s, p.y - s, s * 2, s * 2);
      ctx.fillStyle = "#ffb43a";
      ctx.fillText(`${nearCar.type} ${near.d.toFixed(0)} m`, p.x - s, p.y - s - 6);
    }
  }

  // Crosshair: orange when the grapple would hook something.
  let hint = null, color = "rgba(255,255,255,0.8)";
  if (!piloting && !crew.grapple && !crew.dead) {
    const a = crew.aim();
    if (a && a.spot) { color = "#ffb43a"; hint = `${a.p.name} ${a.t.toFixed(0)} m`; }
    else if (a && a.p.kind === "ship") hint = "ramp is shut";
  }
  ctx.strokeStyle = color; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 8, H / 2); ctx.lineTo(W / 2 + 8, H / 2);
  ctx.moveTo(W / 2, H / 2 - 8); ctx.lineTo(W / 2, H / 2 + 8);
  ctx.stroke();
  if (hint) { ctx.fillStyle = color; ctx.fillText(hint, W / 2 + 14, H / 2 + 20); }

  const banner = (title, sub) => {
    ctx.fillStyle = "rgba(10,16,26,0.7)";
    ctx.fillRect(0, H / 2 - 50, W, 100);
    ctx.fillStyle = "#fff"; ctx.textAlign = "center";
    ctx.font = "700 28px sans-serif"; ctx.fillText(title, W / 2, H / 2 - 12);
    ctx.font = "16px sans-serif"; ctx.fillText(sub, W / 2, H / 2 + 22);
    ctx.textAlign = "left";
  };
  if (crew.dead && !piloting) banner("You fell", "Press R to start again");
  else if (document.pointerLockElement !== canvas && !params.has("nolock")) banner("Click to play", "Esc releases the mouse");
}

requestAnimationFrame(frame);
