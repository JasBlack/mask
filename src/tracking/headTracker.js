// Follows each head in the picture and never lets go of one without evidence that it has left.
//
// A head is followed in one of three states:
//   FACE  the face mesh is locked: exact pose and expression from 478 landmarks. A face too small or too far for
//         the whole-picture tracker is looked for again in an enlarged crop round the head, so this holds at a distance
//   BODY  the face cannot be read (profile, turned away, covered) but the body pose still shows where the head is:
//         the mask follows the nose / ear / shoulder keypoints instead
//   HOLD  nothing is seen this frame: the head coasts a moment on its last velocity, then stays put, still masked
//
// A head is let go when it was last seen leaving the picture, or when the body tracker reports the picture empty
// of people. Otherwise it is kept: for `holdMs` normally, and with `failClosed` on, for as long as anybody is still
// in the picture. It is never dropped because one frame, or ten, failed to track.
import * as THREE from 'three';
import { OneEuro } from './oneEuro.js';
import { FOV_DEG, CANON, POSE } from './canonical.js';

export const FACE = 'face';
export const BODY = 'body';
export const HOLD = 'hold';

const TUNE = {
  [FACE]: { xy: [2.5, 0.12], z: [1.2, 0.05], rot: [2.5, 2.5] },
  [BODY]: { xy: [1.4, 0.06], z: [0.6, 0.02], rot: [0.9, 0.8] },
  // a pose from Google's 729 points (closeTracker.js): steady by itself, and any smoothing is a mask that trails
  close: { xy: [12, 1], z: [3, 0.2], rot: [6, 8] },
};

export const EAR_MID = new THREE.Vector3(...CANON.earMid);
// The line from between the ears to the tip of the nose dips below the head's forward axis by this much.
const NOSE_DIP = Math.atan2(CANON.earMid[1] - CANON.noseTip[1], CANON.noseTip[2] - CANON.earMid[2]);
export const Q_NOSE_DIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -NOSE_DIP);

const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _ahead = new THREE.Vector3(); // (Track.facing's own: it may be asked for in the middle of anything)
const _prev = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _ray = new THREE.Quaternion();
const _fwd = new THREE.Vector3(0, 0, -1);

export class Track {
  constructor(id, tMs) {
    this.id = id;
    this.state = HOLD;
    this.pos = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.scale = 1;
    this.vel = new THREE.Vector3();
    /** Smoothed expression scores by ARKit blendshape name (jawOpen, eyeBlinkLeft, ...). */
    this.blend = {};
    /** The face landmarks of this very frame, unsmoothed; null unless state is FACE. */
    this.landmarks = null;
    /** The head fitted to Google's 729 points in this very frame (closeFit.js), or null: closeTracker.js. */
    this.close = null;
    /** Head centre and width in picture pixels, unsmoothed: used to match detections and to place the privacy patch. */
    this.cx = 0; this.cy = 0; this.sizePx = 0;
    this.born = tMs;
    this.lastSeen = tMs;
    /** Frames in which this head was seen (face or body). A head seen only a few times and then lost was most
     *  likely a ghost (the same person twice, or a face in a poster); it is not held, and does not hide the picture. */
    this.seenFrames = 0;
    this.heldMs = 0;
    this.depthK = 1;
    this.snap = true;
    /** The whole body under this head, when the tracker is asked for bodies: see HeadTracker._followBody. */
    this.body = null;
    this.fXY = new OneEuro(2);
    this.fZ = new OneEuro(1);
    this.fQ = new OneEuro(4);
    this.fS = new OneEuro(1, { minCutoff: 1 });
  }

  /** How squarely the face is turned to the lens: 1 straight on, 0 in profile, -1 seen from behind. */
  get facing() { return -_ahead.set(0, 0, 1).applyQuaternion(this.quat).dot(this.pos) / (this.pos.length() || 1); }

  /**
   * How far from the middle of this head its hair and beard can be, px: to the left, right, up and down (a long beard,
   * long hair). A head turned to a side has its back on the other side, with a bun or a ponytail, and next to nothing before the face: what hair
   * there is there is somebody else's, beside or in front of it.
   */
  get reach() {
    const r = this.sizePx, turn = _ahead.set(0, 0, 1).applyQuaternion(this.quat).x, much = Math.abs(turn);
    const part = (a, b) => { const c = Math.min(1, Math.max(0, (much - a) / (b - a))); return c * c * (3 - 2 * c); };
    const before = (1.1 - 0.52 * part(0.25, 0.55)) * r, behind = (1.1 + 0.9 * part(0.2, 0.7)) * r;
    return { left: turn < 0 ? before : behind, right: turn < 0 ? behind : before, up: 1.3 * r, down: 1.8 * r };
  }
}

// MediaPipe needs timestamps that only go up, per task. The segmenter is shared by both engines' trackers, so the
// clock is one for the page, not one per tracker: a tracker made later would otherwise start it again from 10.
const CLOCK = { ts: 10 };
/** A picture out with the labelling thread for longer than this (ms) means the thread has stopped. */
const STUCK = 5000;
/** Labels older than this (ms) are of another moment (the face was not read for a while): not moved, made anew. */
const STALE = 1000;
/** The close-up of the heads that is labelled for the paint is copied to about this many pixels. */
const LABELLED = 83000;
/** How much of the forearm behind a hand its close-up takes in, cm. */
const FOREARM_SEEN = 10;

export class HeadTracker {
  /** MediaPipe's clock, ms (see CLOCK). */
  get _ts() { return CLOCK.ts; }
  set _ts(v) { CLOCK.ts = v; }

  constructor({ face, pose, zoom, segments }) {
    this.face = face;
    this.pose = pose;
    this.zoom = zoom;
    this.segmenter = segments;
    /** Label every pixel too (hair, skin, clothes ...): what the cover hides. Off when nothing will be covered. */
    this.wantSegments = !!segments;
    this.segCanvas = document.createElement('canvas');
    this.segCtx = this.segCanvas.getContext('2d', { alpha: false, willReadFrequently: false });
    /** The last labelling: { classes: Uint8Array, w, h, box } of a small copy of the picture, or of the part of it in
     *  `box` ({ x, y, wide, high }, the picture's pixels: see _box), or null. */
    this.segments = null;
    /**
     * Labels that may be a frame or two old (see _loose): set while the only thing that reads them is the paint
     * under a mask that lies on the face, which hides the face without them. With a `labeller` (landmarkers.js:
     * the segmenter on a thread of its own) and a frame that came in `live`, the page then never waits for them.
     */
    this.looseSegments = false;
    this.labeller = null;
    this._moved = null;
    /** MediaPipe's hand landmarker and a segmenter for close-ups, { hands, close }, once they have been loaded
     *  (they are only fetched when asked for: see main.js). */
    this.hander = null;
    this.closeCanvas = document.createElement('canvas');
    this.closeCanvas.width = this.closeCanvas.height = 256; // the segmenter's own size: nothing is lost on the way in
    this.closeCtx = this.closeCanvas.getContext('2d', { alpha: false });
    /** Find the hands too: what is shown in front of a mask. */
    this.wantHands = false;
    /** The hands of the last frame: see _hands. */
    this.hands = null;
    this.zoomCanvas = document.createElement('canvas');
    this.zoomCanvas.width = this.zoomCanvas.height = 320;
    this.zoomCtx = this.zoomCanvas.getContext('2d', { alpha: false });
    this.tracks = [];
    this.maxPeople = 1;
    /** How long a head stays masked with no evidence at all before it is given up, in ms. */
    this.holdMs = 1500;
    /** The same, when the body tracker ran and found nobody in the picture. */
    this.emptyHoldMs = 500;
    /**
     * Fail closed: a lost head is not given up on a timer while anybody is still in the picture, because "not
     * detected" is not "not there". It is kept (and the stage hides the picture) until it is found again, leaves
     * the frame, or the picture is empty of people. The caps below only stop a long video locking up for good.
     */
    this.failClosed = true;
    this.closedHoldMs = 30000;
    this.closedEmptyHoldMs = 2000;
    /** 'auto': the body tracker runs only when a face is missing. 'always': every frame (export). 'off'. */
    this.poseMode = 'auto';
    /** Follow whole bodies, not only heads: the body tracker then runs on every frame and each head carries a body. */
    this.wantBody = false;
    /** Run the body tracker on this frame whatever was found (closeTracker.js asks now and then). */
    this._askBody = false;
    this.persons = null;
    this.stats = { faceMs: 0, poseMs: 0, ranPose: false, zooms: 0, segMs: 0, handMs: 0, labelMs: 0, labelAge: 0 };
    this._nextId = 1;
    this._lastT = null;
    this._frame = 0;
  }

  async setMaxPeople(n) {
    this.maxPeople = n;
    await this.face.setOptions({ numFaces: n });
    await this.pose.setOptions({ numPoses: n });
  }

  /** Forget everybody (a new source, or a jump in time). */
  reset() {
    this.tracks.length = 0;
    this._lastT = null;
    this.segments = null;
    this._boxed = null;
    this.hands = null;
    this.labeller?.forget();
  }

  /** Label every pixel of a small copy of the picture, or of a close-up of the heads in it: 0 background, 1 hair, 2 body skin, 3 face skin, 4 clothes, 5 other. */
  _segment(image, w, h, tMs) {
    if (!this.wantSegments || !this.segmenter) { this.segments = null; return; }
    if (this._live && this.looseSegments && this.labeller && !this.labeller.broken && !this.labeller.slow) {
      // nobody to paint: nothing to label. Somebody whose face is not read this frame (a profile, a hold) is covered
      // by what the labels say, so those are made now, of this very frame, as below
      if (!this.tracks.length) { this.segments = null; this.stats.segMs = 0; return; }
      if (this.tracks.every((t) => t.landmarks) && this._loose(image, w, h, tMs)) return;
    }
    const t0 = performance.now();
    const box = this._box(w, h), c = this._small(image, box);
    const r = this.segmenter.segmentForVideo(c, this._ts);
    const mask = r.categoryMask;
    if (mask) {
      const data = mask.getAsUint8Array();
      // (its own array, kept from frame to frame: never one the labeller handed over)
      const seg = (this._own?.classes.length === data.length) ? this._own : (this._own = { classes: new Uint8Array(data.length), w: mask.width, h: mask.height });
      seg.classes.set(data);
      seg.w = mask.width; seg.h = mask.height; seg.box = box;
      this.segments = seg;
    } else {
      this.segments = null;
    }
    r.close?.();
    this.stats.segMs = performance.now() - t0;
  }

  /**
   * What part of the picture is labelled, in its pixels. The model sees 256 x 256 of whatever it is given, so of the
   * whole picture it saw a head as a hundred pixels: a beard's edge came out in lumps, and somebody else's hair beside
   * it ran into it. The paint under a mask that lies on the face only wants the heads it is painted on: for it the
   * labels are of a close-up round them, for the same work. (Anything else reads the whole picture: the cover hides
   * people nobody follows, too.) The close-up stays put until a head comes near its edge or it is much too large: a
   * new one gives slightly other labels.
   */
  _box(w, h) {
    const whole = { x: 0, y: 0, wide: w, high: h };
    if (!this.looseSegments || !this.tracks.length || !this.tracks.every((t) => t.landmarks)) return whole;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const t of this.tracks) {
      const r = t.reach, more = 0.15 * t.sizePx; // (the model wants to see a little of what is round it)
      x0 = Math.min(x0, t.cx - r.left - more); x1 = Math.max(x1, t.cx + r.right + more);
      y0 = Math.min(y0, t.cy - r.up); y1 = Math.max(y1, t.cy + r.down);
    }
    const old = this._boxed;
    const inside = (v, a, b, top) => v >= a - 1 && v <= b + 1 || (v < 0 && a <= 0) || (v > top && b >= top);
    if (old && old.frame[0] === w && old.frame[1] === h && inside(x0, old.x, old.x + old.wide, w) && inside(x1, old.x, old.x + old.wide, w) && inside(y0, old.y, old.y + old.high, h) && inside(y1, old.y, old.y + old.high, h)
      && old.need < 1.3 * (y1 - y0) * (x1 - x0)) return old;
    const mx = 0.08 * (x1 - x0), my = 0.08 * (y1 - y0);
    const x = Math.max(0, Math.round(x0 - mx)), y = Math.max(0, Math.round(y0 - my));
    const wide = Math.min(w, Math.round(x1 + mx)) - x, high = Math.min(h, Math.round(y1 + my)) - y;
    if (!(wide > 8 && high > 8)) return whole;
    return (this._boxed = { x, y, wide, high, frame: [w, h], need: (y1 - y0) * (x1 - x0) });
  }

  /** A small copy of that part of the picture (`need`: it is a close-up). */
  _small(image, { x, y, wide, high, need }) {
    const k = Math.min(1, need ? Math.sqrt(LABELLED / (wide * high)) : 384 / wide);
    const sw = Math.max(1, Math.round(wide * k)), sh = Math.max(1, Math.round(high * k)), c = this.segCanvas;
    if (c.width !== sw || c.height !== sh) { c.width = sw; c.height = sh; }
    this.segCtx.drawImage(image, x, y, wide, high, 0, 0, sw, sh);
    return c;
  }

  /**
   * Labels the page does not wait for. This frame goes out to be labelled on another thread (if the last one is
   * back), and what is handed on are the newest labels there are: a frame or two old, so they are moved to where
   * each head is now, by how far it has moved and grown in the picture since. Hair and a beard go with the head, so
   * that is nearly all of what changed. Only for the paint under a mask that lies on the face (`looseSegments`).
   * @returns {boolean} false while there are no labels to go by (the first frame of a source, after a jump in
   *   time, after a while with the face not read): that frame is labelled on the spot
   */
  _loose(image, w, h, tMs) {
    const t0 = performance.now();
    const lab = this.labeller;
    if (!lab.busy) {
      const box = this._box(w, h);
      lab.send(this._small(image, box), { at: tMs, box, frame: [w, h], heads: this.tracks.map((t) => ({ id: t.id, cx: t.cx / w, cy: t.cy / h, size: t.sizePx / w })) });
    }
    // (a computer too slow for this is found out by how long a labelling takes: Labeller.slow. Here only a picture
    // that never came back: given up, and after a few of those the thread is)
    if (lab.waiting > STUCK) {
      lab.lost();
      if (lab.broken) console.warn('[mask] the labelling thread stopped answering');
    }
    const got = lab.latest;
    if (!got || got.frame[0] !== w || got.frame[1] !== h || tMs - got.at > STALE) return false;
    this.stats.labelAge = tMs - got.at;
    this.segments = this._follow(got, w, h);
    this.stats.labelMs = lab.ms;
    this.stats.segMs = performance.now() - t0;
    return true;
  }

  /** Labels of a moment ago, moved to where the heads are now. */
  _follow(got, w, h) {
    const { classes, w: sw, h: sh, box } = got, px = (x) => ((x - box.x) / box.wide) * sw, py = (y) => ((y - box.y) / box.high) * sh;
    // where each head was then and is now, in the labels' own pixels: p_then = then + (p_now - now) / grown
    const moves = [];
    let still = true;
    for (const t of this.tracks) {
      const was = got.heads.find((x) => x.id === t.id);
      if (!was || !(was.size > 0)) continue;
      const m = { x: px(t.cx), y: py(t.cy), x0: px(was.cx * w), y0: py(was.cy * h), k: Math.min(1.5, Math.max(0.67, was.size / (t.sizePx / w))) };
      if (Math.abs(m.x - m.x0) > 0.4 || Math.abs(m.y - m.y0) > 0.4 || Math.abs(m.k - 1) > 0.004) still = false;
      moves.push(m);
    }
    if (still || !moves.length) return got;
    const n = sw * sh;
    const out = this._moved?.classes.length === n ? this._moved : (this._moved = { classes: new Uint8Array(n), w: sw, h: sh });
    out.w = sw; out.h = sh; out.box = box;
    const to = out.classes;
    for (let y = 0, i = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++, i++) {
        // (each place goes with the head it is nearest)
        let m = moves[0];
        if (moves.length > 1) {
          let best = Infinity;
          for (const q of moves) { const d = (x - q.x) ** 2 + (y - q.y) ** 2; if (d < best) { best = d; m = q; } }
        }
        const fx = Math.round(m.x0 + (x - m.x) * m.k), fy = Math.round(m.y0 + (y - m.y) * m.k);
        to[i] = fx >= 0 && fy >= 0 && fx < sw && fy < sh ? classes[fy * sw + fx] : 0;
      }
    }
    return out;
  }

  /**
   * Every hand in the picture: 21 points each (wrist, then four per finger from the thumb), in picture pixels, with
   * how large the hand is drawn and how far from the camera that puts it. The distance comes from the size alone:
   * the model also gives the hand as a figure in metres, turned as the camera sees it, so the spread of the points
   * in the picture against the spread of the same points in that figure is pixels per metre.
   * Each hand also carries the labels of a close-up round it (`seg`): see _closeUp.
   * @returns {void} sets this.hands to [{ px: Float32Array(42), pxPerCm, z (cm from the camera), reach, cx, cy,
   *   side, score, seg }] or null
   */
  _hands(image, w, h, f) {
    if (!this.wantHands || !this.hander) { this.hands = null; this.stats.handMs = 0; return; }
    const t0 = performance.now();
    const r = this.hander.hands.detectForVideo(image, this._ts);
    const out = [];
    for (let i = 0; i < r.landmarks.length; i++) {
      const lm = r.landmarks[i], world = r.worldLandmarks?.[i];
      if (!lm || lm.length < 21 || !world || world.length < 21) continue;
      const px = new Float32Array(42);
      let mx = 0, my = 0, wx = 0, wy = 0;
      for (let k = 0; k < 21; k++) {
        px[k * 2] = lm[k].x * w; px[k * 2 + 1] = lm[k].y * h;
        mx += px[k * 2]; my += px[k * 2 + 1]; wx += world[k].x; wy += world[k].y;
      }
      mx /= 21; my /= 21; wx /= 21; wy /= 21;
      let inPicture = 0, inFigure = 0, reach = 0;
      for (let k = 0; k < 21; k++) {
        const d2 = (px[k * 2] - mx) ** 2 + (px[k * 2 + 1] - my) ** 2;
        inPicture += d2;
        reach = Math.max(reach, Math.sqrt(d2));
        inFigure += (world[k].x - wx) ** 2 + (world[k].y - wy) ** 2;
      }
      const pxPerM = Math.sqrt(inPicture / Math.max(inFigure, 1e-9));
      if (!Number.isFinite(pxPerM) || pxPerM <= 0) continue;
      out.push({
        px, pxPerCm: pxPerM / 100, z: (f / pxPerM) * 100, reach, cx: mx, cy: my, seg: null,
        side: r.handedness?.[i]?.[0]?.categoryName ?? '', score: r.handedness?.[i]?.[0]?.score ?? 0,
      });
    }
    if (out.length && this.hander.close) this._closeUp(image, out);
    this.hands = out;
    this.stats.handMs = performance.now() - t0;
  }

  /**
   * Label a close-up round each hand. The labels of the whole picture (this.segments) are made from a copy 256
   * pixels square, whatever the picture's shape: a hand before a face is a few pixels of it, the gaps between the
   * fingers are lost, and with a hand across it the whole face is apt to be called body skin. Cut square round the
   * hand, the same model tells finger from cheek. It needs to see what the hand is in front of, though: a fist that
   * fills the close-up is called a face. So the square takes in the face the hand is at, and never less than three
   * times the hand's reach. Hands at the same head share one close-up.
   * Sets hand.seg = { classes, w, h, x, y, wide, high }: the labels, and the part of the picture they are of.
   */
  _closeUp(image, hands) {
    const groups = new Map();
    for (const hand of hands) {
      let at = null, best = Infinity;
      for (const t of this.tracks) {
        const d = Math.hypot(t.cx - hand.cx, t.cy - hand.cy);
        if (d < 1.1 * t.sizePx + hand.reach && d < best) { at = t; best = d; }
      }
      const key = at ?? hand;
      if (!groups.has(key)) groups.set(key, { head: at, hands: [] });
      groups.get(key).hands.push(hand);
    }
    const c = this.closeCanvas, ctx = this.closeCtx;
    for (const { head, hands: list } of groups.values()) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, reach = 0;
      for (const hand of list) {
        const m = 0.45 * hand.reach;
        for (let k = 0; k < 21; k++) {
          x0 = Math.min(x0, hand.px[k * 2] - m); x1 = Math.max(x1, hand.px[k * 2] + m);
          y0 = Math.min(y0, hand.px[k * 2 + 1] - m); y1 = Math.max(y1, hand.px[k * 2 + 1] + m);
        }
        // and the start of the forearm: from the wrist, away from the knuckles
        let dx = 0, dy = 0;
        for (const k of [5, 9, 13, 17]) { dx += hand.px[0] - hand.px[k * 2]; dy += hand.px[1] - hand.px[k * 2 + 1]; }
        const far = (FOREARM_SEEN * hand.pxPerCm) / (Math.hypot(dx, dy) || 1);
        const ax = hand.px[0] + dx * far, ay = hand.px[1] + dy * far;
        x0 = Math.min(x0, ax - m); x1 = Math.max(x1, ax + m);
        y0 = Math.min(y0, ay - m); y1 = Math.max(y1, ay + m);
        reach = Math.max(reach, hand.reach);
      }
      if (head) {
        // the face itself, not the whole head: enough for the model to know it for a face
        x0 = Math.min(x0, head.cx - 0.55 * head.sizePx); x1 = Math.max(x1, head.cx + 0.55 * head.sizePx);
        y0 = Math.min(y0, head.cy - 0.7 * head.sizePx); y1 = Math.max(y1, head.cy + 0.7 * head.sizePx);
      }
      const side = Math.max(x1 - x0, y1 - y0, 3 * reach);
      const x = (x0 + x1) / 2 - side / 2, y = (y0 + y1) / 2 - side / 2;
      // (what lies beyond the picture's edge is left black)
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(image, x, y, side, side, 0, 0, c.width, c.height);
      const r = this.hander.close.segment(c);
      const mask = r.categoryMask;
      const seg = mask ? { classes: mask.getAsUint8Array().slice(), w: mask.width, h: mask.height, x, y, wide: side, high: side } : null;
      r.close?.();
      for (const hand of list) hand.seg = seg;
    }
  }

  /**
   * @param {TexImageSource} image the frame, upright and unmirrored
   * @param {number} w  its width in pixels
   * @param {number} h  its height in pixels
   * @param {number} tMs the frame's time in ms on any clock that runs forward
   * @returns {Track[]} every head that should be masked in this frame
   */
  /**
   * @param {{ live?: boolean }} [o] live: a frame of a picture that is playing, shown and gone: the labels of a
   *   moment ago will do for it where `looseSegments` says so. Without it (a frame stepped to, an export) every
   *   answer is of this very frame
   */
  update(image, w, h, tMs, { live = false } = {}) {
    const { dt, f } = this._begin(h, tMs, live);
    const dets = this._faces(image, w, h);
    const bodyOf = this._match(image, w, h, tMs, dt, f, dets);
    return this._settle(image, w, h, f, dt, tMs, bodyOf);
  }

  /** The clocks of a new frame, and the lens (px). */
  _begin(h, tMs, live) {
    this._live = live;
    let dt = this._lastT == null ? 1 / 30 : (tMs - this._lastT) / 1000;
    if (!(dt > 0) || dt > 0.5) {
      dt = 1 / 30;
      for (const t of this.tracks) t.snap = true;
    }
    dt = Math.max(dt, 1 / 240);
    this._lastT = tMs;
    this._ts += Math.max(1, Math.round(dt * 1000));
    this._frame++;
    return { dt, f: h / 2 / Math.tan(THREE.MathUtils.degToRad(FOV_DEG) / 2) };
  }

  /** The faces MediaPipe finds in the whole picture. */
  _faces(image, w, h) {
    const t0 = performance.now();
    const fr = this.face.detectForVideo(image, this._ts);
    this.stats.faceMs = performance.now() - t0;
    const dets = [];
    for (let i = 0; i < fr.faceLandmarks.length; i++) {
      const lm = fr.faceLandmarks[i];
      const mat = fr.facialTransformationMatrixes?.[i];
      if (!mat || !lm || lm.length < 468) continue;
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      _m.fromArray(mat.data).decompose(pos, quat, _s);
      if (!Number.isFinite(pos.x + pos.y + pos.z + quat.w) || pos.z > -1) continue;
      const a = lm[234], b = lm[454], c = lm[10], d = lm[152];
      dets.push({
        lm, pos, quat,
        scale: (_s.x + _s.y + _s.z) / 3,
        cx: ((a.x + b.x + c.x + d.x) / 4) * w,
        cy: ((a.y + b.y + c.y + d.y) / 4) * h,
        size: Math.max(Math.hypot((a.x - b.x) * w, (a.y - b.y) * h), 0.85 * Math.hypot((c.x - d.x) * w, (c.y - d.y) * h)),
        blend: fr.faceBlendshapes?.[i]?.categories ?? null,
        used: false,
      });
    }

    // the same face twice (it happens with more than one face allowed): keep the larger
    dedupe(dets, (d) => d.size, 0.5);
    return dets;
  }

  /**
   * Whose face is whose, who is followed from the body, and who is new.
   * @param {object[]} dets the faces found in this frame
   * @param {Map<Track, object>} [faceOf] heads whose face is already known (closeTracker.js)
   * @returns {Map<Track, object>} which body belongs to which head
   */
  _match(image, w, h, tMs, dt, f, dets, faceOf = new Map()) {
    let t0;
    const known = faceOf.size;
    // ---- match faces to the heads already followed
    const pairs = [];
    for (const t of this.tracks) {
      if (faceOf.has(t)) continue;
      for (const d of dets) {
        if (d.used) continue;
        const cost = Math.hypot(t.cx - d.cx, t.cy - d.cy) / Math.max(t.sizePx, d.size, 1);
        pairs.push({ t, d, cost });
      }
    }
    pairs.sort((p, q) => p.cost - q.cost);
    for (const { t, d, cost } of pairs) {
      if (cost > 1 || d.used || faceOf.has(t)) continue;
      d.used = true;
      faceOf.set(t, d);
    }
    // A face nobody claimed and a head with no face: the same person, further away than expected.
    for (const { t, d } of pairs) {
      if (d.used || faceOf.has(t)) continue;
      d.used = true;
      t.snap = true;
      faceOf.set(t, d);
    }
    for (const d of dets) {
      if (d.used || this.tracks.length >= this.maxPeople * 2) continue;
      if (this.tracks.some((t) => near(t, d, 1))) continue; // somebody already followed, not a new person
      const t = new Track(this._nextId++, tMs);
      this.tracks.push(t);
      d.used = true;
      faceOf.set(t, d);
    }

    // ---- bodies, when some head has no face this frame (or always, on request)
    const faceless = this.tracks.filter((t) => !faceOf.has(t));
    let persons = null;
    // With nobody locked the body tracker runs on every frame: it is what catches a head that comes in turned away.
    const wantPose = this.poseMode === 'always' || this.wantBody
      || (this.poseMode === 'auto' && (faceless.length > 0 || (dets.length === 0 && !known) || this._askBody));
    const bodyOf = new Map(); // which body in this frame belongs to which head
    this.stats.ranPose = wantPose;
    if (wantPose) {
      t0 = performance.now();
      const pr = this.pose.detectForVideo(image, this._ts);
      this.stats.poseMs = performance.now() - t0;
      persons = [];
      for (let i = 0; i < pr.landmarks.length; i++) {
        const p = headFromPose(pr.landmarks[i], pr.worldLandmarks[i], w, h);
        if (p) { p.lm = pr.landmarks[i]; p.world = pr.worldLandmarks[i]; persons.push(p); }
      }
      // the body tracker can report one person twice, a little apart: keep the one it is surest of
      dedupe(persons, (p) => p.vis, 0.7);
      // a body whose head already has a face lock has nothing more to say about the head. Its nose is the surest
      // way to tell: close to the camera the two trackers can put the middle of the head some way apart
      for (const p of persons) {
        let best = null, bestDist = Infinity;
        for (const [t, d] of faceOf) {
          const nx = p.lm[0].x * w, ny = p.lm[0].y * h;
          const dist = Math.hypot(p.cx - d.cx, p.cy - d.cy);
          const noseIn = Math.hypot(nx - d.cx, ny - d.cy) < 0.75 * d.size;
          if ((noseIn || dist < 1.3 * Math.max(p.size, d.size)) && dist < bestDist) { best = t; bestDist = dist; }
        }
        if (best) {
          p.used = true;
          if (!bodyOf.has(best)) bodyOf.set(best, p);
        }
      }
    }

    // ---- update every head
    this.stats.zooms = 0;
    const claimed = [...faceOf.values()];
    for (const t of this.tracks) {
      let d = faceOf.get(t);
      let body = null;
      if (!d) {
        if (persons) {
          let cost0 = 1.5;
          for (const p of persons) {
            if (p.used) continue;
            const cost = Math.hypot(t.cx - p.cx, t.cy - p.cy) / Math.max(t.sizePx, p.size, 1);
            if (cost < cost0) { cost0 = cost; body = p; }
          }
          if (body) { body.used = true; bodyOf.set(t, body); }
        }
        // look closer, where the body says the head is or where the head was last
        const lostFor = body ? 0 : (tMs - t.lastSeen) / 1000;
        d = this._zoomIn(image, body ?? { cx: t.cx, cy: t.cy, size: t.sizePx }, lostFor, w, h, f, claimed);
        if (d) claimed.push(d);
      }
      if (d) {
        this._lock(t, d, tMs, dt);
        continue;
      }
      t.landmarks = null;
      relax(t.blend, dt);
      if (body) {
        this._measure(t, this._bodyPose(t, body, w, h, f), BODY, dt);
        t.cx = body.cx; t.cy = body.cy; t.sizePx = body.size;
        t.lastSeen = tMs; t.heldMs = 0;
        continue;
      }
      // nothing seen: coast briefly, then stay
      t.state = HOLD;
      t.heldMs = tMs - t.lastSeen;
      if (t.heldMs < 250) t.pos.addScaledVector(t.vel, dt);
      t.vel.multiplyScalar(Math.exp(-dt / 0.1));
      t.snap = true;
      _v.copy(EAR_MID).multiplyScalar(t.scale).applyQuaternion(t.quat).add(t.pos);
      if (_v.z < -1) {
        t.cx = w / 2 + (f * _v.x) / -_v.z;
        t.cy = h / 2 - (f * _v.y) / -_v.z;
      }
      t.nobodyThere = persons != null && persons.length === 0;
    }

    // ---- a body nobody claimed and a head that is lost: the same person, further away than expected
    if (persons) {
      for (const p of persons) {
        if (p.used) continue;
        let lost = null, near = Infinity;
        for (const t of this.tracks) {
          if (t.state !== HOLD || t.reclaimed) continue;
          // how far a head can have gone since it was lost: a head just lost is still where it was,
          // and a body some way off is somebody else
          const reach = Math.max(t.sizePx, p.size) * (1.5 + 4 * (t.heldMs / 1000));
          const dist = Math.hypot(t.cx - p.cx, t.cy - p.cy);
          if (dist < reach && dist < near) { near = dist; lost = t; }
        }
        if (!lost) continue;
        p.used = true;
        bodyOf.set(lost, p);
        lost.reclaimed = true;
        lost.snap = true;
        this._measure(lost, this._bodyPose(lost, p, w, h, f), BODY, dt);
        lost.cx = p.cx; lost.cy = p.cy; lost.sizePx = p.size;
        lost.lastSeen = tMs; lost.heldMs = 0;
      }
      for (const t of this.tracks) t.reclaimed = false;
    }

    // ---- a body with no head followed yet: somebody who came in turned away, or whose face never resolved
    if (persons) {
      for (const p of persons) {
        if (p.used || p.vis < 0.4 || this.tracks.length >= this.maxPeople * 2) continue;
        if (this.tracks.some((t) => near(t, p, 1.6))) continue; // somebody already followed, not a new person
        const t = new Track(this._nextId++, tMs);
        this.tracks.push(t);
        bodyOf.set(t, p);
        this._measure(t, this._bodyPose(t, p, w, h, f), BODY, dt);
        t.cx = p.cx; t.cy = p.cy; t.sizePx = p.size;
        const d = this._zoomIn(image, p, 0, w, h, f, claimed);
        if (d) {
          claimed.push(d);
          t.snap = true;
          this._measure(t, d, FACE, dt);
          t.landmarks = d.lm;
          t.cx = d.cx; t.cy = d.cy; t.sizePx = d.size;
          blendToward(t.blend, d.blend, dt);
        }
      }
    }

    this.persons = persons;
    return bodyOf;
  }

  /** A head whose face was read in this frame: d is the face. */
  _lock(t, d, tMs, dt) {
    this._measure(t, d, FACE, dt);
    t.landmarks = d.lm;
    t.cx = d.cx; t.cy = d.cy; t.sizePx = d.size;
    t.lastSeen = tMs; t.heldMs = 0;
    _v.copy(EAR_MID).multiplyScalar(t.scale).applyQuaternion(t.quat).add(t.pos);
    t.faceDepth = -_v.z; t.faceSeen = tMs;
    blendToward(t.blend, d.blend, dt);
  }

  /** The end of every frame, whichever engine saw it: merge, bodies, labels, and letting go. */
  _settle(image, w, h, f, dt, tMs, bodyOf) {
    // ---- two heads followed in one place are one person: keep the one that sees most (face, then body, then
    // nothing), else the older. A ghost left holding would otherwise keep the whole picture hidden.
    const rank = (t) => (t.state === FACE ? 2 : t.state === BODY ? 1 : 0);
    this.tracks.sort((a, b) => rank(b) - rank(a) || a.id - b.id);
    const kept = [];
    for (const t of this.tracks) {
      if (!kept.some((k) => near(k, t, 0.8))) kept.push(t);
    }
    this.tracks = kept.sort((a, b) => a.id - b.id);

    // ---- the whole body under each head, when asked for
    for (const t of this.tracks) this._followBody(t, bodyOf.get(t), w, h, f, dt, tMs);
    for (const t of this.tracks) t.established = t.seenFrames >= 10;

    // ---- every pixel labelled, for the cover; and the hands, to be shown in front of a mask
    this._segment(image, w, h, tMs);
    this._hands(image, w, h, f);

    // ---- let go only on evidence, or after the full hold
    this.tracks = this.tracks.filter((t) => {
      if (t.state !== HOLD) return true;
      const m = 0.25 * t.sizePx;
      const left = t.cx < -m || t.cx > w + m || t.cy < -m || t.cy > h + m;
      const limit = left ? 200
        : !t.established ? 300
          : t.nobodyThere ? (this.failClosed ? this.closedEmptyHoldMs : this.emptyHoldMs)
            : (this.failClosed ? this.closedHoldMs : this.holdMs);
      return t.heldMs <= limit;
    });
    this.tracks.segments = this.segments;
    this.tracks.hands = this.hands;
    return this.tracks;
  }

  /**
   * Keep the body under a head as 33 joints in the camera's own space (cm), for a character to be hung on.
   * Each joint is put on the line of sight through its place in the picture, so drawn with the same camera it
   * falls exactly on the person; how far along that line comes from the pose model's own 3D figure. A frame with
   * no body leaves the last one as it was: like a head, a body is not dropped for want of one frame.
   */
  _followBody(t, p, w, h, f, dt, tMs) {
    if (!this.wantBody) { t.body = null; return; }
    if (!p) { if (t.body) t.body.age = tMs - t.body.seen; return; }
    const b = (t.body ??= newBody());
    const fresh = b.seen === 0 || tMs - b.seen > 500;
    for (let i = 0; i < 33; i++) {
      const l = p.lm[i], g = p.world[i];
      const px = [l.x * w, l.y * h];
      const wd = [g.x, -g.y, -g.z]; // pose world space is x right, y down, z away: turn it to the camera's
      if (fresh) { b.fPx[i].reset(px); b.fW[i].reset(wd); }
      const a = b.fPx[i].filter(px, dt);
      b.px[i * 2] = a[0]; b.px[i * 2 + 1] = a[1];
      const c = b.fW[i].filter(wd, dt);
      b.world[i * 3] = c[0]; b.world[i * 3 + 1] = c[1]; b.world[i * 3 + 2] = c[2];
      b.vis[i] = l.visibility ?? 1;
    }
    // how far away: picture pixels per metre of the model's own figure, over the pairs it is surest of
    let num = 0, den = 0;
    for (const [i, j] of BODY_PAIRS) {
      const wgt = Math.min(b.vis[i], b.vis[j]) ** 2 + 0.01;
      num += wgt * Math.hypot(b.px[i * 2] - b.px[j * 2], b.px[i * 2 + 1] - b.px[j * 2 + 1]);
      den += wgt * Math.hypot(b.world[i * 3] - b.world[j * 3], b.world[i * 3 + 1] - b.world[j * 3 + 1]);
    }
    if (!(den > 1e-4) || !(num > 1)) return;
    let depth = (100 * f * den) / num;
    if (fresh) b.fD.reset([depth]); else depth = b.fD.filter([depth], dt)[0];
    b.hipsSeen = Math.min(b.vis[23], b.vis[24]) > (b.hipsSeen ? 0.35 : 0.6);
    const [i0, i1] = b.hipsSeen ? [23, 24] : [11, 12];
    const z0 = (b.world[i0 * 3 + 2] + b.world[i1 * 3 + 2]) / 2;
    // the head and the body are measured separately; bring the body to the head's distance so they join.
    // Scaling about the camera moves nothing in the picture.
    const earDepth = depth - ((b.world[7 * 3 + 2] + b.world[8 * 3 + 2]) / 2 - z0) * 100;
    _v.copy(EAR_MID).multiplyScalar(t.scale).applyQuaternion(t.quat).add(t.pos);
    const k = THREE.MathUtils.clamp(-_v.z / Math.max(earDepth, 1), 0.6, 1.7);
    b.k = fresh ? k : b.k + (k - b.k) * (1 - Math.exp(-dt / 0.4));
    for (let i = 0; i < 33; i++) {
      // a joint's depth from the model's own 3D figure, held within reach of the body: for joints it cannot see
      // (below a desk, out of frame) the figure is a guess, and an unchecked guess can put a knee at the lens
      const off = THREE.MathUtils.clamp((b.world[i * 3 + 2] - z0) * 100, -70, 70);
      const d = Math.max(depth - off, depth * 0.6) * b.k;
      b.joints[i].set(((b.px[i * 2] - w / 2) * d) / f, (-(b.px[i * 2 + 1] - h / 2) * d) / f, -d);
    }
    b.seen = tMs;
    b.age = 0;
  }

  /**
   * Look for a face in an enlarged crop of the picture round one head. The whole-picture face tracker cannot see a
   * face much smaller than a fifth of the frame; enlarged, the same face is found, with full pose and expression.
   * @param {{ cx: number, cy: number, size: number }} at where the head is thought to be, in picture pixels
   * @param {number} lostFor seconds since this head was last seen (the crop widens with it)
   * @param {object[]} claimed faces already given to other heads this frame
   */
  _zoomIn(image, at, lostFor, w, h, f, claimed) {
    if (!this.zoom || !(at.size > 4)) return null;
    const side = Math.min(Math.max(at.size * (3.2 + 3 * Math.min(lostFor, 1.5)), 64), Math.min(w, h));
    // a face that already fills a good part of the picture is the whole-picture tracker's to find
    if (lostFor === 0 && at.size > 0.22 * Math.min(w, h)) return null;
    const x0 = THREE.MathUtils.clamp(at.cx - side / 2, 0, w - side);
    const y0 = THREE.MathUtils.clamp(at.cy - 0.05 * at.size - side / 2, 0, h - side);
    const c = this.zoomCanvas;
    this.zoomCtx.drawImage(image, x0, y0, side, side, 0, 0, c.width, c.height);
    this.stats.zooms++;
    const r = this.zoom.detect(c);
    const lmc = r.faceLandmarks?.[0];
    const mat = r.facialTransformationMatrixes?.[0];
    if (!lmc || !mat || lmc.length < 468) return null;

    // landmarks back into whole-picture coordinates
    const lm = lmc.map((p) => ({ x: (x0 + p.x * side) / w, y: (y0 + p.y * side) / h, z: (p.z * side) / w }));
    const a = lm[234], b = lm[454], t = lm[10], d = lm[152];
    const cx = ((a.x + b.x + t.x + d.x) / 4) * w;
    const cy = ((a.y + b.y + t.y + d.y) / 4) * h;
    const size = Math.max(Math.hypot((a.x - b.x) * w, (a.y - b.y) * h), 0.85 * Math.hypot((t.x - d.x) * w, (t.y - d.y) * h));
    // it must be this head, and not a neighbour's face that another head already has
    const reach = Math.max(at.size, size) * (1.3 + 3 * Math.min(lostFor, 1.5));
    if (Math.hypot(cx - at.cx, cy - at.cy) > reach) return null;
    if (size < 0.35 * at.size || size > 3 * at.size) return null;
    for (const o of claimed) {
      if (Math.hypot(cx - o.cx, cy - o.cy) < 0.6 * Math.max(size, o.size)) return null;
    }

    // The pose was solved for a camera that sees only the crop. The same head in the whole picture's camera is
    // further away by the ratio of the two picture heights, shifted to where the crop sits, and turned by the
    // angle between the two lines of sight.
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    _m.fromArray(mat.data).decompose(pos, quat, _s);
    if (!Number.isFinite(pos.x + pos.y + pos.z + quat.w) || pos.z > -1) return null;
    const depth = -pos.z * (h / side);
    pos.set(pos.x + ((x0 + side / 2 - w / 2) * depth) / f, pos.y - ((y0 + side / 2 - h / 2) * depth) / f, -depth);
    _ray.setFromUnitVectors(_fwd, _v.copy(pos).normalize());
    quat.premultiply(_ray);
    return { lm, pos, quat, scale: (_s.x + _s.y + _s.z) / 3, cx, cy, size, blend: r.faceBlendshapes?.[0]?.categories ?? null, used: true, zoomed: true };
  }

  /** Head pose from body keypoints, at the depth this head was last known to be. */
  _bodyPose(t, p, w, h, f) {
    let depth = (f * CANON.earWidth) / p.size;
    if (t.state === FACE) {
      // first frame without the face: carry the face's depth over, so the mask does not change size
      _v.copy(EAR_MID).multiplyScalar(t.scale).applyQuaternion(t.quat).add(t.pos);
      t.depthK = THREE.MathUtils.clamp(-_v.z / depth, 0.5, 2);
    }
    depth *= t.depthK;
    // The face's own measure of distance is the better one. For a while after it is lost the head is held near
    // that distance: a body's measure jumps when its shoulders leave the frame, and with it the size of the mask.
    if (t.faceDepth) {
      const since = (t.lastSeen - t.faceSeen) / 1000;
      const slack = 0.12 + 0.1 * Math.max(0, since);
      depth = THREE.MathUtils.clamp(depth, t.faceDepth * (1 - slack), t.faceDepth * (1 + slack));
    }
    const pos = new THREE.Vector3((p.cx - w / 2) * depth / f, -(p.cy - h / 2) * depth / f, -depth);
    pos.sub(_v.copy(EAR_MID).applyQuaternion(p.quat));
    return { pos, quat: p.quat, scale: 1 };
  }

  _measure(t, m, state, dt) {
    t.seenFrames++;
    const snap = t.snap;
    t.snap = false;
    t.state = state;
    if (snap) {
      t.fXY.reset([m.pos.x, m.pos.y]);
      t.fZ.reset([m.pos.z]);
      t.fQ.reset([m.quat.x, m.quat.y, m.quat.z, m.quat.w]);
      t.fS.reset([m.scale]);
      t.pos.copy(m.pos);
      t.quat.copy(m.quat);
      t.scale = m.scale;
      t.vel.set(0, 0, 0);
      return;
    }
    const tune = TUNE[m.close ? 'close' : state];
    [t.fXY.minCutoff, t.fXY.beta] = tune.xy;
    [t.fZ.minCutoff, t.fZ.beta] = tune.z;
    [t.fQ.minCutoff, t.fQ.beta] = tune.rot;
    _prev.copy(t.pos);
    const xy = t.fXY.filter([m.pos.x, m.pos.y], dt);
    const z = t.fZ.filter([m.pos.z], dt);
    t.pos.set(xy[0], xy[1], z[0]);
    // q and -q are the same rotation: stay on the side the filter is on
    const q = m.quat;
    const fq = t.fQ.x;
    const sign = fq[0] * q.x + fq[1] * q.y + fq[2] * q.z + fq[3] * q.w < 0 ? -1 : 1;
    const o = t.fQ.filter([q.x * sign, q.y * sign, q.z * sign, q.w * sign], dt);
    t.quat.set(o[0], o[1], o[2], o[3]).normalize();
    t.scale = t.fS.filter([m.scale], dt)[0];
    t.vel.lerp(_v.subVectors(t.pos, _prev).divideScalar(dt), 0.5);
  }
}

/**
 * Where the head is and which way it faces, from the body pose alone.
 * Works in profile and from behind, where there is no face to track.
 */
function headFromPose(lm, wl, w, h) {
  if (!lm || !wl) return null;
  const px = (i) => ({ x: lm[i].x * w, y: lm[i].y * h, v: lm[i].visibility ?? 1 });
  const nose = px(POSE.nose), le = px(POSE.leftEar), re = px(POSE.rightEar);
  const cx = (le.x + re.x) / 2, cy = (le.y + re.y) / 2;

  // pixels per metre, from every pair of upper-body points the model is sure of
  const PAIRS = [[7, 8], [0, 7], [0, 8], [2, 5], [9, 10], [11, 12], [7, 11], [8, 12], [0, 11], [0, 12]];
  let num = 0, den = 0;
  for (const [a, b] of PAIRS) {
    const wgt = Math.min(lm[a].visibility ?? 1, lm[b].visibility ?? 1);
    num += wgt * Math.hypot((lm[a].x - lm[b].x) * w, (lm[a].y - lm[b].y) * h);
    den += wgt * Math.hypot(wl[a].x - wl[b].x, wl[a].y - wl[b].y);
  }
  if (!(den > 1e-4) || !(num > 1)) return null;
  const size = (num / den) * (CANON.earWidth / 100);
  if (cx < -size || cx > w + size || cy < -size || cy > h + size) return null;

  // the head's axes from the 3D keypoints (pose world space: x right, y down, z away from the camera)
  const W = (i, out) => out.set(wl[i].x, -wl[i].y, -wl[i].z);
  const L = W(POSE.leftEar, new THREE.Vector3());
  const R = W(POSE.rightEar, new THREE.Vector3());
  const N = W(POSE.nose, new THREE.Vector3());
  _x.subVectors(L, R);
  const quat = new THREE.Quaternion();
  if (_x.lengthSq() > 1e-8) {
    _x.normalize();
    _z.copy(N).sub(L.add(R).multiplyScalar(0.5));
    _z.addScaledVector(_x, -_z.dot(_x));
    if (_z.lengthSq() > 1e-8) {
      _z.normalize();
      _y.crossVectors(_z, _x);
      quat.setFromRotationMatrix(_m.makeBasis(_x, _y, _z)).multiply(Q_NOSE_DIP);
    }
  }
  return { cx, cy, size, quat, vis: (nose.v + le.v + re.v) / 3, used: false };
}

/** Are two heads (anything with cx, cy and a size) in the same place: closer than `k` head widths? */
export function near(a, b, k) {
  const sa = a.sizePx ?? a.size, sb = b.sizePx ?? b.size;
  return Math.hypot(a.cx - b.cx, a.cy - b.cy) < k * Math.max(sa, sb, 1);
}

/** Drop, in place, any item closer than `k` head widths to one ranked higher by `score`. */
export function dedupe(items, score, k) {
  items.sort((a, b) => score(b) - score(a));
  const kept = [];
  for (const it of items) if (!kept.some((o) => near(o, it, k))) kept.push(it);
  items.length = 0;
  items.push(...kept);
}

// pairs of pose points used to judge how big a body is in the picture: trunk, shoulders to head, upper limbs
const BODY_PAIRS = [[11, 12], [23, 24], [11, 23], [12, 24], [11, 24], [12, 23], [0, 11], [0, 12], [7, 8], [11, 13], [12, 14], [23, 25], [24, 26]];

function newBody() {
  return {
    /** 33 joints in the camera's space, cm. Indices are MediaPipe's pose landmarks (11/12 shoulders, 23/24 hips ...). */
    joints: Array.from({ length: 33 }, () => new THREE.Vector3()),
    /** The same joints in the picture, pixels (x0, y0, x1, y1 ...), and how sure the model is of each. */
    px: new Float32Array(66),
    vis: new Float32Array(33),
    world: new Float32Array(99),
    hipsSeen: false,
    k: 1,
    seen: 0,
    age: 0,
    fPx: Array.from({ length: 33 }, () => new OneEuro(2, { minCutoff: 2.2, beta: 0.015 })),
    fW: Array.from({ length: 33 }, () => new OneEuro(3, { minCutoff: 1.6, beta: 3 })),
    fD: new OneEuro(1, { minCutoff: 0.6 }),
  };
}

export function blendToward(blend, cats, dt) {
  if (!cats) return;
  for (const c of cats) {
    const name = c.categoryName;
    const prev = blend[name];
    if (prev === undefined) { blend[name] = c.score; continue; }
    const tau = name.startsWith('eyeBlink') ? 0.02 : 0.045;
    blend[name] = prev + (c.score - prev) * (1 - Math.exp(-dt / tau));
  }
}

export function relax(blend, dt) {
  const k = Math.exp(-dt / 0.25);
  for (const name in blend) blend[name] *= k;
}
