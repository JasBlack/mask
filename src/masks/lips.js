// Thin lips that take the shape of the words. Two thin tubes along the line of the lips and the dark of the mouth
// between them, rebuilt every frame from the wearer's mouth (MediaPipe's ARKit expressions): how far the jaw drops,
// rounding for "oo" (pucker, funnel), stretching for "ee" (smile, stretch), pressing shut for "m b p" (close, press),
// the upper lip lifting and the lower one rolling in for "f v", the corners up for a smile and down for a frown.
import * as THREE from 'three';

const N = 28, RAD = 8;

/**
 * @param {(x: number, y: number) => { p: THREE.Vector3, n: THREE.Vector3 }} surface the face at (x, y): point, normal
 * @param {{ x: number, y: number, halfWidth: number }} at the middle of the mouth, and half its width at rest
 */
export function createLips(surface, at, lipMat, darkMat) {
  const tube = () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((N + 1) * (RAD + 1) * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array((N + 1) * (RAD + 1) * 3), 3));
    const idx = [];
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < RAD; j++) {
        const a = i * (RAD + 1) + j, b = a + RAD + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
    g.setIndex(idx);
    return g;
  };
  const fan = new THREE.BufferGeometry();
  fan.setAttribute('position', new THREE.BufferAttribute(new Float32Array((N + 1) * 2 * 3), 3));
  fan.setAttribute('normal', new THREE.BufferAttribute(new Float32Array((N + 1) * 2 * 3), 3));
  const fidx = [];
  for (let i = 0; i < N; i++) { const u = i * 2, l = u + 1; fidx.push(u, l, u + 2, u + 2, l, l + 2); }
  fan.setIndex(fidx);

  const upper = new THREE.Mesh(tube(), lipMat), lower = new THREE.Mesh(tube(), lipMat);
  const inside = new THREE.Mesh(fan, darkMat);
  const object = new THREE.Group();
  for (const m of [upper, lower, inside]) { m.frustumCulled = false; object.add(m); }

  const U = Array.from({ length: N + 1 }, () => new THREE.Vector3());
  const L = Array.from({ length: N + 1 }, () => new THREE.Vector3());
  const NU = Array.from({ length: N + 1 }, () => new THREE.Vector3());
  const T = new THREE.Vector3(), Nn = new THREE.Vector3(), B = new THREE.Vector3();

  function fill(geo, P, NS, radius) {
    const pos = geo.attributes.position.array, nor = geo.attributes.normal.array;
    for (let i = 0; i <= N; i++) {
      T.subVectors(P[Math.min(N, i + 1)], P[Math.max(0, i - 1)]).normalize();
      Nn.copy(NS[i]).addScaledVector(T, -NS[i].dot(T)).normalize();
      B.crossVectors(T, Nn);
      const r = radius(i / N * 2 - 1);
      for (let j = 0; j <= RAD; j++) {
        const a = (j / RAD) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        const o = (i * (RAD + 1) + j) * 3;
        const dx = c * Nn.x + s * B.x, dy = c * Nn.y + s * B.y, dz = c * Nn.z + s * B.z;
        pos[o] = P[i].x + r * dx; pos[o + 1] = P[i].y + r * dy; pos[o + 2] = P[i].z + r * dz;
        nor[o] = dx; nor[o + 1] = dy; nor[o + 2] = dz;
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.normal.needsUpdate = true;
  }

  const b = (blend, k) => blend[k] ?? 0;
  /** @param {Record<string, number>} blend the wearer's expressions, smoothed */
  function update(blend) {
    const jaw = b(blend, 'jawOpen'), funnel = b(blend, 'mouthFunnel'), pucker = b(blend, 'mouthPucker');
    const close = b(blend, 'mouthClose'), press = (b(blend, 'mouthPressLeft') + b(blend, 'mouthPressRight')) / 2;
    const rollU = b(blend, 'mouthRollUpper'), rollL = b(blend, 'mouthRollLower');
    const upUp = (b(blend, 'mouthUpperUpLeft') + b(blend, 'mouthUpperUpRight')) / 2;
    const lowDown = (b(blend, 'mouthLowerDownLeft') + b(blend, 'mouthLowerDownRight')) / 2;
    const shift = (b(blend, 'mouthLeft') - b(blend, 'mouthRight')) * 0.9;
    const side = (s) => ({
      smile: b(blend, `mouthSmile${s}`), frown: b(blend, `mouthFrown${s}`), stretch: b(blend, `mouthStretch${s}`), dimple: b(blend, `mouthDimple${s}`),
    });
    const Lf = side('Left'), Rt = side('Right');
    const round = Math.min(1, pucker + funnel * 0.8);
    const halfW = (s) => at.halfWidth * (1 + 0.3 * s.smile + 0.25 * s.stretch + 0.08 * s.dimple - 0.45 * round);
    const wL = halfW(Lf), wR = halfW(Rt);
    // how far apart the lips are: the jaw, less the lips held shut over it, more when rounded or the lower lip drops
    // (normal speech opens the jaw only a little: it is scaled up so the words show)
    const open = Math.max(0, Math.min(1, jaw * 1.8) ** 0.8 * 2.6 * (1 - Math.min(1, close * 1.6)) * (1 - 0.6 * press) + funnel * 0.8 + lowDown * 0.7 + upUp * 0.3);
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * 2 - 1; // -1 the wearer's right corner, +1 the left
      const s = t > 0 ? Lf : Rt;
      const x = at.x + shift + t * (t > 0 ? wL : wR);
      const mid = 1 - t * t;
      const corner = 0.5 * s.smile * t * t - 0.42 * s.frown * t * t - 0.1 * s.stretch * t * t;
      const yU = at.y + corner + 0.14 * mid + open * 0.32 * mid ** 0.7 + upUp * 0.3 * mid;
      const yL = at.y + corner - 0.1 * mid - open * 0.7 * mid ** 0.7 - lowDown * 0.25 * mid;
      const fwd = 0.18 + (0.75 * pucker + 0.45 * funnel) * mid;
      const su = surface(x, yU), sl = surface(x, yL);
      U[i].copy(su.p).addScaledVector(su.n, fwd);
      L[i].copy(sl.p).addScaledVector(sl.n, fwd);
      NU[i].copy(su.n);
    }
    const thin = 1 - 0.35 * press - 0.2 * close;
    fill(upper.geometry, U, NU, (t) => (0.07 + 0.17 * (1 - 0.7 * t * t)) * (1 - 0.55 * rollU) * thin * (1 + 0.25 * round));
    fill(lower.geometry, L, NU, (t) => (0.07 + 0.21 * (1 - 0.7 * t * t)) * (1 - 0.55 * rollL) * thin * (1 + 0.25 * round));
    // the dark of the mouth, a little behind the lips
    const fp = fan.attributes.position.array, fn = fan.attributes.normal.array;
    for (let i = 0; i <= N; i++) {
      const u = U[i], l = L[i], n = NU[i];
      fp.set([u.x - n.x * 0.12, u.y - n.y * 0.12, u.z - n.z * 0.12, l.x - n.x * 0.12, l.y - n.y * 0.12, l.z - n.z * 0.12], i * 6);
      fn.set([n.x, n.y, n.z, n.x, n.y, n.z], i * 6);
    }
    fan.attributes.position.needsUpdate = true;
    fan.attributes.normal.needsUpdate = true;
    inside.visible = open > 0.02;
  }
  update({});
  return { object, update, dispose() { upper.geometry.dispose(); lower.geometry.dispose(); fan.dispose(); } };
}
