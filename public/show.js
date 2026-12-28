// The show: a pool of loose bricks on the desk that fly onto the baseplate to build a requested object,
// hold it for a moment, then shake apart and scatter back over the desk.
import * as THREE from 'three';
import { TYPES, PALETTE, ROW_H, pieceGeometry, restPose } from './bricks.js';
import { layout } from './models.js';

const CAP = 1400;                       // instances per piece type
const POOL = 620;                       // loose bricks on the desk at start
const MAX_BRICKS = 1500;               // past this, missing colours are made by repainting a far-away loose brick instead of adding one
const HOLD_S = 6.5;                     // how long a finished model stays up
// how common each piece type is on the desk at start (bricks, then plates, then slopes: straight, inner, outer x 1-3 plates tall)
const TYPE_W = [6, 10, 3, 7, 2, 9, 3, 10, 3, /* plates */ 7, 9, 2, 6, 2, 7, 2, 7, 2, /* slopes */ 5, 5, 7, 2, 2, 2, 2, 2, 2];
const COLOR_W = { red: 12, yellow: 11, blue: 9, white: 12, black: 6, lightgray: 8, darkgray: 6, green: 9, lime: 4, orange: 5, brown: 5, tan: 5, azure: 5, pink: 2, darkblue: 2, purple: 1 };

const Y = new THREE.Vector3(0, 1, 0), _m = new THREE.Matrix4(), _one = new THREE.Vector3(1, 1, 1), _c = new THREE.Color();
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _w = new THREE.Quaternion();
const pickW = (w) => { const ks = Object.keys(w); let s = 0; for (const k of ks) s += w[k]; let r = Math.random() * s; for (const k of ks) if ((r -= w[k]) < 0) return k; return ks[0]; };
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const easeInOut = (u) => u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
const randomAxis = () => new THREE.Vector3(gauss(), gauss(), gauss()).normalize();

// ---------- desk occupancy: a coarse grid so loose bricks never land inside each other ----------
const CELL = 0.5, X0 = -95, Z0 = -70, NX = 380, NZ = 260;
class Desk {
  constructor(plateHalf) {
    this.g = new Uint8Array(NX * NZ);
    this.mark(this.rect(0, 0, plateHalf + 0.6, plateHalf + 0.6, 0, 0), 1);   // the baseplate is never a resting spot
  }
  rect(x, z, hx, hz, yaw, margin) {
    const out = new Set(), c = Math.cos(yaw), s = Math.sin(yaw), st = CELL * 0.7;
    for (let u = -hx - margin; u <= hx + margin + 1e-6; u += st) for (let v = -hz - margin; v <= hz + margin + 1e-6; v += st) {
      const wx = x + u * c + v * s, wz = z - u * s + v * c;
      const i = Math.floor((wx - X0) / CELL), k = Math.floor((wz - Z0) / CELL);
      if (i < 0 || k < 0 || i >= NX || k >= NZ) return null;
      out.add(k * NX + i);
    }
    return [...out];
  }
  free(cells) { for (const i of cells) if (this.g[i]) return false; return true; }
  mark(cells, v) { if (cells) for (const i of cells) this.g[i] = v; }
}

export class Show {
  constructor({ scene, material, plateTop, plateHalf, sound, ui }) {
    Object.assign(this, { scene, plateTop, plateHalf, sound, ui });
    this.desk = new Desk(plateHalf);
    this.meshes = TYPES.map((type) => {
      const m = new THREE.InstancedMesh(pieceGeometry(type), material, CAP);
      m.count = 0; m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, _c.set(0xffffff)); scene.add(m); return m;
    });
    this.bricks = []; this.queue = []; this.time = 0; this.phase = 'idle'; this.nextAt = 0.5; this.idleSince = 0;
    this.build = null; this.demo = false; this.cam = { az: 0, ty: 0, dist: 0 };
    for (let i = 0; i < POOL; i++) {
      const t = +pickW(Object.fromEntries(TYPE_W.map((w, j) => [j, w]))), color = pickW(COLOR_W);
      this.addBrick(t, color, this.findSpot(t, { r0: 13.5, spread: 18 }));
    }
  }

  // ---------- bricks ----------
  addBrick(t, color, spot) {
    const mesh = this.meshes[t], slot = mesh.count++;
    mesh.setColorAt(slot, _c.set(PALETTE[color])); mesh.instanceColor.needsUpdate = true;
    const b = { t, a: TYPES[t].a, b: TYPES[t].b, color, mesh, slot, pos: spot.pos.clone(), q: spot.q.clone(), cells: spot.cells, state: 'rest', anim: null };
    this.desk.mark(b.cells, 1); this.bricks.push(b); this.write(b); return b;
  }
  /** a brick of a size/colour the desk ran out of: comes in from off-screen */
  spawn(t, color, loose) {
    if (this.bricks.length >= MAX_BRICKS) {
      let far = null, fd = 40;   // only bricks well outside the camera's view get repainted
      for (const b of loose) if (b.t === t && b.state === 'rest' && !b.taken) { const d = Math.hypot(b.pos.x, b.pos.z); if (d > fd) { fd = d; far = b; } }
      if (far) { far.color = color; far.mesh.setColorAt(far.slot, _c.set(PALETTE[color])); far.mesh.instanceColor.needsUpdate = true; far.taken = true; return far; }
    }
    return this.addBrick(t, color, this.findSpot(t, { r0: 62, spread: 4 }));
  }
  write(b) { _m.compose(b.pos, b.q, _one); b.mesh.setMatrixAt(b.slot, _m); b.mesh.userData.dirty = true; }

  /** a free resting place on the desk; dir (radians, atan2(z, x)) aims it, r0/spread set how far from the plate */
  findSpot(t, { dir = null, r0 = 14, spread = 10 } = {}) {
    const T = TYPES[t];
    for (let tries = 0; tries < 400; tries++) {
      const pose = restPose(T), yaw = Math.random() * Math.PI * 2, grow = 1 + tries / 40;
      const ang = dir == null ? Math.random() * Math.PI * 2 : dir + gauss() * 0.55 * Math.min(grow, 3);
      const r = r0 + Math.abs(gauss()) * spread * grow;
      const x = Math.cos(ang) * r * 1.45, z = Math.sin(ang) * r * 0.95;   // the desk shows more width than depth
      if (Math.abs(x) > 88 || z < -62 || z > 46) continue;
      const cells = this.desk.rect(x, z, pose.hx, pose.hz, yaw, 0.18);
      if (!cells || !this.desk.free(cells)) continue;
      return { pos: new THREE.Vector3(x, pose.y, z), q: new THREE.Quaternion().setFromAxisAngle(Y, yaw).multiply(pose.q), cells };
    }
    const pose = restPose(T, () => 0);   // desk full: drop it far off-screen
    return { pos: new THREE.Vector3((Math.random() - 0.5) * 170, pose.y, -60), q: new THREE.Quaternion(), cells: null };
  }

  // ---------- requests ----------
  request(name, model, by = '') { this.queue.push({ name, model, by }); }
  get busy() { return this.phase !== 'idle' || this.queue.length > 0; }
  /** a design is on its way: loose pieces around the plate start hopping, more eagerly the longer it takes */
  stir(on) { this.stirSince = on ? (this.stirSince ?? this.time) : null; }
  stirStep(dt) {
    const T = this.time, k = Math.min(1, (T - this.stirSince) / 10);
    if (T - this.stirSince > 90) { this.stirSince = null; return; }   // nothing came: calm down again
    this.stirAcc = (this.stirAcc || 0) + (4 + 26 * k) * dt;
    while (this.stirAcc >= 1) {
      this.stirAcc--;
      for (let tries = 0; tries < 8; tries++) {
        const b = this.bricks[Math.floor(Math.random() * this.bricks.length)], d = Math.hypot(b.pos.x, b.pos.z);
        if (b.state !== 'rest' || b.anim || d < this.plateHalf || d > 34) continue;
        b.anim = { kind: 'hop', t0: T, dur: 0.28 + Math.random() * 0.2, p0: b.pos.clone(), q0: b.q.clone(), h: 0.25 + Math.random() * (0.4 + 1.1 * k), axis: randomAxis(), amp: Math.random() * 0.5 };
        break;
      }
    }
  }
  skip() { if (this.phase === 'hold') this.holdEnd = this.time; }

  startBuild(job) {
    const loose = this.bricks.filter((b) => b.state === 'rest');
    const stock = new Map(); for (const b of loose) { const k = b.t + ':' + b.color; stock.set(k, (stock.get(k) || 0) + 1); }
    const pieces = layout(job.model, (t, c) => stock.get(t + ':' + c) || 0);
    if (!pieces.length) return;
    this.stirSince = null;
    // build order: plate row by plate row, shuffled inside a row
    pieces.forEach((p) => (p.r = Math.random()));
    pieces.sort((p, q) => p.row - q.row || p.r - q.r);
    const free = new Map(); for (const b of loose) { const k = b.t + ':' + b.color; if (!free.has(k)) free.set(k, []); free.get(k).push(b); }
    const n = pieces.length, gap = THREE.MathUtils.clamp(7.5 / n, 0.016, 0.13);
    const plan = [];
    pieces.forEach((p, i) => {
      const home = new THREE.Vector3(p.x0 + p.ax / 2, this.plateTop + (p.row + TYPES[p.type].rows / 2) * ROW_H, p.z0 + p.az / 2);
      const list = free.get(p.type + ':' + p.color) || [];
      let best = -1, bestS = Infinity;
      for (let j = 0; j < list.length; j++) { if (list[j].taken) continue; const s = list[j].pos.distanceTo(home) + Math.random() * 10; if (s < bestS) { bestS = s; best = j; } }
      const b = best >= 0 ? list.splice(best, 1)[0] : this.spawn(p.type, p.color, loose);
      let q1;
      if (TYPES[p.type].kind === 'slope') q1 = new THREE.Quaternion().setFromAxisAngle(Y, p.yaw);
      else {
        const yaw0 = p.ax >= p.az ? 0 : Math.PI / 2;   // long side along x, or turned to run along z
        const qa = new THREE.Quaternion().setFromAxisAngle(Y, yaw0), qb = new THREE.Quaternion().setFromAxisAngle(Y, yaw0 + Math.PI);
        q1 = b.q.angleTo(qa) <= b.q.angleTo(qb) ? qa : qb;   // a 180° turn looks the same, so take the shorter way round
      }
      const d = b.pos.distanceTo(home), dur = THREE.MathUtils.clamp(0.85 + d * 0.02, 0.85, 2.3);
      b.taken = true;
      plan.push({ b, home, q1, dur, land: 0.4 + i * gap, row: p.row, d });
    });
    let shift = 0; for (const s of plan) shift = Math.max(shift, s.dur - s.land);
    for (const s of plan) {
      const b = s.b; b.taken = false; this.desk.mark(b.cells, 0); b.cells = null; b.state = 'fly'; b.row = s.row; b.home = s.home;
      b.anim = { kind: 'fly', t0: this.time + shift + s.land - s.dur, dur: s.dur, p0: b.pos.clone(), q0: b.q.clone(), q1: s.q1,
        h1: 2.5 + s.d * 0.12 + Math.random() * 1.5, axis: randomAxis(), amp: 0.6 + Math.random() * 1.4 };
    }
    let top = 0; for (const p of pieces) top = Math.max(top, p.row + TYPES[p.type].rows);
    this.build = { job, bricks: plan.map((s) => s.b), top, end: this.time + shift + plan[plan.length - 1].land + 0.25, start: this.time };
    this.phase = 'assemble';
    this.ui?.show(job.name, job.by);
  }

  startScatter() {
    const { bricks, top } = this.build;
    for (const b of bricks) {
      let dir = Math.atan2(b.home.z, b.home.x) + gauss() * 0.45;
      if (Math.hypot(b.home.x, b.home.z) < 1.5) dir = Math.random() * Math.PI * 2;
      const spot = this.findSpot(b.t, { dir, r0: this.plateHalf + 1.5 + b.row * 0.12, spread: 6 + b.row * 0.1 });
      this.desk.mark(spot.cells, 1); b.cells = spot.cells;
      const flat = Math.hypot(spot.pos.x - b.home.x, spot.pos.z - b.home.z);
      b.state = 'fall';
      b.anim = { kind: 'fall', t0: this.time + (top - 1 - b.row) / Math.max(1, top) * 0.45 + Math.random() * 0.2,
        dur: THREE.MathUtils.clamp(1.05 + flat * 0.025, 1.05, 2.0), p0: b.home.clone(), q0: b.q.clone(), p2: spot.pos, q2: spot.q,
        axis: randomAxis(), spin: (4 + Math.random() * 7) * (Math.random() < 0.5 ? -1 : 1), vy: 3 + Math.random() * 6, bounce: 0.3 + Math.random() * 0.6, hit: 0 };
    }
    this.phase = 'scatter';
    this.ui?.hide();
  }

  // ---------- per-frame ----------
  update(dt) {
    this.time += dt; const T = this.time;
    if (this.phase === 'idle') {
      if (this.stirSince != null) this.stirStep(dt);
      else if (!this.queue.length && this.demo && T - this.idleSince > 3.5) this.ui?.demo?.();
      if (this.queue.length && T >= this.nextAt) this.startBuild(this.queue.shift());
    } else if (this.phase === 'assemble' && T >= this.build.end) {
      this.phase = 'hold'; this.holdEnd = T + HOLD_S; this.sound.tada();
    } else if (this.phase === 'hold' && T >= this.holdEnd) {
      this.phase = 'rumble'; this.rumbleEnd = T + 0.85; this.sound.rumble(0.85);
    } else if (this.phase === 'rumble') {
      const k = smooth(this.rumbleEnd - 0.85, this.rumbleEnd, T);
      for (const b of this.build.bricks) { b.pos.copy(b.home).add(_v.set(gauss(), gauss() * 0.5, gauss()).multiplyScalar(0.07 * k)); this.write(b); }
      if (T >= this.rumbleEnd) this.startScatter();
    } else if (this.phase === 'scatter' && this.build.bricks.every((b) => b.state === 'rest')) {
      this.phase = 'idle'; this.nextAt = T + 1.0; this.idleSince = T; this.build = null;
    }
    for (const b of this.bricks) if (b.anim) this.animate(b, T);
    for (const m of this.meshes) if (m.userData.dirty) { m.instanceMatrix.needsUpdate = true; m.userData.dirty = false; }
    this.updateCamera(dt);
  }

  animate(b, T) {
    const A = b.anim, u = (T - A.t0) / A.dur;
    if (u < 0) return;
    if (A.kind === 'hop') {   // a little jump in place, landing exactly where it was
      if (u >= 1) { b.pos.copy(A.p0); b.q.copy(A.q0); b.anim = null; this.write(b); this.sound.clack(0.12); return; }
      b.pos.copy(A.p0); b.pos.y += A.h * 4 * u * (1 - u);
      b.q.copy(A.q0).premultiply(_w.setFromAxisAngle(A.axis, A.amp * Math.sin(Math.PI * u)));
      this.write(b); return;
    }
    if (A.kind === 'fly') {
      if (u >= 1) { b.pos.copy(b.home); b.q.copy(A.q1); b.anim = null; b.state = 'built'; this.write(b); this.sound.click(); return; }
      const e = easeInOut(u), p0 = A.p0, p3 = b.home;
      const p1 = _v.set(p0.x, p0.y + A.h1, p0.z), p2 = new THREE.Vector3(p3.x, p3.y + 3.2, p3.z), k = 1 - e;   // cubic Bézier: up, across, then straight down onto the studs
      b.pos.set(
        k * k * k * p0.x + 3 * k * k * e * p1.x + 3 * k * e * e * p2.x + e * e * e * p3.x,
        k * k * k * p0.y + 3 * k * k * e * p1.y + 3 * k * e * e * p2.y + e * e * e * p3.y,
        k * k * k * p0.z + 3 * k * k * e * p1.z + 3 * k * e * e * p2.z + e * e * e * p3.z);
      const s = smooth(0.05, 0.8, u);
      b.q.slerpQuaternions(A.q0, A.q1, s).premultiply(_w.setFromAxisAngle(A.axis, A.amp * Math.sin(Math.PI * s)));
      this.write(b); return;
    }
    // fall: a ballistic throw to the desk, one small bounce, then a short slide into its resting place
    if (u >= 1) { b.pos.copy(A.p2); b.q.copy(A.q2); b.anim = null; b.state = 'rest'; this.write(b); return; }
    const p0 = A.p0, p2 = A.p2, T1 = 0.66, T2 = 0.86;
    const lerpXZ = (f) => { b.pos.x = p0.x + (p2.x - p0.x) * f; b.pos.z = p0.z + (p2.z - p0.z) * f; };
    if (u < T1) {
      const s = u / T1, t = s * A.dur * T1, Tt = A.dur * T1;
      const g = 2 * (p0.y + A.vy * Tt - p2.y) / (Tt * Tt);
      lerpXZ(0.8 * s); b.pos.y = p0.y + A.vy * t - 0.5 * g * t * t;
    } else if (u < T2) {
      if (A.hit < 1) { A.hit = 1; this.sound.clack(0.8); }
      const s = (u - T1) / (T2 - T1); lerpXZ(0.8 + 0.15 * s); b.pos.y = p2.y + A.bounce * 4 * s * (1 - s);
    } else {
      if (A.hit < 2) { A.hit = 2; this.sound.clack(0.35); }
      const s = (u - T2) / (1 - T2); lerpXZ(0.95 + 0.05 * (1 - (1 - s) ** 2)); b.pos.y = p2.y;
    }
    const blend = smooth(0.4, 0.92, u);
    _q.setFromAxisAngle(A.axis, A.spin * u * A.dur).multiply(A.q0);
    b.q.slerpQuaternions(_q, A.q2, blend);
    b.pos.y += (1 - blend) * 0.7 * smooth(0, 0.25, u);   // keep a tumbling brick from dipping into the desk
    this.write(b);
  }

  /** camera offsets the page applies: frame the model while it exists, swing round it while it is on show */
  updateCamera(dt) {
    let az = 0, ty = 0, dist = 0;
    if (this.build && this.phase !== 'scatter') {
      const h = this.build.top * ROW_H;
      ty = h * 0.45 - 5; dist = (h - 16) * (h > 16 ? 1.6 : 0.7);   // tall models: pull back so the top clears the name card
      if (this.phase === 'assemble') az = 0.2 * smooth(this.build.start, this.build.end, this.time);
      else if (this.phase === 'hold') az = 0.2 - 0.55 * smooth(this.holdEnd - HOLD_S, this.holdEnd, this.time);
      else az = -0.35;
    }
    const k = Math.min(1, dt * 0.9);
    this.cam.az += (az - this.cam.az) * k; this.cam.ty += (ty - this.cam.ty) * k; this.cam.dist += (dist - this.cam.dist) * k;
  }
}
