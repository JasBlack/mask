// Exports a video through the app and saves the result, to check that every source frame comes out the other end.
//   node tests/export.mjs <video> <output file> [mask id]
// FACE=cut|drawn|none and COLOR=#rrggbb in the environment set the Scribble's eyes and mouth and its colour;
// SCENE=camera|stage|layer the scene (layer: the character alone on a flat colour), SCREEN=green|blue|pink its colour.
// As a layer two files are saved: the layer at <output file>, the real video next to it with "-underneath" in its
// name. UNDER=off saves the layer alone.
// HAIR=paint|hood|dye and TENTACLES=on: the Second Skin's hair and beard, and its tentacle beard.
// Needs "npm run build" and "npm run preview" (port 5421).
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)('playwright');

const [video, outFile, mask = 'satyr'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/XNNPACK|^(INFO|WARNING):/.test(m.text())) console.log('[error]', m.text().slice(0, 300)); });
await page.goto(`http://127.0.0.1:5421/?delegate=cpu&engine=${process.env.ENGINE ?? 'mediapipe'}`);
await page.waitForFunction(() => window.__mask, null, { timeout: 120000 });
// ENGINE=close|rtmw3d runs another engine: wait for it (on the processor here: about 0.7 and 2 seconds a frame)
if (['close', 'rtmw3d'].includes(process.env.ENGINE)) await page.waitForFunction((e) => window.__mask.tracker?.kind === e, process.env.ENGINE, { timeout: 300000 });
await page.evaluate((id) => window.__mask.selectMask(id), mask);
if (process.env.FACE) await page.evaluate((f) => window.__mask.setMaskFace(f), process.env.FACE);
if (process.env.HAIR) await page.evaluate((v) => window.__mask.setSkinHair(v), process.env.HAIR);
if (process.env.TENTACLES === 'on') await page.evaluate(() => window.__mask.setSkinTentacles(true));
if (process.env.COLOR) await page.evaluate((c) => window.__mask.setMaskColor(c), process.env.COLOR);
if (process.env.SCENE) await page.evaluate((v) => window.__mask.setScene(v), process.env.SCENE);
if (process.env.SCREEN) await page.evaluate((v) => window.__mask.setKeyColour(v), process.env.SCREEN);
if (process.env.UNDER === 'off') await page.evaluate(() => { const k = document.getElementById('with-video'); if (k.getAttribute('aria-pressed') === 'true') k.click(); });
await page.setInputFiles('#file-input', video);
await page.waitForFunction(() => window.__mask.state.kind === 'file', null, { timeout: 30000 });
// HANDS=on turns `hands in front` on and waits for the hand tracker
if (process.env.HANDS === 'on') {
  await page.click('#hands-front');
  await page.waitForFunction(() => window.__mask.engines.hands && window.__mask.tracker.wantHands, null, { timeout: 120000 });
}
const downloads = [];
page.on('download', (d) => downloads.push(d));
await page.click('.transport [data-do=export]');
await page.waitForFunction(() => window.__lastExport || /failed|cancelled/i.test(document.getElementById('save-note').textContent), null, { timeout: 1500000, polling: 1000 });
console.log('note:', await page.textContent('#save-note'));
const info = await page.evaluate(() => {
  const r = window.__lastExport;
  if (!r) return null;
  const tally = {};
  for (const f of r.log) { const k = f.hidden ? 'hidden' : (f.states.join('+') || 'none'); tally[k] = (tally[k] || 0) + 1; }
  const u = r.underneath;
  return { filename: r.filename, frames: r.frames, frameRate: r.frameRate, codec: r.codec, audioKept: r.audioKept, bytes: r.blob.size, tally,
    underneath: u ? { filename: u.filename, frames: u.frames, frameRate: u.frameRate, audioKept: u.audioKept, bytes: u.blob.size } : undefined };
});
console.log(JSON.stringify(info));
const want = info?.underneath ? 2 : 1;
for (let i = 0; i < 100 && downloads.length < want; i++) await page.waitForTimeout(100);
for (const d of downloads) {
  const to = /-underneath\./.test(d.suggestedFilename()) ? outFile.replace(/(\.[^.]+)$/, '-underneath$1') : outFile;
  await d.saveAs(to);
  console.log('saved', to, 'suggested name:', d.suggestedFilename());
}
if (downloads.length < want) console.log(`[error] ${want} files were expected, ${downloads.length} arrived`);
await browser.close();
