// =============================================================================
// heist-test.js — the boarding loop (open /heist-test.html):
//   fly up beside the train → E: leave the controls (autopilot holds the spot,
//   ramp opens) → walk off the ramp or grapple down → walk the train →
//   open a cargo-car hatch (6 hack / 7 cut / 8 charge) → drop in → E grab a
//   crate → climb out → E hook it to the ship's winch → grapple back onto the
//   ramp → E at the front of the cabin: fly again.
// World: test-world.js. Click to grab the mouse.
// =============================================================================

// World: test-world.js, or a level's world file (which provides worldSolid, worldSpawn, ...).
const solid = typeof worldSolid !== "undefined" ? worldSolid : meshProbe([cliff, ground, hill]);
const collide = makeShipCollider(solid, train);

// Start behind the train, out over the drop, pointing the way it's going.
function spawnShip() {
  const f = track.frameAt(train.distance - 140);
  const out = new Point(f.baseRight.x, 0, f.baseRight.z).normalize().scale(side === "left" ? 1 : -1);
  return { position: f.position.add(out.scale(30)).add(new Point(0, 25, 0)), yaw: Math.atan2(-f.forward.x, -f.forward.z) / DEG };
}
const ship = new Ship(typeof worldSpawn === "function" ? worldSpawn() : spawnShip());
ship.addTo(scene);
const carPlatforms = makeCarPlatforms(train);
const crew = new CrewMember({ platforms: [...carPlatforms, ship.platform], solid, cloth: params.get("cloth") || localStorage.getItem("cloth") || "halfcape" }); // cloth: picked in the menu
crew.orbit = true;                 // third person: the mouse moves the camera, not the body
const helmet = new Helmet(scene, canvas);
// Boost jump runs on the suit generator (set up after combat exists, below).
crew.addTo(scene);
const heist = new Heist({ train, ship, crew, carPlatforms });
heist.addTo(scene);
const combat = new Combat({ train, ship, crew, heist, carPlatforms, solid });
crew.grappleSolid = grappleSolid;
crew.grappleTargets = (o, d, range) => combat.grappleTarget(o, d, range);
crew.canBoost = () => combat.power >= crew.specs.boostCost;
crew.onBoost = (cost) => { combat.power = Math.max(0, combat.power - cost); };
crew.hasPower = () => combat.power > 1; // ski boosters run until the generator is empty
combat.addTo(scene);
const camera = new FreeCamera();

let piloting = true;      // you're in the pilot's seat (else: on foot, autopilot flies)
let gunning = false;      // you're on the top gun (a passenger)
let gunAim = { yaw: 0, pitch: 5, dist: 9 }; // top gun: where you look (world angles) + camera distance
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

/**
 * Autopilot: hold this spot relative to the nearest car, or hover if the train is
 * far. hover = true: stay put in the air (the spot where the ship can stop).
 */
function makeHold(hover = false) {
  const { ci, d } = nearestCar(ship.position);
  if (hover || d > 250) {
    const v = new Point(ship.velocity.x, 0, ship.velocity.z), sp = v.length();
    const stop = sp > 0.5 ? v.scale(sp / (2 * ship.specs.accel)) : new Point(0, 0, 0); // braking distance
    return { fixed: ship.position.add(stop), yaw: ship.yaw };
  }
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

// Test shortcut: stand at the top of the ski hill with skis on.
function goToHill() {
  if (typeof HILL === "undefined") return; // only the test world has the ski hill
  if (piloting) leaveControls();
  crew.grapple = null; crew.plat = null; crew._frame = null; crew.dead = false;
  crew.mode = "air"; crew._airTime = 1; crew.velocity = new Point(0, 0, 0);
  crew.position = HILL.top.position;
  crew.look = HILL.top.forward; crew.camLook = HILL.top.forward;
  crew.skis = true;
  heist.say("Top of the ski hill. Skis on (K). Shift: boosters, C: tuck, S: brake");
}

/** On foot: switch the autopilot between hovering in place and keeping pace with the train. */
function toggleHold() {
  if (!hold) return;
  if (hold.fixed) { hold = makeHold(); heist.say(hold.fixed ? "Train too far - still hovering" : "Autopilot: keeping pace with the train"); }
  else { hold = makeHold(true); heist.say("Autopilot: hovering in place"); }
}

function leaveControls(hover = false) {
  piloting = false;
  hold = mp.ownsShip ? makeHold(hover) : null;
  ship.rampTarget = 1;
  pilotView = ship.view;
  ship.setView("chase");      // show the hull: we're inside it now
  crew.hidden = false;
  crew.placeOn(ship.platform, 3.8, 0, ship.frame.forward.scale(-1)); // standing up, facing the ramp
}
function takeControls() {
  const other = mp.remotePilot();
  if (other) { heist.say(`${other} is flying the ship`); return; }
  if (!mp.ownsShip) { hold = makeHold(); } // the ship becomes ours: keep doing what it was doing until we fly
  mp.claimShip();
  piloting = true;
  hold = null;
  ship.rampTarget = 0;
  ship.setView(pilotView);
  crew.hidden = true;
}
const nearCockpit = () => crew.mode === "deck" && crew.plat === ship.platform && crew.x > 2.5;
const nearTopGun = () => crew.mode === "deck" && crew.plat === ship.platform && crew.x > TOP_GUN.manSpot[0] && crew.x < TOP_GUN.manSpot[1];

// Top gun: a passenger climbs up into it (E at the back of the cabin), E again to climb down.
function manTopGun() {
  const other = mp.remoteGunner();
  if (other) { heist.say(`${other} is on the top gun`); return; }
  gunning = true;
  crew.hidden = true;
  const f = ship.topFrame.forward;
  gunAim.yaw = yawOf(f); gunAim.pitch = Math.max(0, Math.asin(f.y) / DEG);
  heist.say("On the top gun - mouse aims, left-click fires, E climbs down");
}
function leaveTopGun() {
  gunning = false;
  crew.hidden = false;
}
const gunLook = () => {
  const y = gunAim.yaw * DEG, p = gunAim.pitch * DEG;
  return new Point(-Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p));
};

// ---- multiplayer (net.js + multiplayer.js): the panel top-left, ?room=CODE joins ----
const net = new Net();
const mp = new Multiplayer(net, { scene, train, ship, crew, combat, heist, carPlatforms }, {
  piloting: () => piloting,
  leaveControls: () => { if (piloting) leaveControls(); },
  toggleHold: () => toggleHold(),
  gunning: () => gunning,
});
// Only the ship's owner's game damages it (everyone's own enemies shoot at it).
combat.shipDamageAllowed = () => mp.ownsShip;

const screenFx = new ScreenFX(); // red / dark / frost screen edges (screenfx.js)

// ---- reviving: walk up to a downed crewmate and hold E (touch: hold USE) ----
const REVIVE = { time: 3, reach: 2.6 };
let reviveT = 0, reviveWho = null, reviveSent = 0;   // me reviving someone
let revivedBy = null;                               // someone reviving me: { name, p, at }
/** The downed crewmate next to you, if any. */
function downedMate() {
  if (!onFoot() || crew.carrying) return null;
  let best = null, bestD = REVIVE.reach;
  for (const r of mp.remotes.values()) {
    if (!r.s || !r.s.dn || !r.pos || mp.time - r.at > 3) continue;
    const d = r.pos.sub(crew.position).length();
    if (d < bestD) { bestD = d; best = r; }
  }
  return best;
}
function updateRevive(dt) {
  const mate = downedMate();
  if (mate && keys.KeyE) {
    if (reviveWho !== mate.id) { reviveWho = mate.id; reviveT = 0; }
    reviveT += dt;
    if (performance.now() - reviveSent > 200) { reviveSent = performance.now(); net.relay({ k: "rv", to: mate.id, p: +Math.min(1, reviveT / REVIVE.time).toFixed(2) }); }
    if (reviveT >= REVIVE.time) {
      net.relay({ k: "rv", to: mate.id, done: true });
      heist.say(`You got ${net.nameOf(mate.id)} back up`);
      reviveT = 0; reviveWho = null; keys.KeyE = false;
    }
  } else {
    if (reviveWho && reviveT > 0) net.relay({ k: "rv", to: reviveWho, p: 0 }); // let go
    reviveT = 0; reviveWho = null;
  }
  if (revivedBy && (performance.now() - revivedBy.at > 600 || !combat.downed)) revivedBy = null;
}

// ---- storms: freezing. Out in a blizzard you get colder (faster on the train roof or
// skiing); inside the ship or a train car you warm up. Fully frozen: you lose health.
// No real storms yet: F3 starts / stops a test blizzard (for everyone in the room). ----
const COLD = { freezeTime: 60, warmTime: 10, thawTime: 40, damage: 5 };
let storm = false, cold = 0;
const calmWind = wind.clone();
function setStorm(on, from = null) {
  storm = on;
  const w = on ? new Point(17, -11, 7) : calmWind;
  wind.x = w.x; wind.y = w.y; wind.z = w.z;
  heist.say(on ? `${from ? `${from}: ` : ""}Blizzard! Get inside or you'll freeze` : `${from ? `${from}: ` : ""}The storm is over`);
}
if (typeof worldStorm !== "undefined" && worldStorm) setStorm(true); // this level is one long snowstorm
const sheltered = () => piloting || gunning || (crew.plat && (crew.plat === ship.platform || crew.plat.kind === "inside"));
function updateCold(dt) {
  if (storm && !sheltered() && !crew.dead) {
    const exposed = (crew.plat && crew.plat.kind === "car") || (crew.skis && crew.mode === "ground") || crew.mode === "air" || crew.mode === "zip";
    cold = Math.min(1, cold + (dt / COLD.freezeTime) * (exposed ? 1.6 : 1));
  } else cold = Math.max(0, cold - dt / (storm ? COLD.warmTime : COLD.thawTime));
  if (cold >= 1 && combat.crewOnFoot) {
    combat.crewHealth -= COLD.damage * dt; combat._lastHit = combat.time; // no healing while frozen
    if (combat.crewHealth <= 0) combat.hurtCrew(1); // → downed
  }
}

// Messages for reviving and storms (multiplayer.js handles the rest).
{
  const mpRelay = net.onRelay;
  net.onRelay = (from, d) => {
    mpRelay(from, d);
    if (!d || typeof d !== "object") return;
    if (d.k === "rv" && d.to === net.id) {
      if (d.done) { combat.revive(); revivedBy = null; }
      else revivedBy = d.p > 0 ? { name: net.nameOf(from), p: d.p, at: performance.now() } : null;
    } else if (d.k === "storm" && !!d.on !== storm) setStorm(!!d.on, net.nameOf(from));
  };
}
(function setupLobby() {
  const $ = (id) => document.getElementById(id);
  const panel = $("mp"), nameIn = $("mpName"), codeIn = $("mpCode");
  nameIn.value = localStorage.getItem("playerName") || "";
  const myName = () => {
    const n = nameIn.value.trim() || `Raider${Math.floor(Math.random() * 900 + 100)}`;
    nameIn.value = n; localStorage.setItem("playerName", n);
    return n;
  };
  const ensure = () => (net.connected ? Promise.resolve() : net.connect(myName()));
  net.onStatus = (t) => { $("mpStatus").textContent = t; };
  const mpOnRoom = net.onRoom; // multiplayer.js listens too
  net.onRoom = (room) => {
    mpOnRoom(room);
    $("mpOut").style.display = room ? "none" : "";
    $("mpIn").style.display = room ? "" : "none";
    if (!room) { history.replaceState(null, "", location.pathname); return; }
    $("mpRoom").textContent = room.code;
    $("mpPlayers").innerHTML = room.players.map((p) =>
      `${p.id === net.id ? "&gt; " : "&nbsp; "}${p.name.replace(/[<>&]/g, "")}${p.isHost ? " (host)" : ""}${p.connected ? "" : " (away)"}`).join("<br>");
    const u = new URL(location.href); u.searchParams.set("room", room.code); history.replaceState(null, "", u);
    $("mpStatus").textContent = room.players.length < 2 ? "Send the invite link to a friend." : "";
  };
  $("mpCreate").onclick = () => ensure().then(() => net.create());
  $("mpJoin").onclick = () => { if (codeIn.value.trim().length === 4) ensure().then(() => net.join(codeIn.value)); };
  codeIn.onkeydown = (e) => { if (e.key === "Enter") $("mpJoin").onclick(); };
  $("mpLeave").onclick = () => net.leave();
  $("mpCopy").onclick = () => { navigator.clipboard && navigator.clipboard.writeText(location.href); $("mpStatus").textContent = "Invite link copied."; };
  // Hide the panel while playing (mouse grabbed), show it again on Esc.
  document.addEventListener("pointerlockchange", () => panel.classList.toggle("playing", document.pointerLockElement === canvas));
  // Invite link (?room=CODE), or coming back after F1 / a reload: join straight away.
  const code = params.get("room");
  if (code) { codeIn.value = code; ensure().then(() => net.join(code)); }
  else if (sessionStorage.getItem("netToken")) ensure(); // the server puts us back in our room
})();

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
let mouseTurn = 0, jumpPressed = false, chargePressed = false, firing = false;
let freeLook = false;     // holding right mouse while flying: look around without steering

// Fullscreen + mouse grab together. Browsers don't let a page *enter* fullscreen
// from the Esc key (it's reserved for getting out), so clicking in does that.
function enterGame() {
  if (!document.fullscreenElement) { const r = scene.toggleFullscreen(); if (r && r.catch) r.catch(() => {}); }
  canvas.requestPointerLock();
  // Ctrl is the boost key: catch Ctrl+W / Ctrl+S / … so the browser doesn't close the
  // tab or open "save page" mid-flight (works in fullscreen in Chrome / Edge).
  if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "KeyF", "KeyR", "KeyN", "KeyT"]).catch(() => {});
}
addEventListener("keydown", (e) => {
  if (e.target && e.target.tagName === "INPUT") return; // typing in the multiplayer panel
  if (e.code === "F1") { e.preventDefault(); location.reload(); return; } // restart the heist
  if (e.code === "F2") { e.preventDefault(); goToHill(); return; }       // test: top of the ski hill
  if (e.code === "F3") { e.preventDefault(); setStorm(!storm); net.relay({ k: "storm", on: storm }); return; } // test: blizzard
  if (e.code === "Tab") { // tech lens: menu, stats, markers (from anywhere; the game keeps running)
    e.preventDefault();
    if (!e.repeat) helmet.toggleTech();
    return;
  }
  if (e.code === "Escape") {
    if (document.fullscreenElement) document.exitFullscreen();
    else enterGame(); // works in browsers that allow it; otherwise click
  }
  if (!keys[e.code] && e.code === "Space") jumpPressed = true;
  keys[e.code] = true;
  if (e.code === "Space") e.preventDefault();
  if (e.ctrlKey && e.code !== "ControlLeft" && e.code !== "ControlRight") e.preventDefault(); // boosting: not a browser shortcut
  // Z: autopilot. Flying: leave the controls; the autopilot keeps pace with the
  // train (or hovers, if the train is far) and the back hatch opens. On foot:
  // switch the autopilot between hovering in place and keeping pace.
  if (e.code === "KeyZ" && !e.repeat && !ship.destroyed) {
    if (piloting) {
      leaveControls();
      heist.say(hold && hold.fixed ? "Autopilot: hovering here (train too far)" : "Autopilot: keeping pace with the train (Z again: hover here)");
    } else if (!mp.ownsShip) { mp.requestHold(); heist.say("Asked the ship to switch: hover / keep pace"); }
    else toggleHold();
  }
  // Q: open / close the back hatch (from anywhere).
  if (e.code === "KeyQ" && !e.repeat && !ship.destroyed) {
    if (mp.ownsShip) { ship.rampTarget = ship.rampTarget ? 0 : 1; heist.say(ship.rampTarget ? "Back hatch opening" : "Back hatch closing"); }
    else { mp.requestRamp(); heist.say("Asked the ship to open / close the back hatch"); }
  }
  // E: get in / out of the pilot's seat (leaving: autopilot keeps pace, hatch opens).
  // On foot also: pick up / hook a crate, man the top gun.
  if (e.code === "KeyE" && !e.repeat) {
    if (piloting) leaveControls();
    else if (gunning) leaveTopGun();
    else if (!heist.interact() && !crew.carrying) {
      if (nearCockpit()) takeControls();
      else if (nearTopGun()) manTopGun();
    }
  }
  if (e.code === "Digit8" && !e.repeat) chargePressed = true;
  // V: landing gear (the pilot's).
  if (e.code === "KeyV" && !e.repeat) {
    if (!piloting) heist.say("The landing gear is in the cockpit");
    else if (!ship.toggleGear()) heist.say("Can't raise the gear - you're sitting on it");
    else heist.say(ship.gearTarget ? "Gear down" : "Gear up");
  }
  // F: flares (the pilot's).
  if (e.code === "KeyF" && !e.repeat) {
    if (!piloting) heist.say("Flares are fired from the cockpit");
    else if (combat.launchFlares()) heist.say(`Flares! (${combat.flareSalvos} left)`);
    else if (combat.flareSalvos <= 0) heist.say("No flares left - they reload over time");
  }
  // X: the ship's lights.
  if (e.code === "KeyX" && !e.repeat) {
    if (!piloting) heist.say("The lights are switched from the cockpit");
    else { ship.lights = !ship.lights; heist.say(ship.lights ? "Lights on" : "Lights off"); }
  }
  if (gunning) return; // the rest are on-foot keys
  if (e.code === "KeyG" && !piloting) crew.fireGrapple();
  if (e.code === "KeyL" && !e.repeat) { // helmet lens
    if (!piloting && crew.view === "first") heist.say(`Lens: ${helmet.cycle().name}`);
    else heist.say("Lenses work from inside the helmet - zoom all the way in (first person)");
  }
  if (e.code === "KeyB" && !e.repeat) { // cycle the cloth: scarf → half cape → long cloak
    const next = CLOTH_STYLES[(CLOTH_STYLES.indexOf(crew.rig.clothStyle) + 1) % CLOTH_STYLES.length];
    crew.setCloth(next);
    heist.say(`Cloth: ${{ scarf: "scarf", halfcape: "half cape", cloak: "long cloak" }[next]}`);
  }
  if (e.code === "KeyK" && !piloting && !e.repeat && crew.toggleSkis()) heist.say(crew.skis ? "Skis on" : "Skis off");
  if (e.code === "KeyR" && !piloting) combat.reload();
  // Weapons on 1-5, grenade on 9 (6-8 are the hatch tools).
  const slot = WEAPON_ORDER.findIndex((id) => `Digit${WEAPON_SPECS[id].key}` === e.code);
  if (slot >= 0 && !piloting && !e.repeat) combat.arsenal.select(WEAPON_ORDER[slot]);
});
addEventListener("keyup", (e) => { keys[e.code] = false; });
canvas.addEventListener("mousedown", (e) => {
  if (document.pointerLockElement !== canvas) { enterGame(); return; }
  if (e.button === 0) firing = true;
  if (e.button === 2 && !piloting && !gunning) crew.fireGrapple();
  if (e.button === 2 && piloting) freeLook = true;
});
addEventListener("mouseup", (e) => {
  if (e.button === 0) firing = false;
  if (e.button === 2) freeLook = false;
});
// Mouse wheel: zoom. All the way in = first person / cockpit.
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const steps = Math.sign(e.deltaY);
  if (piloting) ship.zoom(steps);
  else if (gunning) gunAim.dist = Math.max(4, Math.min(30, gunAim.dist * Math.pow(1.15, steps)));
  else crew.zoom(steps);
}, { passive: false });
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
// Mouse speed and invert up/down: set in the menu (SETTINGS).
const MOUSE_SENS = Number(localStorage.getItem("mouseSens")) || 1;
const MOUSE_INV_Y = localStorage.getItem("invertY") === "1" ? -1 : 1;
document.addEventListener("mousemove", (ev) => {
  if (document.pointerLockElement !== canvas) return;
  lookBy(ev.movementX, ev.movementY);
});
// Look / aim / turn by a mouse (or finger) movement in pixels.
function lookBy(dx, dy) {
  const e = { movementX: dx * MOUSE_SENS, movementY: dy * MOUSE_SENS * MOUSE_INV_Y };
  if (piloting && freeLook) {
    ship.freeYaw -= e.movementX * 0.15;
    ship.freePitch = Math.max(-70, Math.min(70, ship.freePitch - e.movementY * 0.15));
  } else if (piloting) {
    mouseTurn -= e.movementX * 0.07; // ship turn per mouse pixel (lower = slower)
    ship.moveAim(-e.movementY * 0.12);
  } else if (gunning) {
    gunAim.yaw -= e.movementX * 0.12;
    gunAim.pitch = Math.max(-40, Math.min(85, gunAim.pitch - e.movementY * 0.12));
  } else {
    crew.turnHead(-e.movementX * 0.12, -e.movementY * 0.12);
  }
}

// ---- touch controls (phones / tablets): touch.js ----
// Left half: joystick. Right half: drag to look. Buttons change with what you're doing.
const onFoot = () => !piloting && !gunning && !crew.dead;
const atHatch = () => { const c = onFoot() && heist.context(); return !!(c && c.hatch && c.hatch.state === "closed" && !crew.carrying); }; // (stays up while you hack / cut)
const nextWeapon = () => {
  const next = WEAPON_ORDER[(WEAPON_ORDER.indexOf(combat.arsenal.id) + 1) % WEAPON_ORDER.length];
  const code = `Digit${WEAPON_SPECS[next].key}`;
  dispatchEvent(new KeyboardEvent("keydown", { code })); dispatchEvent(new KeyboardEvent("keyup", { code }));
};
const toggleView = () => {
  if (piloting) ship.zoom(ship.view === "cockpit" ? 1 : -50);
  else if (gunning) gunAim.dist = gunAim.dist > 6 ? 4 : 12;
  else crew.zoom(crew.view === "first" ? 1 : -50);
};
const touch = new TouchControls({
  look: (dx, dy) => lookBy(dx * 2.2, dy * 2.2),
  onEnable: () => document.body.classList.add("touch"),
  buttons: [
    // Always: fire (big, bottom right).
    { id: "fire", label: () => (piloting ? "GUNS" : combat.arsenal.id === "blade" ? "SWING" : combat.arsenal.id === "grenade" ? "THROW" : "FIRE"),
      big: true, hold: true, at: [22, 22, 86], down: () => { firing = true; }, up: () => { firing = false; }, show: () => !crew.dead || piloting || gunning },
    // On foot.
    { id: "jump", label: "JUMP", key: "Space", hold: true, at: [122, 18, 64], show: onFoot },
    { id: "grap", label: "GRAPPLE", key: "KeyG", at: [116, 98, 60], show: onFoot },
    { id: "use", label: "USE", key: "KeyE", hold: true, at: [28, 122, 60], show: onFoot }, // hold: revive a crewmate
    { id: "crouch", label: "CROUCH", key: "KeyC", hold: true, at: [198, 20, 54], show: onFoot },
    { id: "reload", label: "RELOAD", key: "KeyR", at: [192, 90, 50], show: () => onFoot() && !!WEAPON_SPECS[combat.arsenal.id].reloadTime },
    { id: "weapon", label: () => `${WEAPON_SPECS[combat.arsenal.id].short}<br>▶`, at: [108, 172, 52], tap: nextWeapon, show: onFoot },
    { id: "hack", label: "HACK<br>(quiet)", key: "Digit6", hold: true, at: [24, 196, 56], show: atHatch },
    { id: "cut", label: "CUT", key: "Digit7", hold: true, at: [24, 260, 56], show: atHatch },
    { id: "charge", label: "BLAST", key: "Digit8", at: [24, 324, 56], show: atHatch },
    // Flying.
    { id: "up", label: "UP", key: "Space", hold: true, at: [122, 18, 64], show: () => piloting },
    { id: "boost", label: "BOOST", key: "ControlLeft", hold: true, at: [116, 98, 60], show: () => piloting },
    { id: "exit", label: () => (piloting ? "LEAVE<br>SEAT" : "CLIMB<br>DOWN"), key: "KeyE", at: [28, 122, 60], show: () => piloting || gunning },
    { id: "down", label: "DOWN", key: "ShiftLeft", hold: true, at: [198, 20, 54], show: () => piloting },
    { id: "hatchQ", label: "HATCH", key: "KeyQ", at: [192, 90, 50], show: () => piloting },
    { id: "flares", label: () => `FLARES<br>${combat.flareSalvos}`, key: "KeyF", at: [108, 172, 52], show: () => piloting },
    { id: "lights", label: "LIGHTS", key: "KeyX", at: [24, 196, 50], show: () => piloting },
    { id: "gear", label: "GEAR", key: "KeyV", at: [24, 256, 50], show: () => piloting },
    // Top row.
    { id: "tech", label: "TECH LENS", key: "Tab", at: "top" },
    { id: "view", label: "VIEW", at: "top", tap: toggleView },
    { id: "lens", label: "LENS", key: "KeyL", at: "top", show: () => onFoot() && crew.view === "first" },
    { id: "ski", label: () => (crew.skis ? "SKIS OFF" : "SKIS"), key: "KeyK", at: "top", show: onFoot },
    { id: "auto", label: "AUTOPILOT", key: "KeyZ", at: "top", show: () => !piloting && !ship.destroyed },
    { id: "hatchTop", label: "SHIP HATCH", key: "KeyQ", at: "top", show: () => !piloting && !ship.destroyed },
    { id: "again", label: "RESTART", at: "top", tap: () => location.reload(), show: () => !!combat.failed || (crew.dead && !piloting) },
    { id: "menu", label: "≡", at: "top", tap: () => document.getElementById("mp").classList.toggle("open") },
  ],
});
if (params.has("touch")) touch.enable(); // test: touch controls with a mouse
// Test the screen effects: ?onfoot&hp=20 (low health), ?onfoot&down (downed), ?cold=0.8 (blizzard, that cold)
if (params.get("hp")) combat.crewHealth = Number(params.get("hp"));
if (params.has("down")) { combat.piloting = false; combat.hurtCrew(999); }
if (params.get("hp") || params.has("down") || params.get("cold")) screenFx.snap = true;
if (params.get("cold")) { setStorm(true); cold = Number(params.get("cold")); }
addEventListener("resize", () => { if (touch.active) fit(); }); // phones turn sideways in fullscreen too

// ---- loop ----
let last = performance.now(), fps = 60;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
  const k = (c) => (keys[c] ? 1 : 0);
  const axis = (v) => Math.max(-1, Math.min(1, v));

  train.update(dt);
  if (!mp.ownsShip) {
    mp.followShip(dt);   // someone else's game flies the ship
  } else if (ship.destroyed) {
    // Shot down: falls out of the sky, tumbling.
    ship.velocity = ship.velocity.add(new Point(0, -9.8 * dt, 0));
    ship.position = ship.position.add(ship.velocity.scale(dt));
    const fix = collide(ship.position, 4);
    if (fix) { ship.position = fix; ship.velocity = new Point(0, 0, 0); } else ship.roll += 40 * dt;
    ship.place();
    if (piloting) ship.cameraView(camera);
  } else if (piloting) {
    ship.update(dt, {
      forward: axis(k("KeyW") - k("KeyS") + touch.stick.y),
      strafe: axis(k("KeyD") - k("KeyA") + touch.stick.x),
      lift: k("Space") - (k("ShiftLeft") || k("ShiftRight")),
      turn: k("ArrowLeft") - k("ArrowRight"),
      boost: k("ControlLeft") || k("ControlRight"),
      mouseTurn,
    }, collide);
    if (!freeLook) {
      const back = 1 - Math.exp(-4 * dt);
      const wrapped = (((ship.freeYaw % 360) + 540) % 360) - 180; // the short way back to the nose
      ship.freeYaw = wrapped * (1 - back);
      ship.freePitch -= ship.freePitch * back;
    }
    ship.cameraView(camera);
  } else {
    // Hovering: once the ship has braked to a stop, that's the spot it holds (no creeping back).
    if (!hold) hold = makeHold();
    if (hold.fixed && !hold.settled && ship.velocity.length() < 0.6) { hold.fixed = ship.position.clone(); hold.settled = true; }
    ship.autopilot(dt, holdTarget(), collide);
  }
  heist.winchDown = !piloting && !mp.remotePilot(); // the winch drops while nobody is flying
  const usedJump = heist.update(dt, piloting || gunning ? {} : {
    hack: k("Digit6"), cut: k("Digit7"), charge: chargePressed, jump: jumpPressed,
  });
  if (gunning && ship.destroyed) leaveTopGun();
  if (gunning) {
    crew.update(dt, {}); // stays in the cabin under the turret
    ship.aimTopGun(gunLook());
    ship.place();
    // Camera behind and above the turret, looking where you aim.
    const look = gunLook(), pivot = ship.topPivot;
    const eye = pivot.sub(look.scale(gunAim.dist)).add(new Point(0, 1.2 + gunAim.dist * 0.12, 0));
    camera.setFrame(eye, pivot.add(look.scale(60)).sub(eye), new Point(0, 1, 0));
  } else if (!piloting) {
    crew.update(dt, {
      forward: axis(k("KeyW") - k("KeyS") + touch.stick.y),
      strafe: axis(k("KeyD") - k("KeyA") + touch.stick.x),
      run: k("ShiftLeft") || k("ShiftRight") || Math.hypot(touch.stick.x, touch.stick.y) > 0.9, // touch: stick pushed all the way = run
      jump: jumpPressed && !usedJump ? 1 : 0,
      crouch: k("KeyC"),
    });
    crew.cameraView(camera);
    heist._syncCrates(); // held crate follows where you are now, not last frame (no jitter on the train)
  }
  // Nobody on the top gun: it swings back to face forward.
  if (!gunning && !mp.remoteGunner()) {
    const back = 1 - Math.exp(-1.5 * dt);
    ship.topYaw -= ship.topYaw * back; ship.topPitch -= ship.topPitch * back;
  }
  // After the crew moves, so held weapons sit in your hands this frame.
  combat.piloting = piloting || gunning; // inside the ship: enemies can't pick you off
  combat.update(dt, {
    firing: firing && !piloting && !gunning && !combat.failed,
    topFiring: firing && gunning && !combat.failed,
    topAim: gunning ? { o: camera.position.clone(), d: camera.forward } : null,
    shipFiring: firing && piloting && !combat.failed,
    shipAim: piloting ? { o: ship.aimOrigin, d: ship.aimDir } : null,
  });
  mp.update(dt);
  updateRevive(dt);
  updateCold(dt);
  mouseTurn = 0;
  jumpPressed = false;
  chargePressed = false;

  helmet.apply(!piloting && !gunning && crew.view === "first" && !crew.dead, dt);
  if (typeof worldUpdate === "function") worldUpdate(dt, camera); // level worlds: stream terrain, sky
  drawSnow(camera, dt);
  drawGrapple();
  drawBoost();
  heist.draw(scene);
  combat.draw(scene);
  mp.draw(scene);
  scene.drawFrom(camera);
  if (typeof worldOverlay === "function") worldOverlay(scene.ctx, canvas.width, canvas.height, camera);
  drawHud();
  touch.update();
  requestAnimationFrame(frame);
}

// Backpack boosters firing (boost jump): two cyan jets from under the backpack, down and back.
function drawBoost() {
  if (!crew.boostFlash) return;
  const a = crew.boostFlash / 0.35, U = crew.up, H = crew.heading, S = H.cross(U);
  const base = crew.position.add(U.scale(1.33)).sub(H.scale(0.3));
  for (const s of [-1, 1]) {
    const from = base.add(S.scale(s * 0.2));
    const to = from.sub(U.scale(0.5 + 1.1 * a)).sub(H.scale(0.25 + 0.3 * a));
    scene.beginPath();
    scene.moveTo(from.x, from.y, from.z);
    scene.lineTo(to.x, to.y, to.z);
    scene.stroke({ stroke: `rgba(95,232,255,${(0.35 + 0.6 * a).toFixed(2)})`, lineWidth: 5 });
  }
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
// Virtual vision: markers on crates, hatches, enemies and the ship, an
// inventory panel and a compass — the helmet's menu, drawn over the world.
function drawVirtual(ctx, W, H) {
  const cyan = "#5fe8ff", red = "#ff5a4a";
  const mark = (pos, color, title, sub, size = 1) => {
    const p = camera.project(pos, W, H);
    if (!p || p.x < 0 || p.x > W || p.y < 0 || p.y > H) return;
    const s = Math.max(8, Math.min(46, (700 * size) / Math.max(1, p.depth)));
    ctx.strokeStyle = color; ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ctx.moveTo(p.x + dx * s, p.y + dy * s * 0.5); ctx.lineTo(p.x + dx * s, p.y + dy * s); ctx.lineTo(p.x + dx * s * 0.5, p.y + dy * s);
    }
    ctx.stroke();
    ctx.fillStyle = color; ctx.font = "11px monospace";
    ctx.fillText(title, p.x + s + 4, p.y - 2);
    if (sub) { ctx.globalAlpha = 0.75; ctx.fillText(sub, p.x + s + 4, p.y + 11); ctx.globalAlpha = 1; }
  };
  const me = camera.position, dist = (q) => `${q.sub(me).length().toFixed(0)} m`;
  for (const cr of heist.crates) {
    if (cr.state === "placed" || cr.state === "winch") mark(cr.mesh.position, cyan, `CRATE $${cr.value.toLocaleString()}`, dist(cr.mesh.position), 0.6);
  }
  for (const car of train.cars) {
    for (const h of car.hatches) mark(h.mesh.position, h.state === "closed" ? "#ffb43a" : cyan, `HATCH ${h.state.toUpperCase()}`, dist(h.mesh.position), 0.7);
  }
  for (const g of combat.guards) if (!g.dead) mark(g.m.position.add(g.m.up.scale(1.0)), red, `GUARD ${Math.max(0, g.health).toFixed(0)}`, dist(g.m.position), 1.2);
  for (const d of combat.drones) if (!d.dead) mark(d.pos, red, `DRONE ${Math.max(0, d.health).toFixed(0)}`, dist(d.pos), 0.9);
  for (const tu of combat.turrets) if (!tu.dead) mark(tu.t.mesh.position, combat.active ? red : "#ffb43a", "RAIL GUN", dist(tu.t.mesh.position), 2);
  mark(ship.position, cyan, "YOUR SHIP", `${dist(ship.position)}  ramp ${ship.rampOpen >= 1 ? "open" : "shut"}`, 4);

  // Inventory panel (right).
  const S = combat.specs, x = W - 250, rows = [
    ["INVENTORY", ""],
    ...WEAPON_ORDER.map((id) => [`${id === combat.arsenal.id ? "> " : "  "}${WEAPON_SPECS[id].name}`, combat.arsenal.ammoText(id)]),
    ["Generator", `${combat.power.toFixed(0)}%`],
    ["Suit", `${combat.crewHealth.toFixed(0)}%`],
    ["Grapple", crew.grapple ? "out" : crew.carrying ? "hands full" : "ready"],
    ["Skis", crew.skis ? (crew.mode === "ground" ? `on  ${(crew.moveSpeed * 3.6).toFixed(0)} km/h` : "on") : "carried (K)"],
    ["Boost", combat.power >= crew.specs.boostCost ? "ready" : "low power"],
    ["Carrying", crew.carrying ? `crate $${crew.carrying.value.toLocaleString()}` : "-"],
    ["Loot aboard", `$${heist.loot.toLocaleString()} (${heist.stowed})`],
    ["Status", heist.alarm ? "ALARM" : `quiet (noise ${heist.noise.toFixed(0)}%)`],
    ["Cold", storm ? `${(cold * 100).toFixed(0)}%${sheltered() ? " (sheltered)" : ""}` : "-"],
  ];
  ctx.fillStyle = "rgba(5,20,28,0.55)"; ctx.fillRect(x - 12, 100, 242, rows.length * 20 + 16);
  ctx.strokeStyle = "rgba(95,232,255,0.6)"; ctx.strokeRect(x - 12, 100, 242, rows.length * 20 + 16);
  rows.forEach(([k, v], i) => {
    ctx.fillStyle = i === 0 ? cyan : "#cfeff7"; ctx.font = i === 0 ? "bold 12px monospace" : "12px monospace";
    ctx.fillText(k, x, 120 + i * 20);
    ctx.fillStyle = v === "ALARM" ? red : cyan; ctx.fillText(v, x + 120, 120 + i * 20);
  });

  // Compass (top).
  const h = piloting || gunning ? ship.headingForward : crew.heading, yaw = ((Math.atan2(h.x, -h.z) / DEG) + 360) % 360;
  const cw = 360, cx = W / 2, cy = H - 122;
  ctx.fillStyle = "rgba(5,20,28,0.45)"; ctx.fillRect(cx - cw / 2, cy - 4, cw, 22);
  ctx.font = "11px monospace";
  for (let a = 0; a < 360; a += 15) {
    const d = ((a - yaw + 540) % 360) - 180;
    if (Math.abs(d) > 60) continue;
    const px = cx + (d / 60) * (cw / 2);
    const lbl = { 0: "N", 90: "E", 180: "S", 270: "W" }[a];
    ctx.fillStyle = lbl ? cyan : "rgba(95,232,255,0.5)";
    if (lbl) ctx.fillText(lbl, px - 3, cy + 13); else ctx.fillRect(px, cy + 2, 1, a % 45 ? 5 : 9);
  }
  ctx.fillStyle = cyan; ctx.fillRect(cx - 1, cy - 6, 2, 8);
}

// Ship radar: heading-up, centred on the ship, 500 m out. A sweep line goes round;
// blips: train cars (grey, the engine white), rail guns (orange / red once the
// alarm is up), drones and guards (red), your crew (cyan), flares (yellow).
const RADAR_RANGE = 500;
function drawRadar(ctx, cx, cy, R) {
  const F = ship.headingForward, Rt = ship.headingRight, o = ship.position;
  const toXY = (p) => {
    const d = p.sub(o), x = d.dot(Rt), y = d.dot(F), k = R / RADAR_RANGE;
    const len = Math.hypot(x, y) * k;
    return { x: cx + x * k, y: cy - y * k, out: len > R - 3 };
  };
  ctx.save();
  ctx.fillStyle = "rgba(4,18,14,0.72)";
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  ctx.clip();
  ctx.strokeStyle = "rgba(80,255,170,0.25)"; ctx.lineWidth = 1;
  for (const f of [1 / 3, 2 / 3]) { ctx.beginPath(); ctx.arc(cx, cy, R * f, 0, Math.PI * 2); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
  // Sweep.
  const sw = (performance.now() / 1000) * 2.2 % (Math.PI * 2);
  for (let i = 0; i < 14; i++) {
    const a = sw - i * 0.05;
    ctx.strokeStyle = `rgba(80,255,170,${(0.45 * (1 - i / 14)).toFixed(2)})`;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); ctx.stroke();
  }
  const dot = (p, color, r = 2.5) => {
    const q = toXY(p);
    if (q.out) return;
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fill();
  };
  // Train: a line through the cars.
  ctx.strokeStyle = "rgba(200,210,220,0.7)"; ctx.lineWidth = 3; ctx.beginPath();
  train.cars.forEach((c, i) => { const q = toXY(c.position); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
  ctx.stroke();
  train.cars.forEach((c, i) => dot(c.position, i === 0 ? "#ffffff" : "#aab4bd", i === 0 ? 3.5 : 2.5));
  const hot = combat.active ? "#ff4a3a" : "#ffb43a";
  for (const tu of combat.turrets) if (!tu.dead) dot(tu.t.mesh.position, hot, 3);
  for (const g of combat.guards) if (!g.dead) dot(g.m.position, "#ff4a3a", 2);
  for (const d of combat.drones) if (!d.dead) dot(d.pos, "#ff4a3a", 3);
  for (const f of combat.flares) dot(f.pos, "#ffe27a", 1.8);
  if (!crew.hidden && !crew.dead) dot(crew.position, "#5fe8ff", 2.5);
  for (const r of mp.remotes.values()) if (r.pos && r.s && !r.s.pil && !r.s.hid) dot(r.pos, "#5fe8ff", 2.5);
  ctx.restore();
  // Rim, the ship in the middle, label.
  ctx.strokeStyle = "rgba(80,255,170,0.7)"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = "#50ffaa";
  ctx.beginPath(); ctx.moveTo(cx, cy - 6); ctx.lineTo(cx - 4, cy + 4); ctx.lineTo(cx + 4, cy + 4); ctx.closePath(); ctx.fill();
  ctx.font = "11px monospace"; ctx.textAlign = "center";
  ctx.fillText(`RADAR ${RADAR_RANGE} m`, cx, cy + R + 14);
  ctx.textAlign = "left";
}

let hudLast = performance.now(), hudDt = 0;
function drawHud() {
  const nowMs = performance.now(); hudDt = Math.min(0.1, (nowMs - hudLast) / 1000); hudLast = nowMs;
  const ctx = scene.ctx, W = canvas.width, H = canvas.height;
  helmet.drawOverlay(ctx, W, H);
  if (storm) { ctx.fillStyle = `rgba(225,235,245,${typeof stormHaze === "number" ? stormHaze : 0.22})`; ctx.fillRect(0, 0, W, H); } // blizzard whiteout
  screenFx.draw(ctx, W, H, hudDt, {
    health: combat.crewHealth / combat.specs.crewHealth, downed: combat.downed && !combat.failed,
    bleed: combat.bleed / combat.specs.bleedOut, reviving: revivedBy ? revivedBy.p : 0,
    dead: (crew.dead && !combat.downed && !piloting) || !!combat.failed, cold,
  });
  const tech = helmet.tech; // tech lens up (Tab): all the stats, help and instruments. Off: a clean screen.
  if (tech) drawVirtual(ctx, W, H);
  mp.drawTags(ctx, camera, W, H);
  const lines = [];
  if (net.room) lines.push(`ROOM ${net.room.code}   crew: ${net.room.players.map((p) => p.name + (p.connected ? "" : " (away)")).join(", ")}   (Esc: invite / leave)`);
  const near = nearestCar(piloting ? ship.position : crew.position);
  const nearCar = train.cars[near.ci];

  if (piloting) {
    const closing = ship.velocity.sub(nearCar.forward.scale(train.speed)).dot(nearCar.position.sub(ship.position).normalize());
    lines.push(
      `PILOT   speed ${(ship.velocity.length() * 3.6).toFixed(0)} km/h   train ${(train.speed * 3.6).toFixed(0)} km/h`,
      `Train ${near.d.toFixed(0)} m away   closing ${(closing * 3.6).toFixed(0)} km/h`,
      `Mouse left/right spin  Mouse up/down aim  Hold right-click: look around  Wheel zoom  W/S fwd/back  A/D slide  Space/Shift up/down  Ctrl boost`,
      `Left-click  front guns  (heat ${combat.gunHeat.toFixed(0)}%${combat.gunLocked ? " OVERHEATED" : ""})`,
      `E  leave the controls (autopilot keeps pace with the train, hatch opens)    Z  same    Q  back hatch (${ship.rampTarget ? "open" : "shut"})`,
      `F  flares (${combat.flareSalvos} left)    X  lights (${ship.lights ? "on" : "off"})    V  landing gear (${ship.gearTarget ? "down" : "up"}${ship.onGround ? ", landed" : ""})`,
      `B cloth  Tab tech lens  F1 restart  F2 ski hill  Esc leave fullscreen`,
    );
    if (crew.skis) lines.push(`Skis: mouse or A/D steer  W push  S brake  C tuck (faster)  Shift boosters  Space jump`);
  } else if (gunning) {
    lines.push(
      `TOP GUN   heat ${combat.topHeat.toFixed(0)}%${combat.topLocked ? " OVERHEATED" : ""}`,
      `Mouse aim  Left-click fire  Wheel zoom  E climb down  Z autopilot: hover / keep pace`,
    );
  } else {
    const stance = crew.skis && crew.mode === "ground" ? `  SKIING ${(crew.moveSpeed * 3.6).toFixed(0)} km/h${crew.skiBoosting ? "  BOOST" : ""}${crew.crouching ? "  TUCK" : ""}` : crew.slide ? "  SLIDING" : crew.sneaking ? "  SNEAKING (guards spot you closer)" : "";
    const where = crew.dead ? "dead" : crew.mode === "deck" ? (crew.plat.kind === "inside" ? crew.plat.name : `on the ${crew.plat.name}`)
      : crew.mode === "zip" ? "on the grapple line" : crew.mode === "air" ? "in the air" : "on the rock";
    const owner = mp.active && !mp.ownsShip ? net.nameOf(mp.shipOwner) : null;
    const ap = owner ? `${owner}'s game flies the ship (Z: hover / keep pace)` : !hold ? "-" : hold.fixed ? "hovering here (Z: keep pace with the train)" : `holding beside the ${train.cars[hold.ci].type} car (Z: hover here)`;
    const err = hold && !owner ? holdTarget().position.sub(ship.position).length() : 0;
    lines.push(
      `ON FOOT  ${where}${stance}`,
      `Autopilot: ${ap} (${err.toFixed(1)} m off)   ramp ${ship.rampOpen >= 1 ? "open" : ship.rampOpen <= 0 ? "shut" : "moving"}`,
      `Mouse look  Wheel zoom  W/A/S/D walk  Shift run  C crouch/sneak (while running: slide)  K skis  Space jump (again in the air: boost)  Right-click/G grapple`,
      `Left-click use weapon  1-5 weapons  9 grenade  R reload  Q back hatch   (${weaponHint()})`,
      nearCockpit() ? `E  take the controls` : nearTopGun() ? `E  man the top gun` : `Front of the cabin: E to fly.  Back of the cabin: E for the top gun`,
      `B cloth  L lens  Tab tech lens  F1 restart  Esc leave fullscreen`,
    );
  }
  lines.push(`Loot aboard: $${heist.loot.toLocaleString()} (${heist.stowed} crates)   ` +
    (heist.alarm ? "ALARM!" : `noise ${heist.noise.toFixed(0)}%`));
  ctx.font = "14px monospace";
  ctx.fillStyle = "rgba(10,14,20,0.55)";
  if (tech) {
  const boxW = Math.max(...lines.map((t) => ctx.measureText(t).width)) + 20;
  ctx.fillRect(10, 10, boxW, 32 + lines.length * 21 - 10);
  ctx.fillStyle = "#e8f6ff";
  lines.forEach((t, i) => ctx.fillText(t, 20, 32 + i * 21));
  }

  // Pilot: box on the nearest car.
  if (tech && piloting) {
    const p = camera.project(nearCar.position.add(nearCar.up.scale(3)), W, H);
    if (p) {
      const s = Math.max(14, Math.min(60, 1800 / Math.max(1, p.depth)));
      ctx.strokeStyle = "#ffb43a"; ctx.lineWidth = 2;
      ctx.strokeRect(p.x - s, p.y - s, s * 2, s * 2);
      ctx.fillStyle = "#ffb43a";
      ctx.fillText(`${nearCar.type} ${near.d.toFixed(0)} m`, p.x - s, p.y - s - 6);
    }
  }

  if (tech && !piloting && !gunning && !crew.dead && !combat.downed) drawWeaponBar(ctx, W, H);
  const aboard = piloting || gunning || (crew.mode === "deck" && crew.plat === ship.platform);
  if (tech && aboard && !ship.destroyed) drawRadar(ctx, 125, H - 255, 95); // left, above the bars (the inventory has the top right)

  // Crosshair: orange when the grapple would hook something.
  let hint = null, color = "rgba(255,255,255,0.8)";
  if (!piloting && !gunning && !crew.grapple && !crew.dead) {
    const a = crew.aim();
    if (a) { color = "#ffb43a"; hint = `${a.p.name} ${a.t.toFixed(0)} m`; }
      }
  // Flying: the aimer, where the front guns will hit (mouse up/down moves it).
  if (piloting && !ship.destroyed) {
    const h = combat.rayFirst(ship.aimOrigin, ship.aimDir, SHIP_GUNS.range);
    const p = camera.project(h.at, W, H);
    if (p && p.x > -50 && p.x < W + 50 && p.y > -50 && p.y < H + 50) {
      const foe = h.g || h.d || h.tu || combat._droneNearLine(ship.aimOrigin, ship.aimDir, SHIP_GUNS.range, SHIP_GUNS.assist); // red = the guns will hit it
      ctx.strokeStyle = foe ? "#ff4a3a" : "#ffd27a"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, 15, 0, Math.PI * 2);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(p.x + dx * 9, p.y + dy * 9); ctx.lineTo(p.x + dx * 21, p.y + dy * 21); }
      ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle; ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
      ctx.font = "12px monospace";
      ctx.fillText(`${ship.aimPitch >= 0 ? "+" : ""}${ship.aimPitch.toFixed(0)}°${h.hit ? `  ${h.at.sub(ship.aimOrigin).length().toFixed(0)} m` : ""}`, p.x + 24, p.y + 4);
    }
  }
  ctx.strokeStyle = color; ctx.lineWidth = 2;
  ctx.beginPath();
  const ar = combat.arsenal, gap = piloting || gunning ? 0 : ar.id === "scatter" ? 14 : ar.id === "lance" ? 3 : 0;
  if (piloting) ctx.globalAlpha = 0.3; // flying: the centre mark is only a reference, the aimer is what counts
  ctx.moveTo(W / 2 - 8 - gap, H / 2); ctx.lineTo(W / 2 - gap, H / 2); ctx.moveTo(W / 2 + gap, H / 2); ctx.lineTo(W / 2 + 8 + gap, H / 2);
  ctx.moveTo(W / 2, H / 2 - 8 - gap); ctx.lineTo(W / 2, H / 2 - gap); ctx.moveTo(W / 2, H / 2 + gap); ctx.lineTo(W / 2, H / 2 + 8 + gap);
  ctx.stroke();
  ctx.globalAlpha = 1;
  if (!piloting && !gunning && ar.id === "scatter") { ctx.beginPath(); ctx.arc(W / 2, H / 2, 26, 0, Math.PI * 2); ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.stroke(); }
  if (!piloting && !gunning && ar.id === "lance" && ar.charge > 0) { // charge ring: cyan, white when full
    ctx.beginPath(); ctx.arc(W / 2, H / 2, 20, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ar.charge);
    ctx.strokeStyle = ar.charge >= 1 ? "#ffffff" : ar.charge >= WEAPON_SPECS.lance.minCharge ? "#5fe8ff" : "rgba(95,232,255,0.4)"; ctx.lineWidth = 3; ctx.stroke(); ctx.lineWidth = 2;
  }
  if (hint) { ctx.fillStyle = color; ctx.fillText(hint, W / 2 + 14, H / 2 + 20); }

  // Noise meter (top right).
  if (tech) {
  const mw = 220, mx = W - mw - 20, my = 20;
  ctx.fillStyle = "rgba(10,14,20,0.55)"; ctx.fillRect(mx - 10, my - 10, mw + 20, 46);
  ctx.fillStyle = "#2a3038"; ctx.fillRect(mx, my + 14, mw, 10);
  ctx.fillStyle = heist.alarm ? (Math.floor(performance.now() / 300) % 2 ? "#ff4a3a" : "#ff8a7a") : heist.noise > 50 ? "#ffb43a" : "#5fe8ff";
  ctx.fillRect(mx, my + 14, mw * heist.noise / 100, 10);
  ctx.fillStyle = "#e8f6ff"; ctx.font = "13px monospace";
  ctx.fillText(heist.alarm ? "ALARM — THE THEOCRACY KNOWS" : "Noise", mx, my + 8);
  }

  // What you can do here + progress bar + messages (bottom centre).
  if (!piloting && !gunning && !crew.dead) {
    const pr = heist.prompts();
    const mate = downedMate();
    if (mate) {
      pr.lines.unshift(`${touch.active ? "Hold USE" : "Hold E"}  revive ${net.nameOf(mate.id)}`);
      if (reviveT > 0) pr.progress = { label: `Reviving ${net.nameOf(mate.id)}…`, frac: reviveT / REVIVE.time };
    }
    if (storm && cold > 0.5 && !sheltered()) pr.lines.push(cold >= 1 ? "FREEZING - get inside the ship or a train car!" : "Getting cold - get inside");
    ctx.textAlign = "center"; ctx.font = "16px sans-serif";
    pr.lines.forEach((t, i) => {
      const y = H - 70 - (pr.lines.length - 1 - i) * 26;
      const tw = ctx.measureText(t).width;
      ctx.fillStyle = "rgba(10,14,20,0.6)"; ctx.fillRect(W / 2 - tw / 2 - 10, y - 18, tw + 20, 24);
      ctx.fillStyle = "#e8f6ff"; ctx.fillText(t, W / 2, y);
    });
    if (pr.progress) {
      const bw = 260, bx = W / 2 - bw / 2, by = H / 2 + 40;
      ctx.fillStyle = "rgba(10,14,20,0.6)"; ctx.fillRect(bx - 8, by - 24, bw + 16, 44);
      ctx.fillStyle = "#2a3038"; ctx.fillRect(bx, by, bw, 10);
      ctx.fillStyle = pr.progress.danger ? "#ff4a3a" : "#5fe8ff"; ctx.fillRect(bx, by, bw * Math.min(1, pr.progress.frac), 10);
      ctx.fillStyle = "#e8f6ff"; ctx.font = "14px sans-serif"; ctx.fillText(pr.progress.label, W / 2, by - 8);
    }
    ctx.textAlign = "left";
  }
  heist.messages.forEach((m, i) => {
    ctx.font = "700 18px sans-serif"; ctx.textAlign = "center";
    ctx.fillStyle = `rgba(255,214,140,${Math.min(1, m.t).toFixed(2)})`;
    ctx.fillText(m.text, W / 2, 150 + i * 28);
    ctx.textAlign = "left";
  });
  // Blast flash.
  for (const b of heist.blasts) {
    const near = Math.max(0, 1 - b.pos.sub(camera.position).length() / 60);
    const a = Math.max(0, 0.6 - b.t * 2) * near;
    if (a > 0) { ctx.fillStyle = `rgba(255,240,210,${a.toFixed(2)})`; ctx.fillRect(0, 0, W, H); }
  }

  const banner = (title, sub) => {
    ctx.fillStyle = "rgba(10,16,26,0.7)";
    ctx.fillRect(0, H / 2 - 50, W, 100);
    ctx.fillStyle = "#fff"; ctx.textAlign = "center";
    ctx.font = "700 28px sans-serif"; ctx.fillText(title, W / 2, H / 2 - 12);
    ctx.font = "16px sans-serif"; ctx.fillText(sub, W / 2, H / 2 + 22);
    ctx.textAlign = "left";
  };
  // Health, power, hull (bottom left).
  if (tech) {
  const bar = (x, y, label, frac, color) => {
    ctx.fillStyle = "rgba(10,14,20,0.6)"; ctx.fillRect(x - 8, y - 20, 236, 38);
    ctx.fillStyle = "#2a3038"; ctx.fillRect(x, y, 220, 9);
    ctx.fillStyle = color; ctx.fillRect(x, y, 220 * Math.max(0, Math.min(1, frac)), 9);
    ctx.fillStyle = "#e8f6ff"; ctx.font = "13px monospace"; ctx.fillText(label, x, y - 6);
  };
  const S = combat.specs;
  bar(20, H - 104, `Suit ${combat.crewHealth.toFixed(0)}`, combat.crewHealth / S.crewHealth, combat.crewHealth < 35 ? "#ff4a3a" : "#e8f6ff");
  const ars = combat.arsenal, at = ars.ammoText();
  bar(20, H - 62, `Power ${combat.power.toFixed(0)}   ${ars.spec.name} ${at}${at.startsWith("0/") && ars.spec.reloadTime ? "  R to reload" : ""}`, combat.power / S.power, "#5fe8ff");
  bar(20, H - 20, `Ship hull ${combat.shipHealth.toFixed(0)}`, combat.shipHealth / S.shipHealth, combat.shipHealth < S.shipHealth * 0.3 ? "#ff4a3a" : "#9aa3ab");
  if (gunning) bar(270, H - 20, combat.topLocked ? "Top gun OVERHEATED" : `Top gun heat ${combat.topHeat.toFixed(0)}%`, combat.topHeat / 100, combat.topLocked ? "#ff4a3a" : "#ffd27a");
  if (piloting) bar(270, H - 20, combat.gunLocked ? "Guns OVERHEATED" : `Guns heat ${combat.gunHeat.toFixed(0)}%`, combat.gunHeat / 100,
    combat.gunLocked ? "#ff4a3a" : combat.gunHeat > 70 ? "#ffb43a" : "#ffd27a");
  if (combat.active) {
    ctx.fillStyle = "rgba(10,14,20,0.55)"; ctx.fillRect(W - 250, 64, 240, 26);
    ctx.fillStyle = "#ffb4a8"; ctx.font = "13px monospace";
    ctx.fillText(`Guards ${combat.aliveGuards}  Drones ${combat.aliveDrones}  Turrets ${combat.aliveTurrets}`, W - 240, 82);
  }
  }
  if (combat.flash > 0) { ctx.fillStyle = `rgba(200,20,10,${(combat.flash * 0.6).toFixed(2)})`; ctx.fillRect(0, 0, W, H); }

  if (combat.failed) banner("MISSION FAILED", `${combat.failed}   Press F1 to try again`);
  else if (combat.downed) banner(revivedBy ? `${revivedBy.name} is reviving you… ${Math.round(revivedBy.p * 100)}%` : `DOWN — bleeding out ${combat.bleed.toFixed(0)} s`,
    revivedBy ? "Hang on" : mp.active ? "A crewmate can revive you: they hold E next to you" : "Solo: nobody can revive you (AI crew comes later)");
  else if (crew.dead && !piloting) banner("You fell", "Press F1 to start again");
  else if (document.pointerLockElement !== canvas && !params.has("nolock") && !touch.active) banner("Click to play", "Goes fullscreen and grabs the mouse — Esc gets you out — Tab: tech lens (stats, controls, map markers)");
}

// What the weapon in your hands does (one line for the help box).
function weaponHint() {
  return {
    rifle: "rifle: hold to fire", scatter: "scatter cannon: close-range blast", lance: "rail lance: HOLD to charge, release to fire - pierces",
    blade: "arc blade: click to swing, 3-hit combo, swings bounce bolts back", drone: "hunter drone: click to launch / recall (uses power)",
    grenade: "mag grenade: click to throw, sticks to steel",
  }[combat.arsenal.id];
}

// Weapon bar (bottom right): the six slots, the one in your hands lit up.
function drawWeaponBar(ctx, W, H) {
  const ar = combat.arsenal, bw = 92, bh = 46, gap = 6, n = WEAPON_ORDER.length;
  const x0 = W - n * (bw + gap) - 14, y0 = H - bh - 16;
  WEAPON_ORDER.forEach((id, i) => {
    const x = x0 + i * (bw + gap), on = id === ar.id, sp = WEAPON_SPECS[id];
    ctx.fillStyle = on ? "rgba(20,60,72,0.8)" : "rgba(10,14,20,0.55)"; ctx.fillRect(x, y0, bw, bh);
    ctx.strokeStyle = on ? "#5fe8ff" : "rgba(95,232,255,0.25)"; ctx.lineWidth = on ? 2 : 1; ctx.strokeRect(x, y0, bw, bh);
    ctx.fillStyle = on ? "#5fe8ff" : "rgba(207,239,247,0.7)"; ctx.font = "bold 11px monospace";
    ctx.fillText(sp.key, x + 5, y0 + 13);
    ctx.font = "11px monospace"; ctx.fillText(sp.short, x + 16, y0 + 13);
    ctx.fillStyle = on ? "#e8f6ff" : "rgba(232,246,255,0.6)"; ctx.font = "13px monospace";
    ctx.fillText(ar.ammoText(id), x + 6, y0 + 34);
    if (on && ar.reloading > 0 && sp.reloadTime) { ctx.fillStyle = "#5fe8ff"; ctx.fillRect(x + 4, y0 + bh - 6, (bw - 8) * (1 - ar.reloading / sp.reloadTime), 3); }
    if (id === "grenade" && ar.ammo.grenade < sp.cell) { ctx.fillStyle = "rgba(95,232,255,0.6)"; ctx.fillRect(x + 4, y0 + bh - 6, (bw - 8) * (ar.grenadeTimer / sp.rechargeTime), 3); }
  });
  ctx.lineWidth = 2;
}

requestAnimationFrame(frame);
