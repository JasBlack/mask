// "Scribble": the face scribbled out with a fat marker, in a colour of the wearer's choosing. Not a 3D mask: it is
// drawn flat over the picture, like ink on the video, over the outline of the face as the head is turned.
//
// What makes it read as a scribble and not as a blob:
//   - the ground is dark ink (the one solid shape: it is what guarantees nothing of the face shows), and everything
//     seen on top of it is strokes, in the colour, with dark slivers left between them;
//   - the strokes are a hand's zigzag: side to side with sharp turns, each turn poking out past the edge by a
//     different amount, so the outline is ragged and drawn, never cut;
//   - it is one drawing. The same strokes every frame, each nudged a little a few times a second (the "boil" of
//     hand-drawn animation), not a new scribble every time.
//
// The eyes and the mouth, three ways (`face`): cut out, so the wearer's own show through holes with a drawn rim;
// drawn on, cartoon eyes that blink and look about and a mouth that opens with the words; or none.
import * as THREE from 'three';
import { rng } from './geom.js';
import { CANON } from '../tracking/canonical.js';

const TAU = Math.PI * 2;
const BOIL = 8; // nudges per second

/** The face, forehead to chin and a little past each ear, as an ellipsoid in head space (cm): the outline is its
 *  silhouette, so it narrows as the head turns and still covers the face in profile. It reaches back to the ears
 *  (z from -10.5) and under the chin: 3 cm less at the back left the cheek in front of the ear bare in profile, and
 *  the tip of the chin showed with the head tipped back (leak test, turning clips). */
export const FACE_SHAPE = { c: [0, -0.1, -1.0], r: [8.3, 11.6, 9.5] };

// ---- colour
function rgbOf(hex) {
  // (not THREE.Color: it would hand back linear light, and these are mixed and written as they are seen)
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = h.replace(/./g, '$&$&');
  const n = parseInt(h, 16);
  return Number.isFinite(n) && h.length === 6 ? [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] : [1, 0.3, 0.43];
}
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** The colour a shade lighter (+) or darker (-): mixed toward white or black. */
function tone(rgb, k) {
  const t = k > 0 ? 1 : 0, a = Math.min(1, Math.abs(k));
  const ch = (v) => Math.round(255 * (v + (t - v) * a));
  return `rgb(${ch(rgb[0])},${ch(rgb[1])},${ch(rgb[2])})`;
}
const PAPER = '#fbf9f2', INK = '#141214';

// ---- the drawing, in the space of a unit disc (x to the wearer's left in the picture, y down). Made once per head.
/** A hand going side to side across the disc at `angle`, moving on by `step` at each turn. The angle drifts by `fan`
 *  from one end of the pass to the other (a wrist turns as it goes), and every stroke is a shallow arc. */
function zigzag(rand, { angle, step, width, over, lift = 0.14, fan = 0, bow = [0.04, 0.1] }) {
  const runs = [];
  let side = rand() < 0.5 ? -1 : 1, v = -1.03 + rand() * step * 0.6;
  const fresh = () => ({ pts: [], w: width * (0.86 + 0.28 * rand()), k: (rand() - 0.5) * 0.12, bow: (bow[0] + (bow[1] - bow[0]) * rand()) * (rand() < 0.5 ? -1 : 1) });
  let run = fresh();
  while (v < 1.03) {
    const half = Math.sqrt(Math.max(0, 1 - Math.min(1, v * v)));
    // mostly a little past the edge, now and then a long way
    const u = side * (half + over[0] + (over[1] - over[0]) * rand() ** 2.4);
    const a = angle + fan * v + (rand() - 0.5) * 0.08, ca = Math.cos(a), sa = Math.sin(a);
    run.pts.push([u * ca - v * sa, u * sa + v * ca]);
    side = -side;
    v += step * (0.62 + 0.76 * rand());
    if (run.pts.length >= 5 && rand() < lift) { // the pen lifts, and comes down again close by
      runs.push(run);
      const last = run.pts.at(-1);
      run = fresh();
      run.pts.push([last[0] + (rand() - 0.5) * 0.1, last[1] + (rand() - 0.5) * 0.1]);
    }
  }
  if (run.pts.length > 1) runs.push(run);
  return runs;
}
/** A hand going round and round: a loop that drifts about the face as it turns, like a ball of yarn. */
function loop(rand, { r0, r1, turns, width, drift = 0.12 }) {
  const pts = [], n = Math.round(turns * 22);
  const a0 = rand() * TAU, dir = rand() < 0.5 ? -1 : 1;
  const p1 = rand() * TAU, p2 = rand() * TAU, p3 = rand() * TAU, squash = 0.75 + 0.25 * rand(), tilt = rand() * Math.PI;
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = a0 + dir * t * turns * TAU;
    const r = r0 + (r1 - r0) * (0.5 + 0.5 * Math.sin(t * turns * 2.3 + p1)) + 0.06 * Math.sin(a * 3 + p2);
    // the middle of the loop wanders
    const ox = drift * Math.sin(t * turns * 1.7 + p2) + drift * 0.6 * Math.sin(t * turns * 4.1 + p3), oy = drift * Math.cos(t * turns * 1.3 + p3);
    const x = Math.cos(a) * r, y = Math.sin(a) * r * squash;
    pts.push([ox + x * ct - y * st, oy + x * st + y * ct]);
  }
  return { pts, w: width * (0.9 + 0.2 * rand()), k: (rand() - 0.5) * 0.1, smooth: true };
}

/** The passes of the pen, bottom to top. `tone`: a shade of the colour (0), lighter (+) or darker (-); 'ground': the
 *  dark ink under everything. Angles are from the slant of the hand, which each head has its own. */
export const STYLE = {
  ground: -0.38,
  passes: [
    // the ground's own strokes: they carry the dark ink out past the solid shape, so its edge is drawn too
    { kind: 'zig', tone: 'ground', angle: 1.45, step: 0.2, width: 0.13, over: [0.02, 0.2] },
    // the colour: a close pass side to side, the hand going round and round over it, a looser pass across both
    { kind: 'zig', tone: 0, angle: 0, fan: 0.4, step: 0.095, width: 0.1, over: [0.03, 0.34], bow: [0.08, 0.2] },
    { kind: 'loop', tone: 0.1, r0: 0.35, r1: 0.85, turns: 4.5, width: 0.085, drift: 0.2 },
    { kind: 'zig', tone: 0.14, angle: 0.5, fan: -0.35, step: 0.14, width: 0.085, over: [0.03, 0.34], bow: [0.08, 0.2], lift: 0.2 },
    // finer lines on top, darker and lighter
    { kind: 'loop', tone: -0.16, r0: 0.5, r1: 1.0, turns: 3.5, width: 0.06, drift: 0.15 },
    { kind: 'loop', tone: 0.24, r0: 0.25, r1: 0.7, turns: 3, width: 0.045, drift: 0.25 },
  ],
};

const DRAWINGS = new Map();
export function forgetDrawings() { DRAWINGS.clear(); }
function drawingOf(seed) {
  let d = DRAWINGS.get(seed);
  if (d) return d;
  const rand = rng(seed * 104729 + 17);
  const slant = -0.62 + (rand() - 0.5) * 0.3;
  d = {
    passes: STYLE.passes.map((p) => ({
      tone: p.tone,
      runs: p.kind === 'loop' ? Array.from({ length: p.count ?? 1 }, () => loop(rand, p)) : zigzag(rand, { ...p, angle: slant + p.angle + (rand() - 0.5) * 0.3 }),
    })),
    // phases for the wobble of the ovals (holes, eyes, mouth)
    wob: Array.from({ length: 12 }, () => rand() * TAU),
  };
  if (DRAWINGS.size > 24) DRAWINGS.delete(DRAWINGS.keys().next().value);
  DRAWINGS.set(seed, d);
  return d;
}

// ---- the eyes and the mouth of the wearer, in the picture
// rings of the 478-point face mesh
const MESH = {
  eyes: [
    { outer: 33, inner: 133, ring: [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246] }, // the wearer's right
    { outer: 263, inner: 362, ring: [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466] },
  ],
  mouth: { a: 61, b: 291, top: 0, bottom: 17 },
  // the opening between the lips: from the wearer's right corner along the lower lip to the left corner (the first
  // `lower` points), and back along the upper lip
  lips: { ring: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191], lower: 11 },
};
// the same in the other engine's 133 points (its 68 face points start at 23)
const F68 = {
  eyes: [[36, 39, 36, 41], [45, 42, 42, 47]], mouth: { a: 48, b: 54, top: 51, bottom: 57 },
  lips: { ring: [60, 67, 66, 65, 64, 63, 62, 61], lower: 5 },
};
// which way each part faces, in head space: turned away from the camera it is not drawn
const NORMALS = { eyes: [[-0.34, 0, 0.94], [0.34, 0, 0.94]], mouth: [0, -0.12, 0.99] };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const sub = (p, q) => [p[0] - q[0], p[1] - q[1]];
const len = (v) => Math.hypot(v[0], v[1]);

/**
 * Where the eyes and the mouth are in the picture, as ovals (a centre and two half-axes), and what they are doing.
 * @param {object} track the tracked head (landmarks, blend, state)
 * @param {{ project: (x: number, y: number, z: number) => [number, number] | null, facing: (n: number[]) => number }} view
 *   head space (cm) into the picture, and how squarely a direction in head space faces the camera (1: straight at it)
 * @param {object} o
 * @param {boolean} o.exact from this frame's own face points, for holes that must sit on the real eyes; otherwise
 *   from the head's pose (steadier, and there when the face cannot be read)
 * @param {typeof view} [o.head] the head as tracked, where `view` is the mask as fitted: what the real lips are
 *   doing is read there and carried onto the mask
 * @param {object} [o.memory] kept for this head between frames (how far the mouth hole has been opened)
 * @param {number} [o.dt] seconds since the last frame
 */
export function faceFeatures(track, view, { w, h, exact, head = null, memory = null, dt = 0 }) {
  const o = view.project(0, 0, 4), px = view.project(3, 0, 4), py = view.project(0, 3, 4);
  if (!o || !px || !py) return null;
  let ex = sub(px, o), up = sub(py, o);
  const lx = len(ex), lu = len(up);
  if (!(lx > 1e-3) && !(lu > 1e-3)) return null;
  // side on, the across axis shrinks to nothing: take it square to up
  up = lu > 1e-3 ? [up[0] / lu, up[1] / lu] : [0, -1];
  ex = lx > lu * 0.2 ? [ex[0] / lx, ex[1] / lx] : [-up[1], up[0]];
  const blend = track?.blend ?? {};
  const g = (n) => blend[n] ?? 0;
  const out = { ex, up, eyes: [], mouth: null, exact: false };
  const vis = (n) => smooth(0.06, 0.3, view.facing(n));

  // this frame's own points, when the face is read
  let pt = null, sets = null;
  if (track?.landmarks) { pt = (i) => [track.landmarks[i].x * w, track.landmarks[i].y * h]; sets = MESH; }
  else if (track?.points && track.state === 'face') {
    const { kp, sc } = track.points;
    let ok = true;
    for (let i = 23 + 36; i < 23 + 68; i++) if (sc[i] < 0.3) { ok = false; break; }
    if (ok) {
      pt = (i) => [kp[(23 + i) * 3], kp[(23 + i) * 3 + 1]];
      const ring = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
      sets = { eyes: F68.eyes.map(([outer, inner, a, b]) => ({ outer, inner, ring: ring(a, b) })), mouth: F68.mouth, lips: F68.lips };
    }
  }
  if (exact && pt) {
    out.exact = true;
    sets.eyes.forEach((e, i) => {
      const v = vis(NORMALS.eyes[i]);
      if (!(v > 0)) return;
      let c = [0, 0];
      for (const k of e.ring) { const p = pt(k); c[0] += p[0] / e.ring.length; c[1] += p[1] / e.ring.length; }
      const half = len(sub(pt(e.outer), pt(e.inner))) / 2;
      out.eyes[i] = { c, a: [ex[0] * half, ex[1] * half], b: [-up[0] * half * 0.55, -up[1] * half * 0.55], vis: v };
    });
    const v = vis(NORMALS.mouth);
    if (v > 0) {
      const a = pt(sets.mouth.a), b = pt(sets.mouth.b), t = pt(sets.mouth.top), u = pt(sets.mouth.bottom);
      let half = len(sub(a, b)) / 2, tall = Math.max(len(sub(t, u)) / 2, half * 0.3);
      // the hole is a hole, not a second pair of lips: it opens at once as far as the mouth does and closes slowly,
      // so through a sentence it holds still and the mouth moves inside it
      const cm = lx / 3; // pixels to a centimetre at the face
      if (memory && cm > 1e-3) {
        const ease = (key, to) => {
          const was = memory[key] ?? to;
          return (memory[key] = was + (to - was) * (dt > 0 ? 1 - Math.exp(-dt / (to > was ? 0.04 : 0.9)) : 0));
        };
        half = ease('mouthHalf', half / cm) * cm;
        tall = ease('mouthTall', tall / cm) * cm;
      }
      out.mouth = { c: [(a[0] + b[0] + t[0] + u[0]) / 4, (a[1] + b[1] + t[1] + u[1]) / 4], a: [ex[0] * half, ex[1] * half], b: [-up[0] * tall, -up[1] * tall], vis: v };
    }
  } else if (!exact) {
    // from the pose: small ovals lying on the face, seen through the camera, so they turn and narrow with the head
    const oval = (c, rx, ry, n) => {
      const v = vis(n);
      const p = view.project(c[0], c[1], c[2]), pa = view.project(c[0] + rx, c[1], c[2]), pb = view.project(c[0], c[1] - ry, c[2]);
      return v > 0 && p && pa && pb ? { c: p, a: sub(pa, p), b: sub(pb, p), vis: v } : null;
    };
    out.eyes[0] = oval(CANON.rightEye, 1.55, 0.85, NORMALS.eyes[0]);
    out.eyes[1] = oval(CANON.leftEye, 1.55, 0.85, NORMALS.eyes[1]);
    out.mouth = oval(CANON.mouth, 3.3, 0.9, NORMALS.mouth);
    // the wearer's own lips, this frame's, carried onto the mask: the drawn mouth makes the shapes of the words
    if (pt && out.mouth && head) {
      const m = CANON.mouth, at = head.project(m[0], m[1], m[2]), across = head.project(m[0] + 3.3, m[1], m[2]);
      if (at && across) {
        const real = len(sub(across, at)), k = real > 1 ? len(out.mouth.a) / real : 1;
        out.mouth.lips = {
          ring: sets.lips.ring.map((i) => { const p = pt(i); return [out.mouth.c[0] + (p[0] - at[0]) * k, out.mouth.c[1] + (p[1] - at[1]) * k]; }),
          lower: sets.lips.lower,
        };
      }
    }
  }
  // what they are doing (the wearer's left is +x here: on the right of an unmirrored picture)
  const side = ['Right', 'Left'];
  out.eyes.forEach((e, i) => {
    if (!e) return;
    const s = side[i], outward = i === 0 ? -1 : 1;
    e.open = Math.max(0, 1 - 1.15 * g(`eyeBlink${s}`)) * (1 + 0.35 * g(`eyeWide${s}`));
    e.look = [outward * (g(`eyeLookOut${s}`) - g(`eyeLookIn${s}`)), g(`eyeLookDown${s}`) - g(`eyeLookUp${s}`)];
    e.brow = g(`browOuterUp${s}`) * 0.7 + g('browInnerUp') * 0.5 - g(`browDown${s}`);
  });
  if (out.mouth) {
    out.mouth.open = g('jawOpen');
    out.mouth.smile = (g('mouthSmileLeft') + g('mouthSmileRight')) / 2 - (g('mouthFrownLeft') + g('mouthFrownRight')) / 2;
    out.mouth.pucker = Math.max(g('mouthPucker'), g('mouthFunnel') * 0.7);
  }
  return out;
}

// ---- drawing
/** A wobbly closed curve round an oval: `grow` times its size, the wobble fixed by `ph`, nudged by `j`. */
function ovalPath(ctx, { c, a, b }, grow, ph, j, amp = 0.07) {
  const n = 22, pts = [];
  const o1 = j() * TAU;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * TAU;
    const r = grow * (1 + amp * Math.sin(t * 2 + ph) + amp * 0.6 * Math.sin(t * 3 + ph * 1.7) + 0.02 * Math.sin(t * 5 + o1));
    pts.push([c[0] + (a[0] * Math.cos(t) + b[0] * Math.sin(t)) * r, c[1] + (a[1] * Math.cos(t) + b[1] * Math.sin(t)) * r]);
  }
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const m0 = mid(pts[n - 1], pts[0]);
  ctx.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const m = mid(pts[i], pts[(i + 1) % n]);
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]);
  }
  ctx.closePath();
}
/** The pen going round an oval: an open loop a little more than once round, never quite the same way twice. */
function ringStroke(ctx, f, grow, ph, j, turns = 1.25) {
  const n = Math.round(26 * turns), a0 = ph + j() * 0.5;
  ctx.beginPath();
  let prev = null;
  for (let i = 0; i <= n; i++) {
    const t = a0 + (i / n) * turns * TAU;
    const r = grow * (1 + 0.07 * Math.sin(t * 2 + ph) + 0.05 * Math.sin(t * 3 + ph * 2.1) + (i / n) * 0.1 + (j() - 0.5) * 0.03);
    const p = [f.c[0] + (f.a[0] * Math.cos(t) + f.b[0] * Math.sin(t)) * r, f.c[1] + (f.a[1] * Math.cos(t) + f.b[1] * Math.sin(t)) * r];
    if (!prev) ctx.moveTo(p[0], p[1]);
    else ctx.quadraticCurveTo(prev[0], prev[1], (prev[0] + p[0]) / 2, (prev[1] + p[1]) / 2);
    prev = p;
  }
  ctx.stroke();
}
const scaled = (f, ka, kb = ka) => ({ c: f.c, a: [f.a[0] * ka, f.a[1] * ka], b: [f.b[0] * kb, f.b[1] * kb] });
/** An oval no flatter than `least` of its width (a hole needs height even when the real eye is nearly shut). */
function atLeast(f, least) {
  const la = len(f.a), lb = len(f.b);
  if (!(lb < la * least)) return f;
  const k = lb > 1e-6 ? (la * least) / lb : 0;
  return k ? scaled(f, 1, k) : f;
}

/**
 * Scribble out one face.
 * @param {CanvasRenderingContext2D} ctx
 * @param {[number, number][]} outline the outline of the face in the picture (convex, pixels)
 * @param {object} o
 * @param {number} o.time seconds
 * @param {string} o.color
 * @param {number} [o.seed] which head (each has its own drawing)
 * @param {'cut' | 'drawn' | 'none'} [o.face] the eyes and the mouth
 * @param {ReturnType<typeof faceFeatures>} [o.features]
 * @param {number} [o.amount] 0..1: how far the holes are open (they close while the face cannot be read)
 * @param {CanvasImageSource} [o.picture] the real picture, to show through the holes
 * @param {string} [o.filter] the canvas filter the picture is shown with
 * @param {boolean} [o.open] holes with nothing put in them: what is behind the scribble shows (a layer to lay over
 *   the real video elsewhere)
 */
export function drawScribble(ctx, outline, { time = 0, color = '#ff4d6d', seed = 0, face = 'none', features = null, amount = 1, picture = null, filter = 'none', open = false } = {}) {
  if (!outline || outline.length < 3) return;
  // the middle of the outline, and how far it reaches in every direction
  let cx = 0, cy = 0, area = 0;
  for (let i = 0; i < outline.length; i++) {
    const [x1, y1] = outline[i], [x2, y2] = outline[(i + 1) % outline.length];
    const k = x1 * y2 - x2 * y1;
    area += k; cx += (x1 + x2) * k; cy += (y1 + y2) * k;
  }
  if (Math.abs(area) < 16) return;
  cx /= 3 * area; cy /= 3 * area;
  const ex = features?.ex ?? [1, 0];
  const rot = Math.atan2(ex[1], ex[0]);
  const N = 96, R = new Float32Array(N);
  let Rm = 0;
  for (let i = 0; i < N; i++) {
    const a = rot + (i / N) * TAU, dx = Math.cos(a), dy = Math.sin(a);
    let best = Infinity;
    for (let k = 0; k < outline.length; k++) {
      const [x1, y1] = outline[k], [x2, y2] = outline[(k + 1) % outline.length];
      const sx = x2 - x1, sy = y2 - y1, den = dx * sy - dy * sx;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((x1 - cx) * sy - (y1 - cy) * sx) / den, u = ((x1 - cx) * dy - (y1 - cy) * dx) / den;
      if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6 && t < best) best = t;
    }
    R[i] = Number.isFinite(best) ? best : 0;
    Rm += R[i] / N;
  }
  if (!(Rm > 3)) return;
  /** A point of the unit disc, in the picture. */
  const toPx = (x, y) => {
    const r = Math.hypot(x, y);
    if (r < 1e-6) return [cx, cy];
    const th = Math.atan2(y, x);
    const f = ((th / TAU) % 1 + 1) % 1 * N, i = Math.floor(f) % N, k = f - Math.floor(f);
    const reach = (R[i] * (1 - k) + R[(i + 1) % N] * k) * r, a = rot + th;
    return [cx + Math.cos(a) * reach, cy + Math.sin(a) * reach];
  };

  const d = drawingOf(seed);
  const j = rng(Math.floor(time * BOIL) * 7919 + seed * 31 + 5); // this moment's nudges
  const rgb = rgbOf(color), lum = luminance(rgb);
  // the ground is the dark of the ink; a colour that is dark already gets a ground darker still, and lighter strokes
  const dark = lum < 0.1;
  const ground = dark ? tone(rgb, -0.6) : tone(rgb, lum > 0.8 ? STYLE.ground * 0.7 : STYLE.ground);
  const ink = (k) => tone(rgb, dark ? 0.1 + Math.abs(k) : k);

  /** One stroke of the pen through the points of a run. */
  const pen = (run, style, widthK = 1) => {
    ctx.strokeStyle = style;
    ctx.lineWidth = run.w * Rm * widthK;
    ctx.beginPath();
    const dx = (j() - 0.5) * 0.03, dy = (j() - 0.5) * 0.03;
    let prev = null;
    run.pts.forEach(([x, y], i) => {
      const s = 1 + (j() - 0.5) * 0.07; // each turn reaches a little further or less far than last time
      const p = toPx(x * s + dx, y * s + dy);
      if (!prev) ctx.moveTo(p[0], p[1]);
      else if (run.smooth) ctx.quadraticCurveTo(prev[0], prev[1], (prev[0] + p[0]) / 2, (prev[1] + p[1]) / 2);
      else {
        // a slight arc, the same way up on the way there and the way back
        const b = run.bow * (i % 2 ? 1 : -1) * (0.7 + 0.6 * j());
        ctx.quadraticCurveTo((prev[0] + p[0]) / 2 - (p[1] - prev[1]) * b, (prev[1] + p[1]) / 2 + (p[0] - prev[0]) * b, p[0], p[1]);
      }
      prev = p;
    });
    ctx.stroke();
  };

  // the holes: only where there is something to show through them
  const cut = face === 'cut' && features && (picture || open) && amount > 0.02;
  const holes = [];
  if (cut) {
    features.eyes.forEach((e, i) => { if (e) holes.push({ f: scaled(e, 1.6 * amount * e.vis, 1.85 * amount * e.vis), ph: d.wob[i] }); });
    if (features.mouth) {
      const m = features.mouth, k = amount * m.vis;
      holes.push({ f: atLeast(scaled(m, 1.3 * k, 1.38 * k), 0.4), ph: d.wob[2] });
    }
  }

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (holes.length) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(-1e5, -1e5, 2e5, 2e5);
    for (const hole of holes) ovalPath(ctx, hole.f, 1, hole.ph, j);
    ctx.clip('evenodd');
  }

  // ---- the ground: the one solid shape, and its own strokes carrying it past its edge
  ctx.fillStyle = ground;
  ctx.strokeStyle = ground;
  ctx.lineWidth = 0.08 * Rm;
  ctx.beginPath();
  outline.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // ---- the colour, pass over pass
  for (const pass of d.passes) for (const run of pass.runs) pen(run, pass.tone === 'ground' ? ground : ink(pass.tone + run.k));

  if (holes.length) {
    ctx.restore();
    // the wearer's own eyes and mouth, through the holes
    if (picture) {
      ctx.save();
      ctx.beginPath();
      for (const hole of holes) ovalPath(ctx, hole.f, 1, hole.ph, j);
      ctx.clip();
      ctx.filter = filter;
      ctx.drawImage(picture, 0, 0);
      ctx.filter = 'none';
      ctx.restore();
    }
    // the pen has been round each hole: a rim in the dark of the ink, then in the colour
    for (const hole of holes) {
      ctx.strokeStyle = ground;
      ctx.lineWidth = 0.075 * Rm;
      ringStroke(ctx, hole.f, 1.1, hole.ph, j, 1.2);
      ctx.strokeStyle = ink(0.05);
      ctx.lineWidth = 0.06 * Rm;
      ringStroke(ctx, hole.f, 1.2, hole.ph + 1.3, j, 1.3);
    }
  } else if (face === 'drawn' && features) {
    drawFace(ctx, features, { Rm, d, j, line: dark ? PAPER : INK });
  }
  ctx.restore();
}

/** Cartoon eyes that blink and look about, brows, and a mouth that opens with the words. */
function drawFace(ctx, features, { Rm, d, j, line }) {
  const lw = 0.07 * Rm;
  features.eyes.forEach((e, i) => {
    if (!e) return;
    const big = scaled(e, 1.5 * e.vis, 2.3 * e.vis); // larger than life
    const open = Math.min(1.25, e.open ?? 1);
    ctx.strokeStyle = line;
    ctx.lineWidth = lw;
    if (open < 0.22) { // shut: a line, curved like a lid
      const p0 = [big.c[0] - big.a[0], big.c[1] - big.a[1]], p1 = [big.c[0] + big.a[0], big.c[1] + big.a[1]];
      ctx.beginPath();
      ctx.moveTo(p0[0], p0[1]);
      ctx.quadraticCurveTo(big.c[0] + big.b[0] * 0.5, big.c[1] + big.b[1] * 0.5, p1[0], p1[1]);
      ctx.stroke();
    } else {
      const f = scaled(big, 1, 0.3 + 0.7 * open);
      ctx.fillStyle = PAPER;
      ctx.beginPath();
      ovalPath(ctx, f, 1, d.wob[i], j, 0.05);
      ctx.fill();
      // the pupil: a dot that goes where the wearer looks, kept inside the white
      ctx.save();
      ctx.beginPath();
      ovalPath(ctx, f, 0.97, d.wob[i], j, 0.05);
      ctx.clip();
      const look = e.look ?? [0, 0], r = Math.min(len(f.a), len(big.b)) * 0.5;
      const pc = [f.c[0] + f.a[0] * look[0] * 0.5 + f.b[0] * look[1] * 0.45, f.c[1] + f.a[1] * look[0] * 0.5 + f.b[1] * look[1] * 0.45];
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.arc(pc[0] + (j() - 0.5) * r * 0.06, pc[1] + (j() - 0.5) * r * 0.06, r, 0, TAU);
      ctx.fill();
      ctx.fillStyle = PAPER;
      ctx.beginPath();
      ctx.arc(pc[0] - r * 0.32, pc[1] - r * 0.36, r * 0.24, 0, TAU);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw * 0.8;
      ringStroke(ctx, f, 1, d.wob[i], j, 1.15);
    }
    // the brow: a stroke over the eye that lifts, drops and tilts
    const brow = Math.max(-1, Math.min(1, e.brow ?? 0)), out = i === 0 ? -1 : 1;
    const at = (u, v) => [big.c[0] + big.a[0] * u + big.b[0] * v, big.c[1] + big.a[1] * u + big.b[1] * v];
    const lift = -1.75 - 0.5 * brow;
    const q0 = at(-1.05 * out, lift + 0.3 + Math.max(0, -brow) * 0.5), q1 = at(0, lift - 0.12), q2 = at(1.15 * out, lift + 0.25 - Math.max(0, -brow) * 0.35);
    ctx.strokeStyle = line;
    ctx.lineWidth = lw * 1.25;
    ctx.beginPath();
    ctx.moveTo(q0[0] + (j() - 0.5) * lw * 0.3, q0[1] + (j() - 0.5) * lw * 0.3);
    ctx.quadraticCurveTo(q1[0], q1[1], q2[0] + (j() - 0.5) * lw * 0.3, q2[1] + (j() - 0.5) * lw * 0.3);
    ctx.stroke();
  });

  const m = features.mouth;
  if (!m) return;
  if (m.lips) { drawLips(ctx, m, { lw, j, line }); return; }
  // the face cannot be read (a profile, a hand over it): a mouth from what the expressions last said
  const open = Math.min(1, Math.max(0, (m.open ?? 0) * 1.25)), smile = Math.max(-1, Math.min(1, m.smile ?? 0)), pucker = Math.min(1, m.pucker ?? 0);
  const wide = (1.15 + 0.3 * Math.max(0, smile) - 0.5 * pucker) * m.vis;
  const f = scaled(m, wide, m.vis);
  const at = (u, v) => [f.c[0] + f.a[0] * u + f.b[0] * v, f.c[1] + f.a[1] * u + f.b[1] * v];
  const corner = -0.9 * smile; // corners up in a smile, down in a frown (v is down)
  const jit = () => (j() - 0.5) * lw * 0.25;
  const l = at(-1, corner), r = at(1, corner);
  if (open < 0.12) { // shut: a line that smiles or does not
    ctx.strokeStyle = line;
    ctx.lineWidth = lw * 1.15;
    const mid = at(0, 0.55 + 0.8 * Math.max(0, smile) - 0.5 * Math.max(0, -smile));
    ctx.beginPath();
    ctx.moveTo(l[0] + jit(), l[1] + jit());
    ctx.quadraticCurveTo(mid[0], mid[1], r[0] + jit(), r[1] + jit());
    ctx.stroke();
    return;
  }
  const top = at(0, -0.5 - 0.5 * open), bottom = at(0, 1.1 + 4.6 * open + 0.7 * Math.max(0, smile));
  const shape = () => {
    ctx.beginPath();
    ctx.moveTo(l[0], l[1]);
    ctx.quadraticCurveTo(top[0], top[1], r[0], r[1]);
    ctx.quadraticCurveTo(bottom[0], bottom[1], l[0], l[1]);
    ctx.closePath();
  };
  ctx.fillStyle = INK;
  shape();
  ctx.fill();
  // teeth under the top lip, a tongue at the bottom
  ctx.save();
  shape();
  ctx.clip();
  ctx.strokeStyle = PAPER;
  ctx.lineWidth = len(f.b) * (0.55 + 0.9 * open);
  const t0 = at(-1.1, corner - 0.25), t1 = at(1.1, corner - 0.25), tm = at(0, -0.75 - 0.5 * open);
  ctx.beginPath();
  ctx.moveTo(t0[0], t0[1]);
  ctx.quadraticCurveTo(tm[0], tm[1], t1[0], t1[1]);
  ctx.stroke();
  if (open > 0.3) {
    const tc = at(0.1, 1.1 + 4.6 * open * 0.62);
    ctx.fillStyle = '#ff5c7a';
    ctx.beginPath();
    ctx.ellipse(tc[0], tc[1], len(f.a) * 0.5, len(f.b) * (0.5 + 1.2 * open), Math.atan2(f.a[1], f.a[0]), 0, TAU);
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = line === PAPER ? PAPER : INK;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.moveTo(l[0] + jit(), l[1] + jit());
  ctx.quadraticCurveTo(top[0], top[1], r[0] + jit(), r[1] + jit());
  ctx.quadraticCurveTo(bottom[0], bottom[1], l[0] + jit(), l[1] + jit());
  ctx.closePath();
  ctx.stroke();
}

/**
 * The mouth drawn from the wearer's own lips: the opening between them, larger than life and taller still, so it
 * makes the shapes of the words as they are said. Shut, it is one line with the curve of the real mouth; open, it
 * has teeth under the top lip, and wide open a tongue.
 */
function drawLips(ctx, m, { lw, j, line }) {
  const { ring, lower } = m.lips;
  const c0 = ring[0], c1 = ring[lower - 1];
  const C = [(c0[0] + c1[0]) / 2, (c0[1] + c1[1]) / 2];
  let ax = sub(c1, c0);
  const half = len(ax) / 2;
  if (!(half > 0.5)) return;
  ax = [ax[0] / (2 * half), ax[1] / (2 * half)]; // across the mouth, and square to it: down
  const ay = [-ax[1], ax[0]];
  const KX = 1.3 * m.vis, KY = 1.9 * m.vis;
  const jit = () => (j() - 0.5) * lw * 0.2;
  const P = ring.map((p) => {
    const dx = p[0] - C[0], dy = p[1] - C[1], u = (dx * ax[0] + dy * ax[1]) * KX, v = (dx * ay[0] + dy * ay[1]) * KY;
    return [C[0] + ax[0] * u + ay[0] * v + jit(), C[1] + ax[1] * u + ay[1] * v + jit()];
  });
  // the lower lip from one corner to the other, and the upper lip back again
  const lo = P.slice(0, lower), hi = [...P.slice(lower - 1), P[0]];
  const gap = len(sub(lo[(lo.length - 1) >> 1], hi[(hi.length - 1) >> 1]));
  /** A smooth line through the points, from the first to the last. */
  const through = (pts, move) => {
    if (move) ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) ctx.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
    ctx.lineTo(pts.at(-1)[0], pts.at(-1)[1]);
  };
  if (gap < lw * 0.75) { // shut: the line between the lips
    const seam = lo.map((p, i) => { const q = hi[hi.length - 1 - i] ?? p; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; });
    ctx.strokeStyle = line;
    ctx.lineWidth = lw * 1.15;
    ctx.beginPath();
    through(seam, true);
    ctx.stroke();
    return;
  }
  const shape = () => { ctx.beginPath(); through(lo, true); through(hi, false); ctx.closePath(); };
  ctx.fillStyle = INK;
  shape();
  ctx.fill();
  ctx.save();
  shape();
  ctx.clip();
  // teeth along the top lip: more of them the wider the mouth is open
  ctx.strokeStyle = PAPER;
  ctx.lineWidth = Math.min(gap * 0.9, half * KX * 0.62);
  ctx.beginPath();
  through(hi, true);
  ctx.stroke();
  if (gap > half * KX * 0.75) { // and a tongue
    const t = lo[(lo.length - 1) >> 1];
    ctx.fillStyle = '#ff5c7a';
    ctx.beginPath();
    ctx.ellipse(t[0] - ay[0] * gap * 0.1, t[1] - ay[1] * gap * 0.1, half * KX * 0.55, gap * 0.34, Math.atan2(ax[1], ax[0]), 0, TAU);
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = line === PAPER ? PAPER : INK;
  ctx.lineWidth = lw;
  shape();
  ctx.stroke();
}

/** The list picture: a scribbled face in the colour, with the eyes and the mouth as they are set. */
export function scribbleThumbnail(color, size = 176, face = 'drawn') {
  const c = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const g = c.getContext('2d');
  const oval = [], s = size;
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * TAU;
    oval.push([s / 2 + Math.cos(a) * s * 0.27, s / 2 + Math.sin(a) * s * 0.34]);
  }
  const eye = (x) => ({ c: [s * x, s * 0.44], a: [s * 0.05, 0], b: [0, s * 0.028], vis: 1, open: 1, look: [0.25, 0.1], brow: 0.1 });
  const features = { ex: [1, 0], up: [0, -1], eyes: [eye(0.4), eye(0.6)], mouth: { c: [s * 0.5, s * 0.64], a: [s * 0.085, 0], b: [0, s * 0.026], vis: 1, open: 0.35, smile: 0.5, pucker: 0 } };
  // a hole in the list picture shows the tile behind it
  drawScribble(g, oval, { time: 0, color, face, features, open: true });
  return c.toDataURL('image/png');
}

export const scribble = {
  id: 'scribble',
  name: 'Scribble',
  note: 'The face scribbled out in marker. Pick its colour, and whether the eyes and the mouth are cut out or drawn',
  swatch: ['#ff4d6d', '#c2185b', '#ffd1dc'],
  body: 'pearl',
  // drawn flat over the picture by the stage, not in 3D
  flat: true,
  colorable: true,
  faces: true, // the eyes and the mouth can be cut out, drawn or left out
  shapes: [FACE_SHAPE],
  features: faceFeatures,
  draw: drawScribble,
  thumbnail: (color, size, face) => scribbleThumbnail(color, size, face),
  create() {
    return { object: new THREE.Group(), update() {}, dispose() {} };
  },
};
