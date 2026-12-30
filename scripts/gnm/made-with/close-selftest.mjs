// The picture the `close` engine is tried on before a graphics card is trusted with it, and the right answers.
// Needs "npm run build" and "npm run preview" (port 5421), and Playwright:  node close-selftest.mjs
// The picture is the Second Skin's own head in one colour: nobody's face. The answers are the processor's.
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)('playwright');
const to = new URL('../../../src/tracking/selftest/', import.meta.url);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.goto('http://127.0.0.1:5421/?engine=close&delegate=cpu');
await page.waitForFunction(() => window.__mask?.tracker?.kind === 'close', null, { timeout: 120000 });
const made = await page.evaluate(async () => {
  const { stage, tracker, setMaskColor, setMaskFace, selectMask } = window.__mask;
  await selectMask('skin');
  setMaskColor('#c9967c'); setMaskFace('drawn');
  const def = stage.maskDef, picture = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };
  const c = document.createElement('canvas'); c.width = c.height = 448;
  const g = c.getContext('2d'); g.fillStyle = '#8f969c'; g.fillRect(0, 0, 448, 448);
  g.drawImage(await picture(stage.thumbnail(def, 400)), 24, 10);
  const jpg = c.toDataURL('image/jpeg', 0.9);
  const got = await tracker.marks.read(await picture(jpg), { x: 0, y: 0, side: 448 });
  return { jpg, device: tracker.marks.device, doubt: got.doubt, points: [...got.points].map((x) => Math.round(x * 10) / 10) };
});
await writeFile(new URL('head.jpg', to), Buffer.from(made.jpg.split(',')[1], 'base64'));
await writeFile(new URL('points.json', to), JSON.stringify(made.points));
console.log('answers from', made.device, 'doubt', made.doubt.toFixed(4), 'points', made.points.length);
await browser.close();
