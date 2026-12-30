// Hides the real person in the picture, under whatever is drawn over them: the head alone, or the whole body.
//
// Where to hide is the union of three things, so each covers what the others miss:
//   - every pixel the segmenter labels as hair or face skin (beard, bald scalp, ears, the back of the head), and in
//     whole-body mode every pixel of a person. This is not tied to the tracked heads: anyone in the picture whose
//     hair or face the segmenter sees is covered, tracked or not
//   - the shape of a head, skull and jaw, solid in 3D, turned and placed as the tracked head is and drawn where it
//     falls in the picture: it covers the head in profile and from behind, where there is no face to outline
//   - the outline of the face itself, and in whole-body mode the tracked body's limbs, drawn fat
// What is put there is the picture itself in coarse blocks, a flat colour, a blur, or, for `erase`, the same
// place as it looked with nobody in it.
//
// That empty place is learned as the video runs: every frame, whatever is well clear of everybody is blended into
// a plate. Where the plate has never seen behind a person it is still clear, and the blocks show through instead.
// It only makes sense for a camera that stays put.
import { FACE_OVAL, FOV_DEG, HEAD_PROXY } from '../tracking/canonical.js';
import { FACE, HOLD } from '../tracking/headTracker.js';
import { J } from '../body/skeleton.js';

// limbs as [from, to, width], widths in the body's own unit (about a shoulder width)
const LIMBS = [
  [J.shoulderL, J.elbowL, 0.46], [J.elbowL, J.wristL, 0.38], [J.shoulderR, J.elbowR, 0.46], [J.elbowR, J.wristR, 0.38],
  [J.hipL, J.kneeL, 0.6], [J.kneeL, J.ankleL, 0.44], [J.hipR, J.kneeR, 0.6], [J.kneeR, J.ankleR, 0.44],
  [J.heelL, J.toeL, 0.34], [J.heelR, J.toeR, 0.34], [J.ankleL, J.heelL, 0.34], [J.ankleR, J.heelR, 0.34],
  [J.wristL, J.indexL, 0.36], [J.wristR, J.indexR, 0.36], [J.wristL, J.pinkyL, 0.36], [J.wristR, J.pinkyR, 0.36],
];

const canvas = () => document.createElement('canvas');

// a head as solid shapes in the head tracker's own space (cm): the skull, and the jaw and chin under it
export const HEAD_SHAPES = [
  { c: HEAD_PROXY.center, r: HEAD_PROXY.radii },
  { c: [0, -8.6, 1.4], r: [7.4, 7.2, 7.6] },
];
// points over the surface of a unit sphere, to be stretched into each shape
export const SPHERE = [];
for (let i = 0; i <= 8; i++) {
  const lat = (i / 8 - 0.5) * Math.PI;
  for (let j = 0; j < 16; j++) {
    const lon = (j / 16) * Math.PI * 2;
    SPHERE.push([Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)]);
  }
}

/** Grow the set pixels of a w x h mask by r in every direction (a square), in place. `tmp` is a scratch mask. */
function dilate(a, w, h, r, tmp) {
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let run = -1e9;
    for (let x = 0; x < w; x++) { if (a[o + x]) run = x; tmp[o + x] = x - run <= r ? 1 : 0; }
    run = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (a[o + x]) run = x; if (run - x <= r) tmp[o + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let run = -1e9;
    for (let y = 0; y < h; y++) { if (tmp[y * w + x]) run = y; a[y * w + x] = y - run <= r ? 1 : 0; }
    run = 1e9;
    for (let y = h - 1; y >= 0; y--) { if (tmp[y * w + x]) run = y; if (run - y <= r) a[y * w + x] = 1; }
  }
}

/** The outline round a set of points (Andrew's monotone chain). */
export function hull(points) {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of points) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i];
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Where the solid head of track `t` falls in a w x h picture, grown by `grow`, as one outline per shape. */
function headOutlines(t, w, h, grow) {
  const f = h / 2 / Math.tan(((FOV_DEG * Math.PI) / 180) / 2);
  const q = t.quat, s = t.scale, P = t.pos;
  const out = [];
  for (const { c, r } of HEAD_SHAPES) {
    const pts = [];
    for (const [x0, y0, z0] of SPHERE) {
      // the point in head space, then turned (quaternion times vector) and moved
      const x = (c[0] + x0 * r[0] * grow) * s, y = (c[1] + y0 * r[1] * grow) * s, z = (c[2] + z0 * r[2] * grow) * s;
      const ix = q.w * x + q.y * z - q.z * y, iy = q.w * y + q.z * x - q.x * z, iz = q.w * z + q.x * y - q.y * x, iw = -q.x * x - q.y * y - q.z * z;
      const X = ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y + P.x;
      const Y = iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z + P.y;
      const Z = iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x + P.z;
      if (Z > -1) return []; // behind the camera: nothing sensible to draw
      pts.push([w / 2 + (f * X) / -Z, h / 2 - (f * Y) / -Z]);
    }
    out.push(hull(pts));
  }
  return out;
}

/** Blur a w x h picture of numbers by a box of radius r, in place. Three runs make it as soft as a real blur. */
function boxBlur(a, w, h, r, tmp) {
  r = Math.max(1, Math.round(r));
  const k = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let sum = a[o] * (r + 1);
    for (let x = 1; x <= r; x++) sum += a[o + Math.min(w - 1, x)];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = sum * k;
      sum += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = tmp[x] * (r + 1);
    for (let y = 1; y <= r; y++) sum += tmp[Math.min(h - 1, y) * w + x];
    for (let y = 0; y < h; y++) {
      a[y * w + x] = sum * k;
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
}

/** '#rrggbb' as three numbers, as they are seen (not light: these are mixed and written back as they are). */
function seen(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  const v = m ? parseInt(m[1], 16) : 0xff4d6d;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

// The rest of a head under a mask that lies on the face (`Cover.skin`). Light falls as the stage's own key light
// does, from the upper left and the front (x right, y down the picture, z toward the viewer).
const SKIN_LIGHT = (() => { const l = [-0.36, -0.58, 0.73], n = Math.hypot(...l); return l.map((x) => x / n); })();
const SKIN_ROUND = 0.2; // the head and its hair are rounded like a pillow this wide, in head sizes
const SKIN_STEEP = 1.15; // ... and this steep at the edge
const SKIN_FLAT = 0.86; // the flat paint is this much of the mask's colour: the same shade as the fill under the mask
// (rounded, a place that faces the viewer has that same shade; turned from the light it goes down to SKIN_DARK)
const SKIN_DARK = 0.55, SKIN_SHINE = 30;
const SKIN_LIFT = 0.35; // dyed hair is lifted this far toward the mask's colour: dark hair would stay near black
const SKIN_NECK = 0.03; // body skin is taken along this far from the face and the hair, in head sizes
const SKIN_CLEAR = 0.05; // a beard is dyed from this far outside the outline of the face, in head sizes
const MOUTH = 14, FOREHEAD = 10; // face points

export class Cover {
  constructor() {
    this.shape = canvas(); this.sctx = this.shape.getContext('2d');
    this.fill = canvas(); this.fctx = this.fill.getContext('2d');
    this.plate = canvas(); this.pctx = this.plate.getContext('2d');
    this.cut = canvas(); this.cctx = this.cut.getContext('2d');
    this.tiny = canvas(); this.tctx = this.tiny.getContext('2d');
    this.seg = canvas(); this.gctx = this.seg.getContext('2d');
    this.segImage = null;
    this.segTmp = null;
    this.w = 0; this.h = 0;
    this.learned = 0;
  }

  resize(w, h) {
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    for (const c of [this.shape, this.fill, this.plate, this.cut]) { c.width = w; c.height = h; }
    this.learned = 0;
  }

  /** Forget the empty place: a new source, or a jump in time. */
  reset() {
    this.pctx.clearRect(0, 0, this.w, this.h);
    this.learned = 0;
  }

  /** Draw everywhere a person is, solid, into `ctx`. `grow` widens it. */
  _people(ctx, tracks, body, grow) {
    const { w, h } = this;
    ctx.fillStyle = ctx.strokeStyle = '#fff';
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const t of tracks) {
      // the head: its solid shape where it falls in the picture, the outline of the face when there is one, and
      // an oval round where the head was last seen, wider the longer it is lost
      const lost = t.state === HOLD ? Math.min(2.2, 1 + t.heldMs / 600) : 1;
      for (const outline of headOutlines(t, w, h, 1.12 * grow * (t.state === HOLD ? lost : 1))) {
        if (outline.length < 3) continue;
        ctx.beginPath();
        outline.forEach(([x, y], n) => (n ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.fill();
      }
      if (t.state === FACE && t.landmarks) {
        let cx = 0, cy = 0;
        for (const i of FACE_OVAL) { cx += t.landmarks[i].x; cy += t.landmarks[i].y; }
        cx = (cx / FACE_OVAL.length) * w; cy = (cy / FACE_OVAL.length) * h;
        const k = 1.16 * grow;
        ctx.beginPath();
        FACE_OVAL.forEach((i, n) => {
          const p = t.landmarks[i];
          const x = cx + (p.x * w - cx) * k, y = cy + (p.y * h - cy) * k;
          if (n) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        });
        ctx.closePath();
        ctx.fill();
      } else if (t.state === FACE && t.faceOutline) {
        // the other engine's face: 68 points, the brows lifted to the hairline
        let cx = 0, cy = 0;
        for (const [x, y] of t.faceOutline) { cx += x; cy += y; }
        cx /= t.faceOutline.length; cy /= t.faceOutline.length;
        const k = 1.2 * grow;
        ctx.beginPath();
        t.faceOutline.forEach(([x, y], n) => (n ? ctx.lineTo(cx + (x - cx) * k, cy + (y - cy) * k) : ctx.moveTo(cx + (x - cx) * k, cy + (y - cy) * k)));
        ctx.closePath();
        ctx.fill();
      } else {
        const rx = 0.5 * t.sizePx * 1.65 * grow * lost;
        ctx.beginPath();
        ctx.ellipse(t.cx, t.cy, rx, rx * 1.25, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      const b = body ? t.body : null;
      if (!b) continue;
      const x = (i) => b.px[i * 2], y = (i) => b.px[i * 2 + 1];
      const shx = (x(11) + x(12)) / 2, shy = (y(11) + y(12)) / 2, hpx = (x(23) + x(24)) / 2, hpy = (y(23) + y(24)) / 2;
      // the body's unit: shoulder width, or the trunk when the person is side on and the shoulders close up
      const unit = Math.max(Math.hypot(x(11) - x(12), y(11) - y(12)), 0.62 * Math.hypot(shx - hpx, shy - hpy), 0.9 * t.sizePx) * grow * lost;
      ctx.lineWidth = 0.5 * unit;
      ctx.beginPath();
      ctx.moveTo(x(11), y(11)); ctx.lineTo(x(12), y(12)); ctx.lineTo(x(24), y(24)); ctx.lineTo(x(23), y(23));
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.lineWidth = 0.44 * unit;
      ctx.beginPath(); ctx.moveTo(shx, shy); ctx.lineTo(t.cx, t.cy); ctx.stroke();
      for (const [a, c, width] of LIMBS) {
        ctx.lineWidth = width * unit;
        ctx.beginPath(); ctx.moveTo(x(a), y(a)); ctx.lineTo(x(c), y(c)); ctx.stroke();
      }
    }
  }

  /**
   * Draw, solid into `ctx`, every pixel the segmenter labelled as wanted: hair and face skin for a head, any part of
   * a person for a whole body. Widened by `radius` pixels of the labelling, then scaled up to the picture.
   * @param {{ classes: Uint8Array, w: number, h: number } | null} seg
   */
  _labelled(ctx, seg, whole, radius) {
    if (!seg) return;
    const { w: sw, h: sh, classes } = seg;
    if (this.seg.width !== sw || this.seg.height !== sh) {
      this.seg.width = sw; this.seg.height = sh;
      this.segImage = this.gctx.createImageData(sw, sh);
      this.segTmp = new Uint8Array(sw * sh);
      this.segRow = new Uint8Array(sw * sh);
      this.segNear = null;
    }
    const a = this.segTmp;
    const n = sw * sh;
    if (whole) {
      // hair, skin and clothes; and 'other' (bags, hats, glasses) only where it touches them: in a dim, cluttered
      // room the model calls a lot of the room 'other'
      for (let i = 0; i < n; i++) a[i] = classes[i] >= 1 && classes[i] <= 4 ? 1 : 0;
      const near = this.segNear ?? (this.segNear = new Uint8Array(n));
      near.set(a);
      dilate(near, sw, sh, Math.max(3, Math.round(sw / 48)), this.segRow);
      for (let i = 0; i < n; i++) if (classes[i] === 5 && near[i]) a[i] = 1;
    } else {
      // hair and face skin; and skin the model calls body skin where it touches them: a face blurred by movement,
      // or an ear, is often labelled body skin at its edge
      for (let i = 0; i < n; i++) a[i] = classes[i] === 1 || classes[i] === 3 ? 1 : 0;
      const near = this.segNear ?? (this.segNear = new Uint8Array(n));
      near.set(a);
      dilate(near, sw, sh, Math.max(3, Math.round(sw / 48)), this.segRow);
      for (let i = 0; i < n; i++) if (classes[i] === 2 && near[i]) a[i] = 1;
    }
    // widen: the labels stop just short of stray hairs and the edge of a beard
    dilate(a, sw, sh, Math.max(1, radius), this.segRow);
    const px = this.segImage.data;
    for (let i = 0; i < a.length; i++) { const o = i * 4; px[o] = px[o + 1] = px[o + 2] = 255; px[o + 3] = a[i] ? 255 : 0; }
    this.gctx.putImageData(this.segImage, 0, 0);
    ctx.imageSmoothingEnabled = true;
    const box = seg.box ?? { x: 0, y: 0, wide: this.w, high: this.h };
    ctx.drawImage(this.seg, box.x, box.y, box.wide, box.high);
  }

  /**
   * For a mask that lies on the face (skin.js): the rest of the head in the mask's own colour. Hair, a beard, a bald
   * scalp and the ears, as the segmenter labels them, as far as they hang together with a tracked face. The mask
   * itself ends at the face; with this under it, it reads as a skin over the whole head, whatever shape the hair
   * and the beard are. Three looks: `paint` (one flat colour), `hood` (the same, rounded and lit like the mask, as
   * if a smooth hood were pulled over it all) and `dye` (the real hair, in the mask's colour: it keeps its texture).
   * @param {CanvasRenderingContext2D} out
   * @param {HTMLCanvasElement} frame this frame, untouched
   * @param {{ look: 'paint'|'hood'|'dye', color: string, open: boolean }} o `open` leaves the middle of each face
   *   alone: the mask has holes there for the wearer's own eyes and mouth
   * @returns {boolean} false when there was nothing to go by (no labels, or no head)
   */
  skin(out, frame, tracks, { look, color, open }) {
    const seg = tracks.segments;
    if (!seg || !tracks.length) return false;
    const { w, h } = this;
    const { w: sw, h: sh, classes } = seg;
    // (the labels may be of a close-up of the heads: `box` is where that sits in the picture)
    const box = seg.box ?? { x: 0, y: 0, wide: w, high: h };
    const n = sw * sh, kx = sw / box.wide, ky = sh / box.high, X = (x) => (x - box.x) * kx, Y = (y) => (y - box.y) * ky;
    const size = Math.max(...tracks.map((t) => t.sizePx)) * kx; // the largest head, in the labels' pixels
    if (this.skinN !== n) {
      this.skinN = n;
      this.skinOn = new Uint8Array(n); this.skinNear = new Uint8Array(n); this.skinRow = new Uint8Array(n);
      this.skinKeep = new Uint8Array(n); this.skinQueue = new Int32Array(n);
      this.skinA = new Float32Array(n); this.skinH = new Float32Array(n); this.skinTmp = new Float32Array(n);
      this.skinMap = canvas(); this.skinMap.width = sw; this.skinMap.height = sh;
      this.mctx = this.skinMap.getContext('2d', { willReadFrequently: true });
      this.skinPaint = canvas(); this.skinPaint.width = sw; this.skinPaint.height = sh;
      this.kctx = this.skinPaint.getContext('2d');
      this.skinImage = this.kctx.createImageData(sw, sh);
    }
    const on = this.skinOn, near = this.skinNear, keep = this.skinKeep, queue = this.skinQueue;
    // Hair and face skin, which is what the model calls a beard; and body skin only where it touches them, a little way
    // (the edge of an ear or a jaw). Any more of it is the neck: until 0.10.0 that was painted along, and a head with a
    // beard stood in a wide collar.
    for (let i = 0; i < n; i++) on[i] = classes[i] === 1 || classes[i] === 3 ? 1 : 0;
    near.set(on);
    dilate(near, sw, sh, Math.max(2, Math.round(size * SKIN_NECK)), this.skinRow);
    for (let i = 0; i < n; i++) if (classes[i] === 2 && near[i]) on[i] = 1;

    // The faces, drawn small: red where a face is (the shape grows from there and takes it in), green where it is
    // to be left open, blue as far as a head's hair can reach
    const m = this.mctx;
    m.globalCompositeOperation = 'source-over';
    m.fillStyle = '#000';
    m.fillRect(0, 0, sw, sh);
    m.globalCompositeOperation = 'lighter';
    for (const t of tracks) {
      const r = t.reach;
      m.fillStyle = '#00f';
      m.beginPath();
      for (let q = 0; q < 40; q++) {
        // (an oval filled out toward its corners: a head of hair is not pointed)
        const c = Math.cos((q / 20) * Math.PI), s = Math.sin((q / 20) * Math.PI);
        m.lineTo(X(t.cx + (c < 0 ? r.left : r.right) * Math.sign(c) * Math.abs(c) ** 0.7), Y(t.cy + (s < 0 ? r.up : r.down) * Math.sign(s) * Math.abs(s) ** 0.7));
      }
      m.fill();
      const lm = t.state === FACE && !(t.facing < 0) ? t.landmarks : null;
      if (!lm) {
        // followed from the pose alone, or seen from behind: the middle of the head is all there is to grow from
        m.fillStyle = '#f00';
        m.beginPath();
        m.ellipse(X(t.cx), Y(t.cy), t.sizePx * kx * 0.3, t.sizePx * ky * 0.36, 0, 0, Math.PI * 2);
        m.fill();
        continue;
      }
      let cx = 0, cy = 0;
      for (const i of FACE_OVAL) { cx += lm[i].x; cy += lm[i].y; }
      cx = X((cx / FACE_OVAL.length) * w); cy = Y((cy / FACE_OVAL.length) * h);
      for (const [k, fill] of open ? [[1.04, '#f00'], [0.8, '#0f0']] : [[1.04, '#f00']]) {
        m.fillStyle = fill;
        m.beginPath();
        FACE_OVAL.forEach((i, j) => {
          const x = cx + (X(lm[i].x * w) - cx) * k, y = cy + (Y(lm[i].y * h) - cy) * k;
          if (j) m.lineTo(x, y); else m.moveTo(x, y);
        });
        m.closePath();
        m.fill();
      }
    }
    const map = m.getImageData(0, 0, sw, sh).data;

    // what hangs together with a face, and only that: hair is labelled on a coat's collar, a cushion, a dog
    keep.fill(0);
    let head = 0, tail = 0;
    for (let i = 0; i < n; i++) {
      if (map[i * 4] > 127) { on[i] = 1; keep[i] = 1; queue[tail++] = i; } else if (map[i * 4 + 2] < 128) on[i] = 0;
    }
    while (head < tail) {
      const i = queue[head++], x = i % sw;
      if (x > 0 && on[i - 1] && !keep[i - 1]) { keep[i - 1] = 1; queue[tail++] = i - 1; }
      if (x < sw - 1 && on[i + 1] && !keep[i + 1]) { keep[i + 1] = 1; queue[tail++] = i + 1; }
      if (i >= sw && on[i - sw] && !keep[i - sw]) { keep[i - sw] = 1; queue[tail++] = i - sw; }
      if (i < n - sw && on[i + sw] && !keep[i + sw]) { keep[i + sw] = 1; queue[tail++] = i + sw; }
    }
    // (the labels stop just short of stray hairs and the edge of a beard; those of a close-up less)
    dilate(keep, sw, sh, seg.box?.need ? 1 : 2, this.skinRow);
    // No holes: a patch in the middle of a beard that the model calls skin, or clothes, is still under the beard.
    // What is not the shape and cannot be reached from the picture's edge is inside it. (`on` is free again: 2 marks
    // what was reached.)
    head = tail = 0;
    const reach = (i) => { if (!keep[i] && on[i] !== 2) { on[i] = 2; queue[tail++] = i; } };
    for (let x = 0; x < sw; x++) { reach(x); reach(n - sw + x); }
    for (let y = 0; y < sh; y++) { reach(y * sw); reach(y * sw + sw - 1); }
    while (head < tail) {
      const i = queue[head++], x = i % sw;
      if (x > 0) reach(i - 1);
      if (x < sw - 1) reach(i + 1);
      if (i >= sw) reach(i - sw);
      if (i < n - sw) reach(i + sw);
    }
    for (let i = 0; i < n; i++) if (on[i] !== 2) keep[i] = 1;

    // its edge, evened out: the labels are a staircase
    const A = this.skinA, H = this.skinH, tmp = this.skinTmp;
    for (let i = 0; i < n; i++) { A[i] = keep[i]; H[i] = keep[i]; }
    boxBlur(A, sw, sh, 2, tmp); boxBlur(A, sw, sh, 2, tmp);
    const px = this.skinImage.data;
    const [r, g, b] = seen(color);
    if (look === 'paint') {
      for (let i = 0; i < n; i++) {
        const o = i * 4, a = Math.min(1, Math.max(0, (A[i] - 0.3) / 0.4));
        px[o] = r * SKIN_FLAT; px[o + 1] = g * SKIN_FLAT; px[o + 2] = b * SKIN_FLAT;
        px[o + 3] = Math.round(255 * a * a * (3 - 2 * a));
      }
    } else {
      // rounded like a pillow: how high a place stands is how far inside the shape it is, and it is lit by its slope
      const R = Math.max(3, size * SKIN_ROUND);
      boxBlur(H, sw, sh, R / 1.7, tmp); boxBlur(H, sw, sh, R / 1.7, tmp); boxBlur(H, sw, sh, R / 1.7, tmp);
      const K = R * SKIN_STEEP, [lx, ly, lz] = SKIN_LIGHT;
      for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
          const i = y * sw + x, o = i * 4;
          const a = Math.min(1, Math.max(0, (A[i] - 0.3) / 0.4));
          if (!a) { px[o + 3] = 0; continue; }
          const nx = -(H[y * sw + Math.min(sw - 1, x + 1)] - H[y * sw + Math.max(0, x - 1)]) * K;
          const ny = -(H[Math.min(sh - 1, y + 1) * sw + x] - H[Math.max(0, y - 1) * sw + x]) * K;
          const lit = Math.max(0, (nx * lx + ny * ly + lz) / Math.hypot(nx, ny, 1));
          // (some light of its own, so the side turned from the light is not black; a soft shine toward it)
          const shade = SKIN_DARK + (SKIN_FLAT / lz - SKIN_DARK) * lit, shine = SKIN_SHINE * Math.pow(lit, 30);
          px[o] = Math.min(255, r * shade + shine); px[o + 1] = Math.min(255, g * shade + shine); px[o + 2] = Math.min(255, b * shade + shine);
          px[o + 3] = Math.round(255 * a * a * (3 - 2 * a));
        }
      }
    }
    if (open) for (let i = 0; i < n; i++) if (map[i * 4 + 1] > 127) px[i * 4 + 3] = 0;
    this.kctx.putImageData(this.skinImage, 0, 0);
    out.imageSmoothingEnabled = true;
    out.drawImage(this.skinPaint, box.x, box.y, box.wide, box.high);
    if (look !== 'dye') return true;

    // dyed: over that, where it is hair, the hair itself: its light and dark kept, its colour the mask's. Skin is painted
    // over in every look. But a beard is face skin to the model: it is known by where it is, below the mouth and clear
    // of the outline of the face (what is inside that is under the mask). So with no beard there, what is labelled face
    // under the jaw shows through, coloured. The rest that is labelled face, an ear, a scalp, stays paint.
    m.globalCompositeOperation = 'source-over';
    m.fillStyle = '#000';
    m.fillRect(0, 0, sw, sh);
    for (const t of tracks) {
      const lm = t.state === FACE && !(t.facing < 0) ? t.landmarks : null;
      if (!lm) continue;
      const at = (i) => [X(lm[i].x * w), Y(lm[i].y * h)], [mx, my] = at(MOUTH), [tx, ty] = at(FOREHEAD), r = t.sizePx * kx;
      const l = Math.hypot(mx - tx, my - ty) || 1, dx = (mx - tx) / l, dy = (my - ty) / l;
      m.save();
      m.setTransform(dy, -dx, dx, dy, mx, my); // (x along the mouth, y down the face)
      m.fillStyle = '#fff';
      m.fillRect(-1.2 * r, 0, 2.4 * r, 2.2 * r);
      m.restore();
    }
    for (const t of tracks) {
      const lm = t.state === FACE && !(t.facing < 0) ? t.landmarks : null;
      if (!lm) continue;
      m.strokeStyle = m.fillStyle = '#000';
      m.lineJoin = 'round';
      m.lineWidth = 2 * SKIN_CLEAR * t.sizePx * kx;
      m.beginPath();
      FACE_OVAL.forEach((i, j) => (j ? m.lineTo(X(lm[i].x * w), Y(lm[i].y * h)) : m.moveTo(X(lm[i].x * w), Y(lm[i].y * h))));
      m.closePath();
      m.fill(); m.stroke();
    }
    const beard = m.getImageData(0, 0, sw, sh).data;
    // (out to the very edge of the shape: it was painted a little wider than the labels are, and a dyed head stood in an
    // outline of plain paint)
    near.fill(0);
    for (let i = 0; i < n; i++) if (keep[i] && (classes[i] === 1 || (classes[i] === 3 && beard[i * 4] > 127))) near[i] = 1;
    on.set(near);
    dilate(near, sw, sh, 3, this.skinRow);
    for (let i = 0; i < n; i++) A[i] = on[i] || (near[i] && classes[i] !== 2 && classes[i] !== 3) ? 1 : 0;
    boxBlur(A, sw, sh, 2, tmp); boxBlur(A, sw, sh, 2, tmp);
    for (let i = 0; i < n; i++) {
      const o = i * 4, a = Math.min(1, Math.max(0, (A[i] - 0.3) / 0.4));
      px[o] = px[o + 1] = px[o + 2] = 255;
      px[o + 3] = open && map[o + 1] > 127 ? 0 : Math.round(255 * a * a * (3 - 2 * a));
    }
    this.kctx.putImageData(this.skinImage, 0, 0);
    const { sctx, fctx } = this;
    fctx.globalCompositeOperation = 'source-over';
    fctx.drawImage(frame, 0, 0);
    fctx.globalCompositeOperation = 'color';
    fctx.fillStyle = color;
    fctx.fillRect(0, 0, w, h);
    // (dark hair would stay near black: lifted toward the colour)
    fctx.globalCompositeOperation = 'screen';
    fctx.globalAlpha = SKIN_LIFT;
    fctx.fillRect(0, 0, w, h);
    fctx.globalAlpha = 1;
    fctx.globalCompositeOperation = 'source-over';
    sctx.globalCompositeOperation = 'source-over';
    sctx.clearRect(0, 0, w, h);
    sctx.imageSmoothingEnabled = true;
    sctx.drawImage(this.skinPaint, box.x, box.y, box.wide, box.high);
    sctx.globalCompositeOperation = 'source-in';
    sctx.drawImage(this.fill, 0, 0);
    sctx.globalCompositeOperation = 'source-over';
    out.drawImage(this.shape, 0, 0);
    return true;
  }

  /**
   * Blend what is well clear of everybody into the plate of the empty place.
   * @param {HTMLCanvasElement} frame
   */
  learn(frame, tracks, body, margin) {
    const { w, h, cctx, pctx } = this;
    cctx.globalCompositeOperation = 'source-over';
    cctx.drawImage(frame, 0, 0);
    cctx.globalCompositeOperation = 'destination-out';
    if (tracks.length) this._people(cctx, tracks, body, margin * 1.7);
    // nothing of anybody the segmenter sees goes into the plate either, tracked or not
    this._labelled(cctx, tracks.segments, true, Math.round(4 * margin));
    cctx.globalCompositeOperation = 'source-over';
    pctx.globalAlpha = this.learned < 3 ? 1 : 0.2;
    pctx.drawImage(this.cut, 0, 0, w, h);
    pctx.globalAlpha = 1;
    this.learned++;
  }

  /**
   * Draw the cover onto the finished picture.
   * @param {CanvasRenderingContext2D} out
   * @param {HTMLCanvasElement} frame this frame, untouched
   * @param {{ mode: string, color: string, margin: number, body: boolean }} o
   */
  apply(out, frame, tracks, { mode, color, margin, body }) {
    if (mode === 'off') return;
    if (!tracks.length && !tracks.segments) return;
    const { w, h, sctx, fctx } = this;
    sctx.globalCompositeOperation = 'source-over';
    sctx.clearRect(0, 0, w, h);
    this._people(sctx, tracks, body, margin);
    this._labelled(sctx, tracks.segments, body, Math.round(2 * margin + (body ? 1 : 0)));

    if (mode === 'solid') {
      fctx.fillStyle = color;
      fctx.fillRect(0, 0, w, h);
    } else if (mode === 'blur') {
      const size = Math.max(h / 8, ...tracks.map((t) => t.sizePx));
      fctx.filter = `blur(${Math.max(8, Math.round(size / 5))}px)`;
      fctx.drawImage(frame, 0, 0);
      fctx.filter = 'none';
    } else {
      // about six blocks across a face: nothing of it survives
      const block = Math.max(10, Math.round(Math.max(h / 8, ...tracks.map((t) => t.sizePx)) / 6));
      const tw = Math.max(1, Math.round(w / block)), th = Math.max(1, Math.round(h / block));
      if (this.tiny.width !== tw || this.tiny.height !== th) { this.tiny.width = tw; this.tiny.height = th; }
      this.tctx.drawImage(frame, 0, 0, tw, th);
      fctx.imageSmoothingEnabled = false;
      fctx.drawImage(this.tiny, 0, 0, tw, th, 0, 0, w, h);
      fctx.imageSmoothingEnabled = true;
      if (mode === 'erase') fctx.drawImage(this.plate, 0, 0);
    }
    sctx.globalCompositeOperation = 'source-in';
    sctx.drawImage(this.fill, 0, 0);
    sctx.globalCompositeOperation = 'source-over';
    out.drawImage(this.shape, 0, 0);
  }
}
