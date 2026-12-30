// The head the Second Skin is made of: Google's GNM head (https://github.com/google/GNM, Apache 2.0), cut down to
// one file by scripts/make-head.mjs. Read here into plain arrays; nothing in this file draws anything.
//
// Everything is in the tool's head space (cm; +X the wearer's left, +Y up, +Z out of the face: canonical.js).
import { fetchCached } from '../files.js';

/**
 * @param {ArrayBuffer | Uint8Array} bytes public/models/gnm-head.bin
 * @returns the head: `positions` (3 a vertex), `triangles` and the `ranges` of them that are skin, what joins the
 *   skin to the inside, eyes, the clear fronts of the eyes and the mouth; `part`, `eye` and `cover` (how much of a
 *   mask it is, 0 to 255) per vertex; the face `shapes` and the `expressions`
 */
export function parseHead(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  // (a copy that starts on a 4-byte line, whatever it was cut out of)
  const buf = u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength ? u8.buffer : u8.slice().buffer;
  const lead = new DataView(buf);
  if (lead.getUint32(0, true) !== 0x484d4e47) throw new Error('not a head file');
  const jsonLength = lead.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 12, jsonLength)));
  const start = 12 + jsonLength;
  const types = { Float32Array, Uint16Array, Int16Array, Uint8Array, Uint32Array };
  const a = {};
  for (const [name, { type, offset, length }] of Object.entries(header.arrays)) a[name] = new types[type](buf, start + offset, length);
  return { vertices: header.vertices, shapeCount: header.shapes, names: header.expressions, ranges: header.ranges, ...a };
}

let loading = null;
/** The head, fetched once (4 MB) and kept on the device with the other big files. */
export function loadHead(onProgress) {
  return (loading ??= fetchCached(['models/gnm-head.bin'], { key: 'models/gnm-head.bin?v=3', onProgress })
    .then(parseHead)
    .catch((err) => { loading = null; throw err; }));
}

/** The tracker's 52 expression scores, by the name of the expression of this head each one drives. */
export const SCORES = {
  jawOpen: ['jaw_drop'], jawLeft: ['jaw_sideways_left'], jawRight: ['jaw_sideways_right'], jawForward: ['jaw_thrust'],
  mouthSmileLeft: ['lip_corner_puller_l'], mouthSmileRight: ['lip_corner_puller_r'],
  mouthFrownLeft: ['lip_corner_depressor_l'], mouthFrownRight: ['lip_corner_depressor_r'],
  mouthDimpleLeft: ['dimpler_l'], mouthDimpleRight: ['dimpler_r'], mouthStretchLeft: ['lip_stretcher_l'], mouthStretchRight: ['lip_stretcher_r'],
  mouthPressLeft: ['lip_pressor_l'], mouthPressRight: ['lip_pressor_r'], mouthPucker: ['lip_pucker_l', 'lip_pucker_r'],
  mouthFunnel: ['lip_funneler_lb', 'lip_funneler_lt', 'lip_funneler_rb', 'lip_funneler_rt'], mouthLeft: ['mouth_left'], mouthRight: ['mouth_right'],
  mouthRollLower: ['lip_suck_lb', 'lip_suck_rb'], mouthRollUpper: ['lip_suck_lt', 'lip_suck_rt'],
  mouthShrugLower: ['chin_raiser_b'], mouthShrugUpper: ['chin_raiser_t'],
  mouthLowerDownLeft: ['lower_lip_depressor_l'], mouthLowerDownRight: ['lower_lip_depressor_r'],
  mouthUpperUpLeft: ['upper_lip_raiser_l'], mouthUpperUpRight: ['upper_lip_raiser_r'],
  mouthClose: ['lips_toward'], noseSneerLeft: ['nose_wrinkler_l'], noseSneerRight: ['nose_wrinkler_r'], cheekPuff: ['cheek_puff_l', 'cheek_puff_r'],
  cheekSquintLeft: ['cheek_raiser_l'], cheekSquintRight: ['cheek_raiser_r'], eyeBlinkLeft: ['eyes_closed_l'], eyeBlinkRight: ['eyes_closed_r'],
  eyeSquintLeft: ['lid_tightener_l'], eyeSquintRight: ['lid_tightener_r'], eyeWideLeft: ['upper_lid_raiser_l'], eyeWideRight: ['upper_lid_raiser_r'],
  browDownLeft: ['brow_lowerer_l'], browDownRight: ['brow_lowerer_r'], browInnerUp: ['inner_brow_raiser_l', 'inner_brow_raiser_r'],
  browOuterUpLeft: ['outer_brow_raiser_l'], browOuterUpRight: ['outer_brow_raiser_r'],
  // (the lids follow the look; the eyeballs are turned in skin.js)
  eyeLookDownLeft: ['eyes_look_down_l'], eyeLookDownRight: ['eyes_look_down_r'], eyeLookUpLeft: ['eyes_look_up_l'], eyeLookUpRight: ['eyes_look_up_r'],
  eyeLookOutLeft: ['eyes_look_left_l'], eyeLookInRight: ['eyes_look_left_r'], eyeLookInLeft: ['eyes_look_right_l'], eyeLookOutRight: ['eyes_look_right_r'],
};

/**
 * The expression of this head that the tracker's scores stand for.
 * @param {string[]} names the head's expressions
 * @param {Record<string, number>} blend scores by name
 * @param {Float32Array} out one weight per expression
 */
export function fromScores(names, blend, out) {
  out.fill(0);
  for (const key in SCORES) {
    const v = blend[key];
    if (!(v > 0)) continue;
    for (const n of SCORES[key]) { const i = names.indexOf(n); if (i >= 0 && v > out[i]) out[i] = Math.min(1, v); }
  }
  return out;
}

/**
 * The other way round: the tracker's scores that an expression of this head stands for, for the masks that go by
 * them, when the head was read and the scores were not (a profile).
 * @param {string[]} names the head's expressions
 * @param {ArrayLike<number>} expr one weight per expression
 * @returns {{ categoryName: string, score: number }[]} as MediaPipe gives them
 */
export function toScores(names, expr) {
  return Object.entries(SCORES).map(([categoryName, list]) => {
    let sum = 0;
    for (const n of list) sum += expr[names.indexOf(n)] ?? 0;
    return { categoryName, score: sum / list.length };
  });
}
