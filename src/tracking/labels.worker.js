// Labels the pixels of a small picture (hair, skin, clothes ...) away from the page's own thread.
//
// The segmenter is the slowest thing the tracker runs, and what it gives the Second Skin's `hair and beard` looks
// is only where the hair is: nothing that hides a face. So for those looks it is run here, and the page never waits
// for it: a frame is painted with the newest labels there are, moved with the head (HeadTracker._loose). In 0.9.0
// it ran on the page's thread on every frame, and with it the owner's camera showed 15 pictures a second.
import { ImageSegmenter } from '@mediapipe/tasks-vision';

// MediaPipe loads its runtime with importScripts, which a module worker has not got; it then asks for `self.import`
self.import = async (url) => { (0, eval)(await (await fetch(url)).text()); };

let segmenter = null;
let clock = 10; // MediaPipe needs times that only go up

async function make(files, model, delegate) {
  const made = await ImageSegmenter.createFromOptions(files, {
    baseOptions: { modelAssetBuffer: model, delegate },
    runningMode: 'VIDEO',
    outputCategoryMask: true,
    outputConfidenceMasks: false,
  });
  // one real run, so a graphics delegate that loads but cannot run is found out here
  const probe = new OffscreenCanvas(64, 64);
  probe.getContext('2d').fillRect(0, 0, 64, 64);
  made.segmentForVideo(probe, (clock += 33)).close?.();
  return made;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'start') {
      let delegate = data.delegate;
      try {
        segmenter = await make(data.files, data.model, delegate);
      } catch (err) {
        if (delegate === 'CPU') throw err;
        delegate = 'CPU';
        segmenter = await make(data.files, data.model, delegate);
      }
      self.postMessage({ type: 'ready', delegate });
    } else if (data.type === 'frame') {
      const t0 = performance.now();
      const result = segmenter.segmentForVideo(data.picture, (clock += 33));
      const mask = result.categoryMask;
      const classes = mask.getAsUint8Array().slice();
      const w = mask.width, h = mask.height;
      result.close?.();
      data.picture.close?.();
      self.postMessage({ type: 'labels', id: data.id, classes, w, h, ms: performance.now() - t0 }, [classes.buffer]);
    }
  } catch (err) {
    self.postMessage({ type: 'failed', id: data.id, message: String(err?.message || err) });
  }
};
