// Living tentacles: every tentacle of a mask, alive. They swing and lag when the head moves, writhe on their own,
// and light travels down them in bands.
//
// The work is split in two. On the processor each tentacle is 12 points with a little physics: the first two ride
// on the head, the rest have weight, keep their length, are pulled back toward their resting shape (strongly at the
// root, hardly at the tip) and are kept out of the head. Waves of writhing are added on top, stronger while the head
// moves. The 12 points and a frame at each are written into a small float texture every frame. On the graphics card
// one shader builds every tube from that texture: a smooth curve through the points, the radius along it swelling as
// a pulse of light passes, a neon stripe down one side, and rows of suckers that light up as the pulse reaches them.
//
// Positions are in the mask's own space (cm, +X the wearer's left, +Y up, +Z out of the face).
import * as THREE from 'three';
import { GLOW_PASS } from '../render/fx.js';

export const K = 12; // points per tentacle

/**
 * One tentacle at rest, and how it behaves.
 * @typedef {object} TentacleSpec
 * @property {THREE.Vector3} root     where it grows from (inside the head's surface a little)
 * @property {THREE.Vector3} dir      which way it sets off
 * @property {THREE.Vector3} axis     what it curls about; the inside of the curl is where the suckers are
 * @property {number} length          cm
 * @property {(u: number) => number} curl    turn about `axis` at each step (radians), u from root (0) to tip (1)
 * @property {(u: number) => number} [lean]  turn about the side axis at each step (radians)
 * @property {number} r0 @property {number} rTip @property {number} [power]  radius at the root and the tip, and how it tapers
 * @property {THREE.Color} color @property {THREE.Color} [tipColor]   the skin, root to tip
 * @property {THREE.Color} glow       the colour of its light
 * @property {number} [glowAmount]    how bright (1 by default)
 * @property {number} [stripe]        the angle round the tube of its neon stripe (0 = inside of the curl), or null
 * @property {number} [bulge]         how much it swells as a pulse passes
 * @property {number} [stiff0] @property {number} [stiff1]  pull back to its shape at the root and at the tip, 0-1
 * @property {number} [gravity]       0-1
 * @property {number} [writhe]        cm of writhing at the tip
 * @property {number} [suckers]       how many pairs of suckers
 * @property {THREE.Color} [suckerColor]
 * @property {boolean} [collide]      kept out of the head
 * @property {THREE.Vector3[]} [points]  drawn through these points instead of marched by `curl` and `lean`
 * @property {number} [dashes]        the stripe broken into this many dashes along the tentacle (0: solid)
 * @property {number} [stripeWidth]   half the stripe's width round the tube, radians (0.2 by default)
 * @property {number} [suckerAngle] @property {number} [suckerSize] @property {number} [suckerGlow]
 *                                    where round the tube the suckers sit, how big, how much they light up
 * @property {THREE.Color} [rootColor]  the colour of the skin it grows from, blended into its own near the root
 * @property {number} [flare]         > 0 a flared root, < 0 a thin root that thickens as it leaves the skin
 */

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** The resting shape: K points marched from the root, turning as `curl` and `lean` say, and a frame at each. */
function restShape(s) {
  if (s.points) {
    // drawn through given points: K points evenly along the curve through them
    const curve = new THREE.CatmullRomCurve3(s.points, false, 'centripetal');
    s.length = curve.getLength();
    const pts = curve.getSpacedPoints(K - 1);
    const nors = [];
    let n = null;
    for (let k = 0; k < K; k++) {
      const t = tangentAt(pts, k, new THREE.Vector3());
      if (!n) n = new THREE.Vector3().crossVectors(s.axis, t).normalize();
      n.addScaledVector(t, -n.dot(t)).normalize();
      nors.push(n.clone());
    }
    return { pts, nors };
  }
  const pts = [], nors = [];
  const step = s.length / (K - 1);
  const p = s.root.clone(), d = s.dir.clone().normalize();
  const axis = s.axis.clone().normalize();
  pts.push(p.clone());
  for (let k = 1; k < K; k++) {
    const u = k / (K - 1);
    const side = _a.crossVectors(d, axis).normalize();
    d.applyQuaternion(_q.setFromAxisAngle(axis, s.curl(u)));
    if (s.lean) {
      d.applyQuaternion(_q.setFromAxisAngle(side, s.lean(u)));
      axis.applyQuaternion(_q); // the curl turns with it
    }
    d.normalize();
    p.addScaledVector(d, step);
    pts.push(p.clone());
  }
  // a frame at each point: the normal points into the curl (toward `axis` x tangent), carried along the curve
  let n = null;
  for (let k = 0; k < K; k++) {
    const t = tangentAt(pts, k, _b);
    if (!n) n = _c.crossVectors(s.axis, t).normalize().clone();
    n.addScaledVector(t, -n.dot(t)).normalize();
    nors.push(n.clone());
  }
  return { pts, nors };
}

function tangentAt(pts, k, out) {
  const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
  return out.subVectors(b, a).normalize();
}

const radiusAt = (s, t) => (s.rTip + (s.r0 - s.rTip) * Math.max(1 - t, 0) ** (s.power ?? 1)) * Math.sqrt(THREE.MathUtils.clamp((1 - t) / 0.025, 0, 1))
  * rootShape(s.flare ?? 0, t);
function rootShape(flare, t) {
  const f = 1 - THREE.MathUtils.smoothstep(t, 0, flare < 0 ? 0.3 : 0.16);
  return 1 + flare * (flare < 0 ? f : f * f);
}

/**
 * Everything about a set of tentacles that does not change: the meshes' layout and the resting shapes.
 * Built once per mask and shared by every head wearing it.
 */
export function buildTentacles(specs, { rings = false } = {}) {
  const n = specs.length;
  const rest = new Float32Array(n * K * 3), restN = new Float32Array(n * K * 3), seg = new Float32Array(n * K);
  const pos = [], nor = [], col = [], tube = [], shape = [], glow = [], extra = [], root = [], idx = [];
  const suck = [], suckShape = [], suckGlow = [], suckExtra = [], suckCol = [], suckRoot = [];
  const c = new THREE.Color();
  specs.forEach((s, i) => {
    const { pts, nors } = restShape(s);
    pts.forEach((p, k) => {
      rest.set([p.x, p.y, p.z], (i * K + k) * 3);
      restN.set([nors[k].x, nors[k].y, nors[k].z], (i * K + k) * 3);
      seg[i * K + k] = k ? p.distanceTo(pts[k - 1]) : 0;
    });
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
    const SEG = THREE.MathUtils.clamp(Math.round(s.length * 2.4), 24, 72);
    const RAD = s.r0 > 1.6 ? 14 : 10;
    const phase = s.phase ?? i * 2.399;
    const base = pos.length / 3;
    for (let j = 0; j <= SEG; j++) {
      const t = j / SEG;
      const P = curve.getPoint(t);
      const k = Math.min(K - 2, Math.floor(t * (K - 1)));
      const f = t * (K - 1) - k;
      const N = _d.copy(nors[k]).lerp(nors[k + 1], f);
      const T = curve.getTangent(t);
      N.addScaledVector(T, -N.dot(T)).normalize();
      const B = _a.crossVectors(T, N);
      const r = radiusAt(s, t);
      c.copy(s.color).lerp(s.tipColor ?? s.color, t);
      if (s.rootColor) c.lerp(s.rootColor, 1 - THREE.MathUtils.smoothstep(t, 0.02, 0.2));
      for (let a = 0; a <= RAD; a++) {
        const ang = (a / RAD) * Math.PI * 2;
        const dx = Math.cos(ang) * N.x + Math.sin(ang) * B.x, dy = Math.cos(ang) * N.y + Math.sin(ang) * B.y, dz = Math.cos(ang) * N.z + Math.sin(ang) * B.z;
        pos.push(P.x + r * dx, P.y + r * dy, P.z + r * dz);
        nor.push(dx, dy, dz);
        col.push(c.r, c.g, c.b);
        tube.push(t, ang, i);
        shape.push(s.r0, s.rTip, s.power ?? 1, phase);
        glow.push(s.glow.r, s.glow.g, s.glow.b);
        extra.push(s.stripe ?? -10, s.glowAmount ?? 1, s.bulge ?? 0.12, (s.dashes ?? 0) + Math.min(0.99, s.stripeWidth ?? 0.2));
        root.push(s.flare ?? 0);
      }
    }
    for (let j = 0; j < SEG; j++) {
      for (let a = 0; a < RAD; a++) {
        const p0 = base + j * (RAD + 1) + a, p1 = p0 + RAD + 1;
        idx.push(p0, p0 + 1, p1, p1, p0 + 1, p1 + 1); // facing out
      }
    }
    // suckers in two rows on the inside of the curl, smaller toward the tip
    const sc = s.suckerColor ?? new THREE.Color(0xf3ecff);
    for (let m = 0; m < (s.suckers ?? 0); m++) {
      const t = 0.12 + 0.8 * (m / Math.max(1, s.suckers - 1));
      for (const side of [-0.42, 0.42]) {
        suck.push(t + (side > 0 ? 0.5 : 0) * (0.8 / Math.max(1, s.suckers - 1)), (s.suckerAngle ?? 0) + side, i, s.suckerSize ?? 0.42);
        suckShape.push(s.r0, s.rTip, s.power ?? 1, phase);
        suckGlow.push(s.glow.r, s.glow.g, s.glow.b);
        suckExtra.push(0, (s.glowAmount ?? 1) * (s.suckerGlow ?? 1), s.bulge ?? 0.12, 0);
        suckCol.push(sc.r, sc.g, sc.b);
        suckRoot.push(s.flare ?? 0);
      }
    }
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aTube', new THREE.Float32BufferAttribute(tube, 3));
  geo.setAttribute('aShape', new THREE.Float32BufferAttribute(shape, 4));
  geo.setAttribute('aGlow', new THREE.Float32BufferAttribute(glow, 3));
  geo.setAttribute('aExtra', new THREE.Float32BufferAttribute(extra, 4));
  geo.setAttribute('aRoot', new THREE.Float32BufferAttribute(root, 1));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  geo.computeBoundingBox();

  let suckers = null;
  if (suck.length) {
    const cup = rings ? new THREE.TorusGeometry(1, 0.42, 8, 18) : new THREE.IcosahedronGeometry(1, 2);
    suckers = new THREE.InstancedBufferGeometry();
    suckers.index = cup.index;
    suckers.setAttribute('position', cup.attributes.position);
    suckers.setAttribute('normal', cup.attributes.normal);
    suckers.setAttribute('aSuck', new THREE.InstancedBufferAttribute(new Float32Array(suck), 4));
    suckers.setAttribute('aShape', new THREE.InstancedBufferAttribute(new Float32Array(suckShape), 4));
    suckers.setAttribute('aGlow', new THREE.InstancedBufferAttribute(new Float32Array(suckGlow), 3));
    suckers.setAttribute('aExtra', new THREE.InstancedBufferAttribute(new Float32Array(suckExtra), 4));
    suckers.setAttribute('aSuckCol', new THREE.InstancedBufferAttribute(new Float32Array(suckCol), 3));
    suckers.setAttribute('aRoot', new THREE.InstancedBufferAttribute(new Float32Array(suckRoot), 1));
    suckers.instanceCount = suck.length / 4;
    suckers.boundingSphere = geo.boundingSphere.clone();
  }
  return { specs, n, rest, restN, seg, geo, suckers };
}

// ---------------------------------------------------------------- shaders

const COMMON = /* glsl */ `
uniform sampler2D uCurve;
uniform float uPulse, uEnergy, uGlow, uGlowPass;
const int TK = ${K};
vec3 tcPos(int id, int i) { return texelFetch(uCurve, ivec2(clamp(i, 0, TK - 1), id), 0).xyz; }
vec3 tcNor(int id, int i) { return texelFetch(uCurve, ivec2(TK + clamp(i, 0, TK - 1), id), 0).xyz; }
// the curve through a tentacle's points (Catmull-Rom), its direction and the normal carried along it
void tcEval(int id, float t, out vec3 P, out vec3 T, out vec3 N) {
  float s = clamp(t, 0.0, 1.0) * float(TK - 1);
  int i = min(int(floor(s)), TK - 2);
  float f = s - float(i);
  vec3 p1 = tcPos(id, i), p2 = tcPos(id, i + 1);
  vec3 p0 = i > 0 ? tcPos(id, i - 1) : 2.0 * p1 - p2;
  vec3 p3 = i + 2 < TK ? tcPos(id, i + 2) : 2.0 * p2 - p1;
  vec3 a = 2.0 * p1, b = p2 - p0, c = 2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3, d = -p0 + 3.0 * p1 - 3.0 * p2 + p3;
  P = 0.5 * (a + b * f + c * f * f + d * f * f * f);
  T = normalize(0.5 * (b + 2.0 * c * f + 3.0 * d * f * f) + vec3(1e-6));
  N = mix(tcNor(id, i), tcNor(id, i + 1), f);
  N = normalize(N - dot(N, T) * T + vec3(1e-6));
}
// a band of light travelling from root to tip
float tcWave(float t, float phase) { return pow(0.5 + 0.5 * sin(6.2831853 * (t * 1.8 - uPulse) + phase), 6.0); }
float tcRadius(float t, vec4 shape, float flare) {
  float r = shape.y + (shape.x - shape.y) * pow(max(1.0 - t, 0.0), shape.z);
  float f = 1.0 - smoothstep(0.0, flare < 0.0 ? 0.3 : 0.16, t);
  return r * sqrt(clamp((1.0 - t) / 0.025, 0.0, 1.0)) * (1.0 + flare * (flare < 0.0 ? f : f * f));
}
`;

function patch(material, sucker) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, material.userData.uniforms);
    const head = `${COMMON}
attribute vec4 aShape; attribute vec3 aGlow; attribute vec4 aExtra; attribute float aRoot;
${sucker ? 'attribute vec4 aSuck; attribute vec3 aSuckCol; varying vec3 vSuckCol;' : 'attribute vec3 aTube;'}
varying vec3 vTc; varying vec3 vTcGlow; varying vec4 vTcExtra;
`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${head}`)
      .replace('#include <beginnormal_vertex>', sucker ? /* glsl */ `
        int tcId = int(aSuck.z + 0.5);
        vec3 tcP, tcT, tcN;
        tcEval(tcId, aSuck.x, tcP, tcT, tcN);
        vec3 tcB = cross(tcT, tcN);
        float tcW = tcWave(aSuck.x, aShape.w);
        float tcR = tcRadius(aSuck.x, aShape, aRoot) * (1.0 + aExtra.z * tcW * (0.35 + 0.65 * uEnergy));
        vec3 tcDir = cos(aSuck.y) * tcN + sin(aSuck.y) * tcB;
        vec3 tcSide = cross(tcDir, tcT);
        float tcS = aSuck.w * tcR;
        vec3 objectNormal = normalize(normal.x * tcT + normal.y * tcSide + normal.z * tcDir * 2.0);
        vTc = vec3(aSuck.x, 0.0, aShape.w); vTcGlow = aGlow; vTcExtra = aExtra; vSuckCol = aSuckCol;
      ` : /* glsl */ `
        int tcId = int(aTube.z + 0.5);
        vec3 tcP, tcT, tcN;
        tcEval(tcId, aTube.x, tcP, tcT, tcN);
        vec3 tcB = cross(tcT, tcN);
        float tcR = tcRadius(aTube.x, aShape, aRoot) * (1.0 + aExtra.z * tcWave(aTube.x, aShape.w) * (0.35 + 0.65 * uEnergy));
        vec3 tcDir = cos(aTube.y) * tcN + sin(aTube.y) * tcB;
        vec3 objectNormal = tcDir;
        vTc = vec3(aTube.x, aTube.y, aShape.w); vTcGlow = aGlow; vTcExtra = aExtra;
      `)
      .replace('#include <begin_vertex>', sucker
        ? 'vec3 transformed = tcP + tcR * 0.9 * tcDir + tcS * (position.x * tcT + position.y * tcSide + position.z * 0.5 * tcDir);'
        : 'vec3 transformed = tcP + tcR * tcDir;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}\nvarying vec3 vTc; varying vec3 vTcGlow; varying vec4 vTcExtra;${sucker ? '\nvarying vec3 vSuckCol;' : ''}`)
      .replace('#include <color_fragment>', sucker ? '#include <color_fragment>\ndiffuseColor.rgb *= vSuckCol;' : '#include <color_fragment>')
      .replace('#include <emissivemap_fragment>', sucker ? /* glsl */ `#include <emissivemap_fragment>
        float tcW = tcWave(vTc.x, vTc.z);
        vec3 tcGlow = vTcGlow * vTcExtra.y * uGlow * (0.03 + 1.2 * tcW * (0.4 + uEnergy));
        totalEmissiveRadiance += tcGlow;
      ` : /* glsl */ `#include <emissivemap_fragment>
        float tcW = tcWave(vTc.x, vTc.z);
        float tcA = mod(vTc.y - vTcExtra.x + 3.14159265, 6.2831853) - 3.14159265;
        float tcSW = fract(vTcExtra.w);
        float tcStripe = vTcExtra.x < -5.0 ? 0.0 : smoothstep(tcSW, tcSW * 0.15, abs(tcA));
        if (vTcExtra.w >= 1.0) {
          float tcD = fract(vTc.x * floor(vTcExtra.w) + vTc.z * 0.37);
          tcStripe *= smoothstep(0.0, 0.04, tcD) * smoothstep(0.7, 0.62, tcD);
        }
        float tcFade = smoothstep(1.0, 0.8, vTc.x) * smoothstep(0.0, 0.08, vTc.x);
        vec3 tcGlow = vTcGlow * tcFade * vTcExtra.y * uGlow
          * (tcStripe * (0.35 + 1.4 * tcW * (0.4 + uEnergy)) + 0.04 * tcW * (0.3 + uEnergy));
        totalEmissiveRadiance += tcGlow;
      `)
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\nif (uGlowPass > 0.5) gl_FragColor = vec4(tcGlow, 1.0);');
  };
  material.customProgramCacheKey = () => (sucker ? 'tentacle-sucker-2' : 'tentacle-tube-2');
  return material;
}

// ---------------------------------------------------------------- one head's tentacles

/**
 * The tentacles on one head: the meshes, and the physics that moves them.
 * @param {ReturnType<typeof buildTentacles>} assets
 * @param {{ tube: object, sucker?: object }} looks MeshPhysicalMaterial settings for the skin and the suckers
 * @param {{ center: number[], radii: number[] }} [head] the ellipsoid tentacles are kept out of
 */
export function createTentacles(assets, looks, head) {
  const { n, rest, restN, seg, specs } = assets;
  const data = new Float32Array(n * 2 * K * 4);
  const tex = new THREE.DataTexture(data, 2 * K, n, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  const uniforms = {
    uCurve: { value: tex }, uPulse: { value: 0 }, uEnergy: { value: 0.3 }, uGlow: { value: 1 }, uGlowPass: GLOW_PASS,
  };
  const tubeMat = patch(new THREE.MeshPhysicalMaterial({ vertexColors: true, ...looks.tube }), false);
  tubeMat.userData.uniforms = uniforms;
  const object = new THREE.Group();
  const tubes = new THREE.Mesh(assets.geo, tubeMat);
  tubes.frustumCulled = false;
  tubes.userData.glowSelf = true;
  object.add(tubes);
  let suckMat = null;
  if (assets.suckers) {
    suckMat = patch(new THREE.MeshPhysicalMaterial({ color: 0xffffff, ...looks.sucker }), true);
    suckMat.userData.uniforms = uniforms;
    const m = new THREE.Mesh(assets.suckers, suckMat);
    m.frustumCulled = false;
    m.userData.glowSelf = true;
    object.add(m);
  }

  // physics state, in the world (the camera's space): P now, Q a step ago
  const P = new Float32Array(n * K * 3), Q = new Float32Array(n * K * 3);
  const local = new Float32Array(n * K * 3); // the drawn points, in the mask's space
  const M = new THREE.Matrix4(), Mi = new THREE.Matrix4();
  const lastRoot = new THREE.Vector3(), rootNow = new THREE.Vector3(), headVel = new THREE.Vector3();
  let ready = false, motion = 0, speech = 0, lastJaw = 0, pulse = 0;
  const hc = head?.center ?? [0, 0, 0], hr = (head?.radii ?? [0, 0, 0]).map((r) => r * 1.04);

  const v = new THREE.Vector3(), w = new THREE.Vector3();
  const toWorld = (i, k, out) => out.set(rest[(i * K + k) * 3], rest[(i * K + k) * 3 + 1], rest[(i * K + k) * 3 + 2]).applyMatrix4(M);

  function reset() {
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < K; k++) {
        toWorld(i, k, v);
        P.set([v.x, v.y, v.z], (i * K + k) * 3);
        Q.set([v.x, v.y, v.z], (i * K + k) * 3);
      }
    }
  }

  function step(h) {
    const gravity = -980 * h * h;
    for (let i = 0; i < n; i++) {
      const s = specs[i];
      const s0 = s.stiff0 ?? 0.6, s1 = s.stiff1 ?? 0.05, g = (s.gravity ?? 0.4) * gravity, damp = s.damp ?? 0.94;
      for (let k = 0; k < K; k++) {
        const o = (i * K + k) * 3;
        toWorld(i, k, v);
        if (k < 2) { // the root rides on the head
          P[o] = Q[o] = v.x; P[o + 1] = Q[o + 1] = v.y; P[o + 2] = Q[o + 2] = v.z;
          continue;
        }
        const u = k / (K - 1);
        const x = P[o], y = P[o + 1], z = P[o + 2];
        P[o] += (x - Q[o]) * damp;
        P[o + 1] += (y - Q[o + 1]) * damp + g;
        P[o + 2] += (z - Q[o + 2]) * damp;
        Q[o] = x; Q[o + 1] = y; Q[o + 2] = z;
        // pulled back toward the resting shape: firmly at the root, loosely at the tip
        const pull = Math.min(1, (s0 + (s1 - s0) * u ** 0.7) * h * 60);
        P[o] += (v.x - P[o]) * pull; P[o + 1] += (v.y - P[o + 1]) * pull; P[o + 2] += (v.z - P[o + 2]) * pull;
      }
      // keep every segment its length, root outward; and out of the head
      for (let k = 2; k < K; k++) {
        const o = (i * K + k) * 3, p = o - 3;
        let dx = P[o] - P[p], dy = P[o + 1] - P[p + 1], dz = P[o + 2] - P[p + 2];
        const L = Math.hypot(dx, dy, dz) || 1e-6, want = seg[i * K + k] * scale;
        dx *= want / L; dy *= want / L; dz *= want / L;
        P[o] = P[p] + dx; P[o + 1] = P[p + 1] + dy; P[o + 2] = P[p + 2] + dz;
        if (s.collide && head) {
          w.set(P[o], P[o + 1], P[o + 2]).applyMatrix4(Mi);
          const ex = (w.x - hc[0]) / hr[0], ey = (w.y - hc[1]) / hr[1], ez = (w.z - hc[2]) / hr[2];
          const f = ex * ex + ey * ey + ez * ez;
          if (f < 1) {
            const kf = 1 / Math.sqrt(f);
            w.set(hc[0] + (w.x - hc[0]) * kf, hc[1] + (w.y - hc[1]) * kf, hc[2] + (w.z - hc[2]) * kf).applyMatrix4(M);
            P[o] = w.x; P[o + 1] = w.y; P[o + 2] = w.z;
          }
        }
      }
    }
  }

  let scale = 1;
  const tmpS = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
  const T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), nr = new THREE.Vector3(), tr = new THREE.Vector3();

  /**
   * @param {{ dt: number, time: number, blend?: Record<string, number>, angVel?: THREE.Vector3, glow?: number }} o
   */
  function update({ dt, time, blend = {}, angVel, glow = 1 }) {
    object.updateWorldMatrix(true, false);
    M.copy(object.matrixWorld);
    Mi.copy(M).invert();
    M.decompose(rootNow, tmpQ, tmpS);
    scale = (tmpS.x + tmpS.y + tmpS.z) / 3;

    // how lively: the head moving, and the mouth talking
    if (dt > 0 && ready) {
      headVel.subVectors(rootNow, lastRoot).divideScalar(dt);
      const moving = Math.min(1.5, headVel.length() / 45 + (angVel ? angVel.length() / 2.2 : 0));
      motion += (moving - motion) * (1 - Math.exp(-dt / (moving > motion ? 0.08 : 0.7)));
      const jaw = blend.jawOpen ?? 0;
      const talking = Math.min(1, jaw * 1.6 + Math.abs(jaw - lastJaw) / dt * 0.12);
      lastJaw = jaw;
      speech += (talking - speech) * (1 - Math.exp(-dt / (talking > speech ? 0.05 : 0.45)));
    }
    const energy = THREE.MathUtils.clamp(0.25 + 0.6 * speech + 0.35 * motion, 0, 1.4);
    pulse += dt * (0.32 + 0.75 * speech + 0.3 * motion);
    uniforms.uPulse.value = pulse;
    uniforms.uEnergy.value = energy;
    uniforms.uGlow.value = glow;

    // the physics, in fixed small steps; a jump (a new head, a cut, the first frame) starts it again at rest
    const jumped = ready && rootNow.distanceTo(lastRoot) > 25 * scale;
    if (!ready || dt <= 0 || jumped) { reset(); ready = true; } else {
      const steps = Math.min(4, Math.ceil(dt / (1 / 60)));
      for (let k = 0; k < steps; k++) step(Math.min(dt, 0.1) / steps);
    }
    lastRoot.copy(rootNow);

    // what is drawn: the physics, back in the mask's space, with waves of writhing on top
    const lively = 0.45 + 1.1 * motion + 0.35 * speech;
    for (let i = 0; i < n; i++) {
      const s = specs[i];
      const amp = (s.writhe ?? 0.8) * lively;
      const ph = i * 1.7;
      for (let k = 0; k < K; k++) {
        const o = (i * K + k) * 3;
        v.set(P[o], P[o + 1], P[o + 2]).applyMatrix4(Mi);
        if (k >= 2) {
          const u = k / (K - 1);
          const a = amp * u ** 1.4;
          nr.set(restN[o], restN[o + 1], restN[o + 2]);
          tr.set(rest[o] - rest[o - 3], rest[o + 1] - rest[o - 2], rest[o + 2] - rest[o - 1]).normalize();
          B.crossVectors(tr, nr);
          v.addScaledVector(nr, a * Math.sin(6.283 * (u * 0.9 - time * 0.42) + ph))
            .addScaledVector(B, a * 0.8 * Math.sin(6.283 * (u * 0.7 - time * 0.31) + ph * 1.3));
        }
        local[o] = v.x; local[o + 1] = v.y; local[o + 2] = v.z;
      }
      // a frame at each point, the normal carried along from the root's
      N.set(restN[i * K * 3], restN[i * K * 3 + 1], restN[i * K * 3 + 2]);
      for (let k = 0; k < K; k++) {
        const o = (i * K + k) * 3;
        const a = Math.max(0, k - 1), b = Math.min(K - 1, k + 1);
        T.set(local[(i * K + b) * 3] - local[(i * K + a) * 3], local[(i * K + b) * 3 + 1] - local[(i * K + a) * 3 + 1], local[(i * K + b) * 3 + 2] - local[(i * K + a) * 3 + 2]).normalize();
        N.addScaledVector(T, -N.dot(T)).normalize();
        const row = i * 2 * K * 4;
        data.set([local[o], local[o + 1], local[o + 2], 1], row + k * 4);
        data.set([N.x, N.y, N.z, 0], row + (K + k) * 4);
      }
    }
    tex.needsUpdate = true;
    return { energy, speech, motion };
  }

  return {
    object,
    update,
    dispose() { tex.dispose(); tubeMat.dispose(); suckMat?.dispose(); },
  };
}
