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

const LOOK_SIDE = 28 * Math.PI / 180; // how far an eye turns to the side at a full score, and up or down
const LOOK_UP = 20 * Math.PI / 180;
const THICK = 0.2; // cm: the skin lies this far off the face it was fitted to, as a real mask would. It hides the rim of
// the real face where the fitted one is a millimetre or two short (the jaw, which no face point pins down)
const LEARN_FOR = 900; // frames the shape of the face is gathered from; after that it is known and held
// colours of what is not skin, by part (gnm-head.bin): white of the eye, iris, pupil, clear front, teeth, gums,
// tongue, inside of the mouth, the socket behind an eye. Skin is 1: the material's own colour. (Light, not what is
// seen: a fifth of the light is already a mid grey.)
const PARTS = [[1, 1, 1], [0.8, 0.79, 0.76], [0.045, 0.03, 0.022], [0.003, 0.003, 0.003], [0, 0, 0], [0.78, 0.76, 0.68], [0.3, 0.07, 0.08], [0.36, 0.09, 0.1], [0.03, 0.008, 0.01], [0.05, 0.02, 0.02]];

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
  function update({ dt = 0, blend = {}, track = null, view = null, color = '#c9c9d1', face = 'drawn' }) {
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
  }
  update({});
  // its size is the face's, not the whole head's (the head's other vertices are there, but nothing is drawn of them)
  geometry.boundingBox = new THREE.Box3();
  const at = new THREE.Vector3();
  for (const i of skinVertices) geometry.boundingBox.expandByPoint(at.fromArray(position.array, i * 3));
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
  return {
    object: root, update, fit,
    dispose() { geometry.dispose(); for (const m of materials) m.dispose(); },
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
