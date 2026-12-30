// The live path: a (fake) camera, the mirror, and Record. Chromium plays a .y4m file as its camera.
//   node tests/camera.mjs <camera.y4m> <out folder>
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)('playwright');

const [y4m, outDir] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/XNNPACK|^(INFO|WARNING):/.test(m.text())) console.log('[error]', m.text().slice(0, 300)); });
await page.goto(`http://127.0.0.1:5421/?delegate=cpu&engine=${process.env.ENGINE ?? 'mediapipe'}`);
await page.waitForFunction(() => window.__mask, null, { timeout: 120000 });
// ENGINE=close|rtmw3d runs another engine: wait for it (on the processor here: about 0.7 and 2 seconds a frame)
if (['close', 'rtmw3d'].includes(process.env.ENGINE)) await page.waitForFunction((e) => window.__mask.tracker?.kind === e, process.env.ENGINE, { timeout: 300000 });
await page.click('#empty-camera');
await page.waitForFunction(() => window.__mask.state.kind === 'camera' && window.__mask.state.tracks.length > 0, null, { timeout: 60000 });
console.log('camera running; mirror:', await page.getAttribute('#mirror', 'aria-pressed'), '| status:', await page.textContent('#status-line'));
await page.screenshot({ path: `${outDir}/camera.png` });
await page.click('.transport [data-do=record]');
await page.waitForFunction(() => document.querySelector('.transport [data-do=record]').classList.contains('recording'));
console.log('recording; rec light on:', await page.evaluate(() => document.getElementById('led-rec').classList.contains('on')));
await page.waitForTimeout(6000);
// (on a computer with no graphics card the encoder is far behind by now: it can take minutes to catch up)
const download = page.waitForEvent('download', { timeout: 600000 });
await page.click('.transport [data-do=record]');
const d = await download;
await d.saveAs(`${outDir}/${d.suggestedFilename()}`);
console.log('recorded:', d.suggestedFilename(), '|', await page.textContent('#save-note'));
await page.click('#camera');
console.log('after stop: kind =', await page.evaluate(() => window.__mask.state.kind), '| empty state shown:', await page.isVisible('#empty'));
await browser.close();
