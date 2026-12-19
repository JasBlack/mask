// Makes public/models/gnm-head.bin, the head the Second Skin mask is made of, from Google's GNM head model
// (https://github.com/google/GNM, Apache 2.0): the variant driven by 68 named expressions, `gnm_openxr_head.npz`
// on Hugging Face (34 MB, downloaded once into node_modules/.cache).
//
// What is kept, and how: every vertex (17,821), already in the tool's head space (cm, MediaPipe's canonical face:
// see scripts/gnm/points.json for the alignment); the triangles of the face and what is inside it (eyes, mouth), and
// how much of a mask each vertex is (all of the face, thinning out round it); 24 directions of face shape as 16-bit
// steps; the 68 expressions, each only where it moves anything; the eyes' centres; and where 429 of MediaPipe's face
// points sit on this head (points.json). About 4 MB instead of 34.
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = 'https://huggingface.co/google/gnm-v4/resolve/main/v4_0/gnm_openxr_head.npz';
const SHA256 = '92b12b276fa9612c529ff58ff68847691ba31ec3551f498f8f7e32a5dc544229';
const SHAPES = 24; // directions of face shape kept (16 to 60 made no difference to how close the mask sits)
const VERSION = 3;
// The mask is the face, not the head: the skull is under the wearer's hair, and nothing follows the ears or the neck.
// It is whole to SOLID cm past the face (along the surface) and thins out to nothing over FADE more.
const SOLID = 1.2, FADE = 2;
const NECK = 0.65; // the face ends where the head's own share of a vertex is under this (the rest is the neck's)
const ROUND = 6; // times the edge is evened out

const exists = async (p) => { try { return (await stat(p)).size > 0; } catch { return false; } };

/** The arrays of a .npz file (a zip of .npy files), by name. */
function readNpz(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  let count = buf.readUInt16LE(e + 10), at = buf.readUInt32LE(e + 16);
  if (at === 0xffffffff || count === 0xffff) {
    // zip64: the real numbers are in a second record, found through a locator just before this one
    const z = Number(buf.readBigUInt64LE(e - 20 + 8));
    if (buf.readUInt32LE(z) !== 0x06064b50) throw new Error('zip64 record not found');
    count = Number(buf.readBigUInt64LE(z + 32));
    at = Number(buf.readBigUInt64LE(z + 48));
  }
  const out = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('zip directory damaged');
    const method = buf.readUInt16LE(at + 10);
    let packed = buf.readUInt32LE(at + 20), size = buf.readUInt32LE(at + 24), local = buf.readUInt32LE(at + 42);
    const nameLen = buf.readUInt16LE(at + 28), extraLen = buf.readUInt16LE(at + 30), noteLen = buf.readUInt16LE(at + 32);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    // sizes too large for the record are in its extra field, in this order
    for (let x = at + 46 + nameLen; x < at + 46 + nameLen + extraLen;) {
      const id = buf.readUInt16LE(x), len = buf.readUInt16LE(x + 2);
      if (id === 1) {
        let p = x + 4;
        if (size === 0xffffffff) { size = Number(buf.readBigUInt64LE(p)); p += 8; }
        if (packed === 0xffffffff) { packed = Number(buf.readBigUInt64LE(p)); p += 8; }
        if (local === 0xffffffff) { local = Number(buf.readBigUInt64LE(p)); p += 8; }
      }
      x += 4 + len;
    }
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + packed);
    const data = method === 0 ? raw : method === 8 ? inflateRawSync(raw) : null;
    if (!data) throw new Error(`${name}: zip method ${method} is not read here`);
    if (data.length !== size) throw new Error(`${name}: ${data.length} bytes, ${size} expected`);
    out[name.replace(/\.npy$/, '')] = readNpy(data, name);
    at += 46 + nameLen + extraLen + noteLen;
  }
  return out;
}

/** One .npy array: { shape, data } with a typed array, or strings. */
function readNpy(b, name) {
  if (b[0] !== 0x93 || b.toString('latin1', 1, 6) !== 'NUMPY') throw new Error(`${name}: not a .npy array`);
  const wide = b[6] >= 2;
  const headLen = wide ? b.readUInt32LE(8) : b.readUInt16LE(8);
  const head = b.toString('latin1', wide ? 12 : 10, (wide ? 12 : 10) + headLen);
  const descr = /'descr':\s*'([^']+)'/.exec(head)?.[1];
  if (/'fortran_order':\s*True/.test(head)) throw new Error(`${name}: column order is not read here`);
  const shape = (/'shape':\s*\(([^)]*)\)/.exec(head)?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  const count = shape.reduce((a, n) => a * n, 1);
  const body = b.subarray((wide ? 12 : 10) + headLen);
  const copy = (bytes) => { const a = new ArrayBuffer(count * bytes); new Uint8Array(a).set(body.subarray(0, count * bytes)); return a; };
  if (descr === '<f4') return { shape, data: new Float32Array(copy(4)) };
  if (descr === '<i4') return { shape, data: new Int32Array(copy(4)) };
  const text = /^<U(\d+)$/.exec(descr ?? '');
  if (text) {
    const width = Number(text[1]), data = [];
    for (let i = 0; i < count; i++) {
      let s = '';
      for (let k = 0; k < width; k++) { const c = body.readUInt32LE((i * width + k) * 4); if (c) s += String.fromCodePoint(c); }
      data.push(s);
    }
    return { shape, data };
  }
  throw new Error(`${name}: numbers of type ${descr} are not read here`);
}

async function source() {
  const dir = join(root, 'node_modules/.cache/mask');
  const file = join(dir, 'gnm_openxr_head.npz');
  if (!(await exists(file))) {
    await mkdir(dir, { recursive: true });
    const res = await fetch(SOURCE);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
  }
  const buf = await readFile(file);
  const sum = createHash('sha256').update(buf).digest('hex');
  if (sum !== SHA256) throw new Error(`${file} is not the file this was made for (sha256 ${sum})`);
  return buf;
}

/**
 * Make the file if it is not there.
 * @returns {Promise<string>} a line for the log
 */
export async function makeHead({ force = false } = {}) {
  const to = join(root, 'public/models/gnm-head.bin');
  const tableText = await readFile(join(root, 'scripts/gnm/points.json'), 'utf8');
  // what the file was made from: a file made by an older version of this script, or from another table, is made again
  // (a build server keeps public/models between builds)
  const stamp = createHash('sha256').update(`${VERSION} ${SOURCE} ${SHAPES} ${SOLID} ${FADE} ${NECK} ${ROUND}\n${tableText}`).digest('hex').slice(0, 16);
  if (!force && await exists(to)) {
    const old = await readFile(to);
    try {
      if (old.readUInt32LE(0) === 0x484d4e47 && JSON.parse(old.toString('utf8', 12, 12 + old.readUInt32LE(8))).stamp === stamp) return 'gnm-head.bin: already present';
    } catch { /* not a file of ours: made again */ }
  }
  const npz = readNpz(await source());
  const table = JSON.parse(tableText);
  const V = npz.template_vertex_positions.shape[0];
  const P = npz.template_vertex_positions.data;
  const tri = npz.triangles.data;
  const names = npz.expression_names.data;
  const groupNames = npz.vertex_group_names.data;
  const groups = Object.fromEntries(groupNames.map((n, g) => [n, npz.vertex_groups.data.subarray(g * V, (g + 1) * V)]));
  const joints = npz.joint_names.data;

  // GNM's space (metres) into the tool's head space (cm): x' = s R (x - c) + o
  const { scale: s, rotation: R, offset: o, centre: c } = table.align;
  const turn = (x, y, z) => [
    s * (R[0][0] * x + R[0][1] * y + R[0][2] * z),
    s * (R[1][0] * x + R[1][1] * y + R[1][2] * z),
    s * (R[2][0] * x + R[2][1] * y + R[2][2] * z),
  ];
  const place = (x, y, z) => { const t = turn(x - c[0], y - c[1], z - c[2]); return [t[0] + o[0], t[1] + o[1], t[2] + o[2]]; };

  const positions = new Float32Array(V * 3);
  for (let i = 0; i < V; i++) positions.set(place(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]), i * 3);

  // what each vertex is: 0 skin, 1 the white of an eye, 2 iris, 3 pupil, 4 the clear front of an eye, 5 teeth,
  // 6 gums, 7 tongue, 8 the inside of the mouth, 9 the socket behind an eye; and which eye (0 none, 1 left, 2 right)
  const part = new Uint8Array(V), eye = new Uint8Array(V);
  const on = (g, i) => groups[g][i] > 0.5;
  for (let i = 0; i < V; i++) {
    part[i] = on('pupils', i) ? 3 : on('irises', i) ? 2 : on('scleras', i) ? 1 : on('eye_exteriors', i) ? 4
      : on('teeth', i) ? 5 : on('gums', i) ? 6 : on('tongue', i) ? 7 : on('mouth_sock', i) ? 8 : on('eye_sockets', i) ? 9 : 0;
    eye[i] = on('left_eye', i) ? 1 : on('right_eye', i) ? 2 : 0;
  }

  // How much of a mask each vertex is (0 to 255). The face is every vertex that was inside the tracker's own outline
  // of the face in the frames the table was made from (`face` in points.json), as far down as the head is one piece:
  // looking up, that outline takes in the throat, which turns on the neck's joint and is not followed by anything.
  // The distance from the face is measured along the skin's own edges.
  const weight = (j) => npz.skinning_weights.data.subarray(joints.indexOf(j) * V, (joints.indexOf(j) + 1) * V);
  const headW = weight('head');
  // (64-bit: a sum rounded to 32 bits can come out longer than the sum it is compared with next time round, and the
  // loop below would never settle)
  const far = new Float64Array(V).fill(Infinity);
  // No ear is any part of the mask. Until version 3 the fade ran on over the front of each ear, and on a real
  // person (the owner's camera, 0.8.0) that was two see-through fins standing off beside the head: the model's ears
  // are not where the wearer's are, and nothing follows them.
  const ear = Uint8Array.from({ length: V }, (_, i) => (on('ears', i) ? 1 : 0));
  for (const i of table.face) if (part[i] === 0 && !ear[i] && headW[i] >= NECK) far[i] = 0;
  const edges = [], next = Array.from({ length: V }, () => new Set());
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, d] = [tri[t], tri[t + 1], tri[t + 2]];
    if (part[a] || part[b] || part[d]) continue;
    for (const [u, v] of [[a, b], [b, d], [d, a]]) {
      next[u].add(v); next[v].add(u);
      // (the distance does not run on over an ear: see below)
      if (ear[u] || ear[v]) continue;
      edges.push(u, v, Math.hypot(positions[u * 3] - positions[v * 3], positions[u * 3 + 1] - positions[v * 3 + 1], positions[u * 3 + 2] - positions[v * 3 + 2]));
    }
  }
  for (let changed = true; changed;) {
    changed = false;
    for (let e = 0; e < edges.length; e += 3) {
      const u = edges[e], v = edges[e + 1], l = edges[e + 2];
      if (far[u] + l < far[v] && far[u] < SOLID + FADE) { far[v] = far[u] + l; changed = true; }
      if (far[v] + l < far[u] && far[v] < SOLID + FADE) { far[u] = far[v] + l; changed = true; }
    }
  }
  // (the skin right at an ear's root stays: without that ring the cheek before the ear was bare in profile, up to
  // 1.3% of the face's outline in 14 of 240 frames of the turning clip. All that is seen of an ear is the one
  // triangle from the ring onto it, thinning out)
  let soft = new Float64Array(V);
  for (let i = 0; i < V; i++) {
    const x = Math.min(1, Math.max(0, (far[i] - SOLID) / FADE));
    soft[i] = part[i] !== 0 ? 1 : ear[i] ? 0 : 1 - x * x * (3 - 2 * x);
  }
  // the edge of the face as the frames gave it is ragged, vertex by vertex: evened out over each vertex's neighbours
  for (let pass = 0; pass < ROUND; pass++) {
    const to = Float64Array.from(soft);
    for (let i = 0; i < V; i++) {
      if (part[i] !== 0 || ear[i] || !next[i].size) continue;
      let sum = 0;
      for (const j of next[i]) sum += soft[j];
      to[i] = (soft[i] + sum / next[i].size) / 2;
    }
    soft = to;
  }
  // (evening out must not thin the face itself)
  const cover = Uint8Array.from(soft, (x, i) => (ear[i] ? 0 : far[i] <= SOLID / 2 ? 255 : x < 0.02 ? 0 : Math.round(255 * x)));

  // the triangles, in the order: skin; what joins the skin to the inside (the pockets behind the eyes, the rim
  // behind the lips); eyes; the clear fronts of the eyes; the mouth. A mask with holes for the wearer's own eyes
  // and mouth draws the first alone
  const lists = { skin: [], inner: [], eyes: [], clear: [], mouth: [] };
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, d] = [tri[t], tri[t + 1], tri[t + 2]];
    const p = [part[a], part[b], part[d]];
    const kind = p.every((x) => x === 4) ? 'clear' : p.every((x) => x >= 1 && x <= 3) ? 'eyes'
      : p.every((x) => x >= 5 && x <= 8) ? 'mouth' : p.every((x) => x === 0) ? 'skin'
        : p.every((x) => x === 0 || x === 9 || x === 8) ? 'inner' : null;
    if (kind === 'skin' && !(cover[a] || cover[b] || cover[d])) continue;
    if (kind) lists[kind].push(a, b, d);
  }
  const ranges = {};
  let all = [];
  for (const [k, list] of Object.entries(lists)) { ranges[k] = [all.length, list.length]; all = all.concat(list); }
  const triangles = Uint16Array.from(all);

  /** Moves of every vertex, as 16-bit steps of one size. */
  const quantise = (get, n) => {
    let top = 0;
    const v = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const t = get(i); v.set(t, i * 3); top = Math.max(top, Math.abs(t[0]), Math.abs(t[1]), Math.abs(t[2])); }
    const step = top / 32767 || 1;
    return { step, q: Int16Array.from(v, (x) => Math.round(x / step)) };
  };

  // face shape: dense
  const I = npz.vertex_identity_basis.data;
  const shapeSteps = new Float32Array(SHAPES), shapes = new Int16Array(SHAPES * V * 3);
  for (let k = 0; k < SHAPES; k++) {
    const { step, q } = quantise((i) => turn(I[(k * V + i) * 3], I[(k * V + i) * 3 + 1], I[(k * V + i) * 3 + 2]), V);
    shapeSteps[k] = step; shapes.set(q, k * V * 3);
  }
  // expressions: only the vertices each one moves (more than a hundredth of a millimetre)
  const E = npz.expression_basis.data;
  const exprStart = new Uint32Array(names.length + 1), exprSteps = new Float32Array(names.length);
  const idx = [], moves = [];
  for (let k = 0; k < names.length; k++) {
    const mine = [];
    for (let i = 0; i < V; i++) {
      const j = (k * V + i) * 3;
      if (Math.hypot(E[j], E[j + 1], E[j + 2]) > 1e-5) mine.push(i);
    }
    const { step, q } = quantise((n) => { const j = (k * V + mine[n]) * 3; return turn(E[j], E[j + 1], E[j + 2]); }, mine.length);
    exprSteps[k] = step;
    exprStart[k + 1] = exprStart[k] + mine.length;
    idx.push(...mine); moves.push(...q);
  }
  // the eyes turn about these points, which move with the shape of the face like everything else
  const J = npz.template_joint_positions.data, JI = npz.joint_identity_basis.data, nJ = joints.length;
  const eyeCentres = new Float32Array(6), eyeShapes = new Float32Array(SHAPES * 6);
  ['left_eye', 'right_eye'].forEach((n, e) => {
    const j = joints.indexOf(n);
    eyeCentres.set(place(J[j * 3], J[j * 3 + 1], J[j * 3 + 2]), e * 3);
    for (let k = 0; k < SHAPES; k++) eyeShapes.set(turn(JI[(k * nJ + j) * 3], JI[(k * nJ + j) * 3 + 1], JI[(k * nJ + j) * 3 + 2]), (k * 2 + e) * 3);
  });
  // MediaPipe's points on this head: its index, the three vertices of the triangle it lies in, and their weights
  const pointIndex = Uint16Array.from(table.points, (p) => p[0]);
  const pointVertices = Uint16Array.from(table.points.flatMap((p) => p.slice(1, 4)));
  const pointWeights = Float32Array.from(table.points.flatMap((p) => p.slice(4, 7)));

  // the file: 'GNMH', version, the length of a JSON header, the header, then the arrays it lists (each on a 4-byte line)
  const arrays = {
    positions, triangles, part, eye, cover, shapeSteps, shapes, exprStart, exprSteps,
    exprIndex: Uint16Array.from(idx), exprMoves: Int16Array.from(moves), eyeCentres, eyeShapes, pointIndex, pointVertices, pointWeights,
  };
  const header = { stamp, vertices: V, shapes: SHAPES, expressions: names, ranges, arrays: {} };
  const chunks = [];
  let offset = 0;
  for (const [name, a] of Object.entries(arrays)) {
    header.arrays[name] = { type: a.constructor.name, offset, length: a.length };
    const bytes = Buffer.from(a.buffer, a.byteOffset, a.byteLength);
    const pad = (4 - (bytes.length % 4)) % 4;
    chunks.push(bytes, Buffer.alloc(pad));
    offset += bytes.length + pad;
  }
  let json = Buffer.from(JSON.stringify(header), 'utf8');
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const lead = Buffer.alloc(12);
  lead.writeUInt32LE(0x484d4e47, 0); lead.writeUInt32LE(VERSION, 4); lead.writeUInt32LE(json.length, 8);
  const file = Buffer.concat([lead, json, ...chunks]);
  await mkdir(dirname(to), { recursive: true });
  await writeFile(to, file);
  return `gnm-head.bin: ${(file.length / 1e6).toFixed(1)} MB (${V} vertices, ${triangles.length / 3} triangles, ${SHAPES} face shapes, ${names.length} expressions, ${pointIndex.length} points)`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`[assets] ${await makeHead({ force: process.argv.includes('--force') })}`);
