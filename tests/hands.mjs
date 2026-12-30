// Hands in front of the mask: does a hand raised before the face come out in front, and does anything else?
//
// Steps a video through the app one frame at a time and draws every frame twice, without and with `hands in front`.
// What the mask changed in the first and the second shows again is what the key put back.
//
//   node tests/hands.mjs <video> <out folder> [fps=10] [mask=satyr] [maxFrames]
//
// TRUTH=<video> in the environment is the same clip with only the hands in white on black. With it the test says how
// much of the hand the mask had taken came back (should be most of it) and how much that is not hand was shown
// (should be next to nothing: that is face, hair or background showing through the mask). A saved picture then has
// what was shown and is not hand in red, and hand that stayed hidden in blue.
// Such a pair is made by laying a cut-out hand over a clip: no clip of a real hand comes with its own truth, so a
// real one is checked by eye in the saved pictures (source, without, with).
// EVERY=5 saves every fifth frame (default 6). SCENE=layer runs it as a layer. FACE=cut|drawn|none for the Scribble.
// ENGINE=close|rtmw3d for the other engines. Needs "npm run build" and "npm run preview" (port 5421).
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)('playwright');

const [video, outDir, fps = '10', mask = 'satyr', maxFrames = '100000'] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(`http://127.0.0.1:5421/?delegate=cpu&engine=${process.env.ENGINE ?? 'mediapipe'}`);
await page.waitForFunction(() => window.__mask, null, { timeout: 120000 });
if (['close', 'rtmw3d'].includes(process.env.ENGINE)) await page.waitForFunction((e) => window.__mask.tracker?.kind === e, process.env.ENGINE, { timeout: 300000 });
await page.evaluate((id) => window.__mask.selectMask(id), mask);
if (process.env.FACE) await page.evaluate((f) => window.__mask.setMaskFace(f), process.env.FACE);
if (process.env.SCENE) await page.evaluate((s) => window.__mask.setScene(s), process.env.SCENE);
await page.setInputFiles('#file-input', video);
await page.waitForFunction(() => window.__mask.state.kind === 'file', null, { timeout: 30000 });
// the key, as a person would turn it on: the hand tracker is fetched then
await page.click('#hands-front');
await page.waitForFunction(() => window.__mask.engines.hands && window.__mask.tracker.wantHands, null, { timeout: 120000 });
if (process.env.TRUTH) {
  await page.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'truth-input'; i.hidden = true; document.body.append(i); });
  await page.setInputFiles('#truth-input', process.env.TRUTH);
}

const result = await page.evaluate(async ({ fps, maxFrames, every }) => {
  const { stage, tracker, state } = window.__mask;
  const v = document.getElementById('video');
  v.pause();
  state.loop++; // stop the live loop: this test drives the frames itself
  state.manual = true;
  tracker.reset();
  await tracker.setMaxPeople(1);
  Object.assign(stage.settings, { strict: false, mirror: false, look: 'none' });
  tracker.failClosed = false;
  const seekOn = (el, t) => new Promise((r) => { el.addEventListener('seeked', r, { once: true }); el.currentTime = t; });
  const w = v.videoWidth, h = v.videoHeight;
  let tv = null, tctx = null;
  const tfile = document.getElementById('truth-input')?.files[0];
  if (tfile) {
    tv = document.createElement('video');
    tv.muted = true; tv.src = URL.createObjectURL(tfile);
    await new Promise((r) => tv.addEventListener('loadeddata', r, { once: true }));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    tctx = c.getContext('2d', { willReadFrequently: true });
  }
  const total = Math.min(maxFrames, Math.floor(v.duration * fps));
  const frames = [], shots = [];
  const sheet = document.createElement('canvas');
  const k = Math.min(1, 360 / w);
  sheet.width = Math.round(w * k) * 4; sheet.height = Math.round(h * k);
  const sctx = sheet.getContext('2d');
  const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h;
  const mctx = tmp.getContext('2d');
  const keep = document.createElement('canvas'); keep.width = w; keep.height = h;
  const kctx = keep.getContext('2d');
  const t0 = performance.now();
  const far = (a, b, o, lim) => Math.abs(a[o] - b[o]) > lim || Math.abs(a[o + 1] - b[o + 1]) > lim || Math.abs(a[o + 2] - b[o + 2]) > lim;
  for (let i = 0; i < total; i++) {
    await seekOn(v, (i + 0.5) / fps);
    stage.captureFrame(v, w, h);
    const tracks = await tracker.update(stage.frame, w, h, t0 + (i * 1000) / fps);
    stage.settings.handsFront = false;
    stage.render(tracks, 1 / fps);
    const A = stage.octx.getImageData(0, 0, w, h).data;
    kctx.drawImage(stage.out, 0, 0);
    stage.settings.handsFront = true;
    stage.render(tracks, 0);
    const B = stage.octx.getImageData(0, 0, w, h).data;
    const S = stage.fctx.getImageData(0, 0, w, h).data;
    let near = null, core = null;
    if (tv) {
      await seekOn(tv, (i + 0.5) / fps);
      // the hand a little larger (what may be shown at its edge) and a little smaller (what is hand for sure)
      tctx.filter = 'blur(3px)';
      tctx.drawImage(tv, 0, 0, w, h);
      tctx.filter = 'none';
      const T = tctx.getImageData(0, 0, w, h).data;
      near = new Uint8Array(w * h); core = new Uint8Array(w * h);
      for (let p = 0; p < w * h; p++) { near[p] = T[p * 4] > 12 ? 1 : 0; core[p] = T[p * 4] > 243 ? 1 : 0; }
    }
    // the face itself, from this frame's own face points: what must not be shown
    let face = null, faceArea = 0;
    const lms = tracks[0]?.landmarks;
    if (lms) {
      // (the outline of all the points, by gift wrapping)
      const pts = lms.map((l) => [l.x * w, l.y * h]);
      let start = 0;
      for (let n = 1; n < pts.length; n++) if (pts[n][0] < pts[start][0]) start = n;
      const ring = [];
      let at = start;
      do {
        ring.push(pts[at]);
        let next = (at + 1) % pts.length;
        for (let n = 0; n < pts.length; n++) {
          const c = (pts[next][0] - pts[at][0]) * (pts[n][1] - pts[at][1]) - (pts[next][1] - pts[at][1]) * (pts[n][0] - pts[at][0]);
          if (c < 0) next = n;
        }
        at = next;
      } while (at !== start && ring.length < 500);
      mctx.clearRect(0, 0, w, h);
      mctx.fillStyle = '#fff';
      mctx.beginPath(); ring.forEach(([x, y], n) => (n ? mctx.lineTo(x, y) : mctx.moveTo(x, y))); mctx.closePath(); mctx.fill();
      const F = mctx.getImageData(0, 0, w, h).data;
      face = new Uint8Array(w * h);
      for (let p = 0; p < w * h; p++) if (F[p * 4 + 3] > 128) { face[p] = 1; faceArea++; }
    }
    // what the mask changed, what came back, and whether that was hand
    let changed = 0, back = 0, taken = 0, restored = 0, spill = 0, spillFace = 0;
    const marks = stage.octx.createImageData(w, h);
    for (let p = 0, o = 0; p < w * h; p++, o += 4) {
      if (!far(A, S, o, 24)) continue;
      changed++;
      const shown = !far(B, S, o, 10);
      if (shown) back++;
      if (core) {
        if (core[p]) { taken++; if (shown) restored++; else { marks.data[o + 2] = 255; marks.data[o + 3] = 200; } }
        else if (shown && !near[p]) { spill++; if (face?.[p]) spillFace++; marks.data[o] = 255; marks.data[o + 3] = 255; }
      }
    }
    const head = tracks[0];
    frames.push({
      i, state: head?.state ?? 'none', headZ: head ? Math.round(-head.pos.z) : null, hidden: stage.report.hidden,
      ...stage.hands.report, handZ: (tracks.hands ?? []).map((x) => Math.round(x.z)),
      changed, back, taken, restored, spill, spillFace, faceArea, handMs: Math.round(tracker.stats.handMs),
    });
    if (i % every === 0 && shots.length < 60) {
      const cw = Math.round(w * k), ch = Math.round(h * k);
      sctx.drawImage(stage.frame, 0, 0, cw, ch);
      sctx.drawImage(keep, 0, 0, w, h, cw, 0, cw, ch);
      sctx.drawImage(stage.out, 2 * cw, 0, cw, ch);
      sctx.drawImage(stage.out, 3 * cw, 0, cw, ch);
      mctx.clearRect(0, 0, w, h); mctx.putImageData(marks, 0, 0);
      sctx.drawImage(tmp, 0, 0, w, h, 3 * cw, 0, cw, ch);
      // the hand tracker's points, on the source
      sctx.fillStyle = '#39ff88';
      for (const hand of tracks.hands ?? []) for (let j = 0; j < 21; j++) sctx.fillRect(hand.px[j * 2] * k - 1, hand.px[j * 2 + 1] * k - 1, 3, 3);
      shots.push({ i, url: sheet.toDataURL('image/jpeg', 0.85) });
    }
  }
  return { frames, shots, w, h };
}, { fps: Number(fps), maxFrames: Number(maxFrames), every: Number(process.env.EVERY ?? 6) });

for (const s of result.shots) await writeFile(`${outDir}/frame-${String(s.i).padStart(4, '0')}.jpg`, Buffer.from(s.url.split(',')[1], 'base64'));
await writeFile(`${outDir}/frames.json`, JSON.stringify(result.frames));
const f = result.frames;
const withHand = f.filter((x) => x.found > 0);
console.log(`${f.length} frames, ${result.w} x ${result.h}. a hand found in ${withHand.length}, shown in front in ${f.filter((x) => x.shown > 0).length} (by its shape alone in ${f.filter((x) => x.tight > 0).length}; behind ${f.filter((x) => x.behind > 0).length}, doubted ${f.filter((x) => x.doubted > 0).length})`);
console.log(`head: face ${f.filter((x) => x.state === 'face').length}, body ${f.filter((x) => x.state === 'body').length}, hold ${f.filter((x) => x.state === 'hold').length}, none ${f.filter((x) => x.state === 'none').length}; hand tracker about ${Math.round(withHand.reduce((a, x) => a + x.handMs, 0) / Math.max(1, withHand.length))} ms a frame`);
if (process.env.TRUTH) {
  const over = f.filter((x) => x.taken > 200); // frames where the mask had taken a real piece of the hand
  const rec = over.map((x) => x.restored / x.taken);
  const sp = f.map((x) => x.spill / (result.w * result.h));
  console.log(`the mask took part of the hand in ${over.length} frames. of that, back in front: ${(100 * rec.reduce((a, b) => a + b, 0) / Math.max(1, rec.length)).toFixed(1)}% on average, ${(100 * Math.min(1, ...rec)).toFixed(1)}% at worst`);
  console.log(`shown and not hand: ${(100 * Math.max(0, ...sp)).toFixed(3)}% of the picture at worst, ${(100 * sp.reduce((a, b) => a + b, 0) / Math.max(1, sp.length)).toFixed(4)}% on average`);
  const inFace = f.filter((x) => x.faceArea > 0).map((x) => x.spillFace / x.faceArea);
  console.log(`of that, inside the outline of the face: ${(100 * Math.max(0, ...inFace)).toFixed(3)}% of the face at worst, ${(100 * inFace.reduce((a, b) => a + b, 0) / Math.max(1, inFace.length)).toFixed(4)}% on average, in ${f.filter((x) => x.spillFace > 0).length} frames`);
  for (const x of over) if (x.restored / x.taken < 0.6) console.log(`  frame ${x.i}: only ${(100 * x.restored / x.taken).toFixed(0)}% back (state ${x.state}, found ${x.found}, shown ${x.shown}, behind ${x.behind}, doubted ${x.doubted}, hand ${x.handZ} cm, head ${x.headZ} cm)`);
}
await browser.close();
