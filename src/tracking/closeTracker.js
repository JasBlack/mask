// The third tracking engine, `close`: MediaPipe finds the faces and reads the expression scores, and Google's head
// landmark model (landmarkModel.js) follows each head from there: 729 points in every frame, each a known vertex of
// the GNM head, which is fitted to them (closeFit.js). That fit is the head's pose for every mask, and for the Second
// Skin the shape and the expression as well.
//
// Why it lets go so much less than MediaPipe alone: the square the model reads is cut out round where the head was a
// frame ago, not where a face detector finds one, so a head that turns to profile, looks down, or has a hand before it
// stays in it. MediaPipe's own mesh is given up at about 60 degrees, and then flickers between found and not found.
//
// Everything a frame needs beyond that (bodies, labels, hands, when to let go) is HeadTracker's.
import * as THREE from 'three';
import { HeadTracker, FACE, BODY, near } from './headTracker.js';
import { SkinModel } from '../masks/skinFit.js';
import { CloseFit } from '../masks/closeFit.js';
import { toScores } from '../masks/gnmHead.js';
import { CLOSE_INDEX, CLOSE_VERTEX, CLOSE_IRIS, EXTRA_POINTS, LANDMARKS } from './closePoints.js';

const DOUBT = 0.04; // the model is believed while half its points are within this share of the square
const OFF = 0.022; // ... and the head fits them to within this share of its size
const ROOM = 1.2; // the square is this much larger than the points: what the model was made for
const FACE_TO_HEAD = 2.03; // the points (whole head and neck) take this many times the size of MediaPipe's face
const LIVE = 45; // ms: with a playing picture a frame may not wait for the model longer than this, or it sits out
const AGAIN = 30000; // ms: ... until the next source or jump in time after this long, when it is tried again
const REFUSED = 40; // frames in a row in which MediaPipe reads a face and this model does not: it sits out too
const ALONE = 8; // a head only this model sees is checked against the body tracker every so many frames

const _m = new THREE.Matrix4(), _s = new THREE.Vector3();

/** Points given as single vertices of the head, as SkinModel takes them. */
const single = (index, vertex) => ({
  index,
  vertices: Uint16Array.from({ length: vertex.length * 3 }, (_, i) => vertex[Math.floor(i / 3)]),
  weights: Float32Array.from({ length: vertex.length * 3 }, (_, i) => (i % 3 ? 0 : 1)),
});

export class CloseTracker extends HeadTracker {
  /**
   * @param {object} lm MediaPipe's parts (createLandmarkers)
   * @param {import('./landmarkModel.js').LandmarkModel} marks
   * @param head the GNM head (gnmHead.js)
   */
  constructor(lm, marks, head) {
    super(lm);
    this.kind = 'close';
    this.marks = marks;
    this.head = head;
    this.model = new SkinModel(head, single(CLOSE_INDEX, CLOSE_VERTEX));
    // MediaPipe's own points on this head: what a face it did not find would have looked like
    const n = head.pointIndex.length, more = EXTRA_POINTS;
    const add = single(more.map((e) => e[0]), more.map((e) => e[1]));
    const index = new Uint16Array(n + more.length), vertices = new Uint16Array(index.length * 3), weights = new Float32Array(index.length * 3);
    index.set(head.pointIndex); index.set(add.index, n);
    vertices.set(head.pointVertices); vertices.set(add.vertices, n * 3);
    weights.set(head.pointWeights); weights.set(add.weights, n * 3);
    this.face478 = new SkinModel(head, { index, vertices, weights });
    /** Too slow for a playing picture on this computer (then MediaPipe alone follows it; files are still read with it). */
    this.resting = marks.device !== 'webgpu';
    /** For a test that waits for every answer: never rest. */
    this.patient = false;
    this._times = [];
    this._refused = 0;
    this._restAt = 0;
    this.stats.closeMs = 0;
    this._queue = Promise.resolve();
    this._gen = 0;
  }

  /** Is this frame followed with the landmark model? */
  _awake(live) { return !this.marks.broken && (!live || this.patient || !this.resting); }

  reset() {
    super.reset();
    this._gen++;
    this._refused = 0;
    if (this.resting && this.marks.device === 'webgpu' && performance.now() - this._restAt > AGAIN) { this.resting = false; this._times.length = 0; }
  }

  /**
   * As HeadTracker.update, but the landmark model answers from its own thread: one frame at a time, and null for a
   * frame that was in the tracker when it was reset. While the model sits out the answer is there at once.
   */
  update(image, w, h, tMs, { live = false } = {}) {
    if (!this._awake(live)) {
      for (const t of this.tracks) t.close = t.near = null;
      this.stats.closeMs = 0;
      return super.update(image, w, h, tMs, { live });
    }
    const gen = this._gen;
    const run = this._queue.then(() => (gen === this._gen ? this._update(image, w, h, tMs, live, gen) : null));
    this._queue = run.catch(() => {});
    return run;
  }

  async _update(image, w, h, tMs, live, gen) {
    const { dt, f } = this._begin(h, tMs, live);
    const lens = { f, cx: w / 2, cy: h / 2 };
    this._waited = 0;
    this._w = w; this._h = h;
    // ---- the heads this model has: their squares go out first, and are read while MediaPipe looks for faces
    const asked = [];
    for (const t of this.tracks) { t.close = null; if (t.near?.box) asked.push([t, this.marks.read(image, ahead(t.near, dt))]); }
    const dets = this._faces(image, w, h);
    const faceOf = new Map();
    for (const [t, answer] of asked) {
      let d = this._fit(t, await this._wait(answer), lens, w, h, dt);
      if (gen !== this._gen) return null;
      if (!d) {
        // not in its own square: where MediaPipe has the face now, or in a wider square round where it was
        const m = dets.filter((x) => !x.used).sort((a, b) => Math.hypot(a.cx - t.cx, a.cy - t.cy) - Math.hypot(b.cx - t.cx, b.cy - t.cy))[0];
        const box = m && near(t, m, 2) ? boxOf(m) : wider(t.near.box, 1.5);
        t.near.fit.lose();
        d = await this._find(t, image, box, live ? 1 : 2, lens, w, h, dt);
        if (gen !== this._gen) return null;
      }
      if (!d) { t.near.box = null; continue; }
      this._name(t, d, dets);
      faceOf.set(t, d);
    }

    // ---- everybody else, as MediaPipe alone would have it
    const held = new Set(faceOf.keys()); // (_match adds MediaPipe's own to the map)
    const alone = [...held].filter((t) => t.near.alone > 0);
    this._askBody = alone.length > 0 && this._frame % ALONE === 0;
    const bodyOf = this._match(image, w, h, tMs, dt, f, dets, faceOf);
    if (this.persons) {
      for (const t of alone) {
        // nobody there where only this model sees a head, three times running: it is looking at something else
        t.near.nobody = this.persons.some((p) => near(t, p, 1.6)) ? 0 : t.near.nobody + 1;
        if (t.near.nobody >= 3 && t.near.doubt > 0.3 * DOUBT) { t.near.box = null; t.near.nobody = 0; }
      }
    }

    // ---- ... and handed to this model from there
    for (const t of this.tracks) {
      if (held.has(t)) continue;
      const read = t.state === FACE, body = t.state === BODY;
      if (!read && !body) continue;
      // (a head it could not read a moment ago is not asked for in every frame of a playing picture: each try waits)
      if (live && t.near && this._frame < t.near.again) continue;
      const d = await this._find(t, image, boxOf({ cx: t.cx, cy: t.cy, size: t.sizePx }), live ? 2 : 3, lens, w, h, dt);
      if (gen !== this._gen) return null;
      if (!d) { t.near.box = null; t.near.again = this._frame + 5; if (read) this._refused++; continue; }
      this._refused = 0;
      if (read) { if (agree(t.landmarks, d.lm, w, h, t.sizePx)) { d.lm = t.landmarks; t.close.lips = parted(d.lm, w, h); } d.blend = null; t.near.alone = 0; } else this._name(t, d, dets);
      t.snap = true;
      this._lock(t, d, tMs, dt);
    }
    this.stats.closeMs = this._waited;
    if (faceOf.size && held.size) this._refused = 0;
    if (live) this._pace();
    return this._settle(image, w, h, f, dt, tMs, bodyOf);
  }

  /** Too slow for a camera? By the middle of the last frames, the first few (the card warming up) left out. */
  _pace() {
    if (this.resting || this.patient) return;
    this._times.push(this._waited);
    if (this._times.length > 24) this._times.shift();
    const slow = this._times.length >= 14 && this._times.slice(-10).sort((a, b) => a - b)[5] > LIVE;
    if (slow || this._refused > REFUSED) { this.resting = true; this._restAt = performance.now(); }
  }

  async _wait(answer) {
    const t0 = performance.now();
    const got = await answer;
    this._waited += performance.now() - t0;
    return got;
  }

  /** Look for a head in a square, and again in the square its own points make, until that holds still. */
  async _find(t, image, box, tries, lens, w, h, dt) {
    t.near ??= { fit: new CloseFit(this.model), box: null, alone: 0, nobody: 0, again: 0, doubt: 1, move: [0, 0] };
    t.near.box = null;
    for (let i = 0; i < tries; i++) {
      const got = await this._wait(this.marks.read(image, box));
      if (!got || got.doubt > 2.5 * DOUBT) return null;
      const next = round(got.points);
      const same = Math.abs(next.x - box.x) + Math.abs(next.y - box.y) + Math.abs(next.side - box.side) < 0.12 * box.side;
      box = next;
      if (same || i === tries - 1) return this._fit(t, got, lens, w, h, dt);
    }
    return null;
  }

  /** The head put on the points: a face as HeadTracker takes it, or null if they are not to be believed. */
  _fit(t, got, lens, w, h, dt) {
    const n = t.near;
    if (!got || got.doubt > DOUBT) return null;
    const box = round(got.points), size = box.side / ROOM;
    if (!(size > 16) || box.side > 6 * Math.max(w, h)) return null;
    if (n.box && (box.side > 1.7 * n.box.side || box.side < 0.58 * n.box.side)) return null;
    // it has to be this head and not the one next to it, which somebody else is followed by
    if (this.tracks.some((o) => o !== t && o.near?.box && overlap(o.near.box, box) > 0.6)) return null;
    const fit = n.fit;
    fit.step(got.points, got.unsure, lens, size, dt);
    const e = fit.pose;
    if (!(fit.error < OFF) || !(e[14] < -5) || !Number.isFinite(e[0] + e[12])) { fit.lose(); return null; }
    if (n.box) {
      const mx = box.x + box.side / 2 - n.box.x - n.box.side / 2, my = box.y + box.side / 2 - n.box.y - n.box.side / 2;
      n.move = [mx / Math.max(dt, 1e-3), my / Math.max(dt, 1e-3)];
    } else n.move = [0, 0];
    n.box = box;
    n.doubt = got.doubt;
    fit.gaze = CLOSE_IRIS.map((ring) => {
      let x = 0, y = 0;
      for (const i of ring) { x += got.points[i * 2] / ring.length; y += got.points[i * 2 + 1] / ring.length; }
      return [x, y];
    });
    fit.lips = null;
    t.close = fit;
    const pos = new THREE.Vector3(), quat = new THREE.Quaternion();
    _m.fromArray(e).decompose(pos, quat, _s);
    const lm = (fit.mesh = this._mesh(fit, got.points, lens, w, h));
    const a = lm[234], b = lm[454], c = lm[10], d = lm[152];
    return {
      lm, pos, quat, scale: 1, close: true, used: true,
      cx: ((a.x + b.x + c.x + d.x) / 4) * w, cy: ((a.y + b.y + c.y + d.y) / 4) * h,
      size: Math.max(Math.hypot((a.x - b.x) * w, (a.y - b.y) * h), 0.85 * Math.hypot((c.x - d.x) * w, (c.y - d.y) * h)),
      blend: null,
    };
  }

  /** MediaPipe's 478 points as they would lie on the fitted head. */
  _mesh(fit, points, lens, w, h) {
    const { N, K, E, index, rest, shapes, exprs } = this.face478, { shape, expr } = fit.fit, L = fit.pose;
    const x = (this._x ??= new Float64Array(N * 3)), m = N * 3;
    x.set(rest);
    for (let k = 0; k < K; k++) if (shape[k]) for (let j = 0, o = k * m; j < m; j++) x[j] += shape[k] * shapes[o + j];
    for (let k = 0; k < E; k++) if (expr[k] > 0.003) for (let j = 0, o = k * m; j < m; j++) x[j] += expr[k] * exprs[o + j];
    const lm = new Array(478);
    for (let i = 0; i < N; i++) {
      const X = x[i * 3], Y = x[i * 3 + 1], Z = x[i * 3 + 2];
      const cx = L[0] * X + L[4] * Y + L[8] * Z + L[12], cy = L[1] * X + L[5] * Y + L[9] * Z + L[13], cz = L[2] * X + L[6] * Y + L[10] * Z + L[14];
      lm[index[i]] = { x: (lens.cx - (lens.f * cx) / cz) / w, y: (lens.cy + (lens.f * cy) / cz) / h, z: 0 };
    }
    // the irises: the middle, then the ring's left, top, right and bottom
    [[1, 468], [0, 473]].forEach(([e, first]) => {
      const ring = CLOSE_IRIS[e], g = fit.gaze[e];
      lm[first] = { x: g[0] / w, y: g[1] / h, z: 0 };
      [0, 6, 4, 2].forEach((k, n) => { lm[first + 1 + n] = { x: points[ring[k] * 2] / w, y: points[ring[k] * 2 + 1] / h, z: 0 }; });
    });
    return lm;
  }

  /** The face MediaPipe found at the same head, if it did: its scores, and its own points while the two agree. */
  _name(t, d, dets) {
    let m = null;
    for (const x of dets) if (!x.used && near(d, x, 0.45) && (!m || Math.hypot(x.cx - d.cx, x.cy - d.cy) < Math.hypot(m.cx - d.cx, m.cy - d.cy))) m = x;
    if (m) {
      m.used = true;
      d.blend = m.blend;
      if (agree(m.lm, d.lm, this._w, this._h, d.size)) { d.lm = m.lm; t.close.lips = parted(m.lm, this._w, this._h); }
      t.near.alone = t.near.nobody = 0;
      return;
    }
    t.near.alone++;
    d.blend = toScores(this.head.names, t.near.fit.fit.expr);
  }
}

/** The square a head's points sit in, with the room the model wants round them. */
function round(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < LANDMARKS; i++) {
    const x = points[i * 2], y = points[i * 2 + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const side = Math.max(x1 - x0, y1 - y0) * ROOM;
  return { x: (x0 + x1 - side) / 2, y: (y0 + y1 - side) / 2, side };
}

/** ... for a head only its face (or its body) is known of. */
function boxOf({ cx, cy, size }) {
  const side = size * FACE_TO_HEAD * ROOM;
  return { x: cx - side / 2, y: cy + 0.1 * size - side / 2, side };
}

const wider = (b, k) => ({ x: b.x - (b.side * (k - 1)) / 2, y: b.y - (b.side * (k - 1)) / 2, side: b.side * k });

/** Where a head's square will be this frame, going by how it moved into the last one. */
function ahead({ box, move }, dt) {
  const k = 0.7 * Math.min(dt, 0.1), most = 0.15 * box.side;
  const go = (v) => Math.max(-most, Math.min(most, v * k));
  return { x: box.x + go(move[0]), y: box.y + go(move[1]), side: box.side };
}

function overlap(a, b) {
  const x = Math.max(0, Math.min(a.x + a.side, b.x + b.side) - Math.max(a.x, b.x)), y = Math.max(0, Math.min(a.y + a.side, b.y + b.side) - Math.max(a.y, b.y));
  return (x * y) / (a.side ** 2 + b.side ** 2 - x * y);
}

/** How far the lips are apart in MediaPipe's reading, cm (a face is 17.5 from its forehead's top to its chin). */
function parted(lm, w, h) {
  const apart = (a, b) => Math.hypot((lm[a].x - lm[b].x) * w, (lm[a].y - lm[b].y) * h);
  return ((apart(13, 14) + apart(82, 87) + apart(312, 317)) / 3 / Math.max(apart(10, 152), 1)) * 17.5;
}

/** Do two readings of one face say the same: every eighth point, within 5% of the face on average? */
function agree(a, b, w, h, size) {
  if (!a || !b) return false;
  let sum = 0, n = 0;
  for (let i = 0; i < 468; i += 8) { sum += Math.hypot((a[i].x - b[i].x) * w, (a[i].y - b[i].y) * h); n++; }
  return sum / n < 0.05 * size;
}
