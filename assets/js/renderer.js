/* ==========================================================================
   renderer.js — pseudo-3D coastal renderer
   A ribbon world (road + cliff + shore) projected through one pinhole
   camera and painted far → near, so cliff faces correctly occlude the road
   behind them.
   ========================================================================== */

import {
  CFG, HALF, centerAt, elevAt, groundAt, curvatureAt, cliffAt, SEA_LEVEL,
} from './world.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;

/* ── palette ───────────────────────────────────────────────────────────── */

const P = {
  topFlat:   [176, 148, 108],   // grassy sun-bleached plateau
  topFlat2:  [158, 138, 100],
  rockFace:  [202, 156, 111],   // sunlit sandstone
  rockDeep:  [138, 96, 66],
  vergeL:    [186, 158, 118],
  vergeR:    [206, 176, 130],
  shoreTop:  [201, 172, 128],
  shoreDeep: [122, 96, 72],
  haze:      [246, 202, 170],
};

const rgb = (c, k = 1) =>
  `rgb(${(c[0] * k) | 0},${(c[1] * k) | 0},${(c[2] * k) | 0})`;

/* ── deterministic hash for surface variation ─────────────────────────── */

function hash(n) {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

/* ── renderer ──────────────────────────────────────────────────────────── */

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.W = 1; this.H = 1; this.dpr = 1;
    this.focal = 800;
    this.art = null;
    this.samples = new Array(420).fill(null);
    this.n = 0;
    this.time = 0;
    this.seaStops = ['#d8b3ac', '#b98f96', '#8d7386'];
    this.headlands = null;
  }

  setArt(art) {
    this.art = art;
    this.sampleBackdrop();
  }

  sampleBackdrop() {
    const img = this.art && this.art.bg && this.art.bg['sea-mood'];
    if (!img) return;
    try {
      const c = document.createElement('canvas');
      c.width = 32; c.height = 32;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, 32, 32);
      const px = (x, y) => {
        const d = g.getImageData(x, y, 1, 1).data;
        return `rgb(${d[0]},${d[1]},${d[2]})`;
      };
      this.seaStops = [px(23, 23), px(23, 27), px(23, 31)];
      this.skyHi = px(20, 6);
    } catch (e) { /* tainted canvas */ }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, Math.round(rect.width || window.innerWidth));
    const h = Math.max(240, Math.round(rect.height || window.innerHeight));
    this.W = w; this.H = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.focal = h * 1.10;
    this.headlands = null;
  }

  /* ── camera ───────────────────────────────────────────────────────────── */

  setup(state) {
    const camS = state.s - CFG.camBack;
    this.camS = camS;
    this.camX = centerAt(camS) + state.camX;
    this.camY = elevAt(camS) + CFG.camHeight + state.camY;
    this.yaw = state.yaw;
    this.sinY = Math.sin(this.yaw);
    this.cosY = Math.cos(this.yaw);
    this.hy = this.H * CFG.horizon + state.camYBob;
  }

  project(x, y, z) {
    const dx = x - this.camX;
    const dz = z - this.camS;
    const fz = dx * this.sinY + dz * this.cosY;
    if (fz < 30) return null;
    const fx = dx * this.cosY - dz * this.sinY;
    const inv = this.focal / fz;
    return { x: this.W * 0.5 + fx * inv, y: this.hy + (this.camY - y) * inv, inv };
  }

  /* ── frame ────────────────────────────────────────────────────────────── */

  render(state) {
    const ctx = this.ctx;
    this.time = state.time;
    this.setup(state);

    ctx.clearRect(0, 0, this.W, this.H);
    this.paintBackdrop(state);
    this.paintHeadlands(state);
    this.buildSamples();
    this.paintPass(state);
    this.paintCar(state);
    this.paintAtmosphere(state);
  }

  /* painted sky + sea; the horizon is locked to the projection horizon */
  paintBackdrop(state) {
    const ctx = this.ctx;
    const { W, H } = this;
    const hy = this.hy;

    const img = this.art && this.art.bg && this.art.bg['sea-mood'];

    if (!img) {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#c9a2ae');
      g.addColorStop(0.3, '#efc0a3');
      g.addColorStop(0.455, '#f8d3b0');
      g.addColorStop(0.6, '#d9b0a8');
      g.addColorStop(1, '#8d7386');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      return;
    }

    const SRC_H = 0.643;                       // painted horizon in the artwork
    const needH = (H - hy) / (1 - SRC_H) + 6;
    const scale = Math.max(needH / img.height, (W * 1.24) / img.width);
    const dw = img.width * scale;
    const dh = img.height * scale;

    const drift = Math.sin(this.yaw * 1.9 + state.s * 0.0000105) * (dw - W) * 0.34;
    const dx = (W - dw) * 0.5 + drift;
    const dy = hy - dh * SRC_H;

    ctx.drawImage(img, dx, dy, dw, dh);

    const bottom = dy + dh;
    if (bottom < H) {
      const g = ctx.createLinearGradient(0, bottom - 2, 0, H);
      g.addColorStop(0, this.seaStops[0]);
      g.addColorStop(0.4, this.seaStops[1]);
      g.addColorStop(1, this.seaStops[2]);
      ctx.fillStyle = g;
      ctx.fillRect(0, bottom - 2, W, H - bottom + 3);
    }

    // warm veil that ties the painting to our fog colour
    const wg = ctx.createLinearGradient(0, hy - H * 0.36, 0, hy + H * 0.08);
    wg.addColorStop(0, 'rgba(255,214,178,0)');
    wg.addColorStop(0.6, 'rgba(251,206,172,0.20)');
    wg.addColorStop(1, 'rgba(244,200,168,0.42)');
    ctx.fillStyle = wg;
    ctx.fillRect(0, hy - H * 0.36, W, H * 0.44);
  }

  /* distant headlands — cheap parallax silhouettes just above the horizon */
  paintHeadlands(state) {
    const ctx = this.ctx;
    const { W } = this;
    const hy = this.hy;

    if (!this.headlands) {
      const rng = mulberry(4711);
      this.headlands = [0, 1, 2].map((layer) => {
        const pts = [];
        const n = 34;
        for (let i = 0; i <= n; i++) {
          const t = i / n;
          pts.push({
            t,
            h: (Math.sin(t * 7.1 + layer * 2.2) * 0.5 + 0.5) *
               (Math.sin(t * 2.3 + layer) * 0.35 + 0.65) *
               (0.55 + rng() * 0.45),
          });
        }
        return pts;
      });
    }

    const layers = [
      { k: 1.00, hgt: 0.070, col: 'rgba(176,133,140,0.55)', speed: 0.050 },
      { k: 0.74, hgt: 0.048, col: 'rgba(154,113,128,0.62)', speed: 0.085 },
      { k: 0.48, hgt: 0.030, col: 'rgba(134,96,118,0.70)', speed: 0.130 },
    ];

    layers.forEach((lay, li) => {
      const pts = this.headlands[li];
      const drift = Math.sin(this.yaw * 1.25 + state.s * 0.0000065 * (li + 1)) * this.W * 0.13 * lay.speed * 20;
      const baseX = -W * 0.12 + drift;
      const span = W * 1.5;

      ctx.beginPath();
      ctx.moveTo(baseX, hy + 2);
      pts.forEach((p) => {
        const x = baseX + p.t * span;
        const y = hy - p.h * this.H * lay.hgt - 1;
        ctx.lineTo(x, y);
      });
      ctx.lineTo(baseX + span, hy + 2);
      ctx.closePath();
      ctx.fillStyle = lay.col;
      ctx.fill();
    });
  }

  /* ── road samples ─────────────────────────────────────────────────────── */

  buildSamples() {
    const buf = this.samples;
    let n = 0;
    let d = 40;
    let step = 85;

    while (d < CFG.drawDist && n < buf.length - 2) {
      const s = this.camS + d;
      let smp = buf[n];
      if (!smp) smp = buf[n] = { p: new Float32Array(72) };
      smp.i = n;
      smp.d = d;
      smp.s = s;
      smp.cx = centerAt(s);
      smp.cy = elevAt(s);
      smp.curv = curvatureAt(s);

      const pl = this.project(smp.cx - HALF, smp.cy, s);
      const pr = this.project(smp.cx + HALF, smp.cy, s);
      smp.ok = !!(pl && pr);
      if (smp.ok) {
        smp.lx = pl.x; smp.ly = pl.y;
        smp.rx = pr.x; smp.ry = pr.y;
        smp.inv = pl.inv;
      }

      const p = smp.p;
      let k = 0;
      for (let r = 0; r < RING_L.length; r++) {
        const q = RING_L[r];
        const y = groundAt(s, -q * HALF);
        const pr2 = this.project(smp.cx - q * HALF, y, s);
        p[k++] = pr2 ? pr2.x : NaN;
        p[k++] = pr2 ? pr2.y : NaN;
        if (r === 0) { smp.h0L = y; }
        if (r === 1) { smp.h1L = y; }
        if (r === RING_L.length - 1) { smp.hFarL = y; }
      }
      smp.leftN = RING_L.length;
      smp.rightStart = k;
      for (let r = 0; r < RING_R.length; r++) {
        const q = RING_R[r];
        const y = groundAt(s, q * HALF);
        const pr2 = this.project(smp.cx + q * HALF, y, s);
        p[k++] = pr2 ? pr2.x : NaN;
        p[k++] = pr2 ? pr2.y : NaN;
        if (r === 0) smp.h0R = y;
        if (r === RING_R.length - 1) smp.hFarR = y;
      }
      smp.rightN = RING_R.length;

      n++;
      d += step;
      step = 95 + d * 0.034;
    }
    this.n = n;
  }

  /* ── far → near painting ──────────────────────────────────────────────── */

  paintPass(state) {
    const S = this.samples;
    const n = this.n;
    const props = state.world.props;
    const lo = lowerBound(props, this.camS);
    const far = Math.min(S[n - 1].s, this.camS + CFG.drawDist);
    let pi = upperBound(props, far) - 1;

    for (let i = n - 2; i >= 0; i--) {
      const a = S[i];
      const b = S[i + 1];
      if (!a.ok || !b.ok) continue;

      const fade = clamp((a.d - 22000) / 34000, 0, 1);
      this.band(a, b, fade);

      while (pi >= lo && props[pi].s > a.s) {
        this.drawProp(props[pi], state);
        pi--;
      }
    }

    while (pi >= lo) {
      if (props[pi].s > this.camS + 30) this.drawProp(props[pi], state);
      pi--;
    }
  }

  band(a, b, fade) {
    const ctx = this.ctx;
    const pa = a.p, pb = b.p;
    const sliceSeed = (a.s / 1100) | 0;

    /* ── cliff ── */
    for (let r = 0; r < a.leftN - 1; r++) {
      const ax0 = pa[r * 2], ay0 = pa[r * 2 + 1];
      const ax1 = pa[r * 2 + 2], ay1 = pa[r * 2 + 3];
      const bx0 = pb[r * 2], by0 = pb[r * 2 + 1];
      const bx1 = pb[r * 2 + 2], by1 = pb[r * 2 + 3];
      if (ax0 !== ax0 || ax1 !== ax1) continue;

      const w = Math.abs(ax1 - ax0) + Math.abs(ay1 - ay0);
      if (a.d > 20000 && w < 1.4) continue;

      let base;
      let k = 1;
      if (r === 0) {
        base = P.vergeL;
        k = 0.94;
      } else if (r === 1) {
        base = blendArr(P.rockDeep, P.vergeL, 0.45);
        k = 0.80;                                  // contact shadow at the foot
      } else {
        const face = r < 12;
        const n1 = hash(sliceSeed * 131 + r * 17);
        const n2 = hash(sliceSeed * 71 + r * 53);
        if (face) {
          base = blendArr(P.rockFace, P.rockDeep, n1 * 0.48 + (r > 8 ? 0.14 : 0));
        } else {
          base = blendArr(P.topFlat, P.topFlat2, n2);
        }
        k = (CLIFF_TONE[r] || 1) * (0.93 + hash(sliceSeed * 311 + r * 61) * 0.14);
        if (n2 > 0.88) k *= 0.84;                  // crevice
        if (face && n1 > 0.93) k *= 0.78;          // deep fracture
      }

      ctx.beginPath();
      ctx.moveTo(ax0, ay0); ctx.lineTo(ax1, ay1);
      ctx.lineTo(bx1, by1); ctx.lineTo(bx0, by0);
      ctx.closePath();
      const col = rgb(base, k);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    /* ── seaward slope ── */
    const ro = a.rightStart, rob = b.rightStart;
    for (let r = 0; r < a.rightN - 1; r++) {
      const ax0 = pa[ro + r * 2], ay0 = pa[ro + r * 2 + 1];
      const ax1 = pa[ro + r * 2 + 2], ay1 = pa[ro + r * 2 + 3];
      const bx0 = pb[rob + r * 2], by0 = pb[rob + r * 2 + 1];
      const bx1 = pb[rob + r * 2 + 2], by1 = pb[rob + r * 2 + 3];
      if (ax0 !== ax0 || ax1 !== ax1) continue;

      const w = Math.abs(ax1 - ax0) + Math.abs(ay1 - ay0);
      if (a.d > 18000 && w < 1.2) continue;

      let base;
      let k = 1;
      if (r === 0) { base = P.vergeR; k = 0.96; }
      else {
        const t = r / (a.rightN - 2);
        base = blendArr(P.shoreTop, P.shoreDeep, Math.pow(t, 0.80));
        k = (SHORE_TONE[r] || 1) * (0.95 + hash(sliceSeed * 57 + r * 23) * 0.14);
        if (hash(sliceSeed * 13 + r * 151) > 0.90) k *= 0.88;
      }

      ctx.beginPath();
      ctx.moveTo(ax0, ay0); ctx.lineTo(ax1, ay1);
      ctx.lineTo(bx1, by1); ctx.lineTo(bx0, by0);
      ctx.closePath();
      const col2 = rgb(base, k);
      ctx.fillStyle = col2;
      ctx.fill();
      ctx.strokeStyle = col2;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    /* foam where the shore meets the water */
    const lastA = (a.rightStart + (a.rightN - 1) * 2);
    const lastB = (b.rightStart + (b.rightN - 1) * 2);
    if (a.hFarR < 40 && pa[lastA] === pa[lastA]) {
      ctx.beginPath();
      ctx.moveTo(pa[lastA], pa[lastA + 1]);
      ctx.lineTo(pb[lastB], pb[lastB + 1]);
      ctx.strokeStyle = 'rgba(250,240,232,0.42)';
      ctx.lineWidth = Math.max(1, 70 * a.inv);
      ctx.stroke();
    }

    /* ── tarmac ── */
    ctx.beginPath();
    ctx.moveTo(a.lx, a.ly);
    ctx.lineTo(a.rx, a.ry);
    ctx.lineTo(b.rx, b.ry);
    ctx.lineTo(b.lx, b.ly);
    ctx.closePath();
    const tone = 0.5 + 0.5 * Math.sin(a.s * 0.00021) * Math.sin(a.s * 0.00083 + 1.3);
    const g = 86 + tone * 9;
    const asph = `rgb(${(g * 1.03) | 0},${g | 0},${(g * 0.99) | 0})`;
    ctx.fillStyle = asph;
    ctx.fill();
    ctx.strokeStyle = asph;
    ctx.lineWidth = 1;
    ctx.stroke();

    this.marks(a, b);
    this.guardrail(a, b);

    if (fade > 0.01) {
      ctx.save();
      ctx.globalAlpha = fade * 0.44;
      ctx.beginPath();
      ctx.moveTo(a.lx, a.ly);
      ctx.lineTo(a.rx, a.ry);
      ctx.lineTo(b.rx, b.ry);
      ctx.lineTo(b.lx, b.ly);
      ctx.closePath();
      ctx.fillStyle = rgb(P.haze);
      ctx.fill();
      ctx.restore();
    }
  }

  /* centre dashes + solid edge lines, measured in world centimetres */
  marks(a, b) {
    const ctx = this.ctx;
    const fade = clamp(1 - (a.d - 8000) / 30000, 0, 1);
    if (fade <= 0.02) return;

    const at = (s, u, dy) => {
      const t = (s - a.s) / (b.s - a.s);
      const cx = a.cx + (b.cx - a.cx) * t;
      const cy = a.cy + (b.cy - a.cy) * t;
      return this.project(cx + u, cy + (dy || 0.6), s);
    };

    const eu = HALF * 0.93;
    ctx.globalAlpha = 0.34 + 0.4 * fade;
    this.quad(at(a.s, -eu), at(b.s, -eu), 13, '#f2ead9');
    this.quad(at(a.s, eu), at(b.s, eu), 13, '#f2ead9');
    ctx.globalAlpha = 1;

    const PERIOD = 1400, ON = 560;
    const start = Math.floor(a.s / PERIOD) * PERIOD;
    for (let p = start; p < b.s; p += PERIOD) {
      const s0 = Math.max(p, a.s);
      const s1 = Math.min(p + ON, b.s);
      if (s1 <= s0) continue;
      const m1 = at(s0, -10), m2 = at(s0, 10), m3 = at(s1, 10), m4 = at(s1, -10);
      if (!m1 || !m2 || !m3 || !m4) continue;
      ctx.globalAlpha = 0.55 + 0.4 * fade;
      ctx.beginPath();
      ctx.moveTo(m1.x, m1.y); ctx.lineTo(m2.x, m2.y);
      ctx.lineTo(m3.x, m3.y); ctx.lineTo(m4.x, m4.y);
      ctx.closePath();
      ctx.fillStyle = '#f6efe2';
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  quad(p1, p2, wcm, color) {
    if (!p1 || !p2) return;
    const ctx = this.ctx;
    const w = Math.max(0.9, wcm * (p1.inv + p2.inv) * 0.5);
    const dx = p2.x - p1.x, dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * w * 0.5, ny = (dx / len) * w * 0.5;
    ctx.beginPath();
    ctx.moveTo(p1.x + nx, p1.y + ny);
    ctx.lineTo(p2.x + nx, p2.y + ny);
    ctx.lineTo(p2.x - nx, p2.y - ny);
    ctx.lineTo(p1.x - nx, p1.y - ny);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  /* W-beam guardrail on the seaward shoulder */
  guardrail(a, b) {
    const ctx = this.ctx;
    const u = HALF * 1.072;
    if (a.d > 34000 || a.d < 1400) return;

    const top = 78, mid = 56, bot = 22;
    const aT = this.project(a.cx + u, a.cy + top, a.s);
    const aM = this.project(a.cx + u, a.cy + mid, a.s);
    const aB = this.project(a.cx + u, a.cy + bot, a.s);
    const bT = this.project(b.cx + u, b.cy + top, b.s);
    const bM = this.project(b.cx + u, b.cy + mid, b.s);
    const bB = this.project(b.cx + u, b.cy + bot, b.s);
    if (!aT || !aM || !aB || !bT || !bM || !bB) return;

    const far = clamp(1 - (a.d - 14000) / 20000, 0, 1);
    const light = `rgba(${(196 - far * 30) | 0},${(190 - far * 30) | 0},${(184 - far * 24) | 0},1)`;
    const dark = `rgba(${(112 - far * 14) | 0},${(106 - far * 10) | 0},${(102 - far * 8) | 0},1)`;

    // upper flange
    ctx.beginPath();
    ctx.moveTo(aT.x, aT.y); ctx.lineTo(bT.x, bT.y);
    ctx.lineTo(bM.x, bM.y); ctx.lineTo(aM.x, aM.y);
    ctx.closePath();
    ctx.fillStyle = light;
    ctx.fill();

    // shadowed lower flange
    ctx.beginPath();
    ctx.moveTo(aM.x, aM.y); ctx.lineTo(bM.x, bM.y);
    ctx.lineTo(bB.x, bB.y); ctx.lineTo(aB.x, aB.y);
    ctx.closePath();
    ctx.fillStyle = dark;
    ctx.fill();

    // sun-catching top edge
    this.quad(aT, bT, 5, 'rgba(255,248,236,0.85)');

    // posts
    if (a.d < 16000) {
      const ph = hash((a.s / 400) | 0);
      if (ph < (b.s - a.s) / 400) {
        const p1 = this.project(a.cx + u, a.cy + mid + 4, a.s);
        const p2 = this.project(a.cx + u, a.cy, a.s);
        if (p1 && p2) this.quad(p1, p2, 15, 'rgba(96,92,86,0.9)');
      }
    }
  }

  /* ── sprites ──────────────────────────────────────────────────────────── */

  drawProp(p, state) {
    const img = state.art.props[p.key];
    if (!img) return;

    const u = p.q * HALF;
    const gy = groundAt(p.s, u);
    const q = this.project(centerAt(p.s) + u, gy, p.s);
    if (!q) return;
    if (q.z < 260 || q.z > CFG.drawDist + 6000) return;

    const w = p.size * q.inv;
    if (w < 1.4) return;
    // anything this close would swallow the frame — the car is here
    if (q.z < 1500 && w > this.W * 0.55) return;
    const h = w * (img.height / img.width);
    if (q.x + w < -60 || q.x - w > this.W + 60) return;

    const ctx = this.ctx;
    const hz = clamp((q.z - 20000) / 38000, 0, 1);
    const near = clamp((q.z - 140) / 500, 0, 1);

    // ground shadow for the close ones
    if (q.z < 14000 && w > 6) {
      ctx.save();
      ctx.globalAlpha = 0.20 * near;
      ctx.beginPath();
      ctx.ellipse(q.x + w * 0.10, q.y, w * 0.42, w * 0.10, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#3b2328';
      ctx.fill();
      ctx.restore();
    }

    ctx.globalAlpha = (1 - hz * 0.45) * near;
    if (p.flip) {
      ctx.save();
      ctx.translate(q.x, q.y);
      ctx.scale(-1, 1);
      ctx.drawImage(img, -w * 0.5, -h, w, h);
      ctx.restore();
    } else {
      ctx.drawImage(img, q.x - w * 0.5, q.y - h, w, h);
    }
    ctx.globalAlpha = 1;

    if (hz > 0.02) {
      ctx.globalAlpha = hz * 0.30;
      ctx.fillStyle = rgb(P.haze);
      ctx.fillRect(q.x - w * 0.5, q.y - h, w, h);
      ctx.globalAlpha = 1;
    }
  }

  paintCar(s) {
    const art = s.art;
    if (!art) return;
    const img = art.cars[s.car][s.carView];
    if (!img) return;
    const ctx = this.ctx;

    const gy = elevAt(s.s);
    const q = this.project(centerAt(s.s) + s.x, gy, s.s);
    if (!q) return;

    const w = s.carW * q.inv;
    const h = w * (img.height / img.width);

    // contact shadow
    ctx.save();
    ctx.translate(q.x, q.y + 1);
    ctx.scale(1, 0.24);
    const sg = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 0.60);
    sg.addColorStop(0, 'rgba(30,16,20,0.50)');
    sg.addColorStop(0.55, 'rgba(30,16,20,0.22)');
    sg.addColorStop(1, 'rgba(30,16,20,0)');
    ctx.beginPath();
    ctx.arc(0, 0, w * 0.60, 0, Math.PI * 2);
    ctx.fillStyle = sg;
    ctx.fill();
    ctx.restore();

    const tilt = clamp(s.steer * 0.018, -0.02, 0.02);
    ctx.save();
    ctx.translate(q.x, q.y);
    ctx.rotate(tilt);
    ctx.drawImage(img, -w * 0.5, -h, w, h);
    ctx.restore();

    if (s.braking) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const gx = q.x, gyy = q.y - h * 0.30;
      const rg = ctx.createRadialGradient(gx, gyy, 0, gx, gyy, w * 0.52);
      rg.addColorStop(0, 'rgba(255,70,48,0.40)');
      rg.addColorStop(1, 'rgba(255,70,48,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(gx - w * 0.55, gyy - w * 0.36, w * 1.1, w * 0.72);
      ctx.restore();
    }
  }

  /* sun bloom + sea sparkle, laid over everything but the HUD */
  paintAtmosphere(state) {
    const ctx = this.ctx;
    const { W } = this;
    const hy = this.hy;

    // sun bloom
    const sunX = W * 0.735;
    const rg = ctx.createRadialGradient(sunX, hy - this.H * 0.075, 0, sunX, hy - this.H * 0.075, this.H * 0.55);
    rg.addColorStop(0, 'rgba(255,232,196,0.20)');
    rg.addColorStop(0.35, 'rgba(255,206,160,0.10)');
    rg.addColorStop(1, 'rgba(255,196,150,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, hy + this.H * 0.3);

    // glitter path on the water
    const t = state.time;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const gx0 = sunX;
    for (let i = 0; i < 26; i++) {
      const f = i / 26;
      const y = hy + 4 + f * (this.H - hy) * 0.92;
      const spread = 12 + f * 190;
      const a = (0.055 + 0.09 * (1 - f)) * (0.55 + 0.45 * Math.sin(t * 2.1 + i * 1.7));
      ctx.fillStyle = `rgba(255,226,190,${a.toFixed(3)})`;
      const w = spread * (0.6 + 0.4 * Math.sin(t * 1.3 + i));
      ctx.fillRect(gx0 - w * 0.5, y, w, Math.max(1, 1.4 + f * 2.4));
    }
    ctx.restore();
  }
}

/* ── ring tables (lateral offsets in half-road-widths) ─────────────────── */

const RING_L = [
  1.00, 1.08, 1.16, 1.28, 1.40, 1.52, 1.66, 1.82, 2.00,
  2.22, 2.48, 2.80, 3.20, 3.70, 4.30, 5.10, 6.20, 7.60, 9.20,
];
const RING_R = [
  1.00, 1.04, 1.10, 1.18, 1.30, 1.46, 1.70, 2.00, 2.40,
  2.90, 3.50, 4.20, 4.75, 5.20,
];
/* per-band tonal offsets — reads as strata rather than one flat wall */
const CLIFF_TONE = [
  0.72, 0.80, 0.86, 0.90, 0.85, 0.94, 0.88, 1.00, 1.06,
  0.96, 1.02, 0.94, 1.00, 0.92, 0.98, 1.04, 0.96, 0.90, 0.86,
];
const SHORE_TONE = [1.00, 0.96, 0.90, 0.84, 0.78, 0.72, 0.66, 0.61, 0.56, 0.51, 0.46, 0.42, 0.38, 0.34];

/* ── helpers ───────────────────────────────────────────────────────────── */

function blendArr(a, b, t) {
  return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
}

function mulberry(a) {
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lowerBound(arr, v) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (arr[m].s < v) lo = m + 1; else hi = m;
  }
  return lo;
}

function upperBound(arr, v) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (arr[m].s <= v) lo = m + 1; else hi = m;
  }
  return lo;
}
