// Loads MediaPipe's face and pose landmarkers and the segmenter. The wasm runtime and the models are served from this
// app's own folder (scripts/fetch-assets.mjs puts them there); only if a model is missing is it fetched from Google.
//
// Everything is kept on the device (files.js). The downloads run one after another in the order they are needed
// (runtime, face, body, segmenter), each starting as soon as the last is in, and each part is set up as soon as its
// file is in: the setup overlaps the downloads. (All at once, they shared the connection and all finished at the end,
// the runtime everything waits on among them. Before that, each download waited for the last part to be set up.)
import { FilesetResolver, FaceLandmarker, PoseLandmarker, ImageSegmenter, HandLandmarker } from '@mediapipe/tasks-vision';
import { fetchCached, versioned } from '../files.js';

/* global __MEDIAPIPE_VERSION__ */
const RUNTIME_VERSION = typeof __MEDIAPIPE_VERSION__ === 'string' ? __MEDIAPIPE_VERSION__ : 'dev';
const REMOTE = 'https://storage.googleapis.com/mediapipe-models/';
const MODELS = {
  face: ['models/face_landmarker.task', `${REMOTE}face_landmarker/face_landmarker/float16/1/face_landmarker.task`],
  pose: ['models/pose_landmarker_full.task', `${REMOTE}pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task`],
  poseLite: ['models/pose_landmarker_lite.task', `${REMOTE}pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`],
  // every pixel as background, hair, body skin, face skin, clothes or other: what the cover hides
  segments: ['models/selfie_multiclass_256x256.tflite', `${REMOTE}image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite`],
  // 21 points a hand: only fetched when hands are to show in front of the mask (createHandLandmarker)
  hands: ['models/hand_landmarker.task', `${REMOTE}hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`],
};
// roughly how big each is, for the progress line only (the server's sizes are the compressed ones)
const SIZE = { runtime: 13.5e6, face: 3.76e6, pose: 9.4e6, poseLite: 5.8e6, segments: 16.4e6 };

function blankCanvas() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  c.getContext('2d').fillRect(0, 0, 64, 64);
  return c;
}

/**
 * @param {{ maxPeople?: number, delegate?: 'GPU' | 'CPU', runningMode?: 'VIDEO' | 'IMAGE', pose?: 'full' | 'lite',
 *   onProgress?: (fraction: number, stage: 'download' | 'setup') => void }} opts
 * @returns {Promise<{ face: FaceLandmarker, pose: PoseLandmarker, zoom: FaceLandmarker, segments: ImageSegmenter, delegate: string, localModels: boolean, files: object }>}
 *   `files` is the runtime as it was loaded, for a part made later (createHandLandmarker)
 */
export async function createLandmarkers({ maxPeople = 1, delegate = 'GPU', runningMode = 'VIDEO', pose = 'full', onProgress } = {}) {
  const poseKey = pose === 'lite' ? 'poseLite' : 'pose';
  // ---- the downloads, in the order they are needed
  const got = { runtime: 0, face: 0, [poseKey]: 0, segments: 0 };
  const total = SIZE.runtime + SIZE.face + SIZE[poseKey] + SIZE.segments;
  let setup = false;
  const report = (which) => (n) => {
    got[which] = n;
    if (!setup) onProgress?.(Math.min(0.99, Object.values(got).reduce((a, b) => a + b, 0) / total), 'download');
  };
  const fileset = await FilesetResolver.forVisionTasks(new URL('mediapipe/wasm', document.baseURI).href);
  const binaryPath = String(fileset.wasmBinaryPath);
  const runtimeBytes = fetchCached([binaryPath], { key: versioned(binaryPath, RUNTIME_VERSION), onProgress: report('runtime') });
  const runtimeP = runtimeBytes.then((bytes) => URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' })));
  const fromGoogle = new Set();
  const model = (which, [local, remote]) => fetchCached([local], { onProgress: report(which) })
    .catch(() => { fromGoogle.add(which); return fetchCached([remote], { onProgress: report(which) }); });
  const after = (p) => p.then(() => {}, () => {});
  const faceP = after(runtimeBytes).then(() => model('face', MODELS.face));
  const poseP = after(faceP).then(() => model(poseKey, MODELS[poseKey]));
  const segP = after(poseP).then(() => model('segments', MODELS.segments));
  // nothing is left waiting unhandled if an early step fails
  for (const p of [runtimeP, faceP, poseP, segP]) p.catch(() => {});

  // ---- each part set up as soon as its file is in
  const files = { ...fileset, wasmBinaryPath: await runtimeP };
  const build = async (which) => {
    // Low thresholds on purpose: a shaky lock on a turned head is better than no lock, because the
    // alternative to a slightly wrong mask is no mask.
    const faceBytes = await faceP;
    const face = await FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetBuffer: faceBytes, delegate: which },
      runningMode,
      numFaces: maxPeople,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
      minFaceDetectionConfidence: 0.3,
      minFacePresenceConfidence: 0.3,
      minTrackingConfidence: 0.3,
    });
    // A second face landmarker with no memory, for looking closely at one head at a time (see HeadTracker._zoom).
    const zoom = await FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetBuffer: faceBytes, delegate: which },
      runningMode: 'IMAGE',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
      minFaceDetectionConfidence: 0.3,
      minFacePresenceConfidence: 0.3,
    });
    const body = await PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetBuffer: await poseP, delegate: which },
      runningMode,
      numPoses: maxPeople,
      minPoseDetectionConfidence: 0.3,
      minPosePresenceConfidence: 0.3,
      minTrackingConfidence: 0.3,
    });
    const segBytes = await segP;
    setup = true;
    onProgress?.(1, 'setup');
    const segments = await ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetBuffer: segBytes, delegate: which },
      runningMode,
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    });
    // One real inference each, so a graphics delegate that loads but cannot run is found out here.
    const probe = blankCanvas();
    if (runningMode === 'VIDEO') { face.detectForVideo(probe, 1); body.detectForVideo(probe, 1); } else { face.detect(probe); body.detect(probe); }
    zoom.detect(probe);
    if (runningMode === 'VIDEO') segments.segmentForVideo(probe, 1).close?.(); else segments.segment(probe).close?.();
    return { face, pose: body, zoom, segments };
  };

  let made;
  let used = delegate;
  try {
    made = await build(delegate);
  } catch (err) {
    if (delegate === 'CPU') throw err;
    console.warn('[mask] GPU delegate failed, using CPU:', err);
    used = 'CPU';
    made = await build('CPU');
  }
  return { ...made, delegate: used, localModels: fromGoogle.size === 0, files };
}

/**
 * What showing hands in front of a mask needs, beyond the tracker everybody loads: MediaPipe's hand landmarker (21
 * points a hand, in the picture and as a figure in metres), fetched the first time it is asked for (7.8 MB, then
 * kept on the device), and a second segmenter with no memory, for labelling a close-up round each hand (the labels
 * of the whole picture are too coarse to tell a finger from the face behind it). Both run on the runtime the
 * landmarkers already loaded; the segmenter's model is the one already on the device.
 * @param {{ files: object, delegate: string }} lm what createLandmarkers returned
 * @param {{ maxHands?: number, onProgress?: (received: number, total: number) => void }} [o]
 * @returns {Promise<{ hands: HandLandmarker, close: ImageSegmenter }>}
 */
export async function createHandLandmarker(lm, { maxHands = 2, onProgress } = {}) {
  const get = ([local, remote], report) => fetchCached([local], { onProgress: report }).catch(() => fetchCached([remote], { onProgress: report }));
  const bytes = await get(MODELS.hands, onProgress);
  const segBytes = await get(MODELS.segments);
  const build = async (which) => {
    const hands = await HandLandmarker.createFromOptions(lm.files, {
      baseOptions: { modelAssetBuffer: bytes, delegate: which },
      runningMode: 'VIDEO',
      numHands: maxHands,
      // not the low thresholds of the face: a hand that is not there would show the picture through the mask
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    const close = await ImageSegmenter.createFromOptions(lm.files, {
      baseOptions: { modelAssetBuffer: segBytes, delegate: which },
      runningMode: 'IMAGE',
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    });
    const probe = blankCanvas();
    hands.detectForVideo(probe, 1);
    close.segment(probe).close?.();
    return { hands, close };
  };
  try {
    return await build(lm.delegate);
  } catch (err) {
    if (lm.delegate === 'CPU') throw err;
    console.warn('[mask] hand landmarker: GPU delegate failed, using CPU:', err);
    return build('CPU');
  }
}

/**
 * The segmenter once more, on a thread of its own (labels.worker.js): for labels the page does not wait for. Its
 * model is the one already on the device; it runs on the runtime the landmarkers loaded.
 * @param {{ files: object, delegate: string }} lm what createLandmarkers returned
 * @returns {Promise<Labeller>}
 */
export async function createLabeller(lm) {
  const get = ([local, remote]) => fetchCached([local]).catch(() => fetchCached([remote]));
  const model = await get(MODELS.segments);
  const worker = new Worker(new URL('./labels.worker.js', import.meta.url), { type: 'module' });
  const labeller = new Labeller(worker);
  await new Promise((resolve, reject) => {
    const fail = (e) => { worker.terminate(); reject(new Error(e?.message || 'the labelling thread did not start')); };
    worker.onerror = fail;
    worker.onmessage = ({ data }) => {
      if (data.type === 'ready') { labeller.delegate = data.delegate; resolve(); } else fail(data);
    };
    const files = { wasmLoaderPath: String(lm.files.wasmLoaderPath), wasmBinaryPath: String(lm.files.wasmBinaryPath) };
    worker.postMessage({ type: 'start', files, model, delegate: lm.delegate }, [model.buffer]);
  });
  worker.onerror = (e) => { console.warn('[mask] labelling thread:', e?.message); labeller.broken = true; labeller.busy = false; };
  worker.onmessage = ({ data }) => labeller._got(data);
  return labeller;
}

/** Labels that take longer than this to make (ms, on their own thread) are too old to be moved with a head. */
const SLOW = 300;
/** That many slow in a row, or that many pictures in a row with no answer at all, and the thread is given up. */
const STRIKES = 3;

/** The page's side of labels.worker.js: one picture at a time goes out, its labels come back when they are made. */
export class Labeller {
  constructor(worker) {
    this.worker = worker;
    this.delegate = '';
    /** How long an answer takes from send to back, evened out (ms), and how many there were. */
    this.took = 0;
    this.answers = 0;
    /** Too slow for this computer (see `slow`); how many slow answers and how many lost pictures in a row. */
    this.gaveUp = false;
    this._slowRun = 0;
    this._lostRun = 0;
    /** Never call it slow: for a test that waits for every answer itself. */
    this.patient = false;
    /** A picture is out and its labels are not back yet. */
    this.busy = false;
    /** It stopped answering: the tracker goes back to labelling on the page's own thread. */
    this.broken = false;
    /** The newest labels: { classes, w, h, ...what was sent along with the picture }, or null. */
    this.latest = null;
    /** How long the last labelling took on its thread, ms. */
    this.ms = 0;
    this._id = 0;
    this._epoch = 0;
    this._sent = null;
  }

  /**
   * @param {HTMLCanvasElement} canvas the small picture to label (copied here, so it may be drawn on again)
   * @param {object} along kept with the labels: what the tracker knew about this picture
   */
  send(canvas, along) {
    if (this.busy || this.broken) return;
    this.busy = true;
    const id = ++this._id, epoch = this._epoch;
    this._sent = { id, epoch, along, at: performance.now() };
    createImageBitmap(canvas).then((picture) => {
      this.worker.postMessage({ type: 'frame', id, picture }, [picture]);
    }, () => { this.busy = false; });
  }

  _got(data) {
    const sent = this._sent;
    if (!sent || data.id !== sent.id) return;
    this.busy = false;
    this._sent = null;
    if (data.type === 'failed') { console.warn('[mask] labelling thread:', data.message); this.broken = true; return; }
    this.ms = data.ms;
    this._lostRun = 0;
    const took = performance.now() - sent.at;
    this.took = this.answers++ ? this.took + (took - this.took) * 0.3 : took;
    // slow is judged by the time on the thread itself, and by several answers in a row: an answer that waited
    // while the page was busy (a model being loaded, the computer asleep) says nothing about the thread
    this._slowRun = data.ms > SLOW ? this._slowRun + 1 : 0;
    if (!this.patient && this._slowRun >= STRIKES) {
      this.gaveUp = true;
      this.worker.terminate(); // (it will not be asked again: free what it holds)
    }
    // (labels of a picture from before a jump in time are of no use)
    if (sent.epoch === this._epoch) this.latest = { classes: data.classes, w: data.w, h: data.h, ...sent.along };
  }

  /**
   * On a computer where labelling takes this long (no graphics card: 400 ms and more) the labels would be of a head
   * that has since turned: painted beside the hair, not on it. There the page labels each frame itself, as it did
   * in 0.9.0: slow, and right. Once slow, it is not tried again.
   */
  get slow() { return this.gaveUp && !this.patient; }

  /** How long the picture that is out has been out, ms (0 with none out). */
  get waiting() { return this.busy && this._sent ? performance.now() - this._sent.at : 0; }

  /**
   * The picture that is out has been out too long: it is given up (an answer to it that still comes is not used),
   * so the next frame can go out. That happens once after the page itself stood still for seconds. Several in a
   * row with no answer between them: the thread has stopped, and is not asked again.
   */
  lost() {
    this.busy = false;
    this._sent = null;
    if (++this._lostRun >= STRIKES) { this.broken = true; this.worker.terminate(); }
  }

  /** A new source or a jump in time: what is known, and what is on its way, is of another moment. */
  forget() {
    this._epoch++;
    this.latest = null;
  }

  dispose() { this.worker.terminate(); }
}
