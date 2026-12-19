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
import { buildTentacles, createTentacles, K as POINTS } from './tentacles.js';
import { HEAD_PROXY } from '../tracking/canonical.js';

const LOOK_SIDE = 28 * Math.PI / 180; // how far an eye turns to the side at a full score, and up or down
const LOOK_UP = 20 * Math.PI / 180;
const THICK = 0.2; // cm: the skin lies this far off the face it was fitted to, as a real mask would. It hides the rim of
// the real face where the fitted one is a millimetre or two short (the jaw, which no face point pins down)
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
  for (let i = 0; i < V; i++) { colors.set(PARTS[head.part[i]], i * 4); colors[i * 4 + 3] = head.cover[i] / 255; }
  const eyes = [1, 2].map((e) => { const list = []; for (let i = 0; i < V; i++) if (head.eye[i] === e) list.push(i); return Uint16Array.from(list); });
  const skinVertices = [];
  for (let i = 0; i < V; i++) if (head.part[i] === 0 && head.cover[i]) skinVertices.push(i);
  return { head, model: new SkinModel(head), colors, eyes, skinVertices: Uint16Array.from(skinVertices) };
}

function create() {
  if (!shared) return { object: new THREE.Group(), update() {}, dispose() {} }; // (not fetched yet: main.js waits for it)
  const { head, model, colors, eyes, skinVertices } = shared;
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

  // The beard of tentacles: made the first time it is asked for. Each tentacle rides on its own vertex of the jaw,
  // so the beard follows the chin as the mouth opens and takes the wearer's own jaw line as the face's shape is
  // learnt. It hangs under the mesh, which carries the correction of the pose.
  let beard = null, beardColour = '';
  function grow() {
    const roots = (shared.roots ??= jawRoots(head));
    const assets = buildTentacles(beardSpecs(head, roots));
    const made = createTentacles(assets, BEARD_LOOKS, HEAD_PROXY);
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
    const lm = track?.landmarks;
    // holes only where the face is read this frame (or for a picture of the mask alone): a mask that is only near
    // the face must not open on it
    const open = face === 'cut' && (!!lm || !track);
    for (const m of inside) m.visible = !open;
    if (lm && view) {
      const { w, h } = view;
      // the shape of the face is gathered from every frame at first, then from every third, then it is known
      const learn = fit.frames < LEARN_FOR && (fit.frames < 120 || calls++ % 3 === 0);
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
    // the eyes look where the wearer's do: each ball turned about its own middle
    const g = (n) => blend[n] ?? 0;
    const looks = [
      [(g('eyeLookOutLeft') - g('eyeLookInLeft')) * LOOK_SIDE, (g('eyeLookUpLeft') - g('eyeLookDownLeft')) * LOOK_UP],
      [(g('eyeLookInRight') - g('eyeLookOutRight')) * LOOK_SIDE, (g('eyeLookUpRight') - g('eyeLookDownRight')) * LOOK_UP],
    ];
    for (let e = 0; e < 2; e++) {
      const [side, up] = looks[e];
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
    // the skin's thickness
    for (const i of skinVertices) { const j = i * 3; p[j] += nrm[j] * THICK; p[j + 1] += nrm[j + 1] * THICK; p[j + 2] += nrm[j + 2] * THICK; }

    // the correction of the pose, in head space: turned about the middle of the face, then shifted
    const R = fit.turn, d = fit.shift, [px, py, pz] = model.pivot;
    mesh.matrix.set(
      R[0], R[1], R[2], px + d[0] - (R[0] * px + R[1] * py + R[2] * pz),
      R[3], R[4], R[5], py + d[1] - (R[3] * px + R[4] * py + R[5] * pz),
      R[6], R[7], R[8], pz + d[2] - (R[6] * px + R[7] * py + R[8] * pz),
      0, 0, 0, 1,
    );
    mesh.matrixWorldNeedsUpdate = true;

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
    object: root, update, fit,
    dispose() { geometry.dispose(); for (const m of materials) m.dispose(); beard?.dispose(); beard?.assets.geo.dispose(); beard?.assets.suckers?.dispose(); },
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
