// =============================================================================
// touch.js — on-screen controls for phones and tablets.
//
//   Left half:  touch anywhere → a joystick appears under your thumb (move).
//   Right half: drag to look / aim.
//   Buttons:    round buttons on the right that change with what you're doing,
//               and a small row along the top. Shown on touch screens, or the
//               first time you touch a laptop's screen; hidden with a mouse.
//
//   const touch = new TouchControls({
//     look: (dx, dy) => {...},                  // drag on the right half (pixels)
//     buttons: [{ id, label, key, hold, tap, down, up, show, at: [right, bottom, size] | "top" }],
//       key:  a key code to press (e.g. "KeyE") — sent as a real keydown / keyup
//       hold: true = held down while your finger is on it (else a quick press)
//       tap / down / up: functions instead of a key
//       show: () => true/false, checked every frame (what you're doing right now)
//       label: text, or a function returning text
//     onEnable: () => {...},
//   });
//   touch.stick   → { x, y } each -1..1 (y = forward)
//   touch.active  → true once touch controls are on
//   touch.update() every frame (shows / hides buttons)
// =============================================================================

const TOUCH_CSS = `
#touch { position: fixed; inset: 0; z-index: 4; display: none; touch-action: none; user-select: none; -webkit-user-select: none; }
#touch.on { display: block; }
#touch .tb { position: absolute; display: flex; align-items: center; justify-content: center; text-align: center;
  border-radius: 50%; background: rgba(10,30,40,0.42); border: 2px solid rgba(95,232,255,0.55); color: #e8f6ff;
  font: bold 12px/1.1 ui-monospace, Consolas, monospace; letter-spacing: 0.5px; -webkit-tap-highlight-color: transparent; }
#touch .tb.big { font-size: 15px; border-width: 3px; }
#touch .tb.down { background: rgba(95,232,255,0.45); color: #05141c; }
#touch .tb.hide { display: none; }
#touch .top { position: absolute; top: 8px; left: 50%; transform: translateX(-50%); display: flex; gap: 8px; }
#touch .top .tb { position: static; border-radius: 8px; width: auto; height: 34px; padding: 0 12px; }
#touch .stick { position: absolute; width: 120px; height: 120px; margin: -60px 0 0 -60px; border-radius: 50%;
  border: 2px solid rgba(95,232,255,0.45); background: rgba(10,30,40,0.25); display: none; pointer-events: none; }
#touch .knob { position: absolute; left: 50%; top: 50%; width: 52px; height: 52px; margin: -26px 0 0 -26px; border-radius: 50%;
  background: rgba(95,232,255,0.55); }
#touch .rotate { position: absolute; left: 50%; top: 40%; transform: translate(-50%, -50%); padding: 14px 20px;
  background: rgba(5,20,28,0.85); border: 1px solid #5fe8ff; color: #e8f6ff; font: 16px sans-serif; display: none; pointer-events: none; }
`;

class TouchControls {
  constructor({ look = () => {}, buttons = [], onEnable = () => {} } = {}) {
    this.look = look;
    this.onEnable = onEnable;
    this.stick = { x: 0, y: 0 };
    this.active = false;
    this._stickId = null; this._lookId = null;
    this._stickAt = null; this._lookAt = null;

    const style = document.createElement("style");
    style.textContent = TOUCH_CSS;
    document.head.appendChild(style);
    const root = (this.root = document.createElement("div"));
    root.id = "touch";
    root.innerHTML = `<div class="stick"><div class="knob"></div></div><div class="top"></div><div class="rotate">Turn your phone sideways</div>`;
    document.body.appendChild(root);
    this._stickEl = root.querySelector(".stick");
    this._knob = root.querySelector(".knob");
    this._rotate = root.querySelector(".rotate");

    this.buttons = buttons.map((b) => this._makeButton(b));

    // Joystick + look: touches that start on the background (not on a button).
    root.addEventListener("touchstart", (e) => this._start(e), { passive: false });
    root.addEventListener("touchmove", (e) => this._move(e), { passive: false });
    root.addEventListener("touchend", (e) => this._end(e), { passive: false });
    root.addEventListener("touchcancel", (e) => this._end(e), { passive: false });

    // Turn on: right away on a touch screen, or at the first touch anywhere.
    if (matchMedia("(pointer: coarse)").matches) this.enable();
    addEventListener("touchstart", () => this.enable(), { passive: true, capture: true });
  }

  enable() {
    if (this.active) return;
    this.active = true;
    this.root.classList.add("on");
    document.body.classList.add("touch");
    this.onEnable();
  }

  /** Fullscreen + sideways, where the browser allows it (Android; iPhones don't). */
  goFullscreen() {
    const el = document.documentElement;
    if (document.fullscreenElement || !el.requestFullscreen) return;
    el.requestFullscreen().then(() => {
      if (screen.orientation && screen.orientation.lock) screen.orientation.lock("landscape").catch(() => {});
    }).catch(() => {});
  }

  _makeButton(b) {
    const el = document.createElement("div");
    el.className = "tb" + (b.big ? " big" : "");
    if (b.at === "top") this.root.querySelector(".top").appendChild(el);
    else {
      const [right, bottom, size] = b.at;
      Object.assign(el.style, { right: `${right}px`, bottom: `${bottom}px`, width: `${size}px`, height: `${size}px` });
      this.root.appendChild(el);
    }
    const btn = { ...b, el, label: b.label, _text: "", _shown: null, _held: false };
    const press = () => {
      if (b.key) dispatchEvent(new KeyboardEvent("keydown", { code: b.key, key: b.key, bubbles: true }));
      if (b.down) b.down();
      if (b.tap) b.tap();
    };
    const release = () => {
      if (b.key) dispatchEvent(new KeyboardEvent("keyup", { code: b.key, key: b.key, bubbles: true }));
      if (b.up) b.up();
    };
    el.addEventListener("touchstart", (e) => {
      e.preventDefault(); e.stopPropagation();
      if (btn._held) return;
      btn._held = true; el.classList.add("down");
      press();
      if (!b.hold) setTimeout(() => { release(); }, 60); // a quick press
    }, { passive: false });
    const end = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!btn._held) return;
      btn._held = false; el.classList.remove("down");
      if (b.hold) release();
    };
    el.addEventListener("touchend", end, { passive: false });
    el.addEventListener("touchcancel", end, { passive: false });
    btn.release = () => { if (btn._held) { btn._held = false; el.classList.remove("down"); if (b.hold) release(); } };
    return btn;
  }

  _start(e) {
    e.preventDefault();
    this.goFullscreen();
    for (const t of e.changedTouches) {
      if (t.clientX < innerWidth / 2 && this._stickId === null) {
        this._stickId = t.identifier; this._stickAt = { x: t.clientX, y: t.clientY };
        Object.assign(this._stickEl.style, { left: `${t.clientX}px`, top: `${t.clientY}px`, display: "block" });
        this._setKnob(0, 0);
      } else if (t.clientX >= innerWidth / 2 && this._lookId === null) {
        this._lookId = t.identifier; this._lookAt = { x: t.clientX, y: t.clientY };
      }
    }
  }
  _move(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === this._stickId) {
        const R = 55;
        let dx = t.clientX - this._stickAt.x, dy = t.clientY - this._stickAt.y;
        const len = Math.hypot(dx, dy);
        if (len > R) { dx *= R / len; dy *= R / len; }
        this._setKnob(dx, dy);
        this.stick = { x: dx / R, y: -dy / R };
      } else if (t.identifier === this._lookId) {
        this.look(t.clientX - this._lookAt.x, t.clientY - this._lookAt.y);
        this._lookAt = { x: t.clientX, y: t.clientY };
      }
    }
  }
  _end(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === this._stickId) {
        this._stickId = null; this.stick = { x: 0, y: 0 };
        this._stickEl.style.display = "none";
      } else if (t.identifier === this._lookId) this._lookId = null;
    }
  }
  _setKnob(dx, dy) { this._knob.style.transform = `translate(${dx}px, ${dy}px)`; }

  /** Every frame: show the buttons that fit what you're doing, refresh labels. */
  update() {
    if (!this.active) return;
    for (const b of this.buttons) {
      const shown = !b.show || !!b.show();
      if (shown !== b._shown) {
        b._shown = shown; b.el.classList.toggle("hide", !shown);
        if (!shown) b.release(); // e.g. you left the pilot's seat while holding UP
      }
      const text = typeof b.label === "function" ? b.label() : b.label;
      if (text !== b._text) { b._text = text; b.el.innerHTML = text; }
    }
    this._rotate.style.display = innerHeight > innerWidth ? "block" : "none";
  }
}
