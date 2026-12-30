// Google's head landmark model (GLR small, Apache 2.0) on a thread of its own: 729 points from a square picture of one
// head, and how far off each may be. It runs through LiteRT.js on the graphics card (WebGPU), else on the processor,
// where it takes ten times as long as everything else together: good enough for a file, not for a camera
// (closeTracker.js decides).
import { loadLiteRt, loadAndCompile, Tensor } from '@litertjs/core';

let model = null, side = 448, ctx = null, device = '';

/**
 * LiteRT.js loads its runtime with importScripts, which a module worker has not got (it is there and throws), and
 * looks for the wasm next to this file. So the loader is run from its own text, and told where the wasm is.
 */
async function start({ loader, wasm, bytes, size, accelerator, test }) {
  side = size;
  self.importScripts = () => { (0, eval)(loader); };
  self.Module = { locateFile: () => wasm };
  await loadLiteRt('litert.js');
  ctx = new OffscreenCanvas(side, side).getContext('2d', { alpha: false, willReadFrequently: true });
  // the card at its own choice of precision (half, where it can), then in full, then the processor
  const tries = [{ accelerator: 'wasm' }];
  if (accelerator === 'webgpu' && self.navigator?.gpu) tries.unshift({ accelerator: 'webgpu' }, { accelerator: 'webgpu', gpuOptions: { precision: 'fp32' } });
  for (const how of tries) {
    try {
      model = await loadAndCompile(bytes.slice(), how); // (compiling takes the bytes: each try gets its own)
      device = how.accelerator;
      const off = await check(test);
      if (device === 'wasm' || (off.mean < 0.2 && off.most < 1.5)) return;
      console.warn(`[mask] landmark model: wrong answers on the graphics card (${off.mean.toFixed(2)} px off, ${off.most.toFixed(1)} at most)`);
    } catch (err) {
      if (how === tries.at(-1)) throw err;
      console.warn('[mask] landmark model on the graphics card:', err?.message || err);
    }
    try { model?.delete?.(); } catch { /* (nothing to let go of) */ }
    model = null;
  }
}

/**
 * How far off the answers are on a picture whose answers are known (selftest/). A graphics card can load the model,
 * run it and be wrong, with no error: with Google's own file the one WebGPU there was to try it on (Chromium's, in
 * software) was 100 px off, which is why four of its steps are rewritten (scripts/gnm/README.md).
 */
async function check({ picture, points: known }) {
  const { points } = await run(pixels(await createImageBitmap(await (await fetch(picture)).blob())));
  let mean = 0, most = 0;
  for (let i = 0; i < known.length; i++) { const d = Math.abs(points[i] - known[i]); mean += d / known.length; if (!(d <= most)) most = d; }
  return { mean, most };
}

/** A square picture as the model takes it: red, green and blue, a byte each. */
function pixels(picture) {
  ctx.drawImage(picture, 0, 0);
  picture.close();
  const px = ctx.getImageData(0, 0, side, side).data, rgb = new Uint8Array(side * side * 3);
  for (let i = 0, j = 0; i < px.length; i += 4) { rgb[j++] = px[i]; rgb[j++] = px[i + 1]; rgb[j++] = px[i + 2]; }
  return rgb;
}

async function run(rgb) {
  const input = new Tensor(rgb, [1, side, side, 3]);
  let points = null, unsure = null;
  try {
    for (const out of await model.run([input])) {
      const here = device === 'webgpu' ? await out.moveTo('wasm') : out;
      const values = Float32Array.from(here.toTypedArray());
      here.delete();
      if (values.length === 1458) points = values; else unsure = values;
    }
  } finally {
    input.delete();
  }
  return { points, unsure };
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'start') {
      await start(data);
      self.postMessage({ type: 'ready', device });
      return;
    }
    const t0 = performance.now();
    const { points, unsure } = await run(pixels(data.picture));
    self.postMessage({ type: 'points', id: data.id, points, unsure, ms: performance.now() - t0 }, [points.buffer, unsure.buffer]);
  } catch (err) {
    self.postMessage({ type: 'failed', id: data.id, message: String(err?.message || err) });
  }
};
