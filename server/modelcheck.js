// Validates a model the AI wrote (public/models.js format) and draws it as text, so the AI can see what it built.
import { voxelize, layout, GRID } from '../public/models.js';
import { PALETTE, COLOR_NAMES, TYPES } from '../public/palette.js';

export const MAX_OPS = 150, MAX_BRICKS = 700;   // pieces: bricks, plates and slopes
const SHAPES = ['box', 'cyl', 'cone', 'ball', 'voxels'];
const LEN = { box: 6, cyl: 5, cone: 6, ball: 6 };
// one letter per colour for the text views
export const LETTER = { red: 'r', yellow: 'y', blue: 'b', white: 'w', black: 'k', lightgray: 'g', darkgray: 'd', green: 'G', lime: 'l', orange: 'o', brown: 'n', tan: 't', azure: 'a', pink: 'p', darkblue: 'B', purple: 'u' };

/** Clean copy of the ops, or throws with a message the AI can act on. */
export function cleanOps(ops) {
  if (!Array.isArray(ops) || !ops.length) throw new Error('ops must be a non-empty array');
  if (ops.length > MAX_OPS) throw new Error(`too many ops (${ops.length}, max ${MAX_OPS})`);
  return ops.map((op, i) => {
    const where = `op ${i}`;
    if (!op || typeof op !== 'object') throw new Error(`${where} is not an object`);
    const shapes = SHAPES.filter((s) => op[s] != null);
    if (shapes.length !== 1) throw new Error(`${where} must have exactly one of ${SHAPES.join(', ')}`);
    const s = shapes[0], mode = op.mode ?? 'add';
    if (!['add', 'cut', 'paint'].includes(mode)) throw new Error(`${where}: mode must be add, cut or paint`);
    if (mode !== 'cut' && !(op.color in PALETTE)) throw new Error(`${where}: color must be one of ${COLOR_NAMES.join(', ')}`);
    const out = { [s]: null, mode };
    if (mode !== 'cut') out.color = op.color;
    if (s === 'voxels') {
      if (!Array.isArray(op.voxels) || op.voxels.length > 2000) throw new Error(`${where}: voxels must be an array of up to 2000 [x,y,z]`);
      out.voxels = op.voxels.map((v) => { if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) throw new Error(`${where}: each voxel is [x, y, z]`); return v.map(Math.round); });
    } else {
      const a = op[s];
      if (!Array.isArray(a) || a.length !== LEN[s] || !a.every((n) => Number.isFinite(n) && Math.abs(n) < 100)) throw new Error(`${where}: ${s} needs ${LEN[s]} numbers`);
      out[s] = a;
      if (s === 'cyl' && op.axis != null) { if (!['x', 'y', 'z'].includes(op.axis)) throw new Error(`${where}: axis must be x, y or z`); out.axis = op.axis; }
    }
    return out;
  });
}

/** Voxelizes, counts bricks and checks the result. Returns { ok, error?, stats, warnings, views }. */
export function inspect(ops) {
  let clean; try { clean = cleanOps(ops); } catch (e) { return { ok: false, error: e.message }; }
  const vox = voxelize({ ops: clean.map((o) => ({ ...o })) });
  if (!vox.size) return { ok: false, error: 'the model is empty (no voxels inside the grid)' };
  const bricks = layout({ ops: clean.map((o) => ({ ...o })) });
  const kinds = { brick: 0, plate: 0, slope: 0 }; for (const p of bricks) kinds[TYPES[p.type].kind]++;
  const warnings = [];
  if (bricks.length > MAX_BRICKS) return { ok: false, error: `too many pieces (${bricks.length}, max ${MAX_BRICKS}): make it smaller or thinner`, views: views(vox) };
  // floating parts: everything should connect down to the baseplate
  const keys = new Set(voxelize({ ops: clean.map((o) => ({ ...o })) }, { hollow: false }).keys()), seen = new Set(), q = [];
  for (const k of keys) if (k.split(',')[1] === '0') { seen.add(k); q.push(k); }
  while (q.length) {
    const [x, y, z] = q.pop().split(',').map(Number);
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const n = `${x + dx},${y + dy},${z + dz}`; if (keys.has(n) && !seen.has(n)) { seen.add(n); q.push(n); } }
  }
  const floating = keys.size - seen.size;
  if (floating) warnings.push(`${floating} voxels float without touching anything that reaches the baseplate (y=0)`);
  let top = 0; const colors = {};
  for (const [k, c] of vox) { top = Math.max(top, +k.split(',')[1]); colors[c] = (colors[c] || 0) + 1; }
  if (bricks.length < 40) warnings.push('very few pieces: it will look tiny on the 24x24 plate');
  return { ok: true, clean, warnings, stats: { bricks: bricks.length, kinds: `${kinds.brick} bricks, ${kinds.plate} plates, ${kinds.slope} slopes`, layers: top + 1, colors }, views: views(vox) };
}

/** Front (from +z), right side (from +x) and top views as letter grids. */
export function views(vox) {
  let x0 = 99, x1 = -99, z0 = 99, z1 = -99, y1 = 0;
  const pts = [...vox].map(([k, c]) => { const [x, y, z] = k.split(',').map(Number); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); y1 = Math.max(y1, y); return [x, y, z, c]; });
  const grid = (w, h) => Array.from({ length: h }, () => Array(w).fill('.'));
  const front = grid(x1 - x0 + 1, y1 + 1), fz = grid(x1 - x0 + 1, y1 + 1).map((r) => r.fill(-99));
  const side = grid(z1 - z0 + 1, y1 + 1), sx = grid(z1 - z0 + 1, y1 + 1).map((r) => r.fill(-99));
  const top = grid(x1 - x0 + 1, z1 - z0 + 1), ty = grid(x1 - x0 + 1, z1 - z0 + 1).map((r) => r.fill(-99));
  for (const [x, y, z, c] of pts) {
    const L = LETTER[c] || '?';
    const fr = y1 - y, fc = x - x0; if (z > fz[fr][fc]) { fz[fr][fc] = z; front[fr][fc] = L; }
    const sc = z1 - z; if (x > sx[fr][sc]) { sx[fr][sc] = x; side[fr][sc] = L; }        // seen from +x: front (+z) on the left
    const tr = z - z0, tc = x - x0; if (y > ty[tr][tc]) { ty[tr][tc] = y; top[tr][tc] = L; }
  }
  const show = (g, title, rowLabel, colNote) => `${title} (${colNote})\n` + g.map((r, i) => `${String(rowLabel(i)).padStart(3)} ${r.join('')}`).join('\n');
  return [
    show(front, 'FRONT view, from the camera (+z)', (i) => y1 - i, `columns x=${x0}..${x1} left to right, rows = plate y`),
    show(side, 'RIGHT view, from +x', (i) => y1 - i, `columns z=${z1}..${z0} left to right (front first), rows = plate y`),
    show(top, 'TOP view, from above', (i) => z0 + i, `columns x=${x0}..${x1}, rows z=${z0} (back) to ${z1} (front)`),
    'Letters: ' + Object.entries(LETTER).map(([c, l]) => `${l}=${c}`).join(' '),
  ].join('\n\n');
}

export { GRID };
