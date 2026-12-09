// Writing video files.
//
// exportFile(): reads a video file frame by frame, puts the masks on every frame, and writes a new file. It is not
// real time: each frame waits until its masks are drawn, so no frame of the source can reach the output unmasked
// and none is skipped, however slow the computer is. The sound is carried over unchanged where the format allows.
//
// LiveRecorder: records the finished picture while it plays (camera or file).
import {
  Input, Output, Conversion, ALL_FORMATS, BlobSource, BufferTarget, Mp4OutputFormat, WebMOutputFormat, CanvasSource,
  canEncodeVideo, getFirstEncodableAudioCodec, MediaStreamAudioTrackSource, QUALITY_HIGH, QUALITY_VERY_HIGH,
} from 'mediabunny';

/** The best file format this browser can encode: H.264 in MP4 where there is an encoder for it, otherwise WebM. */
async function pickFormat(width, height) {
  const tries = [
    ['avc', () => new Mp4OutputFormat({ fastStart: 'in-memory' })],
    ['vp9', () => new WebMOutputFormat()],
    ['vp8', () => new WebMOutputFormat()],
    ['av1', () => new Mp4OutputFormat({ fastStart: 'in-memory' })],
  ];
  for (const [codec, make] of tries) {
    try {
      if (await canEncodeVideo(codec, { width, height, quality: QUALITY_HIGH })) return { codec, format: make() };
    } catch { /* try the next */ }
  }
  throw new Error('This browser has no video encoder. Use a current Chrome, Edge or Safari.');
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const STANDARD_RATES = [12, 15, 24000 / 1001, 24, 25, 30000 / 1001, 30, 48, 50, 60000 / 1001, 60, 120];
function steadyRate(measured) {
  if (!(measured > 0)) return 30;
  // the nearest one, not the first within reach: 30 and 30000/1001 are a tenth of a percent apart, and a file at 30
  // written at 29.97 loses a frame every 33 seconds (and a layer made from it no longer matches its original)
  let best = null;
  for (const r of STANDARD_RATES) {
    if (Math.abs(measured - r) / r < 0.01 && (best == null || Math.abs(measured - r) < Math.abs(measured - best))) best = r;
  }
  return best ?? Math.round(measured * 100) / 100;
}
const pause = () => new Promise((r) => setTimeout(r, 0));

/**
 * @param {File} file
 * @param {{
 *   tracker: import('../tracking/headTracker.js').HeadTracker,
 *   stage: import('../render/stage.js').Stage,
 *   keepAudio?: boolean,
 *   layer?: boolean,   the picture is a layer for an editor (the character alone on a flat colour): named so
 *   onProgress?: (fraction: number, frames: number) => void,
 *   signal?: AbortSignal,
 * }} o
 * @returns {Promise<{ blob: Blob, filename: string, frames: number, hadAudio: boolean, audioKept: boolean, codec: string, log: object[] }>}
 */
export async function exportFile(file, { tracker, stage, keepAudio = true, layer = false, onProgress, signal }) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error('No video track found in this file.');
  const W = even(video.displayWidth), H = even(video.displayHeight);
  const { codec, format } = await pickFormat(W, H);
  // A constant frame rate out, whatever went in: the source's own rate, snapped to a standard one when it is
  // within one percent of it. A file that already runs at a steady rate comes out frame for frame.
  const frameRate = steadyRate((await video.computePacketStats(240)).averagePacketRate);
  const output = new Output({ format, target: new BufferTarget() });

  // The body tracker runs on every frame here: there is time, and it is what covers a head the face tracker loses.
  const prevMode = tracker.poseMode;
  tracker.poseMode = 'always';
  tracker.reset();
  stage.forget?.();
  const base = performance.now();
  let frames = 0, lastT = null;
  const log = [];

  const conversion = await Conversion.init({
    input, output,
    tracks: 'primary',
    showWarnings: false,
    video: {
      codec,
      quality: QUALITY_HIGH,
      forceTranscode: true,
      frameRate,
      allowTransformationMetadata: false, // phone videos: turn the frames upright before tracking
      processedWidth: W,
      processedHeight: H,
      process: async (sample) => {
        stage.captureVia((ctx) => sample.draw(ctx, 0, 0, W, H), W, H);
        const at = base + sample.timestamp * 1000;
        // (null: the tracker was reset while it had this frame. Track it again: no frame is written unmasked)
        const tracks = (await tracker.update(stage.frame, W, H, at)) ?? (await tracker.update(stage.frame, W, H, at));
        stage.render(tracks, lastT == null ? 0 : Math.max(0, sample.timestamp - lastT));
        lastT = sample.timestamp;
        log.push({ t: sample.timestamp, states: tracks.map((t) => t.state), hidden: stage.report.hidden });
        if (++frames % 4 === 0) await pause(); // let the page repaint its progress bar
        return stage.out;
      },
    },
    audio: keepAudio ? {} : { discard: true },
  });
  if (!conversion.isValid) {
    tracker.poseMode = prevMode;
    throw new Error('This video cannot be converted in this browser (its video codec could not be decoded).');
  }
  conversion.onProgress = (p) => onProgress?.(p, frames);
  const onAbort = () => conversion.cancel();
  signal?.addEventListener('abort', onAbort);
  try {
    await conversion.execute();
  } finally {
    signal?.removeEventListener('abort', onAbort);
    tracker.poseMode = prevMode;
    tracker.reset();
  }
  const hadAudio = (await input.getPrimaryAudioTrack()) != null;
  const audioKept = keepAudio && conversion.utilizedTracks.some((t) => t.type === 'audio');
  const stem = file.name.replace(/\.[^.]+$/, '') || 'video';
  return {
    blob: new Blob([output.target.buffer], { type: format.mimeType }),
    filename: `${stem}-${layer ? 'layer' : 'masked'}${format.fileExtension}`,
    frames, frameRate, hadAudio, audioKept, codec, log,
  };
}

/**
 * The real picture, written again with nothing on it: the video that goes under a layer in an editor. It is read
 * and written the same way as the layer (same size, same constant frame rate, frames upright), so the two files
 * match frame for frame whatever the source was: a phone's variable frame rate or sideways frames would not.
 * NOTHING IS MASKED HERE. It is only for the layer scene, where the person asked for their own video back.
 * @param {File} file
 * @param {{ keepAudio?: boolean, onProgress?: (fraction: number, frames: number) => void, signal?: AbortSignal }} o
 */
export async function exportUnderneath(file, { keepAudio = true, onProgress, signal } = {}) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error('No video track found in this file.');
  const W = even(video.displayWidth), H = even(video.displayHeight);
  const { codec, format } = await pickFormat(W, H);
  const frameRate = steadyRate((await video.computePacketStats(240)).averagePacketRate);
  const output = new Output({ format, target: new BufferTarget() });
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { alpha: false });
  let frames = 0;
  const conversion = await Conversion.init({
    input, output,
    tracks: 'primary',
    showWarnings: false,
    video: {
      codec,
      quality: QUALITY_VERY_HIGH, // an editor will encode it once more
      forceTranscode: true,
      frameRate,
      allowTransformationMetadata: false,
      processedWidth: W,
      processedHeight: H,
      process: async (sample) => {
        sample.draw(ctx, 0, 0, W, H);
        if (++frames % 8 === 0) await pause();
        return canvas;
      },
    },
    audio: keepAudio ? {} : { discard: true },
  });
  if (!conversion.isValid) throw new Error('This video cannot be converted in this browser (its video codec could not be decoded).');
  conversion.onProgress = (p) => onProgress?.(p, frames);
  const onAbort = () => conversion.cancel();
  signal?.addEventListener('abort', onAbort);
  try {
    await conversion.execute();
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
  const hadAudio = (await input.getPrimaryAudioTrack()) != null;
  const audioKept = keepAudio && conversion.utilizedTracks.some((t) => t.type === 'audio');
  const stem = file.name.replace(/\.[^.]+$/, '') || 'video';
  return {
    blob: new Blob([output.target.buffer], { type: format.mimeType }),
    filename: `${stem}-underneath${format.fileExtension}`,
    frames, frameRate, hadAudio, audioKept, codec,
  };
}

/** Whether a video file has a sound track at all. */
export async function fileHasSound(file) {
  try {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    return (await input.getPrimaryAudioTrack()) != null;
  } catch {
    return false;
  }
}

/**
 * Records the output canvas as it is drawn: call frame() after each finished picture.
 * The file runs at a constant 30 frames a second. Each finished picture goes into the slot of the moment it was
 * taken; when pictures come slower than the grid, the slots in between keep the picture before it, as the screen
 * did (the recorder keeps its own copy, the tape, for that).
 * With `audioTrack` (a live audio track: the playing video's sound) the sound is recorded beside the picture.
 * `rec.sound` says whether it is: a browser with no audio encoder records the picture alone.
 */
export class LiveRecorder {
  static async start(canvas, fps = 30, { audioTrack = null } = {}) {
    const { codec, format } = await pickFormat(even(canvas.width), even(canvas.height));
    const rec = new LiveRecorder();
    rec.fps = fps;
    rec.format = format;
    rec.output = new Output({ format, target: new BufferTarget() });
    // the tape: the last finished picture, kept so a slot that had to wait can still be given the picture that
    // was showing at its moment. It starts with what is on the screen now
    rec.canvas = canvas;
    rec.tape = document.createElement('canvas');
    rec.tape.width = even(canvas.width);
    rec.tape.height = even(canvas.height);
    rec.tapeCtx = rec.tape.getContext('2d', { alpha: false });
    rec._copy();
    rec.source = new CanvasSource(rec.tape, { codec, quality: QUALITY_HIGH, keyFrameInterval: 2, sizeChangeBehavior: 'contain' });
    rec.output.addVideoTrack(rec.source, { frameRate: fps });
    rec.sound = false;
    if (audioTrack) {
      const settings = audioTrack.getSettings?.() ?? {};
      const audioCodec = await getFirstEncodableAudioCodec(format.getSupportedAudioCodecs(), {
        numberOfChannels: settings.channelCount ?? 2, sampleRate: settings.sampleRate ?? 48000, bitrate: QUALITY_HIGH,
      }).catch(() => null);
      if (audioCodec) {
        rec.audio = new MediaStreamAudioTrackSource(audioTrack, { codec: audioCodec, bitrate: QUALITY_HIGH });
        rec.audio.errorPromise.catch((err) => console.warn('[mask] record sound:', err));
        rec.output.addAudioTrack(rec.audio);
        rec.sound = true;
      }
    }
    await rec.output.start();
    // With sound the clock starts here, where the sound's own clock starts (its first samples, a moment from
    // now): a picture is put in the slot of the moment it was taken, so the two stay together. Without sound it
    // starts at the first picture, as it always did.
    rec.t0 = rec.sound ? performance.now() : null;
    rec.next = 0; // the next slot to fill
    rec.queue = Promise.resolve();
    rec.pending = 0;
    return rec;
  }

  /** The finished picture onto the tape (whole, should the picture have changed its shape since the start). */
  _copy() {
    const { canvas, tape, tapeCtx: g } = this;
    if (!canvas.width || !canvas.height) return;
    const k = Math.min(tape.width / canvas.width, tape.height / canvas.height);
    const w = canvas.width * k, h = canvas.height * k;
    if (w < tape.width - 0.5 || h < tape.height - 0.5) { g.fillStyle = '#000'; g.fillRect(0, 0, tape.width, tape.height); }
    g.drawImage(canvas, (tape.width - w) / 2, (tape.height - h) / 2, w, h);
  }

  /** The tape as it is now into the next slot. (The tape is read when add() is called.) */
  _add() {
    this.pending++;
    const done = this.source.add(this.next / this.fps, 1 / this.fps);
    this.next++;
    this.queue = this.queue.then(() => done).catch((err) => console.warn('[mask] record:', err)).finally(() => { this.pending--; });
  }

  frame(nowMs, last = false) {
    if (this.t0 == null) this.t0 = nowMs;
    const slot = Math.round(((nowMs - this.t0) / 1000) * this.fps);
    // More than a second of pictures waiting on the encoder: let this one go by. The slots it would have filled
    // keep the picture before it, so the file keeps its rate, and only finished, masked pictures are ever handed
    // to the encoder. The last picture is never let go by: it carries the file to the moment it was stopped.
    if (slot < this.next || (this.pending > this.fps && !last)) return;
    // The slots that were waiting get the picture that was showing then, not this one: until 0.6.2 they got this
    // one, which put a picture into the file up to a second before its moment. Nobody could tell without sound.
    while (this.next < slot) this._add();
    this._copy();
    this._add();
  }

  async stop() {
    // the sound ends now: the pictures still waiting on the encoder can take seconds on a slow computer, and
    // everything heard meanwhile would be added to the end of the file
    this.audio?.pause();
    if (this.t0 != null) this.frame(performance.now(), true);
    await this.queue;
    await this.output.finalize();
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    return {
      blob: new Blob([this.output.target.buffer], { type: this.format.mimeType }),
      filename: `mask-${stamp}${this.format.fileExtension}`,
      frames: this.next, fps: this.fps, seconds: this.next / this.fps, sound: this.sound,
    };
  }
}

/** Hand a finished file to the browser's downloads. */
export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return url;
}
