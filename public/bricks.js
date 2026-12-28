// Brick geometry, colour palette and rest poses.
// Units: 1 = one stud pitch (8 mm). A brick is 1.2 tall, a stud 0.6 wide and ~0.2 tall.
import * as THREE from 'three';
import { RoundedBoxGeometry } from './RoundedBoxGeometry.js';

export const H = 1.2, STUD_R = 0.3, STUD_H = 0.2, GAP = 0.012;

// Sizes are [long, short]; a brick's long side runs along local x.
export const TYPES = [[1, 1], [2, 1], [3, 1], [4, 1], [6, 1], [2, 2], [3, 2], [4, 2], [6, 2]];
export const typeIndex = (a, b) => TYPES.findIndex(([x, y]) => x === Math.max(a, b) && y === Math.min(a, b));

// Classic brick colours (sRGB). Models refer to them by name.
export const PALETTE = {
  red: 0xc91a09, yellow: 0xf2cd37, blue: 0x0055bf, white: 0xf4f4f4, black: 0x1b2a34,
  lightgray: 0xa0a5a9, darkgray: 0x6c6e68, green: 0x237841, lime: 0xbbe90b, orange: 0xfe8a18,
  brown: 0x582a12, tan: 0xe4cd9e, azure: 0x36aebf, pink: 0xfc97ac, darkblue: 0x0a3463, purple: 0x81007b,
};
export const COLOR_NAMES = Object.keys(PALETTE);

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

/** One merged geometry per brick size: bevelled body, studs on top, a fake hollow underside with tubes. Origin = body centre. */
export function brickGeometry(a, b) {
  const w = a - GAP * 2, d = b - GAP * 2, parts = [];
  parts.push(tint(nonIndexed(new RoundedBoxGeometry(w, H, d, 2, 0.045)), 1));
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

/** Ways a loose brick can lie on the desk. Each gives the local rotation and the height of the body centre above the desk. */
export function restPose(a, b, rnd = Math.random) {
  const r = rnd();
  if (r < 0.68) return { q: new THREE.Quaternion(), y: H / 2, hx: a / 2, hz: b / 2 };
  if (r < 0.88) {   // on its long side, studs pointing sideways
    const s = rnd() < 0.5 ? 1 : -1;
    return { q: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), s * Math.PI / 2), y: b / 2 - GAP, hx: a / 2, hz: H / 2 + STUD_H };
  }
  return { q: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI), y: H / 2 + STUD_H, hx: a / 2, hz: b / 2 };   // upside down, on its studs
}
