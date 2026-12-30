// Pulls the GNM head onto a face: what makes the Second Skin sit on the wearer's own face and not near it.
//
// The tracker gives a head pose and 52 expression scores, which is how every other mask is placed. It also gives
// 478 points on the face in this very frame. 429 of them have a known place on this head (scripts/gnm/points.json),
// so the head can be moved and shaped until those places lie on the points:
//   - a small correction of the pose (a turn about the middle of the face and a shift),
//   - the shape of the wearer's face (24 directions, gathered over the frames seen so far, since it does not change),
//   - the expression (68 weights, each between 0 and 1, pulled toward what the tracker's own scores say).
// All of it is least squares on where the points fall in the picture. No model runs: about a millisecond a frame.
//
// Measured before it was written here (scripts/gnm/README.md): on 20 faces it had never seen, the surface lies
// 1.6 mm from where GNM's own landmark model puts it, against 2.8 mm for the tracker's pose and scores alone;
// on a head turned 55 degrees and more, 3.4 mm against 9.
//
// Nothing here knows three.js. Spaces: head space is the tool's (cm, canonical.js); camera space is three.js's
// (x right, y up, the camera looking down -z), so a point in front has a negative z.

const SIGMA = 1.5; // px: how far off a point may be before it counts as wrong (the tracker's own noise)
const HUBER = 2.5; // a point further out than this many sigmas pulls less: one bad point does not move the head
const FACING = 0.2; // a point is used while its surface faces the camera at least this much
/** How hard each thing is held, against how well the points fit. */
export const PRIOR = {
  shape: 1, // the face shapes are in units of how much people differ: this is that prior
  expr: 0.15, // an expression nothing asks for stays at rest
  scores: 0.6, // ... and one the tracker's scores report is believed that much before the points speak
  time: 0.25, // an expression is held to the frame before by this much (steadier lips)
};
const SHAPE_LIMIT = 4; // no face is further than this from the average, in those units

/** Solve A x = b for a symmetric positive matrix (n x n, row major); A is overwritten. b may hold several columns. */
function cholesky(A, n) {
  for (let j = 0; j < n; j++) {
    let d = A[j * n + j];
    for (let k = 0; k < j; k++) d -= A[j * n + k] * A[j * n + k];
    d = Math.sqrt(Math.max(d, 1e-12));
    A[j * n + j] = d;
    for (let i = j + 1; i < n; i++) {
      let s = A[i * n + j];
      for (let k = 0; k < j; k++) s -= A[i * n + k] * A[j * n + k];
      A[i * n + j] = s / d;
    }
  }
}
function cholSolve(L, n, b, o = 0, stride = 1) {
  for (let i = 0; i < n; i++) {
    let s = b[o + i * stride];
    for (let k = 0; k < i; k++) s -= L[i * n + k] * b[o + k * stride];
    b[o + i * stride] = s / L[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = b[o + i * stride];
    for (let k = i + 1; k < n; k++) s -= L[k * n + i] * b[o + k * stride];
    b[o + i * stride] = s / L[i * n + i];
  }
}

/** What does not change from person to person: the head's points, and how each shape and expression moves them. */
export class SkinModel {
  /**
   * @param head from gnmHead.js
   * @param {{ index: ArrayLike<number>, vertices: ArrayLike<number>, weights: ArrayLike<number> }} [table] the points
   *   and where each sits on the head: the three corners of a triangle and their weights. MediaPipe's, if left out
   */
  constructor(head, table = { index: head.pointIndex, vertices: head.pointVertices, weights: head.pointWeights }) {
    this.head = head;
    this.table = table;
    const N = (this.N = table.index.length), K = (this.K = head.shapeCount), E = (this.E = head.names.length);
    const V = head.vertices;
    this.index = table.index; // which of the tracker's points each one is
    const at = (src, i) => {
      // a value at point i: the three corners of its triangle, weighed
      const v = table.vertices, w = table.weights;
      let x = 0, y = 0, z = 0;
      for (let c = 0; c < 3; c++) { const j = v[i * 3 + c] * 3, k = w[i * 3 + c]; x += src[j] * k; y += src[j + 1] * k; z += src[j + 2] * k; }
      return [x, y, z];
    };
    this.rest = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) this.rest.set(at(head.positions, i), i * 3);
    // the face shapes at the points
    this.shapes = new Float32Array(K * N * 3);
    const one = new Float32Array(V * 3);
    for (let k = 0; k < K; k++) {
      const step = head.shapeSteps[k], q = head.shapes, o = k * V * 3;
      for (let j = 0; j < V * 3; j++) one[j] = q[o + j] * step;
      for (let i = 0; i < N; i++) this.shapes.set(at(one, i), (k * N + i) * 3);
    }
    // the expressions at the points, and for each point the few expressions that move it
    this.exprs = new Float32Array(E * N * 3);
    for (let k = 0; k < E; k++) {
      one.fill(0);
      const step = head.exprSteps[k];
      for (let n = head.exprStart[k]; n < head.exprStart[k + 1]; n++) {
        const j = head.exprIndex[n] * 3;
        one[j] = head.exprMoves[n * 3] * step; one[j + 1] = head.exprMoves[n * 3 + 1] * step; one[j + 2] = head.exprMoves[n * 3 + 2] * step;
      }
      for (let i = 0; i < N; i++) this.exprs.set(at(one, i), (k * N + i) * 3);
    }
    this.moved = [];
    for (let i = 0; i < N; i++) {
      const list = [];
      for (let k = 0; k < E; k++) {
        const j = (k * N + i) * 3;
        if (Math.hypot(this.exprs[j], this.exprs[j + 1], this.exprs[j + 2]) > 0.002) list.push(k);
      }
      this.moved.push(Uint8Array.from(list));
    }
    // which way the surface faces at each point (from the head at rest)
    const normal = new Float32Array(V * 3), p = head.positions, t = head.triangles;
    for (let f = 0; f < t.length; f += 3) {
      const a = t[f] * 3, b = t[f + 1] * 3, c = t[f + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const j of [a, b, c]) { normal[j] += nx; normal[j + 1] += ny; normal[j + 2] += nz; }
    }
    this.normals = new Float32Array(N * 3);
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < N; i++) {
      const n = at(normal, i), l = Math.hypot(n[0], n[1], n[2]) || 1;
      this.normals.set([n[0] / l, n[1] / l, n[2] / l], i * 3);
      cx += this.rest[i * 3] / N; cy += this.rest[i * 3 + 1] / N; cz += this.rest[i * 3 + 2] / N;
    }
    /** The middle of the face: what the correction turns about. */
    this.pivot = [cx, cy, cz];
  }
}

/** One person's fit: kept from frame to frame. */
export class SkinFit {
  /** @param {SkinModel} model */
  constructor(model) {
    this.model = model;
    const { K, E, N } = model;
    this.shape = new Float32Array(K); // the wearer's face, as weights of the face shapes
    this.expr = new Float32Array(E); // this frame's expression
    this.turn = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]); // the correction: a turn about the pivot (row major) ...
    this.shift = new Float64Array(3); // ... and a shift, both in head space
    this.frames = 0; // frames the shape was learnt from
    this.error = 0; // px: how far the points used were from their places after the last fit (median)
    this.used = 0; // points used in the last fit
    this._S = new Float64Array(K * K);
    this._s = new Float64Array(K);
    this._x = new Float64Array(N * 3); // the points in head space
    this._c = new Float64Array(N * 3); // ... and in camera space
    this._w = new Float64Array(N); // each point's weight this frame (0: not used)
    this._r = new Float64Array(N * 2);
    this._prior = new Float32Array(E);
    this._had = false;
  }

  /** The head space positions of the points for the shape and expression held now, before the correction. */
  _points() {
    const { N, K, E, rest, shapes, exprs } = this.model, x = this._x;
    for (let j = 0; j < N * 3; j++) x[j] = rest[j];
    for (let k = 0; k < K; k++) { const a = this.shape[k]; if (a) { const o = k * N * 3; for (let j = 0; j < N * 3; j++) x[j] += a * shapes[o + j]; } }
    for (let k = 0; k < E; k++) { const a = this.expr[k]; if (a) { const o = k * N * 3; for (let j = 0; j < N * 3; j++) x[j] += a * exprs[o + j]; } }
  }

  /**
   * One frame.
   * @param {(i: number) => [number, number]} point picture position (px) of MediaPipe's point i
   * @param {ArrayLike<number>} pose 4 x 4, column major (a three.js Matrix4's elements): head space to camera space
   * @param {{ f: number, cx: number, cy: number }} lens focal length and the middle of the picture, in px
   * @param {Float32Array} scores the expression the tracker's own scores stand for (fromScores)
   * @param {{ learn?: boolean, passes?: number, turns?: number, sigma?: ArrayLike<number> | null, prior?: typeof PRIOR }} [o]
   *   learn: gather the face's shape from this frame too. sigma: how far off each point may be, px (by the model's own
   *   place in the list); with it every point is used, also where the surface faces away: a tracker that says how sure
   *   it is of each point says so there too. turns: steps on the pose in each pass
   */
  step(point, pose, lens, scores, { learn = true, passes = 1, turns = 2, sigma = null, prior = PRIOR } = {}) {
    const m = this.model, { N, K, E, pivot, normals, shapes, exprs, moved } = m;
    const { f, cx, cy } = lens;
    const L = [pose[0], pose[4], pose[8], pose[1], pose[5], pose[9], pose[2], pose[6], pose[10]]; // row major
    const tx = pose[12], ty = pose[13], tz = pose[14];
    const R = this.turn, d = this.shift, x = this._x, c = this._c, wgt = this._w, res = this._r;
    if (!this._had) this.expr.set(scores);
    const target = new Float64Array(N * 2);
    for (let i = 0; i < N; i++) { const p = point(m.index[i]); target[i * 2] = p[0]; target[i * 2 + 1] = p[1]; }

    /** Camera space positions and what is left over in the picture, for the pose held now. Returns M = L R. */
    const look = () => {
      // head point -> corrected: R (x - pivot) + pivot + d -> camera: L (...) + t
      const M = new Float64Array(9);
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) M[a * 3 + b] = L[a * 3] * R[b] + L[a * 3 + 1] * R[3 + b] + L[a * 3 + 2] * R[6 + b];
      const ox = pivot[0] + d[0], oy = pivot[1] + d[1], oz = pivot[2] + d[2];
      const bx = L[0] * ox + L[1] * oy + L[2] * oz + tx, by = L[3] * ox + L[4] * oy + L[5] * oz + ty, bz = L[6] * ox + L[7] * oy + L[8] * oz + tz;
      const scale = Math.cbrt(Math.abs(M[0] * (M[4] * M[8] - M[5] * M[7]) - M[1] * (M[3] * M[8] - M[5] * M[6]) + M[2] * (M[3] * M[7] - M[4] * M[6]))) || 1;
      let used = 0;
      for (let i = 0; i < N; i++) {
        const px = x[i * 3] - pivot[0], py = x[i * 3 + 1] - pivot[1], pz = x[i * 3 + 2] - pivot[2];
        const X = M[0] * px + M[1] * py + M[2] * pz + bx, Y = M[3] * px + M[4] * py + M[5] * pz + by, Z = M[6] * px + M[7] * py + M[8] * pz + bz;
        c[i * 3] = X; c[i * 3 + 1] = Y; c[i * 3 + 2] = Z;
        if (!(Z < -1)) { wgt[i] = 0; continue; }
        const sg = sigma ? sigma[i] : SIGMA;
        const ru = (cx - f * X / Z - target[i * 2]) / sg, rv = (cy + f * Y / Z - target[i * 2 + 1]) / sg;
        res[i * 2] = ru; res[i * 2 + 1] = rv;
        if (sigma) { const r = Math.hypot(ru, rv); wgt[i] = r > HUBER ? Math.sqrt(HUBER / r) : 1; used++; continue; }
        // does the surface face the camera here? (the far side of a turned face is drawn on its outline: no use)
        const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
        const gx = (M[0] * nx + M[1] * ny + M[2] * nz) / scale, gy = (M[3] * nx + M[4] * ny + M[5] * nz) / scale, gz = (M[6] * nx + M[7] * ny + M[8] * nz) / scale;
        const l = Math.hypot(X, Y, Z);
        if (-(gx * X + gy * Y + gz * Z) / l < FACING) { wgt[i] = 0; continue; }
        const r = Math.hypot(ru, rv);
        wgt[i] = r > HUBER ? Math.sqrt(HUBER / r) : 1;
        used++;
      }
      this.used = used;
      return M;
    };

    for (let pass = 0; pass < passes; pass++) {
      this._points();
      // ---- the pose: a few steps of Gauss-Newton on a small turn (about the pivot) and a shift, in head space
      for (let it = 0; it < turns; it++) {
        look();
        if (this.used < 30) break;
        const A = new Float64Array(36), g = new Float64Array(6), J = new Float64Array(12);
        for (let i = 0; i < N; i++) {
          const w = wgt[i];
          if (!w) continue;
          const X = c[i * 3], Y = c[i * 3 + 1], Z = c[i * 3 + 2];
          // picture from camera space
          const fs = f / (sigma ? sigma[i] : SIGMA);
          const ux = -fs / Z, uz = fs * X / (Z * Z), vy = fs / Z, vz = -fs * Y / (Z * Z);
          // ... from head space (through L)
          const gu = [ux * L[0] + uz * L[6], ux * L[1] + uz * L[7], ux * L[2] + uz * L[8]];
          const gv = [vy * L[3] + vz * L[6], vy * L[4] + vz * L[7], vy * L[5] + vz * L[8]];
          // the point as turned so far, from the pivot
          const px = x[i * 3] - pivot[0], py = x[i * 3 + 1] - pivot[1], pz = x[i * 3 + 2] - pivot[2];
          const qx = R[0] * px + R[1] * py + R[2] * pz, qy = R[3] * px + R[4] * py + R[5] * pz, qz = R[6] * px + R[7] * py + R[8] * pz;
          // a further small turn w moves it by w x q, so the picture moves by g . (w x q) = w . (q x g)
          for (const [row, gg] of [[0, gu], [1, gv]]) {
            J[row * 6] = qy * gg[2] - qz * gg[1]; J[row * 6 + 1] = qz * gg[0] - qx * gg[2]; J[row * 6 + 2] = qx * gg[1] - qy * gg[0];
            J[row * 6 + 3] = gg[0]; J[row * 6 + 4] = gg[1]; J[row * 6 + 5] = gg[2];
          }
          const w2 = w * w;
          for (let row = 0; row < 2; row++) {
            const r = res[i * 2 + row];
            for (let a = 0; a < 6; a++) {
              g[a] -= w2 * J[row * 6 + a] * r;
              for (let b = 0; b <= a; b++) A[a * 6 + b] += w2 * J[row * 6 + a] * J[row * 6 + b];
            }
          }
        }
        for (let a = 0; a < 6; a++) { A[a * 6 + a] += 1e-6 + (a < 3 ? 0.02 : 0); for (let b = a + 1; b < 6; b++) A[a * 6 + b] = A[b * 6 + a]; }
        cholesky(A, 6); cholSolve(A, 6, g);
        // turn a little more: R <- exp(w) R
        const th = Math.hypot(g[0], g[1], g[2]);
        if (th > 1e-9) {
          const k = [g[0] / th, g[1] / th, g[2] / th], s = Math.sin(th), co = 1 - Math.cos(th);
          const Kx = [0, -k[2], k[1], k[2], 0, -k[0], -k[1], k[0], 0];
          const W = new Float64Array(9);
          for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
            let kk = 0;
            for (let e = 0; e < 3; e++) kk += Kx[a * 3 + e] * Kx[e * 3 + b];
            W[a * 3 + b] = (a === b ? 1 : 0) + s * Kx[a * 3 + b] + co * kk;
          }
          const R2 = new Float64Array(9);
          for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) R2[a * 3 + b] = W[a * 3] * R[b] + W[a * 3 + 1] * R[3 + b] + W[a * 3 + 2] * R[6 + b];
          R.set(R2);
        }
        d[0] += g[3]; d[1] += g[4]; d[2] += g[5];
      }
      const M = look();
      if (this.used < 30) break;

      // ---- the expression (and what this frame says about the face's shape): linear, for the pose just found
      const lam = new Float64Array(E), x0 = new Float64Array(E);
      for (let k = 0; k < E; k++) {
        const hold = this._had ? prior.time : 0;
        lam[k] = prior.expr + prior.scores + hold;
        x0[k] = (prior.scores * scores[k] + hold * this.expr[k]) / lam[k];
      }
      const Hww = new Float64Array(E * E), gw = new Float64Array(E);
      const last = learn && pass === passes - 1;
      const Hbb = last ? new Float64Array(K * K) : null, Hbw = last ? new Float64Array(K * E) : null, gb = last ? new Float64Array(K) : null;
      const au = new Float64Array(E), av = new Float64Array(E), bu = new Float64Array(K), bv = new Float64Array(K);
      for (let i = 0; i < N; i++) {
        const w = wgt[i];
        if (!w) continue;
        const X = c[i * 3], Y = c[i * 3 + 1], Z = c[i * 3 + 2];
        const fs = (f / (sigma ? sigma[i] : SIGMA)) * w;
        const ux = -fs / Z, uz = fs * X / (Z * Z), vy = fs / Z, vz = -fs * Y / (Z * Z);
        // picture from head space, through the whole pose M
        const g0 = ux * M[0] + uz * M[6], g1 = ux * M[1] + uz * M[7], g2 = ux * M[2] + uz * M[8];
        const h0 = vy * M[3] + vz * M[6], h1 = vy * M[4] + vz * M[7], h2 = vy * M[5] + vz * M[8];
        const list = moved[i];
        // what is to be explained: what is left over, plus what the weights held now already explain
        let tu = -res[i * 2] * w, tv = -res[i * 2 + 1] * w;
        for (let n = 0; n < list.length; n++) {
          const k = list[n], j = (k * N + i) * 3;
          au[n] = g0 * exprs[j] + g1 * exprs[j + 1] + g2 * exprs[j + 2];
          av[n] = h0 * exprs[j] + h1 * exprs[j + 1] + h2 * exprs[j + 2];
          tu += au[n] * this.expr[k]; tv += av[n] * this.expr[k];
        }
        // the expression is solved with the shape as it is known
        const eu = tu, ev = tv;
        // ... and the shape with its own part in the target too
        if (last) {
          for (let k = 0; k < K; k++) {
            const j = (k * N + i) * 3;
            bu[k] = g0 * shapes[j] + g1 * shapes[j + 1] + g2 * shapes[j + 2];
            bv[k] = h0 * shapes[j] + h1 * shapes[j + 1] + h2 * shapes[j + 2];
            tu += bu[k] * this.shape[k]; tv += bv[k] * this.shape[k];
          }
        }
        for (let n = 0; n < list.length; n++) {
          const k = list[n];
          gw[k] += au[n] * eu + av[n] * ev;
          for (let q = 0; q <= n; q++) Hww[k * E + list[q]] += au[n] * au[q] + av[n] * av[q];
        }
        if (last) {
          for (let k = 0; k < K; k++) {
            gb[k] += bu[k] * tu + bv[k] * tv;
            for (let q = 0; q <= k; q++) Hbb[k * K + q] += bu[k] * bu[q] + bv[k] * bv[q];
            for (let n = 0; n < list.length; n++) Hbw[k * E + list[n]] += bu[k] * au[n] + bv[k] * av[n];
          }
        }
      }
      // (the lists are in rising order, so only one triangle was filled)
      for (let a = 0; a < E; a++) for (let b = 0; b < a; b++) { const v = Hww[a * E + b] + Hww[b * E + a]; Hww[a * E + b] = Hww[b * E + a] = v; }

      if (last) {
        // What this frame says about the shape, whatever the expression is (the expression is left free and taken
        // out: a Schur complement). Added to what the frames before said; the shape is then the best for all of them.
        for (let a = 0; a < K; a++) for (let b = 0; b < a; b++) Hbb[b * K + a] = Hbb[a * K + b];
        const Lw = Float64Array.from(Hww);
        for (let k = 0; k < E; k++) Lw[k * E + k] += lam[k];
        cholesky(Lw, E);
        // the expression's side of the target, for the whole target (shape's part included)
        const gAll = new Float64Array(E);
        for (let k = 0; k < E; k++) { let v = gw[k] + lam[k] * x0[k]; for (let q = 0; q < K; q++) v += Hbw[q * E + k] * this.shape[q]; gAll[k] = v; }
        const sol = Float64Array.from(gAll);
        cholSolve(Lw, E, sol);
        const col = new Float64Array(E);
        for (let a = 0; a < K; a++) {
          for (let k = 0; k < E; k++) col[k] = Hbw[a * E + k];
          cholSolve(Lw, E, col); // Hww^-1 Hwb[:, a]
          let sa = gb[a];
          for (let k = 0; k < E; k++) sa -= Hbw[a * E + k] * sol[k];
          this._s[a] += sa;
          for (let b = 0; b < K; b++) {
            let v = Hbb[b * K + a];
            for (let k = 0; k < E; k++) v -= Hbw[b * E + k] * col[k];
            this._S[b * K + a] += v;
          }
        }
        this.frames++;
        const S = new Float64Array(K * K), s = Float64Array.from(this._s);
        for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) S[a * K + b] = (this._S[a * K + b] + this._S[b * K + a]) / 2 + (a === b ? prior.shape : 0);
        cholesky(S, K); cholSolve(S, K, s);
        // the expression was solved for the shape before this: its target moves with the shape
        for (let k = 0; k < E; k++) { let v = 0; for (let q = 0; q < K; q++) v += Hbw[q * E + k] * (Math.max(-SHAPE_LIMIT, Math.min(SHAPE_LIMIT, s[q])) - this.shape[q]); gw[k] -= v; }
        for (let k = 0; k < K; k++) this.shape[k] = Math.max(-SHAPE_LIMIT, Math.min(SHAPE_LIMIT, s[k]));
      }

      // the expression, each weight kept between 0 and 1: whatever leaves is pinned at its limit and the rest solved again
      const w = new Float64Array(E), free = new Uint8Array(E).fill(1);
      for (let round = 0; round < 4; round++) {
        const ids = [];
        for (let k = 0; k < E; k++) if (free[k]) ids.push(k);
        const n = ids.length;
        if (!n) break;
        const A = new Float64Array(n * n), b = new Float64Array(n);
        for (let a = 0; a < n; a++) {
          const ka = ids[a];
          let v = gw[ka] + lam[ka] * x0[ka];
          for (let k = 0; k < E; k++) if (!free[k] && w[k]) v -= Hww[ka * E + k] * w[k];
          b[a] = v;
          for (let q = 0; q < n; q++) A[a * n + q] = Hww[ka * E + ids[q]] + (a === q ? lam[ka] : 0);
        }
        cholesky(A, n); cholSolve(A, n, b);
        let out = 0;
        for (let a = 0; a < n; a++) {
          const k = ids[a];
          if (b[a] < 0) { w[k] = 0; free[k] = 0; out++; } else if (b[a] > 1) { w[k] = 1; free[k] = 0; out++; } else w[k] = b[a];
        }
        if (!out) break;
      }
      for (let k = 0; k < E; k++) this.expr[k] = w[k];
      this._had = true;
    }

    // how well it sits now
    this._points();
    look();
    const far = [];
    for (let i = 0; i < N; i++) if (wgt[i]) far.push(Math.hypot(res[i * 2], res[i * 2 + 1]) * (sigma ? sigma[i] : SIGMA));
    far.sort((a, b) => a - b);
    this.error = far.length ? far[far.length >> 1] : 0;
    return this;
  }

  /** No face points this frame: the expression follows the tracker's scores, and the correction eases away. */
  relax(scores, dt) {
    const k = 1 - Math.exp(-dt / 0.25);
    for (let i = 0; i < this.expr.length; i++) this.expr[i] += (scores[i] - this.expr[i]) * Math.min(1, k * 3);
    const R = this.turn, d = this.shift;
    for (let i = 0; i < 9; i++) R[i] += ((i % 4 === 0 ? 1 : 0) - R[i]) * k;
    for (let i = 0; i < 3; i++) d[i] *= 1 - k;
    this._had = false;
  }
}
