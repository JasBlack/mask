// Which vertices of the head lie inside the tracker's own outline of the face (FACE_OVAL), over every frame there is:
// what a mask must cover to hide "the face" as the tool and its leak test mean it.
//   node region.mjs <repo> <data> <out.json>
import { readFileSync, writeFileSync } from 'node:fs';
const [repo, data, out] = process.argv.slice(2);
globalThis.document = { baseURI: 'file:///' };
const { parseHead, fromScores } = await import(`${repo}/src/masks/gnmHead.js`);
const { SkinModel, SkinFit } = await import(`${repo}/src/masks/skinFit.js`);
const { FACE_OVAL } = await import(`${repo}/src/tracking/canonical.js`);
const head = parseHead(readFileSync(`${repo}/public/models/gnm-head.bin`));
const model = new SkinModel(head);
const V = head.vertices, P = head.positions, T = head.triangles;
const seen = new Uint32Array(V), inside = new Uint32Array(V);
const pos = new Float32Array(V * 3), nrm = new Float32Array(V * 3);
function shapeOf(fit) {
  pos.set(P);
  for (let k = 0; k < head.shapeCount; k++) { const a = fit.shape[k] * head.shapeSteps[k]; if (a) for (let j = 0; j < V * 3; j++) pos[j] += a * head.shapes[k * V * 3 + j]; }
  for (let k = 0; k < head.names.length; k++) {
    const a = fit.expr[k] * head.exprSteps[k];
    if (!a) continue;
    for (let n = head.exprStart[k]; n < head.exprStart[k + 1]; n++) { const j = head.exprIndex[n] * 3; pos[j] += a * head.exprMoves[n * 3]; pos[j + 1] += a * head.exprMoves[n * 3 + 1]; pos[j + 2] += a * head.exprMoves[n * 3 + 2]; }
  }
  nrm.fill(0);
  for (let f = 0; f < T.length; f += 3) {
    const a = T[f] * 3, b = T[f + 1] * 3, c = T[f + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const j of [a, b, c]) { nrm[j] += n[0]; nrm[j + 1] += n[1]; nrm[j + 2] += n[2]; }
  }
}
const inPoly = (x, y, poly) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
let frames = 0;
for (const name of ['expr24', 'pose24', 'stills', 'faces']) {
  const mp = JSON.parse(readFileSync(`${data}/${name}-mpfull.json`, 'utf8'));
  const single = name === 'stills' || name === 'faces';
  let fit = new SkinFit(model);
  const scores = new Float32Array(head.names.length);
  for (let n = 0; n < mp.length; n++) {
    if (!mp[n]) continue;
    if (single) fit = new SkinFit(model);
    const [W, H] = mp[n].size, lens = { f: (H / 2) / Math.tan((63 / 2) * Math.PI / 180), cx: W / 2, cy: H / 2 };
    fromScores(head.names, mp[n].blend, scores);
    fit.step((i) => mp[n].lm[i], mp[n].m, lens, scores, { learn: true, passes: fit.frames === 0 ? 3 : 1 });
    if (!single && n % 2) continue;
    shapeOf(fit);
    const poly = FACE_OVAL.map((i) => mp[n].lm[i]);
    const R = fit.turn, d = fit.shift, piv = model.pivot, m = mp[n].m;
    for (let v = 0; v < V; v++) {
      if (head.part[v] !== 0) continue;
      const px = pos[v * 3] - piv[0], py = pos[v * 3 + 1] - piv[1], pz = pos[v * 3 + 2] - piv[2];
      const y = [R[0] * px + R[1] * py + R[2] * pz + piv[0] + d[0], R[3] * px + R[4] * py + R[5] * pz + piv[1] + d[1], R[6] * px + R[7] * py + R[8] * pz + piv[2] + d[2]];
      const c = [0, 1, 2].map((r) => m[r] * y[0] + m[4 + r] * y[1] + m[8 + r] * y[2] + m[12 + r]);
      const n0 = [nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2]], nl = Math.hypot(...n0) || 1;
      const n1 = [R[0] * n0[0] + R[1] * n0[1] + R[2] * n0[2], R[3] * n0[0] + R[4] * n0[1] + R[5] * n0[2], R[6] * n0[0] + R[7] * n0[1] + R[8] * n0[2]];
      const nc = [0, 1, 2].map((r) => (m[r] * n1[0] + m[4 + r] * n1[1] + m[8 + r] * n1[2]) / nl);
      const l = Math.hypot(...c), s = Math.cbrt(Math.abs(m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5])));
      if (-(nc[0] * c[0] + nc[1] * c[1] + nc[2] * c[2]) / l / s < 0.1) continue;
      seen[v]++;
      if (inPoly(lens.cx - lens.f * c[0] / c[2], lens.cy + lens.f * c[1] / c[2], poly)) inside[v]++;
    }
    frames++;
  }
}
const share = new Float32Array(V);
for (let v = 0; v < V; v++) share[v] = seen[v] >= 8 ? inside[v] / seen[v] : 0;
const hist = [0.02, 0.05, 0.1, 0.25, 0.5, 0.9].map((t) => [t, share.filter((x) => x > t).length]);
console.log(`${frames} frames; skin vertices ${head.part.filter((p) => p === 0).length}; inside the outline in more than t of the frames they faced the camera:`, JSON.stringify(hist));
writeFileSync(out, JSON.stringify({ frames, share: Array.from(share, (x) => +x.toFixed(3)) }));
