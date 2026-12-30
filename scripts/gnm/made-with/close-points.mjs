// Writes src/tracking/closePoints.js: which of Google's 729 landmarks the head is fitted to, and where the face
// points of MediaPipe that have no place in points.json sit on it. Run by hand:
//   node close-points.mjs <glr metadata.json> <vertex joints: 4 bytes a vertex, the neck first> <canonical mesh: 468 x 3 numbers, JSON>
import { readFile, writeFile } from 'node:fs/promises';
import { parseHead } from '../../../src/masks/gnmHead.js';

const root = new URL('../../../', import.meta.url);
const [meta, joints, canonical] = process.argv.slice(2);
const head = parseHead(await readFile(new URL('public/models/gnm-head.bin', root)));
const glr = JSON.parse(await readFile(meta, 'utf8')).signatures[0].tasks[0].landmarks.landmark_indices;
const skinning = await readFile(joints);
const mesh = JSON.parse(await readFile(canonical, 'utf8'));
const { positions: p, triangles: t, part } = head;

// a landmark on the neck goes with the neck, one on an eyeball or the tongue with those: not the head's own
const used = glr.map((v, i) => [i, v]).filter(([, v]) => part[v] === 0 && skinning[v * 4] <= 2);
// the ring round each iris (its middle is where the eye looks)
const iris = [1, 2].map((e) => glr.map((v, i) => [i, v]).filter(([, v]) => part[v] === 1 && head.eye[v] === e).map(([i]) => i));

// the head's outside, for the points that have no place yet: the nearest vertex that faces the same way
const n = new Float32Array(p.length);
for (let f = 0; f < t.length; f += 3) {
  const [a, b, c] = [t[f] * 3, t[f + 1] * 3, t[f + 2] * 3];
  const u = [0, 1, 2].map((k) => p[b + k] - p[a + k]), v = [0, 1, 2].map((k) => p[c + k] - p[a + k]);
  const m = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  for (const j of [a, b, c]) for (let k = 0; k < 3; k++) n[j + k] += m[k];
}
const have = new Set(head.pointIndex), extra = [];
let worst = 0;
for (let i = 0; i < 468; i++) {
  if (have.has(i)) continue;
  const q = [mesh[i * 3], mesh[i * 3 + 1], mesh[i * 3 + 2]];
  let best = Infinity, at = 0;
  for (let v = 0; v < head.vertices; v++) {
    if (part[v] !== 0) continue;
    const d = (p[v * 3] - q[0]) ** 2 + (p[v * 3 + 1] - q[1]) ** 2 + (p[v * 3 + 2] - q[2]) ** 2;
    const out = n[v * 3] * (q[0]) + n[v * 3 + 1] * (q[1] + 1) + n[v * 3 + 2] * (q[2] + 3);
    if (d < best && out > 0) { best = d; at = v; }
  }
  worst = Math.max(worst, Math.sqrt(best));
  extra.push([i, at]);
}
const lines = (a, per = 24) => { const out = []; for (let i = 0; i < a.length; i += per) out.push('  ' + a.slice(i, i + per).join(', ') + ','); return out.join('\n'); };
await writeFile(new URL('src/tracking/closePoints.js', root), `// Google's landmark model (GLR, https://huggingface.co/google/glr-v4, Apache 2.0) gives 729 points, each a vertex of
// the GNM head. Made by scripts/gnm/made-with/close-points.mjs; not edited by hand.

/** How many points the model answers with. */
export const LANDMARKS = 729;

/** The ones the head is fitted to: its skin, without the neck, the eyeballs and the tongue, which move by themselves. */
export const CLOSE_INDEX = Uint16Array.from([
${lines(used.map(([i]) => i))}
]);

/** ... and the vertex of the head each of those is. */
export const CLOSE_VERTEX = Uint16Array.from([
${lines(used.map(([, v]) => v), 20)}
]);

/** The ring of points round each iris: the wearer's left eye, then the right. */
export const CLOSE_IRIS = ${JSON.stringify(iris)};

/** MediaPipe's face points with no place in points.json (the outline and the jaw's edge): [point, vertex]. */
export const EXTRA_POINTS = [
${lines(extra.map((e) => `[${e.join(', ')}]`), 10)}
];
`);
console.log(used.length, 'points, irises', iris.map((r) => r.length), 'extra', extra.length, 'furthest', worst.toFixed(2), 'cm');
