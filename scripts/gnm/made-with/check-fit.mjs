// The browser's fit (src/masks/skinFit.js) run here on the saved tracker output, and judged as the Python trial was:
// how far the head's surface is from where GNM's own landmark model (GLR) sees it.
import { readFileSync } from 'node:fs';
const [repo, data, metaPath] = process.argv.slice(2);
globalThis.document = { baseURI: 'file:///' };
const { parseHead, fromScores } = await import(`${repo}/src/masks/gnmHead.js`);
const { SkinModel, SkinFit } = await import(`${repo}/src/masks/skinFit.js`);
const head = parseHead(readFileSync(`${repo}/public/models/gnm-head.bin`));
const model = new SkinModel(head);
const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
const LM = meta.signatures[0].tasks[0].landmarks.landmark_indices.slice(0, 663);
const V = head.vertices;
// vertex normals at rest and which vertices are part of the head that is drawn
const normal = new Float32Array(V * 3), inHead = new Uint8Array(V), P = head.positions, T = head.triangles;
for (let f = 0; f < T.length; f += 3) {
  const a = T[f] * 3, b = T[f + 1] * 3, c = T[f + 2] * 3;
  const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
  const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  for (const j of [a, b, c]) { normal[j] += n[0]; normal[j + 1] += n[1]; normal[j + 2] += n[2]; inHead[j / 3] = 1; }
}
/** positions of the 663 landmark vertices for a shape and an expression */
function landmarks(shape, expr) {
  const out = new Float64Array(663 * 3), where = new Map(LM.map((v, i) => [v, i]));
  LM.forEach((v, i) => { for (let k = 0; k < 3; k++) out[i * 3 + k] = P[v * 3 + k]; });
  for (let k = 0; k < head.shapeCount; k++) if (shape[k]) LM.forEach((v, i) => { for (let e = 0; e < 3; e++) out[i * 3 + e] += shape[k] * head.shapes[(k * V + v) * 3 + e] * head.shapeSteps[k]; });
  for (let k = 0; k < head.names.length; k++) {
    if (!expr[k]) continue;
    for (let n = head.exprStart[k]; n < head.exprStart[k + 1]; n++) {
      const i = where.get(head.exprIndex[n]);
      if (i !== undefined) for (let e = 0; e < 3; e++) out[i * 3 + e] += expr[k] * head.exprMoves[n * 3 + e] * head.exprSteps[k];
    }
  }
  return out;
}
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const p90 = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length * 0.9)] : NaN; };
function judge(shape, expr, R, d, pose, lens, glr) {
  const X = landmarks(shape, expr), piv = model.pivot, far = [], mm = [];
  for (let i = 0; i < 663; i++) {
    const v = LM[i];
    if (!inHead[v] || glr.sig[i] >= 4) continue;
    const px = X[i * 3] - piv[0], py = X[i * 3 + 1] - piv[1], pz = X[i * 3 + 2] - piv[2];
    const y = [R[0] * px + R[1] * py + R[2] * pz + piv[0] + d[0], R[3] * px + R[4] * py + R[5] * pz + piv[1] + d[1], R[6] * px + R[7] * py + R[8] * pz + piv[2] + d[2]];
    const c = [0, 1, 2].map((r) => pose[r] * y[0] + pose[4 + r] * y[1] + pose[8 + r] * y[2] + pose[12 + r]);
    const n0 = [normal[v * 3], normal[v * 3 + 1], normal[v * 3 + 2]], nl = Math.hypot(...n0) || 1;
    const n1 = [R[0] * n0[0] + R[1] * n0[1] + R[2] * n0[2], R[3] * n0[0] + R[4] * n0[1] + R[5] * n0[2], R[6] * n0[0] + R[7] * n0[1] + R[8] * n0[2]];
    const nc = [0, 1, 2].map((r) => (pose[r] * n1[0] + pose[4 + r] * n1[1] + pose[8 + r] * n1[2]) / nl);
    const l = Math.hypot(...c);
    if (-(nc[0] * c[0] + nc[1] * c[1] + nc[2] * c[2]) / l < 0.15) continue;
    const u = lens.cx - lens.f * c[0] / c[2], w = lens.cy + lens.f * c[1] / c[2];
    const e = Math.hypot(u - glr.pts[i][0], w - glr.pts[i][1]);
    far.push(e); mm.push(e * -c[2] / lens.f * 10);
  }
  return [median(far), p90(far), median(mm), p90(mm)];
}
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], Z = [0, 0, 0];
let ms = 0, steps = 0;
for (const name of ['expr24', 'pose24', 'stills', 'faces']) {
  const mp = JSON.parse(readFileSync(`${data}/${name}-mpfull.json`, 'utf8')), glr = JSON.parse(readFileSync(`${data}/${name}-glr.json`, 'utf8'));
  const single = name === 'stills' || name === 'faces';
  let fit = new SkinFit(model);
  const scores = new Float32Array(head.names.length), rows = [];
  for (let n = 0; n < mp.length; n++) {
    if (!mp[n] || !glr[n] || median(glr[n].sig) > 6) continue;
    if (single) fit = new SkinFit(model);
    const [W, H] = mp[n].size, lens = { f: (H / 2) / Math.tan((63 / 2) * Math.PI / 180), cx: W / 2, cy: H / 2 };
    fromScores(head.names, mp[n].blend, scores);
    const g = { pts: glr[n].pts, sig: glr[n].sig };
    const today = judge(new Float32Array(head.shapeCount), scores, I, Z, mp[n].m, lens, g);
    const t0 = performance.now();
    fit.step((i) => mp[n].lm[i], mp[n].m, lens, scores, { learn: true, passes: fit.frames === 0 ? 3 : 1 });
    ms += performance.now() - t0; steps++;
    const tight = judge(fit.shape, fit.expr, fit.turn, fit.shift, mp[n].m, lens, g);
    rows.push({ today, tight, err: fit.error, used: fit.used });
  }
  const col = (k, j) => median(rows.map((r) => r[k][j]));
  console.log(`${name}: ${rows.length} frames. today ${col('today', 2).toFixed(1)} mm (p90 ${col('today', 3).toFixed(1)}) -> tight ${col('tight', 2).toFixed(1)} mm (p90 ${col('tight', 3).toFixed(1)});  px ${col('today', 0).toFixed(2)} -> ${col('tight', 0).toFixed(2)};  own fit ${median(rows.map((r) => r.err)).toFixed(2)} px, points used ${median(rows.map((r) => r.used))}`);
  if (single) console.log(`   closer on ${rows.filter((r) => r.tight[2] < r.today[2]).length} of ${rows.length}; worst today ${Math.max(...rows.map((r) => r.today[2])).toFixed(1)} mm, worst tight ${Math.max(...rows.map((r) => r.tight[2])).toFixed(1)} mm`);
}
console.log(`a frame's fit takes ${(ms / steps).toFixed(2)} ms here on average`);
