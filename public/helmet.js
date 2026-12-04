// =============================================================================
// helmet.js — looking through the suit's helmet (first person).
//
// Lenses (L cycles them):
//   clear     — plain visor
//   night     — red night vision: everything amplified into red, scanlines, grain
//   thermal   — infrared: the scene is coloured by heat (scene.thermal, mesh.heat)
//   virtual   — virtual vision: the in-helmet menu, inventory and markers
//               (the game page draws its own markers via drawVirtual)
//
//   const helmet = new Helmet(scene, canvas);
//   helmet.apply(firstPerson, dt);       // each frame, before scene.drawFrom
//   helmet.drawOverlay(ctx, W, H);       // each frame, after (on the HUD layer)
//
// Needs: 3d.js (Scene with .thermal / .background).
// =============================================================================

const HELMET_LENSES = [
  { id: "clear", name: "Clear visor" },
  { id: "night", name: "Red night vision",
    filter: "grayscale(1) brightness(0.8) contrast(1.45) sepia(1) hue-rotate(-50deg) saturate(4.5)" },
  { id: "thermal", name: "Infrared", thermal: true, background: "#04050c", filter: "contrast(1.08)" },
  { id: "virtual", name: "Virtual vision", filter: "saturate(0.55) brightness(0.9) contrast(1.05)" },
];

class Helmet {
  constructor(scene, canvas) {
    this.scene = scene;
    this.canvas = canvas;
    this.index = 0;
    this.active = false;
    this.time = 0;
    this._switch = 0;              // flash when changing lens
    this._background = scene.background;
    this._grain = null;
  }

  get lens() { return HELMET_LENSES[this.index]; }
  /** The lens actually showing (clear when you're not looking through the helmet). */
  get showing() { return this.active ? this.lens : HELMET_LENSES[0]; }

  cycle() {
    this.index = (this.index + 1) % HELMET_LENSES.length;
    this._switch = 0.3;
    return this.lens;
  }

  /** Call every frame before drawing. active = first person (looking through the helmet). */
  apply(active, dt) {
    this.active = active;
    this.time += dt;
    this._switch = Math.max(0, this._switch - dt);
    const L = this.showing;
    const filter = L.filter || "";
    if (this.canvas.style.filter !== filter) this.canvas.style.filter = filter;
    this.scene.thermal = !!L.thermal;
    this.scene.background = L.background || this._background;
  }

  /** Helmet frame + lens effects, drawn on the HUD layer. */
  drawOverlay(ctx, W, H) {
    if (!this.active) return;
    const L = this.lens, t = this.time;
    ctx.save();

    // Lens-specific effects.
    if (L.id === "night") {
      ctx.fillStyle = "rgba(255,40,20,0.06)";
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "rgba(0,0,0,0.13)";
      const off = Math.floor(t * 40) % 4;
      for (let y = off; y < H; y += 4) ctx.fillRect(0, y, W, 1.5);
      this._drawGrain(ctx, W, H, "rgba(255,120,100,0.22)");
    } else if (L.id === "thermal") {
      // Temperature scale (bottom right).
      const x = W - 330, y = H - 60, w = 220;
      const g = ctx.createLinearGradient(x, 0, x + w, 0);
      [["#05050f", 0], ["#1f0d73", 0.2], ["#a60d73", 0.45], ["#f24d0d", 0.65], ["#ffd933", 0.85], ["#ffffeb", 1]]
        .forEach(([c, s]) => g.addColorStop(s, c));
      ctx.fillStyle = "rgba(0,0,0,0.5)"; ctx.fillRect(x - 10, y - 24, w + 20, 44);
      ctx.fillStyle = g; ctx.fillRect(x, y, w, 10);
      ctx.fillStyle = "#e8f6ff"; ctx.font = "12px monospace";
      ctx.fillText("COLD", x, y - 6); ctx.fillText("HOT", x + w - 24, y - 6);
      this._drawGrain(ctx, W, H, "rgba(255,255,255,0.08)");
    } else if (L.id === "virtual") {
      ctx.fillStyle = "rgba(95,232,255,0.05)";
      ctx.fillRect(0, 0, W, H);
      // Corner brackets of the virtual display.
      ctx.strokeStyle = "rgba(95,232,255,0.7)"; ctx.lineWidth = 2;
      const m = 40, s = 40;
      for (const [cx, cy, dx, dy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]]) {
        ctx.beginPath(); ctx.moveTo(cx, cy + dy * s); ctx.lineTo(cx, cy); ctx.lineTo(cx + dx * s, cy); ctx.stroke();
      }
    }

    // The helmet itself: dark rounded edge of the visor.
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.hypot(W, H) * 0.55);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.75, "rgba(5,8,12,0.35)");
    g.addColorStop(1, "rgba(5,8,12,0.85)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // Visor edge: solid black outside the rounded visor (the corners), and a
    // dark rim along its edge.
    const r = Math.min(W, H) * 0.22, m = 7;
    const visor = () => {
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(m, m, W - 2 * m, H - 2 * m, r);
      else ctx.rect(m, m, W - 2 * m, H - 2 * m);
    };
    visor();
    ctx.rect(0, 0, W, H);
    ctx.fillStyle = "#000";
    ctx.fill("evenodd");
    visor();
    ctx.strokeStyle = "rgba(12,15,20,0.95)"; ctx.lineWidth = 12;
    ctx.stroke();

    // Lens name (top centre) and the switch flash.
    const label = `◉ ${L.name.toUpperCase()}   ·   L: next lens`;
    ctx.font = "13px monospace";
    const tw = ctx.measureText(label).width;
    const ly = H - 74;
    ctx.fillStyle = "rgba(10,14,20,0.6)"; ctx.fillRect(W / 2 - tw / 2 - 10, ly - 17, tw + 20, 24);
    ctx.fillStyle = L.id === "night" ? "#ff8a7a" : L.id === "thermal" ? "#ffd27a" : L.id === "virtual" ? "#5fe8ff" : "#e8f6ff";
    ctx.fillText(label, W / 2 - tw / 2, ly);
    if (this._switch > 0) {
      ctx.fillStyle = `rgba(230,250,255,${(this._switch / 0.3 * 0.35).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }

  // Sensor grain: a small random speckle tile, re-rolled a few times a second.
  _drawGrain(ctx, W, H, color) {
    const n = Math.floor(this.time * 12);
    if (!this._grain || this._grainN !== n || this._grainColor !== color) {
      const c = this._grain || document.createElement("canvas");
      c.width = c.height = 128;
      const g = c.getContext("2d");
      g.clearRect(0, 0, 128, 128);
      g.fillStyle = color;
      for (let i = 0; i < 260; i++) g.fillRect(Math.random() * 128, Math.random() * 128, 1.5, 1.5);
      this._grain = c; this._grainN = n; this._grainColor = color;
    }
    ctx.fillStyle = ctx.createPattern(this._grain, "repeat");
    ctx.fillRect(0, 0, W, H);
  }
}
