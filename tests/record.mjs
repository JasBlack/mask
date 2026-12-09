// Records a playing video file with the record key and saves the result, to check that the sound is in it.
//   node tests/record.mjs <video> <output file> [seconds=5] [mask id]
// SOUND=off in the environment turns `keep sound` off first (the recording must then have no sound track).
// Check the result with ffprobe (an audio stream) and ffmpeg's volumedetect (not silence).
// Needs "npm run build" and "npm run preview" (port 5421).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const [video, outFile, seconds = '5', mask = 'scribble'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if ((m.type() === 'error' || /record sound/.test(m.text())) && !m.text().includes('XNNPACK')) console.log(`[${m.type()}]`, m.text().slice(0, 300)); });
await page.goto('http://127.0.0.1:5421/?delegate=cpu');
await page.waitForFunction(() => window.__mask?.tracker, null, { timeout: 180000 });
await page.evaluate((id) => window.__mask.selectMask(id), mask);
await page.setInputFiles('#file-input', video);
await page.waitForFunction(() => window.__mask.state.kind === 'file', null, { timeout: 30000 });
const keep = page.locator('#keep-audio');
if ((process.env.SOUND === 'off') === ((await keep.getAttribute('aria-pressed')) === 'true')) await keep.click();
await page.waitForTimeout(1500);
const download = page.waitForEvent('download', { timeout: 120000 });
await page.click('.transport [data-do=record]');
await page.waitForFunction(() => window.__mask.state.recorder, null, { timeout: 30000 });
console.log('note:', await page.textContent('#save-note'));
console.log('while recording: video muted', await page.evaluate(() => document.getElementById('video').muted), '· sound key', await page.getAttribute('#sound', 'aria-pressed'));
await page.waitForTimeout(Number(seconds) * 1000);
await page.click('.transport [data-do=record]');
const d = await download;
await d.saveAs(outFile);
console.log('note:', await page.textContent('#save-note'));
console.log(JSON.stringify(await page.evaluate(() => { const r = window.__lastRecording; return { filename: r.filename, frames: r.frames, fps: r.fps, seconds: r.seconds, sound: r.sound, bytes: r.blob.size }; })));
console.log('after: video muted', await page.evaluate(() => document.getElementById('video').muted));
await browser.close();
