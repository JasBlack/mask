// Puts everything the tracker needs next to the app, so that at run time nothing is fetched from another host:
// the MediaPipe wasm runtime (copied out of node_modules) and the model files (downloaded once).
import { mkdir, copyFile, stat, writeFile, readdir } from 'node:fs/promises';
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

// the head the Second Skin mask is made of: cut down from Google's GNM head model (make-head.mjs)
try {
  console.log(`[assets] ${await makeHead()}`);
} catch (err) {
  console.warn(`[assets] could not make gnm-head.bin (${err.message}). Without it the Second Skin mask does not load.`);
  console.warn('         Run "npm run assets" again later.');
  if (process.env.CI) process.exitCode = 1;
}
