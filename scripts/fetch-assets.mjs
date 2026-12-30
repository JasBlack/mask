// Puts everything the tracker needs next to the app, so that at run time nothing is fetched from another host:
// the MediaPipe wasm runtime (copied out of node_modules) and the model files (downloaded once).
import { mkdir, copyFile, stat, writeFile, readdir, readFile, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { makeHead } from './make-head.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmFrom = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmTo = join(root, 'public/mediapipe/wasm');
const modelsTo = join(root, 'public/models');

// The whole-body engine (person detector + RTMW3D) is optional: only downloaded by the page when it is chosen.
// Both are Apache-2.0 (OpenMMLab models, ONNX exports on Hugging Face).
const ENGINE_MODELS = {
  'rtmdet-n-person.onnx': 'https://huggingface.co/bukuroo/RTMDet-ONNX/resolve/main/rtmdet-n-person.onnx',
  'rtmw3d-l.onnx': 'https://huggingface.co/RabbitDaisuke/rtmw3d-webgpu-onnx/resolve/main/onnx/rtmw3d-l-fp32.onnx',
};

const MODELS = {
  'face_landmarker.task':
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  'pose_landmarker_full.task':
    'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
  'selfie_multiclass_256x256.tflite':
    'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite',
  // only loaded by the page when hands are to show in front of the mask
  'hand_landmarker.task':
    'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
};

// Google's head landmark model for the `close` engine (GLR small, Apache 2.0), at one version: the points it gives are
// tied to vertices of the head by number (src/tracking/closePoints.js), so it must not change underneath. Four of its
// steps came out wrong through LiteRT.js 2.6 on WebGPU and are put another way that comes out right
// (scripts/gnm/made-with/glr-webgpu.py). The difference is in glr-webgpu.json: pieces of Google's file ([where, how
// long]) and what is new between them (base64), with the sha256 of both files.
const LANDMARK_MODEL = {
  name: 'glr-head-small.tflite',
  url: 'https://huggingface.co/google/glr-v4/resolve/e7139c988ea7c1c6f0fc481fc0a5d7198f0f217a/v4_0/tflite/glr_head_small/model.tflite',
};
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
async function landmarkModel() {
  const to = join(root, 'public/models', LANDMARK_MODEL.name);
  const patch = JSON.parse(await readFile(join(root, 'scripts/gnm/glr-webgpu.json'), 'utf8'));
  if (await exists(to) && sha256(await readFile(to)) === patch.to) { console.log(`[assets] ${LANDMARK_MODEL.name}: already present`); return; }
  const res = await fetch(LANDMARK_MODEL.url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const from = Buffer.from(await res.arrayBuffer());
  if (sha256(from) !== patch.from) throw new Error('not the file it should be');
  const made = Buffer.concat(patch.parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'base64') : from.subarray(p[0], p[0] + p[1]))));
  if (sha256(made) !== patch.to) throw new Error('the patched file is not what it should be');
  await writeFile(`${to}.part`, made);
  await rename(`${to}.part`, to);
  console.log(`[assets] ${LANDMARK_MODEL.name}: ${(made.length / 1e6).toFixed(1)} MB`);
}

const exists = async (p) => { try { return (await stat(p)).size > 0; } catch { return false; } };

await mkdir(wasmTo, { recursive: true });
await mkdir(modelsTo, { recursive: true });

let copied = 0;
for (const name of await readdir(wasmFrom)) {
  if (name.includes('_module_')) continue; // the ES-module build of the runtime is not used
  await copyFile(join(wasmFrom, name), join(wasmTo, name));
  copied++;
}
console.log(`[assets] wasm runtime: ${copied} files -> public/mediapipe/wasm`);

// LiteRT.js, which runs the landmark model: the two builds a page without threads can use
await mkdir(join(root, 'public/litert'), { recursive: true });
for (const name of ['litert_wasm_internal', 'litert_wasm_compat_internal']) {
  for (const ext of ['js', 'wasm']) await copyFile(join(root, 'node_modules/@litertjs/core/wasm', `${name}.${ext}`), join(root, 'public/litert', `${name}.${ext}`));
}
console.log('[assets] LiteRT.js runtime: 4 files -> public/litert');

for (const [name, url] of Object.entries({ ...MODELS, ...ENGINE_MODELS })) {
  const to = join(modelsTo, name);
  if (await exists(to)) { console.log(`[assets] ${name}: already present`); continue; }
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    await writeFile(to, buf);
    console.log(`[assets] ${name}: ${(buf.length / 1e6).toFixed(1)} MB`);
  } catch (err) {
    console.warn(`[assets] could not download ${name} (${err.message}).`);
    console.warn(`         Run "npm run assets" again later, or save ${url}\n         as public/models/${name}`);
    // On your own computer this is not fatal: the app falls back to loading the model from Google's model host
    // in the browser. A published site must carry its own copy, so on CI it stops the build.
    if (process.env.CI) process.exitCode = 1;
  }
}

try {
  await landmarkModel();
} catch (err) {
  console.warn(`[assets] could not make ${LANDMARK_MODEL.name} (${err.message}). Without it the close engine does not load.`);
  console.warn('         Run "npm run assets" again later.');
  if (process.env.CI) process.exitCode = 1;
}

// the head the Second Skin mask is made of: cut down from Google's GNM head model (make-head.mjs)
try {
  console.log(`[assets] ${await makeHead()}`);
} catch (err) {
  console.warn(`[assets] could not make gnm-head.bin (${err.message}). Without it the Second Skin mask does not load.`);
  console.warn('         Run "npm run assets" again later.');
  if (process.env.CI) process.exitCode = 1;
}
