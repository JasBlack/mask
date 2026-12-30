// "Second Skin": a head that sits on the wearer's own face, not near it. It is Google's GNM head (gnmHead.js): a
// whole head with eyes, teeth and a tongue, which can take any face's shape and 68 expressions. Every frame it is
// pulled onto the face points of that frame (skinFit.js), so it has the wearer's own proportions, its lips are where
// the wearer's lips are, and it stays on the face while the head turns.
//
// It ships as bare geometry with no skin of its own; here it is one colour of the wearer's choosing, with a soft
// shine so the form reads. It is the base a closer mask can be made on: anything modelled on this head's surface
// follows the face the same way.
//
// The mask is the face, not the head (`cover` in gnm-head.bin): whole over the face, thinning out to nothing round
// it, because the skull would sit inside the wearer's hair and nothing follows the ears or the neck. Its eyes and
// mouth are its own (`drawn`), or holes the wearer's own show through (`cut`): the skin's edge at the lids and the
// lips is where the wearer's are, so the holes are too.
//
// Its head (4 MB) is not part of what everybody loads: `load()` fetches it the first time the mask is chosen.
import * as THREE from 'three';
import { loadHead, fromScores } from './gnmHead.js';
import { SkinModel, SkinFit } from './skinFit.js';
import { spread } from './closeFit.js';
import { buildTentacles, createTentacles, K as POINTS } from './tentacles.js';
import { HEAD_PROXY } from '../tracking/canonical.js';

const LOOK_SIDE = 28 * Math.PI / 180; // how far an eye turns to the side at a full score, and up or down
const LOOK_UP = 20 * Math.PI / 180;
const THICK = 0.2; // cm: the skin lies this far off the face it was fitted to, as a real mask would. It hides the rim of
// the real face where the fitted one is a millimetre or two short (the jaw, which no face point pins down)
// ... but not at the lids and the lips: there the skin's edge is the opening, and a thick edge closes it. The edge of
// a lid faces straight down (or up), so 2 mm on each took the eye from 8 mm open to under 5 and laid the lips over
// each other (the owner, 0.9.0: "gives me squinty eyes"). The thickness comes in over this far from each opening, cm
const LID_THIN = 1.2;
const LIP_THIN = 1.5;
// Where the lips meet: vertices that lie this close with the mouth shut (cm), and how far round them the skin goes along.
const SEAM = 0.16;
const SEAM_WIDE = 0.8;
// Lips less than SHUT apart are shut, more than PARTED apart are left as they are (cm).
const SHUT = 0.1;
const PARTED = 0.24;
// Where the holes of the ears are (lowest, highest, back, front), and how far round them the skin is laid flat, cm
const EAR = [-2.6, 4.2, -6.2, -3];
const EAR_WIDE = 0.9;
// An eye is turned until its pupil lies on the wearer's own, as the tracker's iris points give it: no further than
// this (radians: to the side, up, down), and easing in over EYE_EASE seconds, because an iris point trembles by a
// pixel. Until 0.9.1 the eyes went by the tracker's look scores alone, 20 degrees at most: with the camera below the
// face and the wearer looking at the screen the lids came down further than the eye turned, and half the iris was
// under the lid.
const EYE_SIDE = 40 * Math.PI / 180;
const EYE_UP = 30 * Math.PI / 180;
const EYE_DOWN = 38 * Math.PI / 180;
const EYE_EASE = 0.045;
const IRIS = [473, 468]; // the tracker's point at the middle of each iris: the wearer's left eye, then the right
const LEARN_FOR = 900; // frames the shape of the face is gathered from; after that it is known and held
// colours of what is not skin, by part (gnm-head.bin): white of the eye, iris, pupil, clear front, teeth, gums,
// tongue, inside of the mouth, the socket behind an eye. Skin is 1: the material's own colour. (Light, not what is
// seen: a fifth of the light is already a mid grey.)
const PARTS = [[1, 1, 1], [0.8, 0.79, 0.76], [0.045, 0.03, 0.022], [0.003, 0.003, 0.003], [0, 0, 0], [0.78, 0.76, 0.68], [0.3, 0.07, 0.08], [0.36, 0.09, 0.1], [0.03, 0.008, 0.01], [0.05, 0.02, 0.02]];

// ---- a beard of living tentacles (tentacles.js), for a wearer whose own beard the mask's face does not cover
// The line of the jaw on the head at rest, from the chin to under one ear (head space, cm; the other side mirrors it)
const JAW = [[0, -9.0, 4.2], [1.8, -8.7, 3.9], [3.3, -7.3, 3.2], [4.8, -6.0, 2.1], [6.0, -4.8, 0.0]];
// Three rows of them: how many, how far in toward the middle each row is, and how far down and back from the jaw
const ROWS = [[13, 1, 0, 0], [10, 0.74, -0.7, -1.7], [7, 0.5, -1.0, -3.3]];
const BEARD_LOOKS = {
  tube: { roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3 },
  sucker: { roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.15 },
};
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** A random number source that gives the same beard every time. */
function dice(seed) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Where on the head each tentacle of the beard grows from: the vertex of the mask's own skin nearest each place. */
function jawRoots(head) {
  const P = head.positions, V = head.vertices, out = [];
  const at = (u) => {
    const a = Math.min(0.9999, Math.abs(u)) * (JAW.length - 1), k = Math.floor(a), f = a - k;
    return [Math.sign(u) * (JAW[k][0] + (JAW[k + 1][0] - JAW[k][0]) * f), JAW[k][1] + (JAW[k + 1][1] - JAW[k][1]) * f, JAW[k][2] + (JAW[k + 1][2] - JAW[k][2]) * f];
  };
  ROWS.forEach(([n, inward, dy, dz], row) => {
    for (let j = 0; j < n; j++) {
      const u = (-1 + (2 * j) / (n - 1)) * 0.97, [x, y, z] = at(u);
      const want = [x * inward, y + dy, z + dz];
      let vertex = -1, near = Infinity;
      for (let i = 0; i < V; i++) {
        if (head.part[i] !== 0 || head.cover[i] !== 255) continue;
        const d = (P[i * 3] - want[0]) ** 2 + (P[i * 3 + 1] - want[1]) ** 2 + (P[i * 3 + 2] - want[2]) ** 2;
        if (d < near) { near = d; vertex = i; }
      }
      out.push({ vertex, u, row });
    }
  });
  return out;
}

/** The beard's tentacles at rest. Their skin is white: the material gives them the mask's colour (see `tint`). */
function beardSpecs(head, roots) {
  const P = head.positions, rand = dice(7), white = new THREE.Color(1, 1, 1);
  return roots.map(({ vertex, u, row }, i) => {
    const side = Math.abs(u), th = u * 80 * Math.PI / 180;
    const outward = new THREE.Vector3(Math.sin(th), 0, Math.cos(th)), lat = new THREE.Vector3(Math.cos(th), 0, -Math.sin(th));
    // (a little inside the skin, so it grows out of it)
    const root = new THREE.Vector3(P[vertex * 3], P[vertex * 3 + 1], P[vertex * 3 + 2]).addScaledVector(outward, -0.35).add(new THREE.Vector3(0, 0.3, 0));
    const length = (23 - 8 * side ** 1.3 - 2.2 * row) * (0.88 + 0.24 * rand());
    const roll = 1.2 + 0.9 * rand(), wave = 0.3 + 0.22 * rand(), turns = 13 + 7 * rand(), phase = rand() * 6.28;
    const tip = 0.5 + 0.12 * rand();
    return {
      root, dir: outward.clone().multiplyScalar(0.55 - 0.15 * row).add(new THREE.Vector3(0, -1, 0)).normalize(), axis: lat,
      length,
      // a slow wave all the way down; the tip rolls in on itself
      curl: (t) => 0.05 * Math.sin(t * turns * 0.5 + phase) + roll * ramp(0.5, 1, t) * 0.55,
      lean: (t) => wave * Math.sin(t * turns + phase),
      r0: 1.55 - 0.18 * row + (rand() - 0.5) * 0.3, rTip: 0.13, power: 0.75, flare: -0.45,
      color: white, tipColor: new THREE.Color(tip, tip, tip), rootColor: white,
      glow: white, glowAmount: 0.8 + 0.4 * rand(), stripe: rand() * 6.28, stripeWidth: 0.11, dashes: rand() < 0.35 ? 0 : 4 + Math.floor(rand() * 6), bulge: 0.1,
      suckers: i % 3 === 0 ? 6 : 0, suckerSize: 0.3, suckerGlow: 0.5,
      stiff0: 0.7, stiff1: 0.3, gravity: 0.3, writhe: 0.55 + 0.35 * rand(), damp: 0.93, collide: true,
    };
  });
}

let shared = null; // the head, once fetched: what every copy of the mask is made from

function prepare(head) {
  const V = head.vertices;
  // (the fourth number is how much of a mask the vertex is: the skin thins out round the face)
  const colors = new Float32Array(V * 4);
  for (let i = 0; i < V; i++) { colors.set(PARTS[head.part[i]], i * 4); colors[i * 4 + 3] = (head.cover[i] / 255) * (head.part[i] === 0 ? 1 - behindEar(head.positions, i * 3) : 1); }
  const eyes = [1, 2].map((e) => { const list = []; for (let i = 0; i < V; i++) if (head.eye[i] === e) list.push(i); return Uint16Array.from(list); });
  const skinVertices = [];
  for (let i = 0; i < V; i++) if (head.part[i] === 0 && head.cover[i]) skinVertices.push(i);
  return { head, model: new SkinModel(head), colors, eyes, skinVertices: Uint16Array.from(skinVertices), thick: thickness(head), gaze: gazes(head, eyes) };
}

/**
 * How far a vertex is behind an ear, 0 to 1. There the skin round the hole of the ear came to a strip a finger wide, and a
 * head seen from a little to the side had it standing beside the cheek as a thorn. It is no part of a face.
 */
function behindEar(P, j) {
  const x = Math.abs(P[j]), y = P[j + 1], z = P[j + 2];
  return x > 4.5 && y < EAR[1] + 0.6 ? smooth((-4 - z) / 0.7) * smooth((y - EAR[0]) / 1.8) : 0;
}

/**
 * How much of the skin's thickness each vertex has (0 to 1): none at the rim of an eye or of the mouth, all of it
 * LID_THIN or LIP_THIN away, measured along the skin's own edges.
 */
function thickness(head) {
  const V = head.vertices, P = head.positions, T = head.triangles;
  // the rims: skin that a triangle joins to the socket behind an eye (9) or to the inside of the mouth (8)
  const far = new Float64Array(V).fill(Infinity), reach = new Float32Array(V);
  const [is, ic] = head.ranges.inner;
  for (let t = is; t < is + ic; t += 3) {
    const tri = [T[t], T[t + 1], T[t + 2]];
    const eye = tri.some((i) => head.part[i] === 9), mouth = tri.some((i) => head.part[i] === 8);
    if (!eye && !mouth) continue;
    for (const i of tri) if (head.part[i] === 0) { far[i] = 0; reach[i] = eye ? LID_THIN : LIP_THIN; }
  }
  // (64-bit sums: in 32 bits a stored sum can compare as shorter than itself, and this would never settle)
  const [ss, sc] = head.ranges.skin;
  const edges = [];
  for (let t = ss; t < ss + sc; t += 3) {
    for (const [u, v] of [[T[t], T[t + 1]], [T[t + 1], T[t + 2]], [T[t + 2], T[t]]]) {
      edges.push(u, v, Math.hypot(P[u * 3] - P[v * 3], P[u * 3 + 1] - P[v * 3 + 1], P[u * 3 + 2] - P[v * 3 + 2]));
    }
  }
  const most = Math.max(LID_THIN, LIP_THIN);
  for (let changed = true; changed;) {
    changed = false;
    for (let e = 0; e < edges.length; e += 3) {
      const u = edges[e], v = edges[e + 1], l = edges[e + 2];
      if (far[u] + l < far[v] && far[u] < most) { far[v] = far[u] + l; reach[v] = reach[u]; changed = true; }
      if (far[v] + l < far[u] && far[v] < most) { far[u] = far[v] + l; reach[u] = reach[v]; changed = true; }
    }
  }
  const out = new Float32Array(V).fill(1);
  for (let i = 0; i < V; i++) {
    if (!(far[i] < reach[i])) continue;
    const x = far[i] / reach[i];
    out[i] = x * x * (3 - 2 * x);
  }
  return out;
}

/**
 * Where the lips meet: pairs of a vertex on the upper lip and the one it lies on when the mouth is shut, and for the
 * skin round them which pair it goes with and how much.
 * @returns {{ pairs: Uint16Array, moves: { v: number, pair: number, share: number }[] }}
 */
function lipSeam(head) {
  const P = head.positions, T = head.triangles, [ss, sc] = head.ranges.skin, normal = new Map(), next = new Map();
  const near = (v) => Math.abs(P[v * 3]) < 3.2 && P[v * 3 + 1] > -6.6 && P[v * 3 + 1] < -2.4 && P[v * 3 + 2] > 3.5;
  const apart = (a, b) => Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
  for (let t = ss; t < ss + sc; t += 3) {
    const [a, b, c] = [T[t], T[t + 1], T[t + 2]];
    if (!near(a) || !near(b) || !near(c)) continue;
    const u = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]), w = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    for (const v of [a, b, c]) {
      const m = normal.get(v) ?? [0, 0, 0];
      for (let k = 0; k < 3; k++) m[k] += n[k];
      normal.set(v, m);
      const list = next.get(v) ?? new Set();
      for (const o of [a, b, c]) if (o !== v) list.add(o);
      next.set(v, list);
    }
  }
  for (const m of normal.values()) { const l = Math.hypot(...m) || 1; for (let k = 0; k < 3; k++) m[k] /= l; }
  const down = [...normal.keys()].filter((v) => normal.get(v)[1] < -0.15), up = [...normal.keys()].filter((v) => normal.get(v)[1] > 0.15);
  const pairs = [], far = new Map();
  const add = (u, l) => { for (const v of [u, l]) far.set(v, { d: 0, pair: pairs.length / 2, side: v === u ? 1 : -1 }); pairs.push(u, l); };
  for (const u of down) {
    let best = SEAM, at = -1;
    for (const l of up) { const d = apart(u, l); if (d < best && normal.get(u)[0] * normal.get(l)[0] + normal.get(u)[1] * normal.get(l)[1] + normal.get(u)[2] * normal.get(l)[2] < 0.3) { best = d; at = l; } }
    if (at >= 0) add(u, at);
  }
  // (each vertex goes with the nearest of them along the skin: never from one lip to the other)
  const queue = [...far.keys()];
  for (let q = 0; q < queue.length; q++) {
    const a = far.get(queue[q]);
    for (const v of next.get(queue[q])) {
      const d = a.d + apart(queue[q], v), old = far.get(v);
      if (d < SEAM_WIDE && !(old && old.d <= d + 1e-9)) { far.set(v, { d, pair: a.pair, side: a.side }); queue.push(v); }
    }
  }
  return { pairs: Uint16Array.from(pairs), moves: [...far].map(([v, { d, pair, side }]) => { const x = 1 - d / SEAM_WIDE; return { v, pair, share: 0.5 * side * x * x * (3 - 2 * x) }; }) };
}

/**
 * The roots of the model's own ears, laid flat. The ears are cut out of the mask (scripts/make-head.mjs) and the skin at
 * their roots has to stay, but there it turns outward into the ear: on a broad face the root of each lobe stood out past
 * the jaw as a small horn. How far out to the side each of those vertices is goes by the skin round them instead; up,
 * down, back and forth they stay where they are, so from the side the mask covers what it did.
 * @returns {{ free: number[], held: number[], share: Float32Array }[]} for each ear: how far out free[i] is, is the sum
 *   over `held` of share[i * held.length + j] times how far out held[j] is
 */
function earRoots(head) {
  const P = head.positions, T = head.triangles, [ss, sc] = head.ranges.skin, next = new Map(), edges = new Map();
  for (let t = ss; t < ss + sc; t += 3) {
    for (const [a, b] of [[T[t], T[t + 1]], [T[t + 1], T[t + 2]], [T[t + 2], T[t]]]) {
      for (const [u, v] of [[a, b], [b, a]]) next.set(u, (next.get(u) ?? new Map()).set(v, Math.hypot(P[u * 3] - P[v * 3], P[u * 3 + 1] - P[v * 3 + 1], P[u * 3 + 2] - P[v * 3 + 2])));
      const key = Math.min(a, b) * 65536 + Math.max(a, b);
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  return [1, -1].map((side) => {
    const far = new Map(), [y0, y1, z0, z1] = EAR;
    for (const [key, n] of edges) {
      if (n > 1) continue; // (an edge with a triangle on one side only is the rim of a hole)
      for (const v of [Math.floor(key / 65536), key % 65536]) {
        const x = P[v * 3] * side, y = P[v * 3 + 1], z = P[v * 3 + 2];
        if (x > 6 && y > y0 && y < y1 && z > z0 && z < z1) far.set(v, 0);
      }
    }
    const queue = [...far.keys()];
    for (let q = 0; q < queue.length; q++) {
      for (const [v, l] of next.get(queue[q])) {
        const d = far.get(queue[q]) + l;
        if (d < EAR_WIDE && !(far.get(v) <= d + 1e-9)) { far.set(v, d); queue.push(v); }
      }
    }
    const free = [...far.keys()], at = new Map(free.map((v, i) => [v, i])), held = [...new Set(free.flatMap((v) => [...next.get(v).keys()].filter((u) => !at.has(u))))];
    // each free vertex is the mean of its neighbours, the nearer the more: solved once, for every held one at a time
    const n = free.length, m = held.length, A = new Float64Array(n * n), B = new Float64Array(n * m), col = new Map(held.map((v, j) => [v, j]));
    free.forEach((v, i) => {
      for (const [u, l] of next.get(v)) { const w = 1 / Math.max(l, 1e-3); A[i * n + i] += w; if (at.has(u)) A[i * n + at.get(u)] -= w; else B[i * m + col.get(u)] += w; }
    });
    for (let c = 0; c < n; c++) {
      for (let r = 0; r < n; r++) {
        const k = r === c ? 0 : A[r * n + c] / A[c * n + c];
        if (!k) continue;
        for (let q = c; q < n; q++) A[r * n + q] -= k * A[c * n + q];
        for (let q = 0; q < m; q++) B[r * m + q] -= k * B[c * m + q];
      }
    }
    return { free, held, share: Float32Array.from(B, (b, i) => b / A[Math.floor(i / m) * (n + 1)]) };
  });
}

const smooth = (x) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };

/**
 * A head and a neck that are not seen but hide what is behind them. The mask is a shell: followed from behind, which the
 * `close` engine can, one looked into it, at the backs of the eyes and the teeth on the back of the wearer's head.
 */
function solidHead() {
  const material = new THREE.MeshBasicMaterial({ colorWrite: false }), group = new THREE.Group();
  const skull = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), material), neck = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 14, 20), material);
  skull.position.set(0, 1, -5.5); skull.scale.set(7, 10, 5.5);
  neck.position.set(0, -17, -5.5); // (thin and low: any more hides the mask's own jaw, and the real one shows)
  for (const m of [skull, neck]) m.renderOrder = -1; // (before anything it is to hide)
  group.add(skull, neck);
  group.userData.dispose = () => { skull.geometry.dispose(); neck.geometry.dispose(); material.dispose(); };
  return group;
}

/** Each eye at rest: how far its pupil is from the middle of the ball, and how far up from straight ahead it looks. */
function gazes(head, eyes) {
  const P = head.positions;
  return eyes.map((list, e) => {
    let n = 0, x = 0, y = 0, z = 0;
    for (const i of list) if (head.part[i] === 3) { n++; x += P[i * 3]; y += P[i * 3 + 1]; z += P[i * 3 + 2]; }
    const c = head.eyeCentres;
    const d = n ? [x / n - c[e * 3], y / n - c[e * 3 + 1], z / n - c[e * 3 + 2]] : [0, 0, 1.3];
    const r = Math.hypot(d[0], d[1], d[2]);
    return { radius: r, up: Math.asin(d[1] / r) };
  });
}

function create() {
  if (!shared) return { object: new THREE.Group(), update() {}, dispose() {} }; // (not fetched yet: main.js waits for it)
  const { head, model, colors, eyes, skinVertices, thick, gaze } = shared;
  const V = head.vertices, K = head.shapeCount, E = head.names.length;
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(head.positions), 3).setUsage(THREE.DynamicDrawUsage);
  const normal = new THREE.BufferAttribute(new Float32Array(V * 3), 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geometry.setIndex(new THREE.BufferAttribute(head.triangles, 1));
  const order = ['skin', 'inner', 'eyes', 'mouth', 'clear'];
  for (const [name, [start, count]] of Object.entries(head.ranges)) geometry.addGroup(start, count, order.indexOf(name));
  const skinLook = { color: 0xffffff, vertexColors: true, roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.4 };
  const materials = [
    new THREE.MeshPhysicalMaterial({ ...skinLook, transparent: true }),
    // what joins the skin to the inside: the rim behind the lips, the pockets behind the eyes
    new THREE.MeshPhysicalMaterial(skinLook),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3 }),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45 }),
    // the clear front of the eye: nothing of its own but the shine, added over the eye behind it
    new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.05, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
  ];
  const inside = materials.slice(1);
  const mesh = new THREE.Mesh(geometry, materials);
  mesh.frustumCulled = false; // (its points move every frame)
  mesh.matrixAutoUpdate = false;
  const root = new THREE.Group();
  root.add(mesh);

  const fit = new SkinFit(model);
  const scores = new Float32Array(E);
  const base = new Float32Array(head.positions); // the head in the wearer's shape, at rest
  const shapeUsed = new Float32Array(K);
  const centres = new Float32Array(head.eyeCentres);
  let colour = '', calls = 0, hard = false;
  let sealed = null, sticky = 0, solid = null;
  const turned = [null, null]; // where each eye looks now: [to the side, up], eased
  const toCamera = new THREE.Matrix4(), seat = new THREE.Matrix4(), seen = new THREE.Vector3(), ray = new THREE.Vector3();

  // The beard of tentacles: made the first time it is asked for. Each tentacle rides on its own vertex of the jaw,
  // so the beard follows the chin as the mouth opens and takes the wearer's own jaw line as the face's shape is
  // learnt. It hangs under the mesh, which carries the correction of the pose.
  let beard = null, beardColour = '';
  function grow() {
    const roots = (shared.roots ??= jawRoots(head));
    const assets = buildTentacles(beardSpecs(head, roots));
    const made = createTentacles(assets, BEARD_LOOKS, HEAD_PROXY);
    // Its light travels down each tentacle in the picture itself. The halo round that light is a second render of
    // everything, blurred and laid over (bloom.js): on this mask it was a render, five blurs and a copy of the whole
    // picture more for every frame, for a soft edge on a few stripes. Not worth a frame's time: it is left out.
    made.object.traverse((o) => { o.userData.glowSelf = false; });
    mesh.add(made.object);
    return { ...made, assets, roots, rest: assets.rest.slice() };
  }
  /** The beard in the mask's colour: its skin, its suckers lighter, its light lighter still. */
  function tint(color) {
    beardColour = color;
    const [tubes, cups] = beard.object.children;
    tubes.material.color.set(color);
    const pale = new THREE.Color(color).lerp(new THREE.Color(1, 1, 1), 0.45);
    cups?.material.color.copy(pale);
    const light = new THREE.Color(color).lerp(new THREE.Color(1, 1, 1), 0.6);
    for (const g of [beard.assets.geo, beard.assets.suckers]) {
      const a = g?.attributes.aGlow;
      if (!a) continue;
      for (let i = 0; i < a.count; i++) a.setXYZ(i, light.r, light.g, light.b);
      a.needsUpdate = true;
    }
  }

  /** The head at rest in the shape learnt so far (only when the shape has moved: it is the costly part). */
  function reshape() {
    let moved = 0;
    for (let k = 0; k < K; k++) moved = Math.max(moved, Math.abs(fit.shape[k] - shapeUsed[k]));
    if (moved < 0.01) return;
    base.set(head.positions);
    centres.set(head.eyeCentres);
    for (let k = 0; k < K; k++) {
      const a = fit.shape[k];
      shapeUsed[k] = a;
      if (!a) continue;
      const s = a * head.shapeSteps[k], q = head.shapes, o = k * V * 3;
      for (let j = 0; j < V * 3; j++) base[j] += s * q[o + j];
      for (let j = 0; j < 6; j++) centres[j] += a * head.eyeShapes[k * 6 + j];
    }
  }

  /**
   * The head as the `close` engine has fitted it to this frame's 729 points (closeFit.js): its shape, its expression,
   * and its pose, taken as the correction of the pose the mask hangs on.
   */
  let known = false;
  function follow(near, root) {
    shared.spread ??= spread(head, near.model);
    known = true; // (from now on this is the wearer's shape: not learnt again from MediaPipe's points)
    fit.shape.set(near.fit.shape);
    fit.expr.set(near.fit.expr);
    const e = toCamera.copy(root).invert().multiply(seat.fromArray(near.pose)).elements, R = fit.turn, [x, y, z] = model.pivot;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) R[r * 3 + c] = e[c * 4 + r];
    for (let r = 0; r < 3; r++) fit.shift[r] = e[12 + r] - [x, y, z][r] + R[r * 3] * x + R[r * 3 + 1] * y + R[r * 3 + 2] * z;
    fit._had = true;
  }

  /**
   * @param {object} o
   * @param {object} [o.track] the head as tracked; with `landmarks` (the face points of this frame) the mask is laid
   *   on them, without it follows the pose and the scores like any other mask
   * @param {{ w: number, h: number, f: number, root: THREE.Matrix4, solid?: boolean }} [o.view] the picture's size,
   *   the lens, and where the head is; `solid` for an edge that is cut, not thinned out (a layer to be keyed)
   * @param {string} [o.face] 'cut': holes for the wearer's own eyes and mouth, while the face points say where they are
   */
  function update({ dt = 0, time = 0, blend = {}, angVel = null, glow = 1, track = null, view = null, color = '#c9c9d1', face = 'drawn', tentacles = false }) {
    if (color !== colour) { colour = color; materials[0].color.set(color); materials[1].color.set(color); }
    if (!!view?.solid !== hard) {
      hard = !!view?.solid;
      Object.assign(materials[0], { transparent: !hard, alphaTest: hard ? 0.5 : 0, needsUpdate: true });
    }
    fromScores(head.names, blend, scores);
    const lm = track?.landmarks, near = view ? track?.close : null;
    // holes only where the face is read this frame (or for a picture of the mask alone): a mask that is only near
    // the face must not open on it
    const open = face === 'cut' && (!!lm || !track);
    for (const m of inside) m.visible = !open && !(track?.facing < -0.3); // (from that far behind no eye is seen)
    if (near) {
      follow(near, view.root);
    } else if (lm && view) {
      const { w, h } = view;
      // the shape of the face is gathered from every frame at first, then from every third, then it is known
      const learn = !known && fit.frames < LEARN_FOR && (fit.frames < 120 || calls++ % 3 === 0);
      fit.step((i) => [lm[i].x * w, lm[i].y * h], view.root.elements, { f: view.f, cx: w / 2, cy: h / 2 }, scores, { learn, passes: fit.frames === 0 ? 3 : 1 });
    } else {
      fit.relax(scores, dt);
    }
    reshape();

    // the expression: each one moves only its own part of the head
    const p = position.array;
    p.set(base);
    for (let k = 0; k < E; k++) {
      const a = fit.expr[k];
      if (!(a > 0.003)) continue;
      const s = a * head.exprSteps[k], idx = head.exprIndex, mv = head.exprMoves;
      for (let n = head.exprStart[k], end = head.exprStart[k + 1]; n < end; n++) {
        const j = idx[n] * 3;
        p[j] += s * mv[n * 3]; p[j + 1] += s * mv[n * 3 + 1]; p[j + 2] += s * mv[n * 3 + 2];
      }
    }
    // the last millimetre: each point's own place against the fitted head's, spread over the skin round it
    if (near) {
      const { start, point, share } = shared.spread, { pull } = near;
      for (const v of skinVertices) {
        for (let n = start[v], end = start[v + 1]; n < end; n++) {
          const q = point[n] * 3, w = share[n];
          p[v * 3] += w * pull[q]; p[v * 3 + 1] += w * pull[q + 1]; p[v * 3 + 2] += w * pull[q + 2];
        }
      }
    }
    // Lips that nearly touch, touch: the points have shut lips up to a millimetre apart, more when they are pursed,
    // and teeth shone through. MediaPipe's own lip points know a shut mouth: when they say so a wider gap closes too.
    // (from the side it often does not read the mouth: then it has half a say)
    const says = !near ? 0 : near.lips == null ? 0.5 : 1 - smooth((near.lips - 0.1) / 0.12);
    sticky += (says - sticky) * (1 - Math.exp(-dt / 0.04));
    const { pairs, moves } = (shared.seam ??= lipSeam(head));
    const shut = (sealed ??= new Float32Array(pairs.length));
    for (let n = 0; n < pairs.length; n += 2) {
      const u = pairs[n] * 3, l = pairs[n + 1] * 3;
      const dy = p[l + 1] - p[u + 1] - base[l + 1] + base[u + 1], dz = p[l + 2] - p[u + 2] - base[l + 2] + base[u + 2];
      const k = 1 - smooth((-dy - SHUT - 0.3 * sticky) / (PARTED - SHUT));
      shut[n] = k * dy; shut[n + 1] = k * dz;
    }
    for (const { v, pair, share } of moves) { p[v * 3 + 1] += share * shut[pair * 2]; p[v * 3 + 2] += share * shut[pair * 2 + 1]; }
    // the roots of the ears, laid flat
    for (const { free, held, share } of (shared.ears ??= earRoots(head))) {
      const n = held.length;
      for (let i = 0; i < free.length; i++) { let x = 0; for (let j = 0; j < n; j++) x += share[i * n + j] * p[held[j] * 3]; p[free[i] * 3] = x; }
    }
    // the correction of the pose, in head space: turned about the middle of the face, then shifted
    const R = fit.turn, d = fit.shift, [px, py, pz] = model.pivot;
    mesh.matrix.set(
      R[0], R[1], R[2], px + d[0] - (R[0] * px + R[1] * py + R[2] * pz),
      R[3], R[4], R[5], py + d[1] - (R[3] * px + R[4] * py + R[5] * pz),
      R[6], R[7], R[8], pz + d[2] - (R[6] * px + R[7] * py + R[8] * pz),
      0, 0, 0, 1,
    );
    mesh.matrixWorldNeedsUpdate = true;
    // (made when a head is first seen from behind; from the front it would only be in the way of the throat)
    const behind = track?.facing < 0;
    if (behind && !solid) mesh.add(solid = solidHead());
    if (solid) solid.visible = behind;

    // The eyes look where the wearer's do: each ball turned about its own middle. From the tracker's scores, and
    // where this frame has the wearer's own irises, onto them: the line of sight through an iris point meets the
    // ball where the pupil has to be.
    const g = (n) => blend[n] ?? 0;
    const looks = [
      [(g('eyeLookOutLeft') - g('eyeLookInLeft')) * LOOK_SIDE, (g('eyeLookUpLeft') - g('eyeLookDownLeft')) * LOOK_UP],
      [(g('eyeLookInRight') - g('eyeLookOutRight')) * LOOK_SIDE, (g('eyeLookUpRight') - g('eyeLookDownRight')) * LOOK_UP],
    ];
    if (lm && view && lm.length > IRIS[0]) {
      const { w, h, f } = view;
      toCamera.multiplyMatrices(view.root, mesh.matrix);
      const size = Math.cbrt(Math.abs(toCamera.determinant())) || 1;
      const aimed = [null, null];
      for (let e = 0; e < 2; e++) {
        const c = seen.set(centres[e * 3], centres[e * 3 + 1], centres[e * 3 + 2]).applyMatrix4(toCamera);
        const at = near?.gaze ? near.gaze[e] : [lm[IRIS[e]].x * w, lm[IRIS[e]].y * h];
        ray.set((at[0] - w / 2) / f, -(at[1] - h / 2) / f, -1).normalize();
        // how squarely the eye is seen: on the far side of a turned head its iris point is a guess
        const el = toCamera.elements, facing = -(el[8] * c.x + el[9] * c.y + el[10] * c.z) / (size * c.length());
        const trust = Math.min(1, Math.max(0, (facing - 0.3) / 0.25));
        if (!trust) continue;
        const along = ray.dot(c), r = gaze[e].radius * size, inside = along * along - c.lengthSq() + r * r;
        // (a line of sight that misses the ball: the place on it nearest the ball's middle, and the limits below)
        ray.multiplyScalar(along - Math.sqrt(Math.max(0, inside))).sub(c);
        // into the head's own axes (the matrix is a turn and one size: its transpose turns back)
        const gx = el[0] * ray.x + el[1] * ray.y + el[2] * ray.z, gy = el[4] * ray.x + el[5] * ray.y + el[6] * ray.z, gz = el[8] * ray.x + el[9] * ray.y + el[10] * ray.z;
        const l = Math.hypot(gx, gy, gz) || 1;
        const side = Math.min(EYE_SIDE, Math.max(-EYE_SIDE, Math.atan2(gx, gz)));
        const up = Math.min(EYE_UP, Math.max(-EYE_DOWN, Math.asin(Math.max(-1, Math.min(1, gy / l))) - gaze[e].up));
        aimed[e] = [looks[e][0] + (side - looks[e][0]) * trust, looks[e][1] + (up - looks[e][1]) * trust];
      }
      // (both eyes look up or down together: what one is seen to do steadies the other)
      if (aimed[0] && aimed[1]) aimed[0][1] = aimed[1][1] = (aimed[0][1] + aimed[1][1]) / 2;
      for (let e = 0; e < 2; e++) if (aimed[e]) looks[e] = aimed[e];
    }
    const ease = dt > 0 ? 1 - Math.exp(-dt / EYE_EASE) : 1;
    for (let e = 0; e < 2; e++) {
      const now = (turned[e] ??= looks[e].slice());
      now[0] += (looks[e][0] - now[0]) * ease; now[1] += (looks[e][1] - now[1]) * ease;
      const [side, up] = now;
      if (Math.abs(side) < 0.01 && Math.abs(up) < 0.01) continue;
      const cy = Math.cos(side), sy = Math.sin(side), cx = Math.cos(-up), sx = Math.sin(-up);
      const ox = centres[e * 3], oy = centres[e * 3 + 1], oz = centres[e * 3 + 2];
      for (const i of eyes[e]) {
        const x = p[i * 3] - ox, y = p[i * 3 + 1] - oy, z = p[i * 3 + 2] - oz;
        const y1 = cx * y - sx * z, z1 = sx * y + cx * z; // up or down, about X
        p[i * 3] = cy * x + sy * z1 + ox; p[i * 3 + 1] = y1 + oy; p[i * 3 + 2] = -sy * x + cy * z1 + oz; // to the side, about Y
      }
    }
    position.needsUpdate = true;

    // the surface's normals, for the light
    const nrm = normal.array, t = head.triangles;
    nrm.fill(0);
    for (let f = 0; f < t.length; f += 3) {
      const a = t[f] * 3, b = t[f + 1] * 3, c = t[f + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      nrm[a] += nx; nrm[a + 1] += ny; nrm[a + 2] += nz;
      nrm[b] += nx; nrm[b + 1] += ny; nrm[b + 2] += nz;
      nrm[c] += nx; nrm[c + 1] += ny; nrm[c + 2] += nz;
    }
    for (let j = 0; j < V * 3; j += 3) {
      const l = Math.hypot(nrm[j], nrm[j + 1], nrm[j + 2]) || 1;
      nrm[j] /= l; nrm[j + 1] /= l; nrm[j + 2] /= l;
    }
    normal.needsUpdate = true;
    // the skin's thickness (none at the lids and the lips: `thickness`)
    for (const i of skinVertices) { const j = i * 3, k = THICK * thick[i]; p[j] += nrm[j] * k; p[j + 1] += nrm[j + 1] * k; p[j + 2] += nrm[j + 2] * k; }

    // the beard of tentacles: each one's resting shape moved with its own place on the jaw, then the physics
    if (tentacles && !beard) beard = grow();
    if (beard) {
      beard.object.visible = !!tentacles;
      if (tentacles) {
        if (beardColour !== color) tint(color);
        const rest = beard.assets.rest, at = beard.rest;
        beard.roots.forEach(({ vertex }, i) => {
          const j = vertex * 3, dx = p[j] - head.positions[j], dy = p[j + 1] - head.positions[j + 1], dz = p[j + 2] - head.positions[j + 2];
          for (let k = 0, o = i * POINTS * 3; k < POINTS; k++, o += 3) { rest[o] = at[o] + dx; rest[o + 1] = at[o + 1] + dy; rest[o + 2] = at[o + 2] + dz; }
        });
        beard.update({ dt, time, blend, angVel, glow });
      }
    }
  }
  update({});
  // its size is the face's, not the whole head's (the head's other vertices are there, but nothing is drawn of them)
  geometry.boundingBox = new THREE.Box3();
  const at = new THREE.Vector3();
  for (const i of skinVertices) geometry.boundingBox.expandByPoint(at.fromArray(position.array, i * 3));
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
  return {
    object: root, update, fit, mesh,
    dispose() { solid?.userData.dispose(); geometry.dispose(); for (const m of materials) m.dispose(); beard?.dispose(); beard?.assets.geo.dispose(); beard?.assets.suckers?.dispose(); },
  };
}

export const skin = {
  id: 'skin',
  name: 'Second Skin',
  note: 'A head that takes the shape of your own face and sits on it',
  swatch: ['#c9c9d1', '#55555f', '#f4f4f4'],
  colorable: true,
  /** Its eyes and mouth: holes the wearer's own show through, or its own. */
  faces: ['cut', 'drawn'],
  /** It lies on the face itself: it places itself (no fitting by points), and has its own choice of cover. */
  tight: true,
  ready: false,
  /** Fetch its head (once). */
  load(onProgress) {
    return loadHead(onProgress).then((head) => { shared ??= prepare(head); skin.ready = true; });
  },
  create,
};
