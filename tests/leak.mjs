// The test that matters: does a face ever show through?
//
// Steps a video through the app one frame at a time, the way the live loop would see it, and for every frame asks
// a second, independent face detector (no memory of earlier frames) where the faces really are. Every pixel inside
// each real face outline is then compared between the source frame and the finished picture: a pixel that is
// unchanged is a pixel of real face that was shown.
//
//   node tests/leak.mjs <video> <out folder> [fps=12] [stride=1] [pose=auto|always] [mask=satyr] [people=1] [strict=off|on] [maxFrames]
//
// stride > 1 skips source frames, as a slow computer would: harder tracking, same promise.
// EVERY=10 in the environment also saves a picture of every tenth frame, whatever its state.
// A saved picture of a frame that showed real face has the shown pixels in green and the judge's outline in white.
// FACE=cut|drawn|none sets the Scribble's eyes and mouth (cut shows the wearer's own, so it is expected to fail), and
// COVER=off runs with no cover under the mask, to check a mask that is meant to hide the face by itself.
// HAIR=paint|hood|dye sets what the Second Skin does with the wearer's hair and beard, TENTACLES=on its tentacle beard.
// LIVE=on with HAIR: the labels as a playing picture gets them, made on their own thread and one frame old (the test
// waits for each answer, so it is the case of a quick computer; without LIVE every frame is labelled for itself).
// HANDS=on turns `hands in front` on: on a clip with no hand before the face nothing of the face may show for it
// (a hand that really is before the face is reported, as it is shown).
// Needs "npm run build" and "npm run preview" (port 5421).
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)('playwright');

const [video, outDir, fps = '12', stride = '1', pose = 'auto', mask = 'satyr', people = '1', strict = 'off', maxFrames = '100000'] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(`http://127.0.0.1:5421/?delegate=cpu&engine=${process.env.ENGINE ?? 'mediapipe'}${process.env.POSE ? `&pose=${process.env.POSE}` : ''}`);
await page.waitForFunction(() => window.__mask, null, { timeout: 120000 });
// ENGINE=close|rtmw3d runs another engine: wait for it (on the processor here: about 0.7 and 2 seconds a frame)
if (['close', 'rtmw3d'].includes(process.env.ENGINE)) await page.waitForFunction((e) => window.__mask.tracker?.kind === e, process.env.ENGINE, { timeout: 300000 });
await page.evaluate((id) => window.__mask.selectMask(id), mask);
if (process.env.FACE) await page.evaluate((f) => window.__mask.setMaskFace(f), process.env.FACE);
if (process.env.HAIR) await page.evaluate((v) => window.__mask.setSkinHair(v), process.env.HAIR);
if (process.env.TENTACLES === 'on') await page.evaluate(() => window.__mask.setSkinTentacles(true));
await page.setInputFiles('#file-input', video);
await page.waitForFunction(() => window.__mask.state.kind === 'file', null, { timeout: 30000 });
if (process.env.LIVE === 'on') {
  await page.waitForFunction(() => window.__mask.engines.labeller, null, { timeout: 120000 });
  await page.evaluate(() => { window.__mask.engines.labeller.patient = true; });
}
if (process.env.HANDS === 'on') {
  await page.click('#hands-front');
  await page.waitForFunction(() => window.__mask.engines.hands && window.__mask.tracker.wantHands, null, { timeout: 120000 });
}

const result = await page.evaluate(async ({ fps, stride, pose, people, strict, maxFrames, every, cover, live }) => {
  const { stage, tracker, state, createLandmarkers, FACE_OVAL } = window.__mask;
  const v = document.getElementById('video');
  v.pause();
  state.loop++; // stop the live loop: this test drives the frames itself
  state.manual = true;
  tracker.reset();
  tracker.poseMode = pose;
  await tracker.setMaxPeople(people);
  // strict off measures the masks and patches on their own; strict on is the app as it ships
  Object.assign(stage.settings, { underlay: cover, underlayColor: '#ff00ff', strict, mirror: false, look: 'none' });
  tracker.failClosed = strict;
  // (labels that may be a frame old are only for the paint under the Second Skin, never for a cover)
  if (live) tracker.looseSegments = cover === 'off';
  const truth = await createLandmarkers({ maxPeople: 4, delegate: 'CPU', runningMode: 'IMAGE' });
  const seek = (t) => new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = t; });
  const w = v.videoWidth, h = v.videoHeight;
  const total = Math.min(maxFrames, Math.floor(v.duration * fps));
  const frames = [], shots = [];
  const t0 = performance.now();
  let lastShot = -99;
  for (let i = 0, n = 0; i < total; i += stride, n++) {
    await seek((i + 0.5) / fps);
    stage.captureFrame(v, w, h);
    const tracks = await tracker.update(stage.frame, w, h, t0 + (i * 1000) / fps, { live });
    stage.render(tracks, stride / fps);
    // (the labels of this frame are back before the next one: it gets them one frame old)
    while (live && tracker.labeller?.busy) await new Promise((r) => setTimeout(r, 10));
    const real = truth.face.detect(stage.frame).faceLandmarks;
    let worst = 0;
    const marks = []; // where real face was shown, for the saved picture
    for (const lm of real) {
      const pts = FACE_OVAL.map((k) => [lm[k].x * w, lm[k].y * h]);
      const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])))), x1 = Math.min(w, Math.ceil(Math.max(...pts.map((p) => p[0]))));
      const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])))), y1 = Math.min(h, Math.ceil(Math.max(...pts.map((p) => p[1]))));
      if (x1 - x0 < 4 || y1 - y0 < 4) continue;
      const path = new Path2D();
      pts.forEach(([x, y], k) => (k ? path.lineTo(x, y) : path.moveTo(x, y)));
      path.closePath();
      const a = stage.fctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      const b = stage.octx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      let inside = 0, same = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          if (!stage.octx.isPointInPath(path, x + 0.5, y + 0.5)) continue;
          inside++;
          const o = ((y - y0) * (x1 - x0) + (x - x0)) * 4;
          if (Math.abs(a[o] - b[o]) + Math.abs(a[o + 1] - b[o + 1]) + Math.abs(a[o + 2] - b[o + 2]) < 6) { same++; marks.push(x, y); }
        }
      }
      if (inside) worst = Math.max(worst, same / inside);
      marks.outlines = [...(marks.outlines ?? []), pts];
    }
    const states = tracks.map((t) => t.state);
    frames.push({ i, states, real: real.length, shown: worst, hidden: stage.report.hidden });
    // keep pictures of the frames worth a human look: anything shown, and a sample of the frames with no face lock
    const odd = worst > 0.002 || states.some((s) => s !== 'face') || (real.length === 0 && states.length === 0);
    if (shots.length < 90 && ((worst > 0.002) || (odd && n - lastShot >= 4) || (every && n % every === 0))) {
      lastShot = n;
      let picture = stage.out;
      if (worst > 0.002) {
        // a frame that showed real face: the pixels that were shown in green, the judge's face outline in white
        picture = document.createElement('canvas');
        picture.width = w; picture.height = h;
        const g = picture.getContext('2d');
        g.drawImage(stage.out, 0, 0);
        g.fillStyle = '#00ff00';
        for (let k = 0; k < marks.length; k += 2) g.fillRect(marks[k], marks[k + 1], 1, 1);
        g.strokeStyle = '#ffffff'; g.lineWidth = 1;
        for (const pts of marks.outlines ?? []) { g.beginPath(); pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.stroke(); }
      }
      shots.push({ i, states: states.join('+') || 'none', shown: worst, url: picture.toDataURL('image/jpeg', 0.8) });
    }
  }
  return { frames, shots, w, h, total };
}, { fps: Number(fps), stride: Number(stride), pose, people: Number(people), strict: strict === 'on', maxFrames: Number(maxFrames), every: Number(process.env.EVERY || 0), cover: process.env.COVER === 'off' ? 'off' : 'solid', live: process.env.LIVE === 'on' });

for (const s of result.shots) {
  await writeFile(`${outDir}/f${String(s.i).padStart(4, '0')}-${s.states}${s.shown > 0.002 ? '-SHOWN' : ''}.jpg`, Buffer.from(s.url.split(',')[1], 'base64'));
}
const f = result.frames;
const count = (fn) => f.filter(fn).length;
const summary = {
  video, fps: Number(fps), stride: Number(stride), pose, people: Number(people), strict, frames: f.length,
  faceLocked: count((x) => x.states.includes('face')),
  bodyFollowed: count((x) => x.states.includes('body') && !x.states.includes('face')),
  holding: count((x) => x.states.includes('hold') && !x.states.includes('face') && !x.states.includes('body')),
  noMask: count((x) => x.states.length === 0),
  wholePictureHidden: count((x) => x.hidden),
  framesWithARealFaceFound: count((x) => x.real > 0),
  framesWhereRealFaceWasShown: count((x) => x.shown > 0.002),
  worstShownFraction: Number(Math.max(0, ...f.map((x) => x.shown)).toFixed(4)),
  realFaceButNoMask: f.filter((x) => x.real > 0 && x.states.length === 0).map((x) => x.i),
  // a mask that goes away and comes back within two seconds was dropped, not finished with
  maskDropouts: f.filter((x, n) => x.states.length === 0 && f.slice(Math.max(0, n - 24), n).some((y) => y.states.length) && f.slice(n + 1, n + 25).some((y) => y.states.length)).map((x) => x.i),
  shownFrames: f.filter((x) => x.shown > 0.002).map((x) => [x.i, Number(x.shown.toFixed(4)), x.states.join('+')]),
};
await writeFile(`${outDir}/frames.json`, JSON.stringify(f));
await writeFile(`${outDir}/summary.json`, JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
await browser.close();
