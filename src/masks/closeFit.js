// The head fitted to Google's 729 landmarks: the pose, the shape of the face and the expression of one person, from
// this frame's points alone. Every mask is hung on its pose; the Second Skin takes the shape and the expression too,
// and then is drawn the last millimetre onto the points themselves (`pull`).
//
// The landmark model (src/tracking/landmarks.worker.js) differs from MediaPipe's in what counts here: each point is a
// known vertex of this very head, it says how sure it is of each one, and it places the far side of a turned head
// where it is and not on the outline, so a profile is read as a profile.
//
// Nothing here knows three.js. Spaces as in skinFit.js.
import { SkinFit } from './skinFit.js';

const FLOOR = 0.004; // no point is believed closer than this share of the face's size ...
// (see PRIOR in skinFit.js. The expression is held to the frame before; the points are never smoothed: measured on
// eight clips, a filter on them made the mask slide up to four times as far on the skin, from trailing behind it)
export const HOLD = { shape: 1, expr: 0.5, scores: 0, time: 10 };
const LEARN = 90; // the shape is learnt from this many frames that show the face from somewhere new, then it is known
const NEW_TURN = Math.cos((7 * Math.PI) / 180);
const PULL_EASE = 0.05; // s: what the fit leaves over is closed this quickly
const PULL_MOST = 0.6; // cm
const FINE = 0.2; // cm: the finest the points are followed

/** The pose that puts the head at rest on a frame's points, from nothing: a least-squares camera, then made rigid. */
export function poseFromPoints(rest, points, lens, N) {
  // u = a . x + a3, v = b . x + b3 over all points: 4 unknowns each, the same normal matrix
  const A = new Float64Array(16), p = new Float64Array(4), q = new Float64Array(4);
  for (let i = 0; i < N; i++) {
    const r = [rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2], 1];
    for (let a = 0; a < 4; a++) { p[a] += r[a] * points[i * 2]; q[a] += r[a] * points[i * 2 + 1]; for (let b = 0; b < 4; b++) A[a * 4 + b] += r[a] * r[b]; }
  }
  const solve = (rhs) => {
    const M = Float64Array.from(A), x = Float64Array.from(rhs);
    for (let a = 0; a < 4; a++) {
      for (let b = a + 1; b < 4; b++) { const k = M[b * 4 + a] / M[a * 4 + a]; for (let c = a; c < 4; c++) M[b * 4 + c] -= k * M[a * 4 + c]; x[b] -= k * x[a]; }
    }
    for (let a = 3; a >= 0; a--) { for (let b = a + 1; b < 4; b++) x[a] -= M[a * 4 + b] * x[b]; x[a] /= M[a * 5]; }
    return x;
  };
  const a = solve(p), b = solve(q);
  const la = Math.hypot(a[0], a[1], a[2]), lb = Math.hypot(b[0], b[1], b[2]), s = (la + lb) / 2;
  // the camera's right, up and back, as seen from the head (v runs down the picture)
  const X = [a[0] / la, a[1] / la, a[2] / la], Y = [-b[0] / lb, -b[1] / lb, -b[2] / lb];
  const d = X[0] * Y[0] + X[1] * Y[1] + X[2] * Y[2];
  for (let k = 0; k < 3; k++) Y[k] -= d * X[k];
  const ly = Math.hypot(...Y); for (let k = 0; k < 3; k++) Y[k] /= ly;
  const Z = [X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]];
  const depth = lens.f / s;
  const tx = ((a[3] - lens.cx) * depth) / lens.f, ty = (-(b[3] - lens.cy) * depth) / lens.f;
  return Float64Array.from([X[0], Y[0], Z[0], 0, X[1], Y[1], Z[1], 0, X[2], Y[2], Z[2], 0, tx, ty, -depth, 1]);
}

export class CloseFit {
  /** @param {import('./skinFit.js').SkinModel} model the head with the landmark model's points on it */
  constructor(model) {
    this.model = model;
    this.fit = new SkinFit(model);
    this.pose = null; // head space to camera space, 4 x 4 column major
    this.sigma = new Float64Array(model.N);
    this.points = new Float64Array(model.N * 2);
    this.error = 0; // how far the points are from the fitted head, as a share of the face's size
    this.seen = []; // the directions the face was learnt from
    /** For each point, what is left between the fitted head and the point itself: head space, cm, eased. */
    this.pull = new Float32Array(model.N * 3);
    /** How far the lips are apart as MediaPipe has it, cm, or null: it knows a shut mouth better (closeTracker.js). */
    this.lips = null;
    /** Where each iris is, px: the wearer's left, then the right. */
    this.gaze = null;
    /** The fitted head as MediaPipe's 478 points, whatever MediaPipe itself read (closeTracker.js). */
    this.mesh = null;
  }

  lose() { this.pose = null; this.fit._had = false; this.pull.fill(0); }

  /**
   * @param {ArrayLike<number>} all the landmark model's points in this frame, px
   * @param {ArrayLike<number>} unsure how far off each may be, px
   * @param {{ f: number, cx: number, cy: number }} lens
   * @param {number} size the head's size in the picture (the square round its points), px
   * @param {number} dt s since the last frame
   */
  step(all, unsure, lens, size, dt) {
    const { index, N, rest } = this.model, { points, sigma, fit } = this;
    for (let i = 0; i < N; i++) {
      const j = index[i];
      points[i * 2] = all[j * 2]; points[i * 2 + 1] = all[j * 2 + 1];
      sigma[i] = Math.hypot(unsure[j], FLOOR * size);
    }
    const fresh = !this.pose;
    if (fresh) this.pose = poseFromPoints(rest, points, lens, N);
    // a view of the face it has not been learnt from yet?
    const p = this.pose, dir = [p[2], p[6], p[10]];
    let near = 0;
    for (const s of this.seen) if (s[0] * dir[0] + s[1] * dir[1] + s[2] * dir[2] > NEW_TURN) near++;
    const learn = this.seen.length < LEARN && near < 25;
    if (learn) this.seen.push(dir);
    fit.step((j) => [all[j * 2], all[j * 2 + 1]], p, lens, this._none ??= new Float32Array(this.model.E), { learn, passes: fresh ? 4 : 2, turns: fresh ? 4 : 2, sigma, prior: HOLD });
    this._fold();
    this._pull(lens, size, fresh ? 1 : 1 - Math.exp(-dt / PULL_EASE));
    this.error = fit.error / size;
    return this;
  }

  /**
   * What the shapes and expressions could not reach, a millimetre or two: each point's own place against where the
   * fitted head has it. Only sideways, as the camera sees it, and only where the surface faces the camera.
   */
  _pull(lens, size, ease) {
    const { N, normals } = this.model, { _c: c, _r: r } = this.fit, { sigma, pull, pose: L } = this;
    for (let i = 0; i < N; i++) {
      const X = c[i * 3], Y = c[i * 3 + 1], Z = c[i * 3 + 2];
      const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
      const facing = -((L[0] * nx + L[4] * ny + L[8] * nz) * X + (L[1] * nx + L[5] * ny + L[9] * nz) * Y + (L[2] * nx + L[6] * ny + L[10] * nz) * Z) / (Math.hypot(X, Y, Z) || 1);
      const trust = Math.min(1, Math.max(0, (facing - 0.1) / 0.3)) * Math.min(1, ((2.5 * FLOOR * size) / sigma[i]) ** 2);
      let dx = ((r[i * 2] * sigma[i] * Z) / lens.f) * trust, dy = ((-r[i * 2 + 1] * sigma[i] * Z) / lens.f) * trust;
      const far = Math.hypot(dx, dy);
      if (far > PULL_MOST) { dx *= PULL_MOST / far; dy *= PULL_MOST / far; }
      for (let k = 0; k < 3; k++) pull[i * 3 + k] += (L[k * 4] * dx + L[k * 4 + 1] * dy - pull[i * 3 + k]) * ease;
    }
  }

  /** The correction taken into the pose: the pose is then the whole of it. */
  _fold() {
    const { turn: R, shift: d } = this.fit, [x, y, z] = this.model.pivot, L = this.pose;
    const C = [
      R[0], R[3], R[6], 0, R[1], R[4], R[7], 0, R[2], R[5], R[8], 0,
      x + d[0] - (R[0] * x + R[1] * y + R[2] * z), y + d[1] - (R[3] * x + R[4] * y + R[5] * z), z + d[2] - (R[6] * x + R[7] * y + R[8] * z), 1,
    ];
    const out = new Float64Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let v = 0; for (let k = 0; k < 4; k++) v += L[k * 4 + r] * C[c * 4 + k]; out[c * 4 + r] = v; }
    this.pose = out;
    R.set([1, 0, 0, 0, 1, 0, 0, 0, 1]); d.fill(0);
  }
}

/**
 * How each vertex of the skin follows the points round it: the ones within reach along the surface (so the upper lip
 * never follows a point on the lower one, though they touch), the nearer the more.
 * @param head from gnmHead.js
 * @param {import('./skinFit.js').SkinModel} model
 * @returns {{ start: Uint32Array, point: Uint16Array, share: Float32Array }} the points of vertex v: start[v] to start[v + 1]
 */
export function spread(head, model, { reach = 2.4, still = 0.3 } = {}) {
  const V = head.vertices, p = head.positions, t = head.triangles, [from, count] = head.ranges.skin;
  const next = Array.from({ length: V }, () => null);
  const link = (a, b) => { (next[a] ??= new Map()).set(b, Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2])); };
  for (let f = from; f < from + count; f += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { link(t[f + a], t[f + b]); link(t[f + b], t[f + a]); }
  const lists = Array.from({ length: V }, () => null);
  const far = new Float64Array(V).fill(Infinity);
  for (let i = 0; i < model.N; i++) {
    const root = model.table.vertices[i * 3];
    if (!next[root]) continue;
    const touched = [root], queue = [root];
    far[root] = 0;
    // (short lists: the nearest first is close enough to in order, and a shorter way found later is taken up again)
    for (let q = 0; q < queue.length; q++) {
      const a = queue[q];
      for (const [b, l] of next[a]) {
        const d = far[a] + l;
        if (d < far[b] - 1e-9 && d < reach) { if (far[b] === Infinity) touched.push(b); far[b] = d; queue.push(b); }
      }
    }
    for (const v of touched) { (lists[v] ??= []).push([i, far[v]]); far[v] = Infinity; }
  }
  const start = new Uint32Array(V + 1), point = [], share = [];
  for (let v = 0; v < V; v++) {
    start[v] = point.length;
    if (!lists[v]) continue;
    const near = lists[v].sort((a, b) => a[1] - b[1]).slice(0, 6);
    // (as fine as the points lie there: a few millimetres round the lips and lids, a centimetre and more on a cheek)
    const wide = Math.max(FINE, 0.7 * near[Math.min(2, near.length - 1)][1]);
    for (const n of near) n[1] = Math.exp(-((n[1] / wide) ** 2) / 2);
    // (a vertex with a point on it goes with that point; one with none near stays where the fit has it)
    const sum = near.reduce((a, x) => a + x[1] * x[1], 0) + still * still * (1 - near[0][1]);
    for (const [i, w] of near) { point.push(i); share.push((w * w) / sum); }
  }
  start[V] = point.length;
  return { start, point: Uint16Array.from(point), share: Float32Array.from(share) };
}
