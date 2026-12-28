// Objects are described as a few voxel shapes (JSON, which is what the AI writes), then turned into real pieces.
//
// Grid: x and z run from -12 to 11 (the 24x24 baseplate; +z faces the camera, +x is to the right),
// y counts PLATES from 0 (a plate is 0.4 studs tall; 3 plates = 1 brick = 1.2 studs). Up to y = 80.
// Voxel (x, y, z) has its centre at (x+.5, y+.5, z+.5).
// Each op is one shape plus { color, mode? }; mode is 'add' (default), 'cut' (remove) or 'paint' (recolour what's there).
//   { box:  [x0, x1, y0, y1, z0, z1] }            inclusive voxel ranges
//   { cyl:  [cx, cz, r, y0, y1] }                  upright cylinder; with axis:'x' it is [cy, cz, r, x0, x1], with axis:'z' [cx, cy, r, z0, z1]
//   { cone: [cx, cz, r0, r1, y0, y1] }             radius goes from r0 at y0 to r1 at y1
//   { ball: [cx, cy, cz, rx, ry, rz] }             ellipsoid; cy and ry are in plates
//   { voxels: [[x, y, z], ...] }
// Bricks (3 plates) are used wherever a 3-plate-tall column allows, plates elsewhere, and 1x1 slopes fill the steps
// on top of the shape so curves and roofs come out smooth instead of as staircases.
import { TYPES, PALETTE, ROW_H, slopeType } from './palette.js';

export const GRID = { min: -12, max: 11, top: 80 };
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
        else if (ax === 'x') { for (let y = 0; y <= GRID.top; y++) for (const z of all) if (((y + .5 - p) * ROW_H) ** 2 + (z + .5 - q) ** 2 <= r * r + 0.01) put(t, y, z, op); }
        else { for (const x of all) for (let y = 0; y <= GRID.top; y++) if ((x + .5 - p) ** 2 + ((y + .5 - q) * ROW_H) ** 2 <= r * r + 0.01) put(x, y, t, op); }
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
  // hollow it out: a voxel boxed in on all six sides is never seen, so no piece is spent on it
  if (!hollow) return vox;
  const shell = new Map();
  for (const [k, c] of vox) {
    const [x, y, z] = k.split(',').map(Number);
    const hidden = y > 0 && vox.has(key(x + 1, y, z)) && vox.has(key(x - 1, y, z)) && vox.has(key(x, y + 1, z)) && vox.has(key(x, y - 1, z)) && vox.has(key(x, y, z + 1)) && vox.has(key(x, y, z - 1));
    if (!hidden) shell.set(k, c);
  }
  return shell;
}

/** Converts ops written in brick layers (the first model format: y counted bricks) to plates. */
export function fromLayers(ops) {
  return ops.map((op) => {
    const o = { ...op };
    if (o.box) { const [x0, x1, y0, y1, z0, z1] = o.box; o.box = [x0, x1, y0 * 3, y1 * 3 + 2, z0, z1]; }
    else if (o.cone) { const [cx, cz, r0, r1, y0, y1] = o.cone; o.cone = [cx, cz, r0, r1, y0 * 3, y1 * 3 + 2]; }
    else if (o.ball) { const [cx, cy, cz, rx, ry, rz] = o.ball; o.ball = [cx, cy * 3, cz, rx, ry * 3, rz]; }
    else if (o.cyl) {
      const [p, q, r, t0, t1] = o.cyl, ax = o.axis || 'y';
      o.cyl = ax === 'y' ? [p, q, r, t0 * 3, t1 * 3 + 2] : ax === 'x' ? [p * 3, q, r, t0, t1] : [p, q * 3, r, t0, t1];
    } else if (o.voxels) o.voxels = o.voxels.flatMap(([x, y, z]) => [[x, y * 3, z], [x, y * 3 + 1, z], [x, y * 3 + 2, z]]);
    return o;
  });
}

// Pieces that fill voxels, most volume first (fewest pieces); on a tie a brick beats plates.
const BLOCKS = TYPES.filter((t) => t.kind !== 'slope').sort((p, q) => q.a * q.b * q.rows - p.a * p.b * p.rows || q.rows - p.rows || q.a - p.a);

/**
 * Turns a model into pieces. stock(type, color) says how many loose pieces of that kind are on the desk; when none
 * fit, the piece is marked spawn: true. Returns [{ type, color, x0, z0, ax, az, row, yaw, spawn }]: ax/az are the
 * extent along x/z, row the plate row of its bottom, yaw its turn (slopes only).
 */
export function layout(model, stock = () => Infinity) {
  const solid = voxelize(model, { hollow: false }), shell = voxelize(model);
  const used = new Map();
  const take = (t, c) => { const k = t + ':' + c, n = (used.get(k) || 0); if (n < stock(t, c)) { used.set(k, n + 1); return true; } return false; };
  return [...blocks(shell, take), ...slopes(solid, take)];
}

/** Greedy layout, plate row by plate row. The preferred orientation alternates per brick layer so joints overlap like a real build. */
function blocks(vox, take) {
  const rows = new Map(), out = [], claimed = new Set();
  for (const k of vox.keys()) { const y = +k.split(',')[1]; if (!rows.has(y)) rows.set(y, []); rows.get(y).push(k); }
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    const odd = Math.floor(y / 3) % 2 === 1;
    const cells = rows.get(y).map((k) => k.split(',').map(Number))
      .sort((p, q) => odd ? (p[0] - q[0] || p[2] - q[2]) : (p[2] - q[2] || p[0] - q[0]));
    for (const [x, , z] of cells) {
      if (claimed.has(key(x, y, z))) continue;
      const color = vox.get(key(x, y, z)), fits = [];
      for (const t of BLOCKS) {
        const orients = t.a === t.b ? [[t.a, t.b]] : (odd ? [[t.b, t.a], [t.a, t.b]] : [[t.a, t.b], [t.b, t.a]]);
        for (const [ax, az] of orients) {
          let ok = true;
          for (let r = 0; r < t.rows && ok; r++) for (let i = 0; i < ax && ok; i++) for (let k = 0; k < az && ok; k++) { const kk = key(x + i, y + r, z + k); ok = vox.get(kk) === color && !claimed.has(kk); }
          if (ok) fits.push({ t: t.id, rows: t.rows, ax, az });
        }
      }
      let pick = fits.find((f) => take(f.t, color)), spawn = false;
      if (!pick) { pick = fits[0]; spawn = true; }
      for (let r = 0; r < pick.rows; r++) for (let i = 0; i < pick.ax; i++) for (let k = 0; k < pick.az; k++) claimed.add(key(x + i, y + r, z + k));
      out.push({ type: pick.t, color, x0: x, z0: z, ax: pick.ax, az: pick.az, row: y, yaw: 0, spawn });
    }
  }
  return out;
}

// yaw that turns a slope's local +x (and, for corners, +z) toward a direction on the grid
const YAW_STRAIGHT = { '1,0': 0, '0,-1': Math.PI / 2, '-1,0': Math.PI, '0,1': -Math.PI / 2 };
const YAW_CORNER = { '1,1': 0, '1,-1': Math.PI / 2, '-1,-1': Math.PI, '-1,1': -Math.PI / 2 };
const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]], DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * 1x1 slopes on top of the shape wherever its surface steps up to a neighbour: a straight wedge against one higher
 * side, an inside corner against two, an outside corner against a higher diagonal. Thin spikes (a 1x1 column with
 * nothing beside it, like a horn or a mast) get no slopes around them, so they stay crisp.
 */
function slopes(solid, take) {
  const has = (x, y, z) => solid.has(key(x, y, z)), taken = new Set(), out = [];
  const free = (x, y, z) => !has(x, y, z) && !taken.has(key(x, y, z)) && y <= GRID.top;
  const run = (x, y, z) => { let n = 0; while (n < 3 && has(x, y + n, z)) n++; return n; };   // how far a neighbour rises above this cell
  const spike = (x, y, z) => ORTHO.every(([dx, dz]) => !has(x + dx, y, z + dz));
  const cells = [...solid.keys()].map((k) => k.split(',').map(Number)).sort((p, q) => p[1] - q[1]);
  for (const [x, y, z] of cells) {
    if (has(x, y + 1, z)) continue;
    const up = ORTHO.filter(([dx, dz]) => has(x + dx, y + 1, z + dz) && !spike(x + dx, y + 1, z + dz));
    let shape = null, dir, k = 0;
    if (up.length === 1) { shape = 'straight'; dir = up[0]; k = run(x + dir[0], y + 1, z + dir[1]); }
    else if (up.length === 2 && up[0][0] !== -up[1][0] && up[0][1] !== -up[1][1]) {
      shape = 'inner'; dir = [up[0][0] + up[1][0], up[0][1] + up[1][1]];
      k = Math.min(run(x + up[0][0], y + 1, z + up[0][1]), run(x + up[1][0], y + 1, z + up[1][1]));
    } else if (up.length === 0) {
      const d = DIAG.filter(([dx, dz]) => has(x + dx, y + 1, z + dz) && !spike(x + dx, y + 1, z + dz));
      if (d.length === 1) { shape = 'outer'; dir = d[0]; k = run(x + dir[0], y + 1, z + dir[1]); }
    }
    if (!shape) continue;
    let h = 0; while (h < k && free(x, y + 1 + h, z)) h++;
    if (!h) continue;
    for (let r = 0; r < h; r++) taken.add(key(x, y + 1 + r, z));
    const t = slopeType(shape, h), color = solid.get(key(x, y, z));
    out.push({ type: t, color, x0: x, z0: z, ax: 1, az: 1, row: y + 1, yaw: (shape === 'straight' ? YAW_STRAIGHT : YAW_CORNER)[dir.join(',')], spawn: !take(t, color) });
  }
  return out;
}

// ---------- built-in models ----------
// Written in brick layers (the original format) and converted to plates; the heart is drawn directly in plates.
function heartVoxels() {
  const v = [];
  for (let x = -9; x <= 8; x++) for (let y = 0; y <= 46; y++) {
    const u = (x + .5) / 7.6, w = ((y + .5) * ROW_H - 7.0) / 7.6;   // classic heart curve, scaled to the grid
    if ((u * u + w * w - 1) ** 3 - u * u * w ** 3 <= 0) for (const z of [-1, 0]) v.push([x, y, z]);
  }
  return v;
}

const LAYER_MODELS = {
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
};
export const MODELS = Object.fromEntries(Object.entries(LAYER_MODELS).map(([n, m]) => [n, { ops: fromLayers(m.ops) }]));
MODELS.heart = { ops: [{ voxels: heartVoxels(), color: 'red' }] };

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
