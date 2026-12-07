// =============================================================================
// menu.js — the start screen (menu.html). The crew sits on the benches in the
// back of the ship, back hatch open, flying just ahead of the train; a monitor
// hanging from the cabin ceiling at the back has the menu on it (an HTML page stretched onto the 3D screen,
// so its buttons and text boxes just work).
//
//   PLAY        level list → START (in a room: the host starts it for everyone)
//   MULTIPLAYER name, create / join a room, invite link, leave
//   CREW        name, cloth (scarf / half cape / long cloak)
//   SETTINGS    mouse speed, invert up/down, list of the controls
//
// Saved in localStorage (the game pages read them): playerName, cloth,
// mouseSens, invertY. URL: ?room=CODE joins a friend's room.
// Test URL options: ?crew4 (all four seats filled), ?page=pSettings (open a screen).
// World: test-world.js.
// =============================================================================

const $ = (id) => document.getElementById(id);
const UP = new Point(0, 1, 0);
const flatDir = (v) => new Point(v.x, 0, v.z).normalize();
const yawOf = (v) => Math.atan2(-v.x, -v.z) / DEG;

// ---- the ship, flying beside the train ----
const collide = makeShipCollider(meshProbe([cliff, ground, hill]), train);
const ESCORT = { car: 0, out: 14, up: 5, along: 34 }; // ahead of the engine: out the back you see the train
function escortTarget() {
  const car = train.cars[ESCORT.car], F = flatDir(car.forward);
  const out = F.cross(UP).scale(side === "left" ? 1 : -1); // out over the drop, away from the cliff
  return {
    position: car.position.add(out.scale(ESCORT.out)).add(UP.scale(ESCORT.up)).add(F.scale(ESCORT.along)),
    velocity: car.forward.scale(train.speed),
    yaw: yawOf(F),
  };
}
const start = escortTarget();
const ship = new Ship({ position: [start.position.x, start.position.y, start.position.z], yaw: start.yaw });
ship.velocity = start.velocity;
ship.setView("chase"); // hull + cabin visible (we're inside it)
ship.rampTarget = ship.rampOpen = 1; // back hatch open: the world goes by under the monitor
ship.addTo(scene);

// ---- the monitor: hangs from the cabin ceiling at the back, facing forward ----
const MON = { x: -2.0, y0: 0.08, y1: 1.24, z: 1.0 }; // frame (ship-local)
const SCREEN = { x: MON.x + 0.035, y0: MON.y0 + 0.06, y1: MON.y1 - 0.06, z: MON.z - 0.06 }; // the lit part
function buildMonitor() {
  const b = new CarBuilder(SC.dark);
  b.box(MON.x - 0.08, MON.x, MON.y0, MON.y1, -MON.z, MON.z, SC.dark);                       // casing
  b.box(MON.x, MON.x + 0.03, MON.y0, MON.y1, -MON.z, MON.z, SC.trim);                       // bezel
  b.box(SCREEN.x, SCREEN.x + 0.004, SCREEN.y0, SCREEN.y1, -SCREEN.z, SCREEN.z, { fill: "#06171e", shade: false });
  b.box(MON.x, MON.x + 0.032, MON.y0 + 0.015, MON.y0 + 0.03, -0.3, 0.3, SC.glow);           // status light strip
  for (const z of [-0.6, 0.6]) b.box(MON.x - 0.06, MON.x - 0.02, MON.y1, 1.42, z - 0.02, z + 0.02, SC.trim); // hangers
  return b.mesh.fixOverlaps();
}
const monitorMesh = scene.add(buildMonitor());

// ---- the crew on the benches: whoever is in the room (just you, solo) ----
const SEAT_Z = 0.9, SEAT_H = -0.95 - CABIN_FLOOR; // bench top above the floor
const SEATS = [ // ship-local x, side (-1 left, +1 right); seat 0 is yours when solo
  { x: 0.9, s: -1 }, { x: 0.9, s: 1 }, { x: -0.8, s: -1 }, { x: -0.8, s: 1 },
];
const rigs = SEATS.map(() => { const r = new SuitRig(SUIT_COLORS.raider, { cloth: "halfcape" }); r.addTo(scene); return r; });
const looks = new Map(); // player id → cloth
let seated = [];         // [{ id, name, me }] in seat order

function myCloth() { const c = localStorage.getItem("cloth"); return CLOTH_STYLES.includes(c) ? c : "halfcape"; }
function myName() { return (localStorage.getItem("playerName") || "").trim(); }
function updateSeats() {
  seated = net.room
    ? net.room.players.slice(0, SEATS.length).map((p) => ({ id: p.id, name: p.name, me: p.id === net.id, away: !p.connected }))
    : [{ id: "me", name: myName(), me: true }];
  if (params.has("crew4")) while (seated.length < SEATS.length) seated.push({ id: `t${seated.length}`, name: `Test ${seated.length}` }); // test: full benches
  seated.forEach((p, i) => {
    const cloth = p.me ? myCloth() : looks.get(p.id) || "halfcape";
    if (rigs[i].clothStyle !== cloth) rigs[i].setCloth(cloth);
  });
}
function placeCrew(dt) {
  const fr = ship.frame;
  SEATS.forEach((seat, i) => {
    const p = seated[i];
    const pos = ship.toWorld(seat.x, CABIN_FLOOR + 0.03, seat.s * SEAT_Z);
    const F = fr.right.scale(-seat.s); // facing the aisle
    // Look around a bit: down at your hands, up at the monitor.
    const t = performance.now() / 1000 + i * 2.3;
    const aim = -8 + 10 * Math.sin(t * 0.37) + 4 * Math.sin(t * 1.1);
    rigs[i].update(dt, pos, F, fr.up, { visible: !!p && !p.away, mode: "sit", sitHeight: SEAT_H, aim });
  });
}

// ---- camera: front of the cabin looking back at the monitor; moves in close
// while a screen other than the main one is open ----
const camera = new FreeCamera();
camera.fov = 44;
const EYE_WIDE = { x: 3.6, y: 0.5 }, EYE_CLOSE = { x: 0.5, y: 0.66 };
let mouse = { x: 0, y: 0 }, glance = { x: 0, y: 0 }, closeUp = 0;
addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse") return; mouse.x = e.clientX / innerWidth - 0.5; mouse.y = e.clientY / innerHeight - 0.5; });
function placeCamera(dt) {
  // The view drifts a little toward the mouse, so you can glance around the cabin.
  const k = 1 - Math.exp(-3 * dt);
  glance.x += (mouse.x - glance.x) * k; glance.y += (mouse.y - glance.y) * k;
  // Narrow screens (phones, portrait): widen the view so the monitor still fits side to side.
  const aspect = canvas.width / canvas.height, base = 44;
  camera.fov = aspect >= 1.6 ? base : Math.min(100, 2 * Math.atan(Math.tan((base / 2) * DEG) * 1.6 / aspect) / DEG);
  const want = $("pMain").classList.contains("on") ? 0 : 1;
  closeUp += (want - closeUp) * (1 - Math.exp(-4 * dt));
  const c = closeUp * closeUp * (3 - 2 * closeUp);
  const fr = ship.frame;
  const eye = ship.toWorld(EYE_WIDE.x + (EYE_CLOSE.x - EYE_WIDE.x) * c, EYE_WIDE.y + (EYE_CLOSE.y - EYE_WIDE.y) * c, 0);
  const target = ship.toWorld(MON.x, (SCREEN.y0 + SCREEN.y1) / 2 - 0.12 * (1 - c), 0);
  let dir = target.sub(eye).normalize();
  const g = 1 - 0.7 * c; // less glancing while you work the screen
  dir = rotateAroundAxis(dir, fr.up, -glance.x * 14 * g);
  dir = rotateAroundAxis(dir, dir.cross(fr.up).normalize(), -glance.y * 8 * g);
  camera.setFrame(eye, dir, fr.up);
}

// ---- the monitor page, stretched onto the 3D screen ----
const monitor = $("monitor");
const MW = 960, MH = 552;
function fitMonitor() {
  const W = canvas.width, H = canvas.height;
  const corners = [[SCREEN.y1, SCREEN.z], [SCREEN.y1, -SCREEN.z], [SCREEN.y0, -SCREEN.z], [SCREEN.y0, SCREEN.z]]
    .map(([y, z]) => camera.project(ship.toWorld(SCREEN.x + 0.005, y, z), W, H));
  if (corners.some((c) => !c)) { monitor.style.visibility = "hidden"; return; }
  const scale = canvas.getBoundingClientRect().width / W; // canvas pixels → page pixels
  monitor.style.transform = quadMatrix(corners.map((c) => [c.x * scale, c.y * scale]), MW, MH);
  monitor.style.visibility = "visible";
}
/** CSS matrix3d that maps a w x h box onto the quad [top-left, top-right, bottom-right, bottom-left]. */
function quadMatrix([[x0, y0], [x1, y1], [x2, y2], [x3, y3]], w, h) {
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / det, hh = (dx1 * dy3 - dx3 * dy1) / det;
  const a = x1 - x0 + g * x1, b = x3 - x0 + hh * x3, c = x0;
  const d = y1 - y0 + g * y1, e = y3 - y0 + hh * y3, f = y0;
  const m = [a / w, d / w, 0, g / w, b / h, e / h, 0, hh / h, 0, 0, 1, 0, c, f, 0, 1];
  return `matrix3d(${m.map((v) => +v.toFixed(8)).join(",")})`;
}

// ---- pages ----
function show(id) {
  for (const p of monitor.querySelectorAll(".page")) p.classList.toggle("on", p.id === id);
  if (id === "pMulti" || id === "pCrew") { $("mName").value = $("cName").value = myName(); }
  renderPlay();
}
for (const b of monitor.querySelectorAll("[data-go]")) b.onclick = () => show(b.dataset.go);
addEventListener("keydown", (e) => {
  if (e.code === "Escape" && !$("pMain").classList.contains("on")) show("pMain");
});

// Names: both text boxes (crew page, multiplayer page) set the same saved name.
for (const id of ["mName", "cName"]) {
  $(id).addEventListener("input", (e) => {
    localStorage.setItem("playerName", e.target.value.trim());
    if (net.room) $("cStatus").textContent = "New name shows up the next time you join a room.";
    if (!net.room) updateSeats();
  });
}
function ensureName() {
  let n = myName();
  if (!n) { n = `Raider${Math.floor(Math.random() * 900 + 100)}`; localStorage.setItem("playerName", n); }
  $("mName").value = $("cName").value = n;
  return n;
}

// Crew: cloth.
function renderCloth() {
  for (const b of monitor.querySelectorAll("[data-cloth]")) b.classList.toggle("on", b.dataset.cloth === myCloth());
}
for (const b of monitor.querySelectorAll("[data-cloth]")) {
  b.onclick = () => { localStorage.setItem("cloth", b.dataset.cloth); renderCloth(); updateSeats(); sendLook(); };
}
renderCloth();

// Settings.
const sens = () => Number(localStorage.getItem("mouseSens") || 1);
$("sSens").value = sens();
const showSens = () => { $("sSensV").textContent = `${sens().toFixed(2)}x`; };
showSens();
$("sSens").oninput = (e) => { localStorage.setItem("mouseSens", e.target.value); showSens(); };
const renderInv = () => { const on = localStorage.getItem("invertY") === "1"; $("sInv").textContent = on ? "ON" : "OFF"; $("sInv").classList.toggle("on", on); };
renderInv();
$("sInv").onclick = () => { localStorage.setItem("invertY", localStorage.getItem("invertY") === "1" ? "0" : "1"); renderInv(); };

// ---- multiplayer ----
const net = new Net();
const ensureNet = () => (net.connected ? Promise.resolve() : net.connect(ensureName()));
net.onStatus = (t) => { $("mStatus").textContent = t; };
net.onRoom = (room) => {
  $("mOut").style.display = room ? "none" : "";
  $("mIn").style.display = room ? "" : "none";
  $("barRoom").innerHTML = room ? `ROOM <b>${room.code}</b> · ${room.players.length}/4` : "SOLO";
  $("mainMulti").textContent = room ? `Room ${room.code} · ${room.players.length} crew` : "Play with up to 4 crew";
  if (room) {
    $("mRoom").textContent = room.code;
    $("mPlayers").innerHTML = room.players.map((p) =>
      `${p.id === net.id ? "&gt; " : "&nbsp; "}${p.name.replace(/[<>&]/g, "")}${p.isHost ? " (host)" : ""}${p.connected ? "" : " (away)"}`).join("<br>");
    const u = new URL(location.href); u.searchParams.set("room", room.code); history.replaceState(null, "", u);
    $("mStatus").textContent = room.players.length < 2 ? "Send the invite link to a friend." : "";
    sendLook();
  } else history.replaceState(null, "", location.pathname);
  updateSeats();
  renderPlay();
};
net.onRelay = (from, d) => {
  if (!d || d.k !== "menu") return; // (game messages from crew still in a level)
  if (d.cloth && CLOTH_STYLES.includes(d.cloth)) { looks.set(from, d.cloth); updateSeats(); }
  if (d.start && LEVELS[d.start]) goTo(d.start);
};
function sendLook() { net.relay({ k: "menu", cloth: myCloth() }); }
$("mCreate").onclick = () => ensureNet().then(() => net.create());
$("mJoin").onclick = () => { const c = $("mCode").value.trim(); if (c.length === 4) ensureNet().then(() => net.join(c)); else $("mStatus").textContent = "Room codes are 4 letters."; };
$("mCode").onkeydown = (e) => { if (e.key === "Enter") $("mJoin").onclick(); };
$("mLeave").onclick = () => net.leave();
$("mCopy").onclick = () => {
  if (navigator.clipboard) navigator.clipboard.writeText(location.href);
  $("mStatus").textContent = "Invite link copied.";
};
// Invite link, or coming back from a level while in a room: straight back in.
const inviteCode = params.get("room");
if (inviteCode) { $("mCode").value = inviteCode; ensureNet().then(() => net.join(inviteCode)); }
else if (sessionStorage.getItem("netToken")) ensureNet(); // the server puts us back in our room

// ---- levels ----
const LEVELS = { snowpass: "level1.html", cargo: "heist-test.html" };
function goTo(level) {
  const u = new URL(LEVELS[level], location.href);
  if (net.room) u.searchParams.set("room", net.room.code);
  location.href = u.href;
}
function renderPlay() {
  const waiting = net.room && !net.isHost;
  for (const btn of document.querySelectorAll("button.start")) {
    btn.disabled = !!waiting;
    btn.textContent = waiting ? "HOST STARTS" : "START";
  }
  $("playStatus").textContent = net.room
    ? (net.isHost ? `Starts the level for all ${net.room.players.length} crew in room ${net.room.code}.` : `${net.nameOf(net.room.players[0].id)} (host) picks the level.`)
    : "Solo. Make a room in MULTIPLAYER to bring friends.";
}
for (const btn of document.querySelectorAll("button.start")) btn.onclick = () => {
  if (net.room && !net.isHost) return;
  const level = btn.dataset.level;
  net.relay({ k: "menu", start: level });
  setTimeout(() => goTo(level), 150); // let the message get out first
};
updateSeats();
renderPlay();
if (params.get("page")) { show(params.get("page")); closeUp = 1; } // test: open a screen, e.g. ?page=pSettings

// ---- loop ----
// Snow, but not inside the cabin.
function drawMenuSnow(dt) {
  camera.update();
  const cp = camera.position, fr = ship.frame;
  const wrap = (v, c, half) => (((v - c + half) % (2 * half)) + 2 * half) % (2 * half) + c - half;
  scene.beginPath();
  for (const f of flakes) {
    f.x += wind.x * dt; f.y += wind.y * dt; f.z += wind.z * dt;
    f.x = wrap(f.x, cp.x, 80); f.y = wrap(f.y, cp.y, 60); f.z = wrap(f.z, cp.z, 80);
    const r = f.sub(ship.position);
    if (Math.abs(r.dot(fr.forward)) < 10 && Math.abs(r.dot(fr.up)) < 3 && Math.abs(r.dot(fr.right)) < 3) continue;
    scene.moveTo(f.x, f.y, f.z);
    scene.lineTo(f.x + wind.x * 0.04, f.y + wind.y * 0.04, f.z + wind.z * 0.04);
  }
  scene.stroke({ stroke: "rgba(255,255,255,0.85)", lineWidth: 2 });
}

// Name tags over the crew's heads.
function drawTags() {
  const ctx = scene.ctx, W = canvas.width, H = canvas.height;
  ctx.font = "bold 14px monospace"; ctx.textAlign = "center";
  seated.forEach((p, i) => {
    if (p.away && !p.me) return;
    const s = SEATS[i];
    const q = camera.project(ship.toWorld(s.x, CABIN_FLOOR + SEAT_H + 1.25, s.s * (SEAT_Z - 0.05)), W, H);
    if (!q) return;
    const t = p.me ? (p.name ? `${p.name} (you)` : "You") : p.name, tw = ctx.measureText(t).width;
    ctx.fillStyle = "rgba(5,20,28,0.7)"; ctx.fillRect(q.x - tw / 2 - 6, q.y - 15, tw + 12, 20);
    ctx.fillStyle = p.me ? "#ffd27a" : "#5fe8ff"; ctx.fillText(t, q.x, q.y);
  });
  ctx.textAlign = "left";
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  train.update(dt);
  ship.autopilot(dt, escortTarget(), collide);
  const fr = ship.frame;
  setMeshFrame(monitorMesh, ship.position, fr.forward, fr.up);
  placeCrew(dt);
  placeCamera(dt);
  drawMenuSnow(dt);
  scene.drawFrom(camera);
  drawTags();
  fitMonitor();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
