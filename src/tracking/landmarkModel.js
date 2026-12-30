// The page's side of landmarks.worker.js: a square cut out of the picture goes out, 729 points on that head come back.
import { supportsFeature } from '@litertjs/core';
import { fetchCached, versioned } from '../files.js';
import { LANDMARKS } from './closePoints.js';
import testPicture from './selftest/head.jpg?url';
import testPoints from './selftest/points.json';

/* global __LITERT_VERSION__ */
const RUNTIME_VERSION = typeof __LITERT_VERSION__ === 'string' ? __LITERT_VERSION__ : 'dev';
const MODEL = 'models/glr-head-small.tflite';
const SIZE = { runtime: 11.1e6, model: 33.4e6 }; // for the progress line only
/** The side of the picture the model reads, px. */
const SIDE = 448;
/** A picture with no answer after this long (ms): the thread has stopped. */
const STUCK = 20000;

/**
 * Fetches the runtime and the model (45 MB the first time, then kept on the device) and starts them.
 * @param {{ accelerator?: 'webgpu' | 'wasm', onProgress?: (fraction: number) => void }} [o]
 * @returns {Promise<LandmarkModel>}
 */
export async function createLandmarkModel({ accelerator = 'webgpu', onProgress } = {}) {
  const got = { runtime: 0, model: 0 };
  const report = (which) => (n) => { got[which] = n; onProgress?.(Math.min(0.99, (got.runtime + got.model) / (SIZE.runtime + SIZE.model))); };
  const name = (await supportsFeature('relaxedSimd')) ? 'litert_wasm_internal' : 'litert_wasm_compat_internal';
  const file = (ext, opts) => fetchCached([`litert/${name}.${ext}`], { key: versioned(`litert/${name}.${ext}`, RUNTIME_VERSION), ...opts });
  const loader = new TextDecoder().decode(await file('js'));
  const wasmBytes = await file('wasm', { onProgress: report('runtime') });
  const bytes = await fetchCached([MODEL], { onProgress: report('model') });
  onProgress?.(1);
  const wasm = URL.createObjectURL(new Blob([wasmBytes], { type: 'application/wasm' }));
  const worker = new Worker(new URL('./landmarks.worker.js', import.meta.url), { type: 'module' });
  const device = await new Promise((resolve, reject) => {
    const fail = (e) => { worker.terminate(); reject(new Error(e?.message || 'the landmark model did not start')); };
    worker.onerror = fail;
    worker.onmessage = ({ data }) => (data.type === 'ready' ? resolve(data.device) : fail(data));
    worker.postMessage({ type: 'start', loader, wasm, bytes, size: SIDE, accelerator, test: { picture: new URL(testPicture, document.baseURI).href, points: testPoints } }, [bytes.buffer]);
  });
  URL.revokeObjectURL(wasm);
  return new LandmarkModel(worker, device);
}

export class LandmarkModel {
  constructor(worker, device) {
    this.worker = worker;
    this.device = device; // 'webgpu' or 'wasm'
    this.ms = 0; // how long the last answer took on its thread
    this.broken = false;
    this._id = 0;
    this._out = new Map();
    this.canvas = new OffscreenCanvas(SIDE, SIDE);
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    worker.onmessage = ({ data }) => {
      const o = this._out.get(data.id);
      if (!o) return;
      this._out.delete(data.id);
      clearTimeout(o.timer);
      if (data.type === 'points') { this.ms = data.ms; o.resolve(this._placed(data, o.box)); return; }
      console.warn('[mask] landmark model:', data.message);
      if (++this._failures >= 3) this._stop();
      o.resolve(null);
    };
    this._failures = 0;
    worker.onerror = (e) => { console.warn('[mask] landmark model:', e?.message); this._stop(); };
  }

  _stop() {
    this.broken = true;
    this.worker.terminate();
    for (const o of this._out.values()) { clearTimeout(o.timer); o.resolve(null); }
    this._out.clear();
  }

  /**
   * The points of the head in a square of the picture. The square is cut out before this returns, so the picture may
   * be drawn on again.
   * @param {CanvasImageSource} image
   * @param {{ x: number, y: number, side: number }} box in the picture's pixels; what lies outside the picture is black
   * @returns {Promise<{ points: Float32Array, unsure: Float32Array, doubt: number, box: object } | null>} points and
   *   how far off each may be, in the picture's pixels; doubt: the middle of those, as a share of the square
   */
  read(image, box) {
    if (this.broken) return Promise.resolve(null);
    const k = SIDE / box.side, { ctx } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, SIDE, SIDE);
    ctx.imageSmoothingQuality = 'high';
    ctx.setTransform(k, 0, 0, k, -box.x * k, -box.y * k);
    ctx.drawImage(image, 0, 0);
    const picture = this.canvas.transferToImageBitmap();
    const id = ++this._id;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { console.warn('[mask] the landmark model stopped answering'); this._stop(); }, STUCK);
      this._out.set(id, { resolve, box, timer });
      this.worker.postMessage({ type: 'read', id, picture }, [picture]);
    });
  }

  _placed({ points, unsure }, box) {
    this._failures = 0;
    const k = box.side / SIDE;
    for (let i = 0; i < LANDMARKS; i++) {
      points[i * 2] = box.x + points[i * 2] * k;
      points[i * 2 + 1] = box.y + points[i * 2 + 1] * k;
      unsure[i] = Math.sqrt(Math.max(0, unsure[i])) * k;
    }
    const doubt = Float32Array.from(unsure).sort()[LANDMARKS >> 1] / box.side;
    return Number.isFinite(doubt) ? { points, unsure, doubt, box } : null;
  }
}
