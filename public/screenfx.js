// =============================================================================
// screenfx.js — screen-edge effects drawn over the world (on the HUD layer):
//
//   low health  under 40%: red, dark edges close in, pulsing with a heartbeat
//               that speeds up the lower you get
//   downed      dark and red; the clear middle shrinks as you bleed out;
//               brightens while a crewmate revives you
//   revived     eyes opening: dark lids open with a blink, the red fades away
//   dead        the world goes dark red
//   cold        frost creeps in from the edges, blue-white tint
//
//   const fx = new ScreenFX();
//   fx.draw(ctx, W, H, dt, { health, downed, bleed, reviving, dead, cold });
//     health 0..1, bleed = time left 0..1, reviving 0..1, cold 0..1 (all fractions)
// =============================================================================

class ScreenFX {
  constructor() {
    this.t = 0;
    this.hurt = 0; this.down = 0; this.dead = 0; this.cold = 0; this.rev = 0;
    this.wake = 0;            // counts down after being revived (seconds)
    this._wasDowned = false;
    this._frost = null; this._mask = null;
  }

  draw(ctx, W, H, dt, s) {
    this.t += dt;
    const ease = (cur, want, rate) => (this.snap ? want : cur + (want - cur) * (1 - Math.exp(-rate * dt))); // snap: tests
    const h = Math.max(0, Math.min(1, s.health));
    this.hurt = ease(this.hurt, !s.downed && !s.dead && h < 0.4 ? (0.4 - h) / 0.4 : 0, 4);
    this.down = ease(this.down, s.downed ? 1 : 0, s.downed ? 3 : 1.5);
    this.dead = ease(this.dead, s.dead && !s.downed ? 1 : 0, 1.2);
    this.cold = ease(this.cold, s.cold || 0, 3);
    this.rev = ease(this.rev, s.downed ? s.reviving || 0 : 0, 8);
    if (this._wasDowned && !s.downed && !s.dead) this.wake = 2.6; // just got back up
    this._wasDowned = !!s.downed;
    this.wake = Math.max(0, this.wake - dt);

    ctx.save();
    if (this.cold > 0.01) this._drawFrost(ctx, W, H, this.cold);
    if (this.hurt > 0.01) this._drawHurt(ctx, W, H);
    if (this.down > 0.01) this._drawDowned(ctx, W, H, s.bleed ?? 1);
    if (this.wake > 0) this._drawWake(ctx, W, H);
    if (this.dead > 0.01) {
      this._vignette(ctx, W, H, 0.15, "rgba(60,0,0,0.45)", "rgba(8,0,0,0.98)", this.dead);
      ctx.fillStyle = `rgba(25,0,0,${(0.55 * this.dead).toFixed(3)})`; ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }

  /** Heartbeat: two quick bumps (lub-dub) per beat, 0..1. */
  _beat(bpm) {
    const p = (this.t * bpm / 60) % 1;
    const bump = (c, w) => Math.exp(-(((p - c) / w) ** 2));
    return Math.min(1, bump(0.05, 0.045) + 0.7 * bump(0.22, 0.05));
  }

  /** Radial vignette: clear inside `inner` (fraction of the half-diagonal), `mid` colour halfway, `edge` colour at the rim. */
  _vignette(ctx, W, H, inner, mid, edge, alpha = 1) {
    const R = Math.hypot(W, H) / 2;
    const g = ctx.createRadialGradient(W / 2, H / 2, R * Math.max(0, inner), W / 2, H / 2, R);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.45, mid);
    g.addColorStop(1, edge);
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  _drawHurt(ctx, W, H) {
    const a = this.hurt, pulse = this._beat(70 + 75 * a);
    const k = a * (0.7 + 0.3 * pulse);
    this._vignette(ctx, W, H, 0.5 - 0.32 * k, `rgba(165,0,0,${(0.62 * k).toFixed(3)})`, `rgba(20,0,0,${(0.96 * k).toFixed(3)})`);
    ctx.fillStyle = `rgba(0,0,0,${(0.2 * a).toFixed(3)})`; ctx.fillRect(0, 0, W, H); // the world goes darker
  }

  _drawDowned(ctx, W, H, bleed) {
    const d = this.down, r = this.rev, pulse = this._beat(48 + 20 * bleed) * (0.4 + 0.6 * bleed);
    // The clear middle shrinks as you bleed out; reviving opens it back up.
    const inner = (0.08 + 0.34 * bleed) * (1 - 0.15 * pulse) + 0.35 * r;
    ctx.fillStyle = `rgba(55,0,0,${(0.38 * d * (1 - 0.6 * r)).toFixed(3)})`; ctx.fillRect(0, 0, W, H);
    this._vignette(ctx, W, H, inner, `rgba(110,0,0,${(0.6 * d).toFixed(3)})`, `rgba(5,0,0,${(0.98 * d).toFixed(3)})`);
    if (r > 0.01) { // a crewmate's hands on you: warm light in the middle
      const R = Math.hypot(W, H) / 2;
      const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, R * (0.3 + 0.4 * r));
      g.addColorStop(0, `rgba(255,240,220,${(0.22 * r).toFixed(3)})`); g.addColorStop(1, "rgba(255,240,220,0)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
  }

  // Back up: eyelids open, blink once, the red drains away.
  _drawWake(ctx, W, H) {
    const t = 2.6 - this.wake; // seconds since revived
    const sm = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
    let open = sm(t / 0.9);
    if (t > 1.0 && t < 1.35) open *= 1 - Math.sin(((t - 1.0) / 0.35) * Math.PI) * 0.85; // blink
    const fade = 1 - sm((t - 0.8) / 1.8);
    this._vignette(ctx, W, H, 0.2 + 0.5 * (1 - fade), `rgba(120,0,0,${(0.45 * fade).toFixed(3)})`, `rgba(10,0,0,${(0.9 * fade).toFixed(3)})`);
    const lid = (H / 2) * (1 - open) * 1.05;
    if (lid > 0.5) {
      ctx.fillStyle = "#050202";
      ctx.beginPath(); // curved lids
      ctx.moveTo(0, 0); ctx.lineTo(W, 0); ctx.lineTo(W, lid * 0.8); ctx.quadraticCurveTo(W / 2, lid * 1.35, 0, lid * 0.8); ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, H); ctx.lineTo(W, H); ctx.lineTo(W, H - lid * 0.8); ctx.quadraticCurveTo(W / 2, H - lid * 1.35, 0, H - lid * 0.8); ctx.closePath(); ctx.fill();
    }
    if (t < 0.5) { ctx.fillStyle = `rgba(255,245,235,${(0.25 * (1 - t / 0.5)).toFixed(3)})`; ctx.fillRect(0, 0, W, H); }
  }

  // Frost: ice crystals painted once per screen size, shown through a ring that
  // closes in from the edges as you get colder.
  _drawFrost(ctx, W, H, c) {
    if (!this._frost || this._frost.width !== W || this._frost.height !== H) this._buildFrost(W, H);
    const m = this._mask, mc = m.getContext("2d");
    mc.globalCompositeOperation = "copy";
    mc.drawImage(this._frost, 0, 0);
    mc.globalCompositeOperation = "destination-in";
    const R = Math.hypot(W, H) / 2, inner = 1 - 0.75 * c;
    const g = mc.createRadialGradient(W / 2, H / 2, R * inner * 0.75, W / 2, H / 2, R * Math.min(1, inner + 0.25));
    g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,1)");
    mc.fillStyle = g; mc.fillRect(0, 0, W, H);
    mc.globalCompositeOperation = "source-over";
    this._vignette(ctx, W, H, 0.75 - 0.45 * c, `rgba(170,210,240,${(0.25 * c).toFixed(3)})`, `rgba(225,240,255,${(0.7 * c).toFixed(3)})`);
    ctx.fillStyle = `rgba(200,225,250,${(0.1 * c).toFixed(3)})`; ctx.fillRect(0, 0, W, H); // everything a bit paler
    ctx.globalAlpha = Math.min(1, 0.4 + 0.8 * c);
    ctx.drawImage(m, 0, 0);
    ctx.globalAlpha = 1;
  }

  _buildFrost(W, H) {
    const f = (this._frost = document.createElement("canvas"));
    f.width = W; f.height = H;
    (this._mask = document.createElement("canvas")).width = W; this._mask.height = H;
    const g = f.getContext("2d");
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const S = Math.min(W, H);
    // A point near the edges (more of them closer to the rim).
    const edgePoint = () => {
      const side = Math.floor(rnd() * 4), along = rnd(), depth = rnd() ** 2.2 * 0.5 * S;
      return side === 0 ? [along * W, depth] : side === 1 ? [along * W, H - depth] : side === 2 ? [depth, along * H] : [W - depth, along * H];
    };
    // Frosty haze blotches.
    for (let i = 0; i < 90; i++) {
      const [x, y] = edgePoint(), r = 20 + rnd() * 70;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, "rgba(235,245,255,0.28)"); rg.addColorStop(1, "rgba(235,245,255,0)");
      g.fillStyle = rg; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    // Feathery crystals: a stem with side branches, branching again.
    const fern = (x, y, ang, len, depth) => {
      const ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len;
      g.beginPath(); g.moveTo(x, y); g.lineTo(ex, ey); g.stroke();
      if (depth <= 0 || len < 4) return;
      const n = 2 + Math.floor(rnd() * 3);
      for (let i = 1; i <= n; i++) {
        const t = i / (n + 1), bx = x + (ex - x) * t, by = y + (ey - y) * t;
        for (const s of [-1, 1]) if (rnd() < 0.8) fern(bx, by, ang + s * (0.9 + rnd() * 0.3), len * (0.3 + rnd() * 0.25) * (1 - t * 0.5), depth - 1);
      }
    };
    g.lineCap = "round";
    for (let i = 0; i < 230; i++) {
      const [x, y] = edgePoint();
      const toCentre = Math.atan2(H / 2 - y, W / 2 - x) + (rnd() - 0.5) * 2.2;
      g.strokeStyle = `rgba(240,248,255,${(0.35 + rnd() * 0.4).toFixed(2)})`;
      g.lineWidth = 0.8 + rnd() * 1.1;
      fern(x, y, toCentre, 18 + rnd() * 60, 2);
    }
  }
}
