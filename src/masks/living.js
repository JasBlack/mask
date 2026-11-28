// "Living Satyr": the character from the owner's picture, with every tentacle alive. The head is the Iridescent
// Satyr's (shell, slicked-back tentacle hair, black dome eyes ringed in amber), its skin now an oil slick that shifts
// colour with the angle and slowly flows. The horns, the moustache, a crown of curls, the tentacles at the back and
// the whole beard are living tentacles (tentacles.js): they swing and lag when the head moves, writhe on their own,
// and bands of light run down them, faster and brighter while the wearer talks. The beard hangs from the jaw, so it
// moves with the mouth.
import * as THREE from 'three';
import { taperedTube, tint, merge, rng, smooth } from './geom.js';
import { buildTentacles, createTentacles } from './tentacles.js';
import {
  C, R, D2R, on, normalAt, skull, buildShell, buildHair,
  SKIN, SKIN_LIGHT, HAIR, HAIR_HI, PEARL, LIME, PINK, TEAL, ORANGE, CYAN, YELLOW,
} from './satyr.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const col = (hex) => new THREE.Color(hex);
const NEON = [LIME, PINK, TEAL, ORANGE, YELLOW, col(0xa98bff), CYAN];
const JAW_PIVOT = V(0, 0.6, -2.4);

// ---------------------------------------------------------------- the tentacles, at rest

function hornSpecs() {
  return [-1, 1].map((sgn) => ({
    // up and out from the crown, arching down the side of the head, the tip flicking out again
    root: skull(66, sgn * 52, -1.4),
    dir: V(sgn * 0.55, 0.83, -0.12),
    axis: V(0, 0.1, -sgn),
    length: 27,
    curl: (u) => (u < 0.62 ? 0.36 : 0.36 - 1.5 * (u - 0.62)),
    lean: (u) => 0.07 * u,
    r0: 3.3, rTip: 0.3, power: 0.95,
    color: col(0x231b2c), tipColor: col(0x5d4c74),
    glow: LIME, glowAmount: 0.8, stripe: Math.PI, bulge: 0.06,
    suckers: 14, suckerColor: col(0xd2bdff),
    stiff0: 0.9, stiff1: 0.45, gravity: 0.08, writhe: 0.45, damp: 0.9,
  }));
}

function moustacheSpecs() {
  return [-1, 1].map((sgn) => {
    const big = sgn > 0; // the wearer's left curls up into a big S, as in the picture
    return {
      root: on(sgn * 1.3, -2.6, -0.4),
      dir: V(sgn, -0.3, 0.5),
      axis: V(0, 0.15, -sgn),
      length: big ? 19 : 15,
      curl: (u) => (u < 0.36 ? 0.2 : -(big ? 0.72 : 0.5) * ((u - 0.36) / 0.64) ** 0.8),
      r0: 1.75, rTip: 0.14, power: 0.9,
      color: PEARL, tipColor: col(big ? 0xffd9b0 : 0xd8d0ff),
      glow: big ? ORANGE : YELLOW, glowAmount: 1.1, stripe: Math.PI * 0.5, bulge: 0.14,
      suckers: 11, suckerColor: col(0xffe6f2),
      stiff0: 0.8, stiff1: 0.16, gravity: 0.25, writhe: 0.55, collide: true,
    };
  });
}

function crownSpecs(rand) {
  const out = [];
  for (const az of [-52, -30, -10, 12, 32, 54]) {
    const root = skull(64 + rand() * 18, az + (rand() - 0.5) * 8, -0.4);
    const n = normalAt(root);
    const back = V(0, 0.15, -1);
    out.push({
      root,
      dir: n.clone().lerp(back, 0.35).normalize(),
      axis: new THREE.Vector3().crossVectors(n, back).normalize(),
      length: 6 + rand() * 3,
      curl: (u) => 0.25 + 0.55 * u,
      r0: 0.75, rTip: 0.08, power: 0.8,
      color: HAIR, tipColor: HAIR_HI,
      glow: NEON[Math.floor(rand() * NEON.length)], glowAmount: 0.8, stripe: rand() * 6.28, bulge: 0.1,
      stiff0: 0.75, stiff1: 0.25, gravity: 0.1, writhe: 0.35,
    });
  }
  return out;
}

function backSpecs(rand) {
  const out = [];
  for (let k = 0; k < 8; k++) {
    const az = -68 + (136 * k) / 7 + (rand() - 0.5) * 8;
    const root = skull(128 + rand() * 18, az, -0.6);
    const lat = V(Math.cos(az * D2R), 0, Math.sin(az * D2R));
    const way = rand() > 0.5 ? 1 : -1;
    out.push({
      root,
      dir: V(Math.sin(az * D2R) * 0.35, -0.75, -0.55),
      axis: lat,
      length: 12 + rand() * 6,
      curl: (u) => 0.05 + 0.35 * u ** 2 * way,
      r0: 1.05, rTip: 0.1, power: 0.8,
      color: HAIR, tipColor: new THREE.Color().copy(HAIR).lerp(HAIR_HI, 0.8),
      glow: NEON[Math.floor(rand() * NEON.length)], glowAmount: 0.9, stripe: rand() * 6.28, bulge: 0.14,
      stiff0: 0.5, stiff1: 0.03, gravity: 0.6, writhe: 1.0, collide: true,
    });
  }
  return out;
}

/** The beard: three rows round the jaw, longest under the chin, every tip curling forward. */
function beardSpecs(rand) {
  const out = [];
  [13, 11, 9, 6].forEach((count, row) => {
    for (let k = 0; k < count; k++) {
      const s = -1 + (2 * (k + 0.5 + (rand() - 0.5) * 0.5)) / count;
      const as = Math.min(1, Math.abs(s));
      const th = s * 100 * D2R;
      const y = -4.9 + 8.2 * as ** 1.7 - row * 1.5 + (rand() - 0.5) * 0.6;
      const k2 = Math.sqrt(Math.max(0.05, 1 - ((y - C[1]) / R[1]) ** 2));
      const taper = 1 - 0.14 * smooth(-0.25, -0.95, (y - C[1]) / R[1]);
      const root = V(R[0] * taper * k2 * Math.sin(th) * 0.95, y, C[2] + R[2] * k2 * Math.cos(th) * 0.95);
      const outward = V(Math.sin(th), 0, Math.cos(th));
      const lat = V(Math.cos(th), 0, -Math.sin(th));
      const length = Math.max(7, (19 - 7 * as ** 1.3) * (0.85 + 0.3 * rand()) - row * 1.2);
      const tip = -(0.65 + 0.75 * rand()) * (rand() < 0.85 ? 1 : -0.8);
      const glow = NEON[Math.floor(rand() * NEON.length)];
      const base = new THREE.Color().copy(HAIR).lerp(HAIR_HI, rand() * 0.5);
      const wav = (rand() - 0.5) * 0.18, wph = rand() * 6.28;
      out.push({
        root, dir: outward.clone().multiplyScalar(0.28).add(V(0, -1, 0)).normalize(), axis: lat,
        length,
        curl: (u) => 0.04 + tip * u ** 2.2,
        lean: (u) => wav * Math.sin(u * 7 + wph),
        r0: 1.95 - 0.25 * row + (rand() - 0.5) * 0.35, rTip: 0.12, power: 0.9,
        color: base, tipColor: new THREE.Color().copy(base).lerp(glow, 0.3),
        glow, glowAmount: 0.75 + rand() * 0.55, stripe: rand() * 6.28, bulge: 0.16,
        suckers: k % 3 === 1 ? 6 : 0, suckerColor: PEARL,
        stiff0: 0.6, stiff1: 0.05, gravity: 0.55, writhe: 0.8 + rand() * 0.6, damp: 0.93, collide: true,
      });
    }
  });
  return out;
}

// ---------------------------------------------------------------- the skin

/** An oil-slick sheen over the skin's own colours: the hue shifts with the angle, and slowly flows. */
function oilSlick(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSlickPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSlickPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime, uSlick, uRim;\nvarying vec3 vSlickPos;')
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        {
          float ndv = clamp(abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0);
          float h = 0.55 * (1.0 - ndv) + 0.16 * sin(vSlickPos.x * 0.33 + uTime * 0.23)
            + 0.13 * sin(vSlickPos.y * 0.27 - vSlickPos.z * 0.21 - uTime * 0.17) + 0.08;
          vec3 rb = 0.5 + 0.5 * cos(6.2831853 * (h + vec3(0.0, 0.33, 0.67)));
          float k = uSlick * (0.3 + 0.7 * smoothstep(0.1, 0.9, 1.0 - ndv));
          // the rainbow at the skin's own brightness, so it tints rather than whitens
          float lum = dot(diffuseColor.rgb, vec3(0.3, 0.5, 0.2));
          diffuseColor.rgb = mix(diffuseColor.rgb, rb * lum * 1.45, k);
        }`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
        float slickRim = pow(1.0 - clamp(abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0), 3.0);
        totalEmissiveRadiance += vec3(0.42, 0.36, 1.0) * slickRim * uRim;`);
  };
  material.customProgramCacheKey = () => 'oil-slick-1';
  return material;
}

// ---------------------------------------------------------------- the light it reflects

/**
 * The character's own surroundings to reflect: violet above, a magenta light on one side and a cyan one on the
 * other, a soft lilac key from the front, near black below. The room the app uses for the other masks is white,
 * and dark glossy tentacles mirroring a white room look like steel.
 */
function alienEnv() {
  const S = 64;
  const face = (paint) => {
    const c = Object.assign(document.createElement('canvas'), { width: S, height: S });
    paint(c.getContext('2d'));
    return c;
  };
  const side = (spot, spotSize = 0.5) => face((g) => {
    const grad = g.createLinearGradient(0, 0, 0, S);
    grad.addColorStop(0, '#2a1450');
    grad.addColorStop(0.45, '#5b2a9e');
    grad.addColorStop(0.62, '#3a1d6a');
    grad.addColorStop(1, '#07040d');
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
    if (spot) {
      const r = g.createRadialGradient(S / 2, S * 0.4, 0, S / 2, S * 0.4, S * spotSize);
      r.addColorStop(0, spot);
      r.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = r;
      g.fillRect(0, 0, S, S);
    }
  });
  const top = face((g) => {
    const r = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S * 0.7);
    r.addColorStop(0, '#b48cff');
    r.addColorStop(1, '#2a1450');
    g.fillStyle = r;
    g.fillRect(0, 0, S, S);
  });
  const bottom = face((g) => { g.fillStyle = '#06030b'; g.fillRect(0, 0, S, S); });
  // +X, -X, +Y, -Y, +Z (toward the camera), -Z
  const tex = new THREE.CubeTexture([
    side('rgba(255,90,210,1)'), side('rgba(80,240,255,1)'), top, bottom, side('rgba(236,222,255,1)', 0.7), side(null),
  ]);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------- built once

let cache = null;
function assets() {
  if (cache) return cache;
  const rand = rng(20261128);
  const shell = buildShell();
  // a longer, broader nose than the satyr's, as in the picture
  const nose = new THREE.SphereGeometry(1, 24, 16);
  nose.scale(1.9, 3.3, 1.85);
  const np = on(0, 0.3, 0.1);
  nose.translate(np.x, np.y, np.z);
  // a solid core behind the beard, so nothing shows between the tentacles
  const core = new THREE.SphereGeometry(1, 20, 14);
  core.scale(6.0, 7.4, 4.0).translate(0, -11.6, 2.4).translate(-JAW_PIVOT.x, -JAW_PIVOT.y, -JAW_PIVOT.z);
  cache = {
    skin: merge([shell.skin, tint(nose, SKIN_LIGHT)]),
    dark: merge([shell.cap, ...buildHair(rand)]),
    core: tint(core, new THREE.Color().copy(HAIR).multiplyScalar(0.7)),
    head: buildTentacles([...hornSpecs(), ...moustacheSpecs(), ...crownSpecs(rand), ...backSpecs(rand)]),
    beard: buildTentacles(beardSpecs(rand)),
    env: alienEnv(),
    eyeGeo: new THREE.SphereGeometry(2.5, 32, 24),
    ringGeo: new THREE.TorusGeometry(2.4, 0.24, 12, 48),
    lidGeo: new THREE.SphereGeometry(2.66, 32, 14, 0, Math.PI * 2, 0, Math.PI / 2),
    mouthGeo: new THREE.SphereGeometry(1, 20, 14),
    browGeo: [-1, 1].map((sgn) => {
      const pivot = on(sgn * 4.4, 6.0, 0.6);
      const geo = taperedTube([on(sgn * 1.2, 5.2, 0.5), on(sgn * 4.4, 6.25, 0.8), on(sgn * 7.6, 5.8, 0.55)], {
        radial: 8, segments: 14, radius: (t) => 1.0 - 0.45 * t, color: HAIR,
      }).translate(-pivot.x, -pivot.y, -pivot.z);
      return { geo, pivot };
    }),
  };
  return cache;
}

// no iridescence on the tentacles: on a dark, glossy surface it turns to chrome
const WET = { roughness: 0.4, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.16, envMapIntensity: 0.9 };

function create() {
  const a = assets();
  const root = new THREE.Group();
  const slick = { uTime: { value: 0 }, uSlick: { value: 0.5 }, uRim: { value: 0.22 } };
  const skinMat = oilSlick(new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.28, clearcoat: 0.7, clearcoatRoughness: 0.15, iridescence: 0.5, iridescenceIOR: 1.5,
    iridescenceThicknessRange: [220, 520], envMapIntensity: 0.8,
  }), slick);
  const lidMat = oilSlick(new THREE.MeshPhysicalMaterial({ color: SKIN, roughness: 0.3, clearcoat: 0.6, iridescence: 0.4, envMapIntensity: 0.7 }), slick);
  const darkMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.2, envMapIntensity: 0.35 });
  const eyeMat = new THREE.MeshPhysicalMaterial({ color: 0x020204, roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 0.7 });
  const amber = new THREE.MeshStandardMaterial({ color: 0xffa52e, emissive: 0xff8a1a, emissiveIntensity: 0.6, roughness: 0.3 });
  const ringGlow = new THREE.MeshBasicMaterial({ color: 0xff9a2a });
  const mouthMat = new THREE.MeshStandardMaterial({ color: 0x120a22, roughness: 0.6 });

  root.add(new THREE.Mesh(a.skin, skinMat), new THREE.Mesh(a.dark, darkMat));

  const eyes = [-1, 1].map((sgn) => {
    const centre = on(sgn * 4.45, 3.0, -0.6);
    const g = new THREE.Group();
    g.position.copy(centre);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normalAt(centre));
    const ring = new THREE.Mesh(a.ringGeo, amber);
    ring.position.z = 0.78;
    ring.userData.glowMaterial = ringGlow;
    const upper = new THREE.Mesh(a.lidGeo, lidMat);
    const lower = new THREE.Mesh(a.lidGeo, lidMat);
    lower.scale.y = -1;
    g.add(new THREE.Mesh(a.eyeGeo, eyeMat), ring, upper, lower);
    root.add(g);
    return { upper, lower };
  });

  const brows = a.browGeo.map(({ geo, pivot }) => {
    const m = new THREE.Mesh(geo, darkMat);
    m.position.copy(pivot);
    root.add(m);
    return { mesh: m, y: pivot.y };
  });

  const mouth = new THREE.Mesh(a.mouthGeo, mouthMat);
  mouth.position.copy(on(0, -5.4, -0.05));
  root.add(mouth);

  for (const m of [skinMat, lidMat, darkMat, eyeMat, amber, mouthMat]) m.envMap = a.env;
  const looks = {
    tube: { ...WET, envMap: a.env },
    sucker: { roughness: 0.26, clearcoat: 0.6, clearcoatRoughness: 0.1, iridescence: 0.5, envMapIntensity: 0.9, envMap: a.env },
  };
  const headShape = { center: C, radii: R };
  const headT = createTentacles(a.head, looks, headShape);
  root.add(headT.object);

  // the beard hangs from the jaw: it opens with the mouth, and the physics feels it
  const jaw = new THREE.Group();
  jaw.position.copy(JAW_PIVOT);
  const beardT = createTentacles(a.beard, looks, headShape);
  beardT.object.position.copy(JAW_PIVOT).negate();
  jaw.add(new THREE.Mesh(a.core, darkMat), beardT.object);
  root.add(jaw);

  const b = (blend, name) => blend[name] ?? 0;
  function update({ dt, time, blend = {}, angVel, glow = 1 }) {
    eyes.forEach((e, i) => {
      const side = i ? 'Left' : 'Right';
      const blink = b(blend, `eyeBlink${side}`), squint = b(blend, `eyeSquint${side}`), wide = b(blend, `eyeWide${side}`);
      e.upper.rotation.x = (-52 - 14 * wide + 122 * Math.min(1, blink * 1.15) + 12 * squint) * D2R;
      e.lower.rotation.x = -(-58 + 30 * squint + 40 * blink) * D2R;
    });
    brows.forEach((br, i) => {
      const side = i ? 'Left' : 'Right', sgn = i ? 1 : -1;
      const down = b(blend, `browDown${side}`), up = b(blend, `browOuterUp${side}`), inner = b(blend, 'browInnerUp');
      br.mesh.rotation.z = sgn * (0.34 * down - 0.26 * inner + 0.1 * up);
      br.mesh.position.y = br.y - 0.75 * down + 0.8 * up + 0.35 * inner;
    });
    const open = b(blend, 'jawOpen');
    const pucker = Math.max(b(blend, 'mouthPucker'), b(blend, 'mouthFunnel'));
    const smile = (b(blend, 'mouthSmileLeft') + b(blend, 'mouthSmileRight')) / 2;
    mouth.scale.set(2.3 * (1 - 0.35 * pucker + 0.25 * smile), 0.2 + 2.1 * open, 0.9);
    mouth.position.y = -5.4 - 0.9 * open;
    jaw.rotation.x = 0.22 * open;

    slick.uTime.value = time;
    const lively = headT.update({ dt, time, blend, angVel, glow });
    beardT.update({ dt, time, blend, angVel, glow });
    // the eye rings breathe with the beard's light
    const pulse = 0.5 + 0.5 * Math.sin(time * 2.1);
    amber.emissiveIntensity = (0.25 + 0.3 * lively.energy + 0.15 * pulse) * glow;
    ringGlow.color.setRGB(1.0, 0.55, 0.12).multiplyScalar((0.2 + 0.55 * lively.energy + 0.2 * pulse) * glow);
  }
  update({ dt: 0, time: 0, blend: {}, angVel: new THREE.Vector3() });
  return {
    object: root,
    update,
    dispose() { headT.dispose(); beardT.dispose(); for (const m of [skinMat, lidMat, darkMat, eyeMat, amber, ringGlow, mouthMat]) m.dispose(); },
  };
}

export const living = {
  id: 'living',
  name: 'Living Satyr',
  note: 'Living tentacles: they swing with your head, writhe, and glow as you talk',
  swatch: ['#7f86ea', '#b6f074', '#ff9638'],
  body: 'pearl',
  create,
};
