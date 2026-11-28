// "Living Satyr": the character in the owner's picture, alive. Small black orbs bulging from the sides of the face in
// puffy lids, almost no nose, thin pale lips that take the shape of the words (lips.js), painted pastel cheeks. From
// beside the nose, pearly tentacles fan out past the mouth and snake round the sides of the head. A pile of thick
// charcoal tentacles slicked back for hair, with lime dashes and purple ring suckers; horns arching out of it; a long
// dark curly beard with bright stripes, hanging from the jaw so it moves when the wearer talks. Every tentacle is
// alive (tentacles.js): it swings and lags with the head, writhes, and light runs down it, faster while talking.
import * as THREE from 'three';
import { tint, merge, rng, smooth } from './geom.js';
import { buildTentacles, createTentacles } from './tentacles.js';
import { createLips } from './lips.js';
import { C, R, D2R, on, normalAt, skull, buildShell } from './satyr.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const col = (hex) => new THREE.Color(hex);
const JAW_PIVOT = V(0, 0.6, -2.4);

// the picture's palette
const PERI = col(0x7d8cff), LAV = col(0xb3b2ff), CYAN = col(0x55f0e6), MINT = col(0x9df5b0), YEL = col(0xeef56e), PEACH = col(0xffb88a);
const CHAR = col(0x1e1b22), CHAR_HI = col(0x3a3440), LIMEG = col(0xcdf562), RING = col(0x8e22d8), BEAD = col(0xeee4ff);
const PEARL = col(0xf6f2ff), ORANGE = col(0xff8f2e), PINK = col(0xff5fae), TEAL = col(0x3fe0c8);
const BEARD_BASE = [col(0x121014), col(0x1d0c14), col(0x161a10), col(0x0d1a1c), col(0x16111a), col(0x121014)];
const BEARD_GLOW = [col(0xff4f8a), col(0xb8d84a), ORANGE, col(0x30d0c0), col(0xff4f8a), col(0xb8d84a)];

/** Point on the skull's surface direction at elevation `el` (0 forehead .. 180 nape) and azimuth `az`, and the way along it. */
function skullFrame(el, az, lift) {
  const p = skull(el, az, lift);
  const q = skull(el + 1, az, lift);
  return { p, dir: q.sub(p).normalize(), n: normalAt(p) };
}

// ---------------------------------------------------------------- hair: a pile of thick tentacles slicked back

function hairSpecs(rand) {
  const out = [];
  const N = 9;
  for (let k = 0; k < N; k++) {
    const az = -70 + (140 * k) / (N - 1) + (rand() - 0.5) * 6;
    const el0 = 22 + 14 * Math.abs(az) / 70 + rand() * 4;
    const r0 = 2.8 + rand() * 0.9;
    const lift = r0 * 1.05 + 0.6 * (1 - Math.abs(az) / 70);
    const { p, dir, n } = skullFrame(el0, az, lift);
    const lat = new THREE.Vector3().crossVectors(dir, n).normalize();
    const length = 24 + rand() * 7;
    const wrap = (length / 11) / (12 + lift); // per step, to follow the skull with the pile's height
    const flick = rand() < 0.65 ? 1 : -0.6;
    const cross = (rand() - 0.5) * 0.16;
    out.push({
      root: p.addScaledVector(n, -lift * 0.55), dir: dir.clone().addScaledVector(n, 0.18).normalize(), axis: lat.clone().negate(), length,
      curl: (u) => (u < 0.72 ? wrap : wrap - 1.9 * flick * (u - 0.72)),
      lean: (u) => cross * Math.sin(u * 3.5 + k),
      r0, rTip: 0.3, power: 0.65,
      color: CHAR, tipColor: CHAR_HI,
      glow: LIMEG, glowAmount: 1.8, stripe: Math.PI + (rand() - 0.5) * 1.6, dashes: 7 + Math.floor(rand() * 5), stripeWidth: 0.07, bulge: 0.05,
      suckers: 6, suckerColor: RING, suckerAngle: Math.PI + (rand() - 0.5), suckerSize: 0.2, suckerGlow: 0.1,
      stiff0: 0.92, stiff1: 0.55, gravity: 0.04, writhe: 0.35,
    });
  }
  // curled tips standing up at the crown
  for (const az of [-38, -8, 26, 50]) {
    const { p, dir, n } = skullFrame(48 + rand() * 12, az, 5.5);
    const lat = new THREE.Vector3().crossVectors(dir, n).normalize();
    out.push({
      root: p, dir: dir.clone().lerp(n, 0.6).normalize(), axis: lat.clone().negate(),
      length: 10 + rand() * 4,
      curl: (u) => 0.1 + 0.9 * u * u,
      r0: 1.8, rTip: 0.12, power: 0.8,
      color: CHAR, tipColor: col(0x7c6a80),
      glow: LIMEG, glowAmount: 1.2, stripe: Math.PI, dashes: 4, stripeWidth: 0.1, bulge: 0.08,
      suckers: 2, suckerColor: RING, suckerAngle: Math.PI, suckerSize: 0.35, suckerGlow: 0.15,
      stiff0: 0.8, stiff1: 0.3, gravity: 0.05, writhe: 0.4,
    });
  }
  return out;
}

// ---------------------------------------------------------------- horns, moustache

function faceSpecs() {
  const horns = [-1, 1].map((sgn) => ({
    // out of the side of the hair, out and down, the tip flicking up again
    root: skull(52, sgn * 50, 3.0),
    dir: V(sgn * 0.62, 0.76, -0.18),
    axis: V(0, 0.1, -sgn),
    length: 25,
    curl: (u) => (u < 0.62 ? 0.36 : 0.36 - 2.9 * (u - 0.62)),
    lean: (u) => 0.06 * u,
    r0: 3.2, rTip: 0.26, power: 0.95,
    color: col(0x3d3540), tipColor: col(0x8a7488),
    glow: LIMEG, glowAmount: 1.3, stripe: Math.PI, dashes: 6, stripeWidth: 0.08, bulge: 0.05,
    suckers: 15, suckerColor: BEAD, suckerSize: 0.4,
    stiff0: 0.92, stiff1: 0.5, gravity: 0.06, writhe: 0.4, damp: 0.9,
  }));
  const SKIN_ROOT = col(0x8d92ff);
  const nose = (points, o) => ({
    points, root: points[0], dir: V(1, 0, 0), axis: o.axis, length: 0, curl: () => 0,
    rTip: 0.14, power: 0.85,
    color: PEARL, tipColor: col(0xe8deff),
    glowAmount: 1.3, stripe: Math.PI * 0.5, stripeWidth: 0.16, bulge: 0.12,
    suckerColor: BEAD, suckerSize: 0.45,
    stiff0: 0.85, stiff1: 0.25, gravity: 0.15, writhe: 0.45, collide: true,
    ...o,
  });
  const stache = [
    // the wearer's left: thin out of the nostril, fanning out past the corner of the mouth, along the jaw, up the
    // side of the face and round toward the back of the head
    nose([on(0.45, -2.0, -0.7), on(2.2, -3.0, 0.7), on(4.2, -4.6, 1.3), on(6.2, -5.8, 1.6), V(9.2, -6.0, 3.4), V(11.6, -3.2, 2.4),
      V(12.6, 0.6, 0.9), V(12.3, 4.4, -1.6), V(10.8, 6.8, -5.0), V(8.8, 7.2, -8.6), V(8.4, 4.8, -10.4)],
    { axis: V(0, 0, -1), r0: 1.3, glow: ORANGE, suckers: 18, flare: -0.65, rootColor: SKIN_ROOT }),
    // the wearer's right: the same way round, shorter
    nose([on(-0.45, -2.0, -0.7), on(-2.2, -3.0, 0.7), on(-4.2, -4.8, 1.3), on(-6.2, -6.0, 1.6), V(-9.2, -6.2, 3.4), V(-11.6, -3.4, 2.4),
      V(-12.4, 0.4, 0.9), V(-11.8, 3.8, -1.8), V(-10.2, 5.4, -4.8)],
    { axis: V(0, 0, 1), r0: 1.2, glow: YEL, suckers: 14, flare: -0.65, rootColor: SKIN_ROOT }),
  ];
  return [...horns, ...stache];
}

// ---------------------------------------------------------------- the beard: long, dense, wavy, a rounded end

function beardSpecs(rand) {
  const out = [];
  [16, 14, 12, 10, 7].forEach((count, row) => {
    for (let k = 0; k < count; k++) {
      const s = -1 + (2 * (k + 0.5 + (rand() - 0.5) * 0.5)) / count;
      const as = Math.min(1, Math.abs(s));
      const th = s * 96 * D2R;
      // the top row starts well under the lips, lowest in the middle, so the mouth always shows
      const y = -7.6 + 6.6 * as ** 1.6 - row * 1.4 - (row === 0 ? 0.9 * (1 - smooth(0.15, 0.45, as)) : 0) + (rand() - 0.5) * 0.5;
      const k2 = Math.sqrt(Math.max(0.05, 1 - ((y - C[1]) / R[1]) ** 2));
      const taper = 1 - 0.14 * smooth(-0.25, -0.95, (y - C[1]) / R[1]);
      const root = V(R[0] * taper * k2 * Math.sin(th) * 0.94, y, C[2] + R[2] * k2 * Math.cos(th) * 0.94);
      const outward = V(Math.sin(th), 0, Math.cos(th));
      const lat = V(Math.cos(th), 0, -Math.sin(th));
      const length = Math.max(11, (26 - 9 * as ** 1.2) * (0.9 + 0.2 * rand()) - row * 1.3);
      // the tips roll in under the beard, so the end is a rounded mass
      const roll = 1.7 + 0.6 * rand();
      const pale = false; // (pale strands down the middle read as hanging tongues)
      const base = pale ? col(0xb8d8c0) : BEARD_BASE[Math.floor(rand() * BEARD_BASE.length)].clone();
      const glow = BEARD_GLOW[Math.floor(rand() * BEARD_GLOW.length)];
      const wav = 0.38 + rand() * 0.2, wf = 15 + rand() * 6, wph = rand() * 6.28;
      out.push({
        root, dir: outward.clone().multiplyScalar(0.62).add(V(0, -1, 0)).normalize(), axis: lat,
        length,
        curl: (u) => 0.05 * Math.sin(u * wf * 0.5 + wph) + roll * smooth(0.45, 1, u) * 0.6,
        lean: (u) => wav * Math.sin(u * wf + wph),
        r0: (pale ? 1.7 : 2.2) - 0.15 * row + (rand() - 0.5) * 0.35, rTip: 0.14, power: 0.7,
        color: base, tipColor: base.clone().lerp(glow, 0.12),
        glow, glowAmount: 1.0 + rand() * 0.4, stripeWidth: 0.12, stripe: rand() * 6.28, dashes: rand() < 0.3 ? 0 : 5 + Math.floor(rand() * 6), bulge: 0.1,
        suckers: k % 3 === 0 ? 5 : 0, suckerColor: BEAD, suckerSize: 0.3, suckerGlow: 0.4,
        stiff0: 0.7, stiff1: 0.35, gravity: 0.25, writhe: 0.4 + rand() * 0.3, damp: 0.93, collide: true,
      });
    }
  });
  return out;
}

// ---------------------------------------------------------------- the skin, painted as in the picture

function paintFace(geo) {
  const p = geo.attributes.position;
  const colors = geo.attributes.color;
  const c = new THREE.Color(), r = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i);
    const ax = Math.abs(X);
    c.copy(PERI).lerp(LAV, smooth(3.5, 0, ax) * 0.45);
    // the cheeks: cyan by the eye, through mint and yellow, to peach toward the jaw and ear
    const cheek = smooth(2.6, 5.2, ax) * smooth(-8, -3, Y) * smooth(7, 3.5, Y) * smooth(-6, 0, Z);
    if (cheek > 0) {
      const t = THREE.MathUtils.clamp((ax - 3) / 6.5 + (2 - Y) / 14, 0, 1);
      if (t < 0.33) r.copy(CYAN).lerp(MINT, t / 0.33);
      else if (t < 0.66) r.copy(MINT).lerp(YEL, (t - 0.33) / 0.33);
      else r.copy(YEL).lerp(PEACH, (t - 0.66) / 0.34);
      c.lerp(r, cheek * (X > 0 ? 0.95 : 0.7));
    }
    // a cool blue-cyan wash over the brow
    c.lerp(CYAN, smooth(4, 7, Y) * smooth(4, 1, ax) * 0.25);
    // soft into the hair (the same hairline the cap follows) and into the beard under the chin
    const brow = 4.7 + 0.05 * X * X + 0.45 * Math.min(ax, 2.4);
    c.lerp(CHAR, smooth(brow - 3.2, brow + 0.4, Y) * 0.95);
    c.lerp(CHAR, smooth(2.4, 0.0, Z) * smooth(-9.5, -7, Y) * 0.92); // and toward the hair at the sides
    c.lerp(col(0x1f1b22), smooth(-6.4, -8.6, Y) * 0.9);
    colors.setXYZ(i, c.r, c.g, c.b);
  }
  colors.needsUpdate = true;
  return geo;
}

function oilSlick(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSlickPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSlickPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime, uSlick, uRim, uSelf;\nvarying vec3 vSlickPos;')
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        {
          float ndv = clamp(abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0);
          float h = 0.55 * (1.0 - ndv) + 0.16 * sin(vSlickPos.x * 0.33 + uTime * 0.23)
            + 0.13 * sin(vSlickPos.y * 0.27 - vSlickPos.z * 0.21 - uTime * 0.17) + 0.08;
          vec3 rb = 0.5 + 0.5 * cos(6.2831853 * (h + vec3(0.0, 0.33, 0.67)));
          float k = uSlick * smoothstep(0.25, 0.95, 1.0 - ndv);
          float lum = dot(diffuseColor.rgb, vec3(0.3, 0.5, 0.2));
          diffuseColor.rgb = mix(diffuseColor.rgb, rb * lum * 1.45, k);
        }`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
        float slickRim = pow(1.0 - clamp(abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0), 3.0);
        totalEmissiveRadiance += vec3(0.62, 0.5, 1.0) * slickRim * uRim;
        totalEmissiveRadiance += diffuseColor.rgb * uSelf;`);
  };
  material.customProgramCacheKey = () => 'oil-slick-b';
  return material;
}

/** A purple world, as in the picture, but with a soft white key from the front so the skin keeps its colours. */
function env() {
  const S = 64;
  const face = (paint) => { const c = Object.assign(document.createElement('canvas'), { width: S, height: S }); paint(c.getContext('2d')); return c; };
  const side = (spot, size = 0.5, y = 0.4) => face((g) => {
    const grad = g.createLinearGradient(0, 0, 0, S);
    grad.addColorStop(0, '#4a1fb0'); grad.addColorStop(0.5, '#8a2cff'); grad.addColorStop(1, '#14082e');
    g.fillStyle = grad; g.fillRect(0, 0, S, S);
    if (spot) {
      const r = g.createRadialGradient(S / 2, S * y, 0, S / 2, S * y, S * size);
      r.addColorStop(0, spot); r.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = r; g.fillRect(0, 0, S, S);
    }
  });
  const top = face((g) => { const r = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S * 0.7); r.addColorStop(0, '#d8c8ff'); r.addColorStop(1, '#5a2ad0'); g.fillStyle = r; g.fillRect(0, 0, S, S); });
  const bottom = face((g) => { g.fillStyle = '#1a0a3a'; g.fillRect(0, 0, S, S); });
  const tex = new THREE.CubeTexture([side('rgba(255,140,230,1)'), side('rgba(120,240,255,1)'), top, bottom, side('rgba(255,255,255,1)', 0.75, 0.35), side(null)]);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

let cache = null;
function assets() {
  if (cache) return cache;
  const rand = rng(20261128);
  const shell = buildShell();
  // a small alien nose: a soft bump with two dark slits, the tentacles grow out from beside it
  const nose = new THREE.SphereGeometry(1, 24, 16);
  nose.scale(0.95, 0.55, 0.32); // almost no nose: a faint rise with two slits
  const np = on(0, -1.6, -0.05);
  nose.translate(np.x, np.y, np.z);
  const nostrils = [-1, 1].map((sgn) => {
    const g = new THREE.SphereGeometry(1, 14, 10);
    g.scale(0.26, 0.11, 0.2).rotateZ(sgn * 0.6);
    const q = on(sgn * 0.42, -1.85, 0.22);
    return tint(g.translate(q.x, q.y, q.z), col(0x2a1640));
  });
  const core = new THREE.SphereGeometry(1, 24, 18);
  core.scale(9.2, 12, 6.8).translate(0, -18, 3.6).translate(-JAW_PIVOT.x, -JAW_PIVOT.y, -JAW_PIVOT.z);
  const cap = shell.cap.clone();
  cap.translate(-C[0], -C[1], -C[2]).scale(1.08, 1.08, 1.07).translate(C[0], C[1] + 0.6, C[2] - 0.9);
  cache = {
    skin: merge([paintFace(shell.skin), tint(nose, col(0x8f8cff)), ...nostrils]),
    cap: tint(cap, CHAR),
    core: tint(core, col(0x1f1b22)),
    hair: buildTentacles(hairSpecs(rand), { rings: true }),
    face: buildTentacles(faceSpecs()),
    beard: buildTentacles(beardSpecs(rand)),
    env: env(),
    // small black orbs that bulge from the sides of the face, a thin gold rim, puffy pale lids round them
    eyeGeo: new THREE.SphereGeometry(2.1, 32, 24),
    ringGeo: new THREE.TorusGeometry(1.98, 0.14, 10, 48),
    puffGeo: new THREE.TorusGeometry(2.3, 0.46, 16, 48),
    lidGeo: new THREE.SphereGeometry(2.22, 32, 14, 0, Math.PI * 2, 0, Math.PI / 2),
  };
  return cache;
}

const WET = { roughness: 0.3, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.1, envMapIntensity: 0.75 };

function create() {
  const a = assets();
  const root = new THREE.Group();
  const slick = { uTime: { value: 0 }, uSlick: { value: 0.22 }, uRim: { value: 0.3 }, uSelf: { value: 0.22 } };
  const skinMat = oilSlick(new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.22, clearcoat: 0.8, clearcoatRoughness: 0.08, iridescence: 0.45, iridescenceIOR: 1.5,
    iridescenceThicknessRange: [220, 520], envMapIntensity: 0.55,
  }), slick);
  const lidMat = oilSlick(new THREE.MeshPhysicalMaterial({ color: LAV, roughness: 0.25, clearcoat: 0.6, envMapIntensity: 0.55 }), slick);
  const darkMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.36, clearcoat: 0.2, envMapIntensity: 0.4 });
  const eyeMat = new THREE.MeshPhysicalMaterial({ color: 0x020204, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 0.8 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xffb03a, emissive: 0xff8a1a, emissiveIntensity: 0.35, roughness: 0.25, metalness: 0.4 });
  const ringGlow = new THREE.MeshBasicMaterial({ color: 0xff9a2a });
  const lipMat = new THREE.MeshPhysicalMaterial({ color: 0xe9d2f6, roughness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.1, sheen: 0.5, sheenColor: 0xffe6f6, envMapIntensity: 0.5 });
  const puffMat = oilSlick(new THREE.MeshPhysicalMaterial({ color: 0x9fa6ff, roughness: 0.3, clearcoat: 0.5, envMapIntensity: 0.5 }), slick);
  for (const m of [skinMat, lidMat, darkMat, eyeMat, gold, lipMat, puffMat]) m.envMap = a.env;

  root.add(new THREE.Mesh(a.skin, skinMat), new THREE.Mesh(a.cap, darkMat));
  const eyes = [-1, 1].map((sgn) => {
    const centre = on(sgn * 5.0, 3.7, 0.3);
    const g = new THREE.Group();
    g.position.copy(centre);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), V(sgn * 0.55, 0.06, 0.83).normalize());
    const orb = new THREE.Mesh(a.eyeGeo, eyeMat);
    orb.position.z = 0.6; // it bulges
    const ring = new THREE.Mesh(a.ringGeo, gold);
    ring.position.z = 1.3; // on the orb, where it leaves the lids
    ring.userData.glowMaterial = ringGlow;
    const puff = new THREE.Mesh(a.puffGeo, puffMat);
    puff.position.z = -0.25; // sunk into the face, so it rises out of it rather than sitting on it
    const upper = new THREE.Mesh(a.lidGeo, lidMat), lower = new THREE.Mesh(a.lidGeo, lidMat);
    upper.position.z = lower.position.z = 0.6;
    lower.scale.y = -1;
    g.add(orb, ring, puff, upper, lower);
    root.add(g);
    return { upper, lower };
  });
  // thin pale lips that take the shape of the words
  const lips = createLips((x, y) => { const p = on(x, y, 0); return { p, n: normalAt(p) }; }, { x: 0, y: -4.9, halfWidth: 2.1 },
    lipMat, new THREE.MeshStandardMaterial({ color: 0x1a0822, roughness: 0.7, side: THREE.DoubleSide }));
  root.add(lips.object);

  const looks = {
    tube: { ...WET, envMap: a.env },
    sucker: { roughness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.08, iridescence: 0.4, envMapIntensity: 0.9, envMap: a.env },
  };
  const head = { center: C, radii: R };
  const hairT = createTentacles(a.hair, { ...looks, tube: { ...looks.tube, envMapIntensity: 0.6 } }, head);
  const faceT = createTentacles(a.face, looks, head);
  root.add(hairT.object, faceT.object);
  const jaw = new THREE.Group();
  jaw.position.copy(JAW_PIVOT);
  const beardT = createTentacles(a.beard, { ...looks, tube: { ...looks.tube, envMapIntensity: 0.5 } }, head);
  beardT.object.position.copy(JAW_PIVOT).negate();
  jaw.add(new THREE.Mesh(a.core, darkMat), beardT.object);
  root.add(jaw);

  const b = (blend, name) => blend[name] ?? 0;
  function update({ dt, time, blend = {}, angVel, glow = 1 }) {
    eyes.forEach((e, i) => {
      const side = i ? 'Left' : 'Right';
      const blink = b(blend, `eyeBlink${side}`), squint = b(blend, `eyeSquint${side}`), wide = b(blend, `eyeWide${side}`);
      e.upper.rotation.x = (-58 - 14 * wide + 128 * Math.min(1, blink * 1.15) + 12 * squint) * D2R;
      e.lower.rotation.x = -(-62 + 30 * squint + 40 * blink) * D2R;
    });
    const open = b(blend, 'jawOpen');
    lips.update(blend);
    jaw.rotation.x = 0.22 * open;
    slick.uTime.value = time;
    const lively = faceT.update({ dt, time, blend, angVel, glow });
    hairT.update({ dt, time, blend, angVel, glow });
    beardT.update({ dt, time, blend, angVel, glow });
    gold.emissiveIntensity = (0.2 + 0.25 * lively.energy) * glow;
    ringGlow.color.setRGB(1.0, 0.55, 0.12).multiplyScalar((0.15 + 0.4 * lively.energy) * glow);
  }
  update({ dt: 0, time: 0, blend: {}, angVel: new THREE.Vector3() });
  return {
    object: root,
    update,
    dispose() {
      hairT.dispose(); faceT.dispose(); beardT.dispose(); lips.dispose();
      for (const m of [skinMat, lidMat, darkMat, eyeMat, gold, ringGlow, lipMat, puffMat]) m.dispose();
    },
  };
}

export const living = {
  id: 'living',
  name: 'Living Satyr',
  note: 'Living tentacles that swing with your head and glow as you talk; lips that follow your words',
  swatch: ['#7d8cff', '#cdf562', '#ff8f2e'],
  body: 'pearl',
  create,
};
