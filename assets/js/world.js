/* ==========================================================================
   world.js — the coastline
   1 unit = 1 cm.  A 60 km loop built from harmonics, so the world is
   seamless: drive forever and never meet a seam.
   ========================================================================== */

export const TAU = Math.PI * 2;

export const CFG = {
  segLen: 400,          // 4 m road slice
  segCount: 15000,      // 60 km
  roadW: 760,           // 7.6 m of asphalt
  camHeight: 215,       // camera eye 2.15 m above the tarmac
  camBack: 880,         // 8.8 m behind the car
  drawDist: 62000,      // 620 m of world modelled per frame
  horizon: 0.455,
};

export const TRACK_LEN = CFG.segLen * CFG.segCount;
export const HALF = CFG.roadW / 2;
const K = TAU / TRACK_LEN;

export const SEA_LEVEL = 0;

/* ── the road ──────────────────────────────────────────────────────────── */

export function centerAt(s) {
  return (
    74000 * Math.sin(9 * K * s + 0.40) +
    14500 * Math.sin(17 * K * s + 2.10) +
     2400 * Math.sin(31 * K * s + 4.60) +
      320 * Math.sin(53 * K * s + 1.70)
  );
}

export function elevAt(s) {
  return (
    3900 +
    1750 * Math.sin(3 * K * s + 1.20) +
     820 * Math.sin(7 * K * s + 0.50) +
     260 * Math.sin(13 * K * s + 3.30)
  );
}

export function curvatureAt(s) {
  const h = 5000;
  return (centerAt(s + h) - 2 * centerAt(s) + centerAt(s - h)) / (h * h);
}

/* ── ground ─────────────────────────────────────────────────────────────
   q = lateral offset in half-road-widths.  Cliff on the left (negative),
   the drop to the Pacific on the right (positive).
   ---------------------------------------------------------------------- */

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export function cliffAt(s) {
  return 1 + 0.42 * Math.sin(11 * K * s + 0.7) + 0.20 * Math.sin(23 * K * s + 2.2);
}

export function shoreAt(s) {
  return 1 + 0.30 * Math.sin(9 * K * s + 3.1) + 0.15 * Math.sin(19 * K * s + 0.4);
}

export function groundAt(s, u) {
  const base = elevAt(s);
  const q = u / HALF;

  if (q < 0) {
    const a = -q;
    const H = 1450 * cliffAt(s);                    // cliff face height
    if (a <= 1.00) return base - 16 * smooth((a - 0.96) / 0.04);
    if (a <= 1.28) return base - 16 + 54 * smooth((a - 1.00) / 0.28);       // gravel bank
    if (a <= 2.60) return base + 38 + H * 0.58 * Math.pow(smooth((a - 1.28) / 1.32), 1.35);
    if (a <= 4.60) return base + 38 + H * (0.58 + 0.26 * smooth((a - 2.60) / 2.00));
    if (a <= 9.00) return base + 38 + H * (0.84 + 0.22 * smooth((a - 4.60) / 4.40));
    return base + 38 + H * 1.06 + 400 * Math.min(6, a - 9) * 0.35;
  }

  if (q <= 1.06) return base + 14 * smooth((q - 0.97) / 0.09);
  if (q <= 1.55) return base + 14 - 140 * smooth((q - 1.06) / 0.49);

  const lip = base - 126;
  if (q >= 5.2) return SEA_LEVEL;
  const t = smooth((q - 1.55) / 3.65);
  return lip * (1 - t) * (1 - t) + SEA_LEVEL;
}

/* ── rng ───────────────────────────────────────────────────────────────── */

function mulberry32(a) {
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = (rng, a, b) => a + (b - a) * rng();

/* ── scenery catalogue ───────────────────────────────────────────────── */

const LEFT = [
  { key: 'tree-cedar',        w: 8, q: [4.60, 8.50],  size: [1500, 2100] },
  { key: 'tree-pine',         w: 9, q: [4.40, 8.00],  size: [1300, 1850] },
  { key: 'tree-pines-small',  w: 6, q: [3.60, 6.20],  size: [700, 1050] },
  { key: 'rock-outcrop',      w: 5, q: [2.10, 3.60],  size: [420, 700] },
  { key: 'rock-outcrop-tall', w: 3, q: [2.20, 3.80],  size: [500, 820] },
  { key: 'rock-moss-a',       w: 5, q: [2.05, 3.40],  size: [340, 560] },
  { key: 'rock-moss-b',       w: 3, q: [2.15, 3.60],  size: [360, 590] },
  { key: 'boulder-gray',      w: 4, q: [2.00, 3.20],  size: [300, 500] },
  { key: 'bush-round',        w: 9, q: [1.50, 2.60],  size: [300, 470] },
  { key: 'bush-wide',         w: 5, q: [1.55, 2.80],  size: [330, 500] },
  { key: 'grass-a',           w: 9, q: [1.16, 1.55],  size: [170, 260] },
  { key: 'grass-b',           w: 8, q: [1.16, 1.52],  size: [160, 250] },
  { key: 'pebbles',           w: 5, q: [1.10, 1.32],  size: [140, 210] },
  { key: 'rock-small',        w: 4, q: [1.12, 1.40],  size: [160, 240] },
];

const RIGHT = [
  { key: 'palm-tall',   w: 8, q: [2.60, 3.60], size: [1100, 1500] },
  { key: 'palm-a',      w: 7, q: [2.50, 3.40], size: [850, 1200] },
  { key: 'palm-b',      w: 6, q: [2.55, 3.50], size: [900, 1250] },
  { key: 'palm-c',      w: 6, q: [2.50, 3.40], size: [820, 1150] },
  { key: 'bush-wide',   w: 8, q: [1.45, 2.30], size: [230, 360] },
  { key: 'bush-round',  w: 6, q: [1.42, 2.10], size: [200, 310] },
  { key: 'grass-a',     w: 10, q: [1.12, 1.40], size: [110, 175] },
  { key: 'grass-b',     w: 9, q: [1.12, 1.40], size: [105, 170] },
  { key: 'rock-moss-b', w: 4, q: [1.70, 2.60], size: [250, 400] },
  { key: 'rock-gray',   w: 3, q: [1.75, 2.50], size: [220, 340] },
  { key: 'pebbles',     w: 5, q: [1.12, 1.34], size: [140, 205] },
  { key: 'rock-small',  w: 4, q: [1.15, 1.45], size: [150, 230] },
];

const SIGNS = ['sign-winding', 'sign-50', 'sign-cars', 'sign-curve-r',
               'sign-warn', 'sign-diamond-a', 'sign-rusty', 'sign-diamond-b'];
const POLES = ['pole-a', 'pole-b', 'pole-c', 'pole-d', 'pole-tr-a', 'pole-tr-b', 'pole-lean'];

function pick(rng, list) {
  let total = 0;
  for (let i = 0; i < list.length; i++) total += list[i].w;
  let r = rng() * total;
  for (let i = 0; i < list.length; i++) {
    r -= list[i].w;
    if (r <= 0) return list[i];
  }
  return list[list.length - 1];
}

/* ── build ─────────────────────────────────────────────────────────────── */

export function buildWorld() {
  const { segLen, segCount } = CFG;
  const rng = mulberry32(19690611);
  const props = [];

  const add = (s, q, key, size, flip) => props.push({ s, q, key, size, flip });

  /* telephone poles march along the cliff edge */
  let s = 120;
  while (s < TRACK_LEN) {
    add(s, -rand(rng, 2.15, 2.45), POLES[(rng() * POLES.length) | 0],
        rand(rng, 900, 1080), false);
    s += rand(rng, 2600, 3400) * 10;
  }

  /* road signs */
  s = 700;
  while (s < TRACK_LEN) {
    add(s, -rand(rng, 1.35, 1.50), SIGNS[(rng() * SIGNS.length) | 0],
        rand(rng, 470, 580), false);
    s += rand(rng, 5200, 9000) * 10;
  }

  /* scatter both verges */
  for (let i = 0; i < segCount; i++) {
    const at = i * segLen + rng() * segLen;

    if (rng() < 0.30) {
      const d = pick(rng, LEFT);
      add(at, -rand(rng, d.q[0], d.q[1]), d.key,
          rand(rng, d.size[0], d.size[1]), rng() < 0.5);
    }
    if (rng() < 0.08) {
      const d = pick(rng, LEFT);
      add(at + rng() * 300, -rand(rng, d.q[0] + 1.2, d.q[1] + 3.0), d.key,
          rand(rng, d.size[0] * 1.05, d.size[1] * 1.35), rng() < 0.5);
    }
    if (rng() < 0.24) {
      const d = pick(rng, RIGHT);
      add(at + rng() * 300, rand(rng, d.q[0], d.q[1]), d.key,
          rand(rng, d.size[0], d.size[1]), rng() < 0.5);
    }
    if (rng() < 0.34) {
      const side = rng() < 0.5 ? -1 : 1;
      add(at, side * rand(rng, 1.08, 1.30), 'grass-' + (rng() < 0.5 ? 'a' : 'b'),
          rand(rng, 150, 235), rng() < 0.5);
    }
  }

  props.sort((a, b) => a.s - b.s);
  return { props };
}

export const PROP_KEYS = (() => {
  const set = new Set(['grass-a', 'grass-b']);
  LEFT.forEach((d) => set.add(d.key));
  RIGHT.forEach((d) => set.add(d.key));
  SIGNS.forEach((k) => set.add(k));
  POLES.forEach((k) => set.add(k));
  return [...set];
})();
