// Objects are described as a few voxel shapes (JSON, so an AI can write them later), then turned into real bricks.
//
// Grid: x and z run from -12 to 11 (the 24x24 baseplate; +z faces the camera, +x is to the right),
// y counts brick layers from 0 (one layer = 1.2 studs tall). Voxel (x, y, z) has its centre at (x+.5, y+.5, z+.5).
// Each op is one shape plus { color, mode? }; mode is 'add' (default), 'cut' (remove) or 'paint' (recolour what's there).
//   { box:  [x0, x1, y0, y1, z0, z1] }            inclusive voxel ranges
//   { cyl:  [cx, cz, r, y0, y1] }                  upright cylinder; with axis:'x' it is [cy, cz, r, x0, x1], with axis:'z' [cx, cy, r, z0, z1]
//   { cone: [cx, cz, r0, r1, y0, y1] }             radius goes from r0 at y0 to r1 at y1
//   { ball: [cx, cy, cz, rx, ry, rz] }             ellipsoid; cy and ry are in layers
//   { voxels: [[x, y, z], ...] }
import { TYPES, PALETTE } from './palette.js';

export const GRID = { min: -12, max: 11, top: 26 };
const LAYER = 1.2;
const key = (x, y, z) => `${x},${y},${z}`;

export function voxelize(model, { hollow = true } = {}) {
  const vox = new Map();
  const put = (x, y, z, op) => {
    if (x < GRID.min || x > GRID.max || z < GRID.min || z > GRID.max || y < 0 || y > GRID.top) return;
    const k = key(x, y, z), mode = op.mode || 'add';
    if (mode === 'cut') vox.delete(k);
    else if (mode === 'paint') { if (vox.has(k)) vox.set(k, op.color); }
    else vox.set(k, op.color);
  };
  const range = (a, b) => { const r = []; for (let i = Math.floor(Math.min(a, b)); i <= Math.ceil(Math.max(a, b)); i++) r.push(i); return r; };
  const all = range(GRID.min, GRID.max);
  for (const op of model.ops) {
    if (op.color && !(op.color in PALETTE)) op.color = 'lightgray';
    if (op.box) {
      const [x0, x1, y0, y1, z0, z1] = op.box.map(Math.round);
      for (const x of range(x0, x1)) for (const y of range(y0, y1)) for (const z of range(z0, z1)) put(x, y, z, op);
    } else if (op.cyl) {
      const [p, q, r, t0, t1] = op.cyl, ax = op.axis || 'y';
      for (const t of range(Math.round(t0), Math.round(t1))) {
        if (ax === 'y') { for (const x of all) for (const z of all) if ((x + .5 - p) ** 2 + (z + .5 - q) ** 2 <= r * r + 0.01) put(x, t, z, op); }
        else if (ax === 'x') { for (let y = 0; y <= GRID.top; y++) for (const z of all) if (((y + .5 - p) * LAYER) ** 2 + (z + .5 - q) ** 2 <= r * r + 0.01) put(t, y, z, op); }
        else { for (const x of all) for (let y = 0; y <= GRID.top; y++) if ((x + .5 - p) ** 2 + ((y + .5 - q) * LAYER) ** 2 <= r * r + 0.01) put(x, y, t, op); }
      }
    } else if (op.cone) {
      const [cx, cz, r0, r1, y0, y1] = op.cone;
      for (const y of range(Math.round(y0), Math.round(y1))) {
        const r = y1 === y0 ? r0 : r0 + (r1 - r0) * (y - y0) / (y1 - y0);
        for (const x of all) for (const z of all) if ((x + .5 - cx) ** 2 + (z + .5 - cz) ** 2 <= r * r + 0.01) put(x, y, z, op);
      }
    } else if (op.ball) {
      const [cx, cy, cz, rx, ry, rz] = op.ball;
      for (const y of range(cy - ry, cy + ry)) for (const x of range(cx - rx, cx + rx)) for (const z of range(cz - rz, cz + rz))
        if (((x + .5 - cx) / rx) ** 2 + ((y + .5 - cy) / ry) ** 2 + ((z + .5 - cz) / rz) ** 2 <= 1.0001) put(x, y, z, op);
    } else if (op.voxels) for (const [x, y, z] of op.voxels) put(x, y, z, op);
  }
  // hollow it out: a voxel boxed in on all six sides is never seen, so no brick is spent on it
  if (!hollow) return vox;
  const solid = new Map();
  for (const [k, c] of vox) {
    const [x, y, z] = k.split(',').map(Number);
    const hidden = y > 0 && vox.has(key(x + 1, y, z)) && vox.has(key(x - 1, y, z)) && vox.has(key(x, y + 1, z)) && vox.has(key(x, y - 1, z)) && vox.has(key(x, y, z + 1)) && vox.has(key(x, y, z - 1));
    if (!hidden) solid.set(k, c);
  }
  return solid;
}

// Largest bricks first, so the build uses big pieces where it can.
const SIZES = TYPES.map((t, i) => ({ t: i, a: t[0], b: t[1] })).sort((p, q) => q.a * q.b - p.a * p.b || q.a - p.a);

/**
 * Greedy brick layout, layer by layer. Alternating the preferred orientation per layer staggers the joints like a real build.
 * stock(type, color) says how many loose bricks of that kind are on the desk; when none fit, the piece is marked spawn: true.
 * Returns [{ type, color, x0, z0, ax, az, layer, spawn }] where ax/az are the brick's extent along x/z.
 */
export function brickify(vox, stock) {
  const used = new Map(), layers = new Map(), out = [];
  const take = (t, c) => { const k = t + ':' + c, n = (used.get(k) || 0); if (n < stock(t, c)) { used.set(k, n + 1); return true; } return false; };
  for (const k of vox.keys()) { const y = +k.split(',')[1]; if (!layers.has(y)) layers.set(y, []); layers.get(y).push(k); }
  for (const y of [...layers.keys()].sort((a, b) => a - b)) {
    const odd = y % 2 === 1, claimed = new Set();
    const cells = layers.get(y).map((k) => k.split(',').map(Number))
      .sort((p, q) => odd ? (p[0] - q[0] || p[2] - q[2]) : (p[2] - q[2] || p[0] - q[0]));
    for (const [x, , z] of cells) {
      if (claimed.has(key(x, y, z))) continue;
      const color = vox.get(key(x, y, z)), fits = [];
      for (const s of SIZES) {
        const orients = s.a === s.b ? [[s.a, s.b]] : (odd ? [[s.b, s.a], [s.a, s.b]] : [[s.a, s.b], [s.b, s.a]]);
        for (const [ax, az] of orients) {
          let ok = true;
          for (let i = 0; i < ax && ok; i++) for (let k = 0; k < az && ok; k++) { const kk = key(x + i, y, z + k); ok = vox.get(kk) === color && !claimed.has(kk); }
          if (ok) fits.push({ t: s.t, ax, az });
        }
      }
      let pick = fits.find((f) => take(f.t, color)), spawn = false;
      if (!pick) { pick = fits[0]; spawn = true; }
      for (let i = 0; i < pick.ax; i++) for (let k = 0; k < pick.az; k++) claimed.add(key(x + i, y, z + k));
      out.push({ type: pick.t, color, x0: x, z0: z, ax: pick.ax, az: pick.az, layer: y, spawn });
    }
  }
  return out;
}

// ---------- built-in models (until the AI hook-up exists) ----------
function heartVoxels() {
  const v = [];
  for (let x = -9; x <= 8; x++) for (let y = 0; y <= 15; y++) {
    const u = (x + .5) / 7.6, w = ((y + .5) * LAYER - 7.4) / 7.6;   // classic heart curve, scaled to the grid
    if ((u * u + w * w - 1) ** 3 - u * u * w ** 3 <= 0) for (const z of [-1, 0]) v.push([x, y, z]);
  }
  return v;
}

export const MODELS = {
  lamp: { ops: [
    { cyl: [0, 0, 4.6, 0, 0], color: 'darkgray' },
    { cyl: [0, 0, 3.2, 1, 1], color: 'darkgray' },
    { ball: [0, 10, 0, 1.8, 1.4, 1.8], color: 'white' },
    { cone: [0, 0, 6.2, 3.4, 10, 15], color: 'yellow' },
    { cone: [0, 0, 5.2, 2.4, 9, 14], mode: 'cut' },
    { box: [-1, 0, 2, 14, -1, 0], color: 'lightgray' },   // the stem runs up inside the shade to hold it
    { ball: [0, 10, 0, 1.8, 1.4, 1.8], color: 'white' },
    { cyl: [0, 0, 6.3, 10, 10], color: 'orange', mode: 'paint' },
  ] },
  house: { ops: [
    { box: [-8, 7, 0, 5, -6, 5], color: 'white' },
    ...[0, 1, 2, 3, 4, 5, 6].map((j) => ({ box: [-9, 8, 6 + j, 6 + j, -7 + j, 6 - j], color: 'red' })),   // stepped gable roof
    { box: [-1, 0, 0, 3, 5, 5], color: 'brown' },
    { box: [-6, -4, 2, 3, 5, 5], color: 'azure' },
    { box: [3, 5, 2, 3, 5, 5], color: 'azure' },
    { box: [4, 5, 9, 13, -3, -2], color: 'darkgray' },
    { box: [-10, 9, 0, 0, 6, 8], color: 'green' },
    { box: [-1, 0, 0, 0, 6, 8], color: 'tan' },
  ] },
  tree: { ops: [
    { box: [-1, 0, 0, 6, -1, 0], color: 'brown' },
    { ball: [0, 9.5, 0, 6.5, 5, 6.5], color: 'green' },
    { ball: [2, 12, 2, 3.5, 3, 3.5], color: 'lime' },
    { ball: [-3, 8, 3, 3, 2.5, 3], color: 'lime' },
    { voxels: [[4, 8, 4], [-5, 11, 2], [1, 6, 5], [5, 11, -1], [-2, 13, 3]], color: 'red', mode: 'paint' },
    { voxels: [[4, 8, 5], [-5, 11, 4], [1, 6, 6], [6, 11, 0], [-2, 13, 5]], color: 'red', mode: 'paint' },
  ] },
  duck: { ops: [
    { ball: [-1, 3, 0, 7, 4, 5], color: 'yellow' },
    { ball: [-7, 6, 0, 2.5, 2.5, 2.5], color: 'yellow' },
    { ball: [3.5, 9, 0, 3.4, 3, 3.4], color: 'yellow' },
    { box: [6, 9, 8, 8, -1, 0], color: 'orange' },
    { box: [6, 8, 9, 9, -1, 0], color: 'orange' },
    { voxels: [[5, 10, 1], [5, 10, -2]], color: 'black', mode: 'paint' },
  ] },
  rocket: { ops: [
    { cyl: [0, 0, 3.2, 1, 14], color: 'white' },
    { cone: [0, 0, 3.2, 0.8, 15, 19], color: 'red' },
    { box: [-1, 0, 0, 5, -6, 5], color: 'red' },
    { box: [-6, 5, 0, 5, -1, 0], color: 'red' },
    { cyl: [0, 0, 3.2, 1, 14], color: 'white' },
    { cyl: [0, 0, 2.2, 0, 0], color: 'darkgray' },
    { box: [-1, 0, 10, 11, 2, 2], color: 'azure', mode: 'paint' },
    { cyl: [0, 0, 3.3, 7, 7], color: 'blue', mode: 'paint' },
  ] },
  mushroom: { ops: [
    { ball: [0, 7, 0, 7.5, 5, 7.5], color: 'red' },
    { box: [-12, 11, 0, 7, -12, 11], mode: 'cut' },
    { cyl: [0, 0, 6.5, 7, 7], color: 'white' },
    { cyl: [0, 0, 2.6, 0, 7], color: 'white' },
    { cyl: [0, 0, 3.2, 0, 0], color: 'tan' },
    { ball: [3, 11, 3, 1.6, 1.2, 1.6], color: 'white', mode: 'paint' },
    { ball: [-4, 10, 2, 1.6, 1.2, 1.6], color: 'white', mode: 'paint' },
    { ball: [0, 12, -2, 1.8, 1.2, 1.8], color: 'white', mode: 'paint' },
    { ball: [5, 9, -3, 1.4, 1.2, 1.4], color: 'white', mode: 'paint' },
    { ball: [-2, 9, 6, 1.4, 1.4, 1.4], color: 'white', mode: 'paint' },
  ] },
  mug: { ops: [
    { cyl: [0, 0, 5, 0, 8], color: 'blue' },
    { cyl: [0, 0, 4, 1, 8], mode: 'cut' },
    { cyl: [0, 0, 4, 6, 6], color: 'brown' },
    { box: [5, 7, 6, 6, -1, 0], color: 'blue' },
    { box: [5, 7, 2, 2, -1, 0], color: 'blue' },
    { box: [7, 7, 2, 6, -1, 0], color: 'blue' },
    { cyl: [0, 0, 5.1, 4, 4], color: 'white', mode: 'paint' },
  ] },
  car: { ops: [
    { box: [-8, 7, 1, 2, -4, 3], color: 'red' },
    { box: [-4, 3, 3, 4, -4, 3], color: 'azure' },
    { box: [-4, 3, 5, 5, -4, 3], color: 'red' },
    { box: [-4, -4, 3, 4, -4, 3], color: 'red' },
    { box: [3, 3, 3, 4, -4, 3], color: 'red' },
    { cyl: [-4.5, 1, 1.9, 4, 4], axis: 'z', color: 'black' },
    { cyl: [-4.5, 1, 1.9, -5, -5], axis: 'z', color: 'black' },
    { cyl: [4.5, 1, 1.9, 4, 4], axis: 'z', color: 'black' },
    { cyl: [4.5, 1, 1.9, -5, -5], axis: 'z', color: 'black' },
    { box: [7, 7, 2, 2, -3, -2], color: 'yellow' },
    { box: [7, 7, 2, 2, 1, 2], color: 'yellow' },
    { box: [-8, -8, 2, 2, -3, -3], color: 'orange' },
    { box: [-8, -8, 2, 2, 2, 2], color: 'orange' },
  ] },
  heart: { ops: [{ voxels: heartVoxels(), color: 'red' }] },
};

const ALIASES = { light: 'lamp', 'desk lamp': 'lamp', 'table lamp': 'lamp', home: 'house', cottage: 'house', 'rubber duck': 'duck', duckie: 'duck',
  spaceship: 'rocket', 'space ship': 'rocket', toadstool: 'mushroom', cup: 'mug', 'coffee mug': 'mug', 'coffee cup': 'mug', automobile: 'car', 'race car': 'car', love: 'heart' };

/** Look up a built-in model by what a viewer typed ("a lamp", "Lamps!", "rubber duck"). */
export function findModel(text) {
  let t = String(text || '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/^\s*(a|an|the|some|my)\s+/, '').trim().replace(/\s+/g, ' ');
  for (const cand of [t, t.replace(/s$/, ''), t.replace(/es$/, '')]) {
    if (MODELS[cand]) return { name: cand, model: MODELS[cand] };
    if (ALIASES[cand]) return { name: ALIASES[cand], model: MODELS[ALIASES[cand]] };
  }
  const word = t.split(' ').reverse().find((w) => MODELS[w] || MODELS[w.replace(/s$/, '')]);
  if (word) { const n = MODELS[word] ? word : word.replace(/s$/, ''); return { name: n, model: MODELS[n] }; }
  return null;
}
