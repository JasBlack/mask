// The outline of a face in the picture, as far out as the skin of the face goes. The fill under a mask that lies on the
// face (`Stage._rim`) and the paint of its hair and beard (`Cover.skin`) are both drawn from it.
import { FACE_OVAL } from '../tracking/canonical.js';

// RIM: how far out, as a share of the way from the middle of the face; RIM_INNER the inside of a ring. Turned away from
// the lens it reaches up to RIM_CHIN further toward the chin: none of it while the face looks at the lens within the first
// of RIM_TURN (the cosine of the angle between the two), all of it past the second. And the same way, by up to
// RIM_EAR, toward the ear that comes into view (away from the tip of the nose, face point 4)
const RIM = 1.04, RIM_CHIN = 0.06, RIM_EAR = 0.06, RIM_TURN = [0.9, 0.6], CHIN = 152, NOSE = 4;
export const RIM_INNER = 0.8;
// how squarely a head has to face the lens for MediaPipe's outline to count beside the fitted head's: from the first it
// begins to, at the second it does fully
const RIM_OTHER = [0.78, 0.9];
const eased = (x) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };

/** The outline (and the chin and the nose) part of the way from one reading of a face to another. */
function blended(a, b, k) {
  const out = [];
  for (const i of [...FACE_OVAL, CHIN, NOSE]) out[i] = { x: a[i].x + (b[i].x - a[i].x) * k, y: a[i].y + (b[i].y - a[i].y) * k };
  return out;
}

/**
 * The readings of a face whose outlines together take in all of it, the best first; none for a head without face points
 * or one followed from behind (there the outline of the face lies across the neck).
 * With the head fitted to Google's points there are two, that head's and MediaPipe's. Facing the lens MediaPipe's
 * reaches further round the jaw, and what is between them is face; turned away it reads the turn differently and stood
 * out past the nose as a fin. So it counts for less the more the head is turned.
 */
export function readings(t) {
  const own = t.landmarks, other = t.close?.mesh;
  if (!own || (t.close && t.facing < 0)) return [];
  if (!other) return [own];
  const share = eased((t.facing - RIM_OTHER[0]) / (RIM_OTHER[1] - RIM_OTHER[0]));
  return share > 0 ? [other, blended(other, own, share)] : [other];
}

/**
 * One of them as points in a picture w wide and h high: [[x, y], ...] in order round the face.
 * Turned away from the lens the underside of the jaw comes into view, and there the face points end before the skin does:
 * the more the head is turned, the further it reaches toward the chin. Not from the front, where a fill would stand
 * under the chin as a flat band. (The head fitted to Google's points reaches both: there the longer fill stood out under
 * the chin as a spike.) And, turned, toward the ear on the side that is seen, away from the nose: the mask has no ears,
 * and ends a few pixels before the ear does.
 * @param {number} [k] a fixed share of the way out instead (RIM_INNER)
 */
export function outline(lm, t, w, h, k = 0) {
  let cx = 0, cy = 0;
  for (const i of FACE_OVAL) { cx += lm[i].x; cy += lm[i].y; }
  cx = (cx / FACE_OVAL.length) * w; cy = (cy / FACE_OVAL.length) * h;
  const turned = t.close ? 0 : eased((RIM_TURN[0] - t.facing) / (RIM_TURN[0] - RIM_TURN[1]));
  const toward = (x, y) => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
  const [ux, uy] = toward(lm[CHIN].x * w - cx, lm[CHIN].y * h - cy), [bx, by] = toward(cx - lm[NOSE].x * w, cy - lm[NOSE].y * h);
  return FACE_OVAL.map((i) => {
    const dx = lm[i].x * w - cx, dy = lm[i].y * h - cy, l = Math.hypot(dx, dy) || 1;
    const down = Math.max(0, (dx * ux + dy * uy) / l), back = Math.max(0, (dx * bx + dy * by) / l);
    const out = k || RIM + turned * (RIM_CHIN * down * down + RIM_EAR * back * back);
    return [cx + dx * out, cy + dy * out];
  });
}
