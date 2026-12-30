// Real hands in front of the mask. A mask is drawn over the picture, so a hand raised before the face used to go
// under it. This finds every pixel of each hand (and of the forearm behind it) in this very frame and draws the
// real picture there again, after the mask: the hand is then in front.
//
// Two things that do not depend on each other have to agree before a pixel of the real picture is put back, because
// a mistake here shows what the mask is there to hide:
//   - the hand tracker's 21 points say where a hand is (tracker.hands), and how far away
//   - the segmenter's labels of a close-up round the hand (hand.seg) say which pixels there are body skin, as
//     against face skin, hair or what is behind
// So: a hand is shown where its points say hand and the labels say body skin. The palm and the bones of a finger
// that is mostly labelled skin are filled in whole (the labels leave holes in a hand that lies on a face), and a
// "hand" on which the labels see hardly any body skin is not shown at all: that is a face.
// And when the labels cannot be believed (they call the face beside the hand body skin too, which they are apt to do
// with a hand right across it), the hand is drawn by its shape alone, no wider than a hand is.
//
// Nothing is remembered between frames: the cut-out is made from the frame it is drawn on, so it cannot lag.
import { hull } from './cover.js';

// the 21 points: 0 the wrist, then four a finger from the thumb (1-4) to the little finger (17-20)
// each finger's three bones with half the width of a real finger there, cm
const WIDTHS = [[1.05, 0.95, 0.85], [0.9, 0.8, 0.72], [0.92, 0.82, 0.74], [0.86, 0.78, 0.7], [0.78, 0.7, 0.62]];
const BONES = [];
for (let f = 0; f < 5; f++) for (let k = 0; k < 3; k++) BONES.push({ a: 1 + f * 4 + k, b: 2 + f * 4 + k, half: WIDTHS[f][k] });
const PALM = [0, 1, 2, 5, 9, 13, 17];
const KNUCKLES = [5, 9, 13, 17];

// sizes on a real hand, in cm (the tracker says how many pixels a cm of each hand takes)
const PALM_GROW = 0.5; // the palm's outline lies this far outside the joints round it
const WRIST_HALF = 2.6; // half the width of a wrist
/** How far outside a finger's own width a pixel labelled skin still belongs to it. Not more: the labels round off
 *  the gaps between fingers (to them a gap under a centimetre and a half is hand), and what is in a gap is a face. */
const FINGER_EDGE = 0.35;
const FINGER_REACH = 1.4; // the widest a finger is taken to be, from its bone: what "beside the hand" starts after
const PALM_REACH = 1.6; // the same, round the palm
// the forearm's strip: half its width at the wrist and at its far end, and its length
const ARM = { half: 3.3, wide: 4.6, long: 22 }; // where the labels can be believed
const ARM_TIGHT = { half: 2.9, wide: 2.9, long: 12 }; // and where they cannot: no wider than a wrist, and not far
const PALM_LONG = 9.5; // wrist to the middle knuckle: what the forearm's foreshortening is judged by
/** A hand this many times further from the camera than a head it crosses is behind that head (somebody else's, at the
 *  back of the room). Both distances are only known from sizes, a small hand reads as a far one, and the wearer's
 *  own hand is never far behind their face: so it takes a lot. */
const BEHIND = 1.6;
/** Of the places sampled on a hand, how many the segmenter must call body skin for the hand to be shown at all. */
const AGREE = 0.3;
/** Of the face that shows beside a hand, how much the segmenter may call body skin and still be believed there. */
const CONFUSED = 0.12;

const BACKGROUND = 0, HAIR = 1, SKIN = 2, FACE_SKIN = 3, CLOTHES = 4, OTHER = 5;
const canvas = () => document.createElement('canvas');

/** How far the point (x, y) is from the line a-b. */
function fromLine(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - dx * u, y - ay - dy * u);
}

export class Hands {
  constructor() {
    this.matte = canvas(); this.mctx = this.matte.getContext('2d'); // where the real picture is put back (alpha)
    this.part = canvas(); this.pctx = this.part.getContext('2d');
    /** The labels as small pictures to cut zones with, a set per labelling in this frame (see _labels). */
    this.pictures = new Map();
    this.pool = [];
    this.w = 0; this.h = 0;
    /** What the last frame did, for the tests: hands found, hands shown (`tight`: of those, by their shape alone),
     *  and why the others were not. */
    this.report = { found: 0, shown: 0, tight: 0, behind: 0, doubted: 0, asked: [] };
  }

  resize(w, h) {
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    for (const c of [this.matte, this.part]) { c.width = w; c.height = h; }
  }

  /**
   * Work out where hands are in front, for the frame these tracks were read from.
   * @param {import('../tracking/headTracker.js').Track[] & { hands?: object[] | null, segments?: object | null }} tracks
   * @returns {boolean} whether there is anything to draw
   */
  build(tracks) {
    const { w, h, mctx, pctx } = this;
    const hands = tracks.hands;
    this.report = { found: hands?.length ?? 0, shown: 0, tight: 0, behind: 0, doubted: 0, asked: [] };
    if (!hands?.length || !w) return false;
    // the labels of the picture stand in for a hand that has no close-up
    const box = tracks.segments?.box ?? { x: 0, y: 0, wide: w, high: h };
    const whole = tracks.segments ? { ...tracks.segments, x: box.x, y: box.y, wide: box.wide, high: box.high } : null;

    const shown = [];
    for (const hand of hands) {
      const seg = hand.seg ?? whole;
      // without the labels there is no second opinion: not shown
      if (!seg) { this.report.doubted++; continue; }
      const p = hand.px, cm = hand.pxPerCm;
      const X = (i) => p[i * 2], Y = (i) => p[i * 2 + 1];
      const label = (x, y) => {
        const i = Math.floor(((x - seg.x) / seg.wide) * seg.w), j = Math.floor(((y - seg.y) / seg.high) * seg.h);
        return i < 0 || j < 0 || i >= seg.w || j >= seg.h ? -1 : seg.classes[j * seg.w + i];
      };
      // ---- behind a head it crosses? (somebody else's hand at the back of the room)
      const crossed = tracks.filter((t) => Math.hypot(t.cx - hand.cx, t.cy - hand.cy) < 1.1 * t.sizePx + hand.reach);
      if (crossed.some((t) => hand.z > -t.pos.z * BEHIND)) { this.report.behind++; continue; }

      // ---- does the segmenter see body skin there? bone by bone, and for the hand as a whole
      let agree = 0, asked = 0;
      const sure = [];
      for (const bone of BONES) {
        const { a, b } = bone;
        let skin = 0;
        for (let s = 0; s < 5; s++) {
          const u = (s + 0.5) / 5;
          if (label(X(a) + (X(b) - X(a)) * u, Y(a) + (Y(b) - Y(a)) * u) === SKIN) skin++;
        }
        agree += skin; asked += 5;
        if (skin >= 3) sure.push(bone);
      }
      let px0 = 0, py0 = 0;
      for (const i of PALM) { px0 += X(i); py0 += Y(i); }
      px0 /= PALM.length; py0 /= PALM.length;
      for (const i of PALM) {
        for (const u of [0.35, 0.7]) {
          const l = label(px0 + (X(i) - px0) * u, py0 + (Y(i) - py0) * u);
          if (l === SKIN) agree++;
          asked++;
        }
      }
      if (agree < AGREE * asked) { this.report.doubted++; continue; }

      // ---- the forearm: from the wrist, away from the knuckles
      let kx0 = 0, ky0 = 0;
      for (const i of KNUCKLES) { kx0 += X(i); ky0 += Y(i); }
      kx0 /= 4; ky0 /= 4;
      let dx = X(0) - kx0, dy = Y(0) - ky0;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len; dy /= len;
      // a hand pointing at the camera has its arm behind it: as short in the picture as the palm is
      const seen = Math.min(1.1, Math.max(0.2, Math.hypot(X(0) - X(9), Y(0) - Y(9)) / (PALM_LONG * cm)));
      // the palm: the joints round it, and the two sides of the wrist (the tracker gives only its middle)
      const outline = hull([
        ...PALM.map((i) => [X(i), Y(i)]),
        [X(0) - dy * WRIST_HALF * cm, Y(0) + dx * WRIST_HALF * cm], [X(0) + dy * WRIST_HALF * cm, Y(0) - dx * WRIST_HALF * cm],
      ]);

      // ---- can the labels tell this hand from the face behind it? Only if they still call the face a face where
      // the hand is not
      const beside = (x, y) => {
        const far = (FINGER_REACH + 1) * cm;
        for (const { a, b } of BONES) if (fromLine(x, y, X(a), Y(a), X(b), Y(b)) < far) return false;
        for (const i of PALM) if (fromLine(x, y, px0, py0, X(i), Y(i)) < far + PALM_REACH * cm) return false;
        return fromLine(x, y, X(0), Y(0), X(0) + dx * ARM.long * cm * seen, Y(0) + dy * ARM.long * cm * seen) > (ARM.wide + 1) * cm;
      };
      const believed = crossed.every((t) => {
        let face = 0, skin = 0;
        const ask = (x, y) => {
          if (!beside(x, y)) return;
          const l = label(x, y);
          if (l === FACE_SKIN) face++; else if (l === SKIN) skin++;
        };
        if (t.landmarks) for (const lm of t.landmarks) ask(lm.x * w, lm.y * h);
        else if (t.faceOutline) for (const [x, y] of t.faceOutline) ask(x, y);
        // a head with no face to ask (in profile, followed from the body, lost): not believed
        this.report.asked.push({ face, skin });
        return face + skin >= (t.landmarks ? 16 : 6) && skin <= CONFUSED * (face + skin);
      });
      if (!believed) this.report.tight++;
      shown.push({ hand, seg, sure, outline, X, Y, dx, dy, seen, believed, crossed });
    }
    this.report.shown = shown.length;
    if (!shown.length) return false;

    const round = (ctx) => { ctx.lineCap = ctx.lineJoin = 'round'; ctx.fillStyle = ctx.strokeStyle = '#fff'; };
    const palm = (ctx, outline, grow) => {
      ctx.beginPath();
      outline.forEach(([x, y], n) => (n ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fill();
      if (grow > 0) { ctx.lineWidth = 2 * grow; ctx.stroke(); }
    };
    mctx.globalCompositeOperation = 'source-over';
    mctx.clearRect(0, 0, w, h);
    this.pictures.clear();

    for (const { hand, seg, sure, outline, X, Y, dx, dy, seen, believed, crossed } of shown) {
      const cm = hand.pxPerCm;
      const pictures = this._labels(seg);
      // each piece is made inside its labelling's part of the picture, cut by the labels, then added to the matte
      const cut = (zone, labels) => {
        pctx.save();
        pctx.beginPath(); pctx.rect(seg.x, seg.y, seg.wide, seg.high); pctx.clip();
        pctx.globalCompositeOperation = 'source-over';
        pctx.clearRect(seg.x, seg.y, seg.wide, seg.high);
        zone();
        pctx.globalCompositeOperation = 'destination-in';
        pctx.imageSmoothingEnabled = true;
        pctx.drawImage(labels, seg.x, seg.y, seg.wide, seg.high);
        pctx.restore();
        mctx.drawImage(this.part, seg.x, seg.y, seg.wide, seg.high, seg.x, seg.y, seg.wide, seg.high);
      };

      // inside the outline of a face the hand crosses, nothing is the background: a pixel called that is a face the
      // labels missed, or a sleeve they do not know. Never shown there
      const noFaces = () => {
        pctx.globalCompositeOperation = 'destination-out';
        pctx.fillStyle = '#fff';
        for (const t of crossed) {
          pctx.beginPath();
          if (t.landmarks) hull(t.landmarks.map((lm) => [lm.x * w, lm.y * h])).forEach(([x, y], n) => (n ? pctx.lineTo(x, y) : pctx.moveTo(x, y)));
          else pctx.arc(t.cx, t.cy, 0.8 * t.sizePx, 0, Math.PI * 2);
          pctx.fill();
        }
        pctx.globalCompositeOperation = 'source-over';
      };

      // ---- the forearm: a strip from the wrist, widening up the arm and fading out, since where the arm ends is a
      // guess. Shown where the labels say skin or clothes (a sleeve), and, outside the faces, where they say nothing
      const strip = () => {
        const { half, wide, long } = believed ? ARM : ARM_TIGHT;
        // (started a little inside the palm, so no seam is left at the wrist)
        const x0 = X(0) - dx * 1.5 * cm, y0 = Y(0) - dy * 1.5 * cm;
        const x1 = X(0) + dx * long * cm * seen, y1 = Y(0) + dy * long * cm * seen;
        const fade = pctx.createLinearGradient(x0, y0, x1, y1);
        fade.addColorStop(0, 'rgba(255,255,255,1)');
        fade.addColorStop(0.55, 'rgba(255,255,255,1)');
        fade.addColorStop(1, 'rgba(255,255,255,0)');
        pctx.fillStyle = fade;
        pctx.beginPath();
        pctx.moveTo(x0 - dy * half * cm, y0 + dx * half * cm);
        pctx.lineTo(x1 - dy * wide * cm, y1 + dx * wide * cm);
        pctx.lineTo(x1 + dy * wide * cm, y1 - dx * wide * cm);
        pctx.lineTo(x0 + dy * half * cm, y0 - dx * half * cm);
        pctx.closePath();
        pctx.fill();
      };
      // (labels that cannot be believed decide nothing inside a face: there the strip stops at the faces)
      if (believed) cut(strip, pictures.sleeve);
      cut(() => { strip(); noFaces(); }, pictures.arm);

      // ---- the hand's own shape: the palm and the fingers, as wide as a hand is
      if (believed) {
        // everything within reach of the bones and the palm that is labelled skin: the labels give the edge
        cut(() => {
          round(pctx);
          for (const { a, b, half } of BONES) {
            pctx.lineWidth = 2 * (half + FINGER_EDGE) * cm;
            pctx.beginPath(); pctx.moveTo(X(a), Y(a)); pctx.lineTo(X(b), Y(b)); pctx.stroke();
          }
          palm(pctx, outline, PALM_REACH * cm);
        }, pictures.skin);
        // and the palm and the bones they call skin (a finger hooked behind a jaw is not in front), drawn thin, to
        // fill what the labels leave out of a hand (a ring, a shadow): anything they do not call face or hair,
        // and inside a face not the background either
        const shape = () => {
          round(pctx);
          palm(pctx, outline, 0);
          for (const { a, b, half } of sure) {
            pctx.lineWidth = 2 * half * cm * 0.75;
            pctx.beginPath(); pctx.moveTo(X(a), Y(a)); pctx.lineTo(X(b), Y(b)); pctx.stroke();
          }
        };
        cut(shape, pictures.worn);
        cut(() => { shape(); noFaces(); }, pictures.solid);
      } else {
        // the labels cannot be believed: the shape is all there is
        round(mctx);
        palm(mctx, outline, PALM_GROW * cm);
        for (const { a, b, half } of BONES) {
          mctx.lineWidth = 2 * half * cm;
          mctx.beginPath(); mctx.moveTo(X(a), Y(a)); mctx.lineTo(X(b), Y(b)); mctx.stroke();
        }
      }
    }
    return true;
  }

  /**
   * A labelling as small pictures to cut zones with, each solid where a pixel has one of some labels:
   *   skin    body skin
   *   sleeve  body skin or clothes
   *   worn    body skin, clothes or "other" (a ring, a watch)
   *   arm     body skin, clothes or the background: what may be a forearm. A sleeve is clothes when the model knows
   *           it for one and background when it does not. Not "other": that is a cap or glasses too, and the strip
   *           showed a piece of the cap
   *   solid   anything but face skin and hair
   */
  _labels(seg) {
    let made = this.pictures.get(seg);
    if (made) return made;
    // (the canvases are kept from frame to frame: one set for each labelling in use at once)
    made = (this.pool[this.pictures.size] ??= { skin: canvas(), sleeve: canvas(), worn: canvas(), arm: canvas(), solid: canvas() });
    const { classes, w: sw, h: sh } = seg;
    const is = {
      skin: (c) => c === SKIN,
      sleeve: (c) => c === SKIN || c === CLOTHES,
      worn: (c) => c === SKIN || c === CLOTHES || c === OTHER,
      arm: (c) => c === SKIN || c === CLOTHES || c === BACKGROUND,
      solid: (c) => c !== FACE_SKIN && c !== HAIR,
    };
    for (const name in is) {
      const c = made[name], test = is[name];
      if (c.width !== sw || c.height !== sh) { c.width = sw; c.height = sh; }
      const ctx = c.getContext('2d');
      const image = ctx.createImageData(sw, sh);
      const d = image.data;
      for (let i = 0, o = 3; i < classes.length; i++, o += 4) d[o] = test(classes[i]) ? 255 : 0;
      ctx.putImageData(image, 0, 0);
    }
    this.pictures.set(seg, made);
    return made;
  }

  /**
   * Put the real picture back where build() found hands in front.
   * @param {CanvasRenderingContext2D} out the finished picture (mirrored already, if it is)
   * @param {CanvasImageSource} frame this frame, untouched
   * @param {string} filter the look the picture was drawn with
   */
  draw(out, frame, filter = 'none') {
    const { pctx, w, h } = this;
    pctx.globalCompositeOperation = 'copy';
    pctx.drawImage(this.matte, 0, 0);
    pctx.globalCompositeOperation = 'source-in';
    if (filter !== 'none') pctx.filter = filter;
    pctx.drawImage(frame, 0, 0, w, h);
    pctx.filter = 'none';
    pctx.globalCompositeOperation = 'source-over';
    out.drawImage(this.part, 0, 0);
  }

  /** For a layer on a flat colour: the colour again where a hand is in front, so the hand of the original shows. */
  punch(out, color) {
    const { pctx, w, h } = this;
    pctx.globalCompositeOperation = 'copy';
    pctx.drawImage(this.matte, 0, 0);
    pctx.globalCompositeOperation = 'source-in';
    pctx.fillStyle = color;
    pctx.fillRect(0, 0, w, h);
    pctx.globalCompositeOperation = 'source-over';
    out.drawImage(this.part, 0, 0);
  }
}
