// Brick geometry, colour palette and rest poses.
// Units: 1 = one stud pitch (8 mm). A plate is 0.4 tall, a brick 1.2, a stud 0.6 wide and ~0.2 tall.
import * as THREE from 'three';
import { RoundedBoxGeometry } from './RoundedBoxGeometry.js';

export const STUD_R = 0.3, STUD_H = 0.2, GAP = 0.012;

export { TYPES, ROW_H, PALETTE, COLOR_NAMES } from './palette.js';
import { ROW_H } from './palette.js';

function nonIndexed(g) { return g.index ? g.toNonIndexed() : g; }
function tint(g, shade) {   // per-vertex brightness, multiplied with the instance colour
  const n = g.attributes.position.count, c = new Float32Array(n * 3).fill(shade);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g;
}
function merge(parts) {
  let n = 0; for (const p of parts) n += p.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array, o); nor.set(p.attributes.normal.array, o); col.set(p.attributes.color.array, o);
    o += p.attributes.position.count * 3;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeBoundingSphere(); return g;
}

/** One merged geometry per piece type. Origin = body centre. */
export function pieceGeometry(t) { return t.kind === 'slope' ? slopeGeometry(t.shape, t.rows * ROW_H) : blockGeometry(t.a, t.b, t.rows * ROW_H); }

/** brick or plate: bevelled body, studs on top, a fake hollow underside with tubes */
function blockGeometry(a, b, H) {
  const w = a - GAP * 2, d = b - GAP * 2, parts = [];
  parts.push(tint(nonIndexed(new RoundedBoxGeometry(w, H, d, 2, Math.min(0.045, H / 2 - 0.01))), 1));
  const stud = new THREE.CylinderGeometry(STUD_R, STUD_R, STUD_H, 22, 1);
  for (let i = 0; i < a; i++) for (let k = 0; k < b; k++) {
    const s = nonIndexed(stud.clone()); s.translate(i - (a - 1) / 2, H / 2 + STUD_H / 2 - 0.005, k - (b - 1) / 2); parts.push(tint(s, 1));
  }
  // underside: a dark inset panel reads as the hollow inside, with lighter rings for the tubes
  const inset = nonIndexed(new THREE.PlaneGeometry(w - 0.24, d - 0.24)); inset.rotateX(Math.PI / 2); inset.translate(0, -H / 2 - 0.002, 0); parts.push(tint(inset, 0.32));
  const tubeAt = [];
  if (a > 1 && b > 1) { for (let i = 0; i < a - 1; i++) for (let k = 0; k < b - 1; k++) tubeAt.push([i - (a - 2) / 2, k - (b - 2) / 2, 0.4, 0.3]); }
  else if (a > 1) for (let i = 0; i < a - 1; i++) tubeAt.push([i - (a - 2) / 2, 0, 0.17, 0.1]);
  for (const [x, z, ro, ri] of tubeAt) {
    const r = nonIndexed(new THREE.RingGeometry(ri, ro, 20)); r.rotateX(Math.PI / 2); r.translate(x, -H / 2 - 0.004, z); parts.push(tint(r, 0.85));
  }
  return merge(parts);
}

/**
 * 1x1 wedge, H tall. The top surface rises from a low lip (as on real slopes, so studs below never poke through)
 * to full height: straight toward +x, inner toward +x and +z (max of the two), outer only at the +x/+z corner (min).
 * Every face is planar, so it is drawn flat-shaded.
 */
function slopeGeometry(shape, H) {
  const s = 0.5 - GAP, lo = Math.min(0.2, H * 0.5), y0 = -H / 2;
  const g = shape === 'straight' ? (u) => u : shape === 'inner' ? (u, v) => Math.max(u, v) : (u, v) => Math.min(u, v);
  const top = (u, v) => [u * 2 * s - s, y0 + lo + (H - lo) * g(u, v), v * 2 * s - s];
  const bot = (u, v) => [u * 2 * s - s, y0, v * 2 * s - s];
  const tris = [];
  const quad = (a, b, c, d) => tris.push(a, b, c, a, c, d);   // counter-clockwise seen from outside
  // top: two triangles split along the u=v diagonal, each planar for all three shapes
  tris.push(top(0, 0), top(1, 1), top(1, 0), top(0, 0), top(0, 1), top(1, 1));
  quad(bot(0, 0), bot(1, 0), bot(1, 1), bot(0, 1));   // bottom
  quad(bot(0, 1), bot(1, 1), top(1, 1), top(0, 1));   // +z side
  quad(bot(1, 0), bot(0, 0), top(0, 0), top(1, 0));   // -z side
  quad(bot(1, 1), bot(1, 0), top(1, 0), top(1, 1));   // +x side
  quad(bot(0, 0), bot(0, 1), top(0, 1), top(0, 0));   // -x side
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tris.flat()), 3));
  geo.computeVertexNormals();   // non-indexed, so every face keeps its own flat normal
  const n = tris.length, col = new Float32Array(n * 3).fill(1);
  for (let i = 6; i < 12; i++) col.fill(0.35, i * 3, i * 3 + 3);   // darken the underside
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere(); return geo;
}

/** Ways a loose piece can lie on the desk. Each gives the local rotation and the height of the body centre above the desk. */
export function restPose(t, rnd = Math.random) {
  const H = t.rows * ROW_H, a = t.a, b = t.b, r = rnd(), X = new THREE.Vector3(1, 0, 0);
  const upright = { q: new THREE.Quaternion(), y: H / 2, hx: a / 2, hz: b / 2 };
  if (t.kind === 'slope') return r < 0.75 ? upright : { q: new THREE.Quaternion().setFromAxisAngle(X, Math.PI / 2), y: b / 2 - GAP, hx: a / 2, hz: H / 2 };
  if (t.kind === 'plate') return r < 0.75 ? upright : { q: new THREE.Quaternion().setFromAxisAngle(X, Math.PI), y: H / 2 + STUD_H, hx: a / 2, hz: b / 2 };
  if (r < 0.68) return upright;
  if (r < 0.88) {   // on its long side, studs pointing sideways
    const s = rnd() < 0.5 ? 1 : -1;
    return { q: new THREE.Quaternion().setFromAxisAngle(X, s * Math.PI / 2), y: b / 2 - GAP, hx: a / 2, hz: H / 2 + STUD_H };
  }
  return { q: new THREE.Quaternion().setFromAxisAngle(X, Math.PI), y: H / 2 + STUD_H, hx: a / 2, hz: b / 2 };   // upside down, on its studs
}
