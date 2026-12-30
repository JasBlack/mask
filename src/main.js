// Mask: wires the page together. Source (camera or file) -> tracker -> stage -> screen / recorder.
// The look and the shared behaviour (title, theme, slider reset, switches, toast) come from the JAS.BLACK family kit.
import './family.css';
import './mask.css';
import { toast, paintRange } from './family.js';
import * as THREE from 'three';
import { createLandmarkers, createHandLandmarker, createLabeller } from './tracking/landmarkers.js';
import { HeadTracker, FACE, BODY, HOLD } from './tracking/headTracker.js';
import { WholeBodyTracker } from './tracking/wholeBodyTracker.js';
import { createWholeBody } from './tracking/wholeBody.js';
import { CANON, FACE_OVAL } from './tracking/canonical.js';
import { Stage, IDENTITY_FIT } from './render/stage.js';
import { satyr } from './masks/satyr.js';
import { living } from './masks/living.js';
import { scribble } from './masks/scribble.js';
import { skin } from './masks/skin.js';
import { helm } from './masks/helm.js';
import { bag } from './masks/bag.js';
import { loadGlbMask } from './masks/glb.js';
import { exportFile, exportUnderneath, fileHasSound, LiveRecorder, saveBlob } from './export/exporter.js';
import * as store from './storage.js';

const $ = (id) => document.getElementById(id);
const all = (sel) => [...document.querySelectorAll(sel)];
const els = {
  video: $('video'), out: $('out'), monitor: $('monitor'), empty: $('empty'),
  status: $('status-line'), ledLive: $('led-live'), ledLock: $('led-lock'), ledRec: $('led-rec'),
  pause: $('pause'), guideKey: $('guide-key'), guide: $('guide'), guideClose: $('guide-close'),
  camera: $('camera'), emptyCamera: $('empty-camera'), cameraSelect: $('camera-select'), mirror: $('mirror'),
  fileInput: $('file-input'), masks: $('masks'), importBtn: $('import'), glbInput: $('glb-input'),
  showMask: $('show-mask'), maskHint: $('mask-hint'), handsFront: $('hands-front'), handsHint: $('hands-hint'),
  underlay: $('underlay'), strict: $('strict'), keepAudio: $('keep-audio'),
  exportBusy: $('export-busy'), exportCancel: $('export-cancel'), meter: $('meter'), meterFill: $('meter-fill'), saveNote: $('save-note'),
  layerRow: $('layer-row'), withVideo: $('with-video'), saveAgain: $('save-again'),
  fitReset: $('fit-reset'), fitPoints: $('fit-points'), guideHead: $('guide-head'), coverage: $('coverage'),
  margin: $('margin'), marginVal: $('margin-val'), people: $('people'), landmarks: $('landmarks'), engine: $('engine'), timing: $('timing'), enginePick: $('engine-pick'), look: $('look'), glow: $('glow'), glowVal: $('glow-val'),
  scrubrow: $('scrubrow'), scrub: $('scrub'), time: $('time'), duration: $('duration'), sound: $('sound'),
  pins: $('pins'), fitbar: $('fitbar'), fitApply: $('fit-apply'), fitCancel: $('fit-cancel'),
  character: $('character'), scene: $('scene'), stageLook: $('stage-look'), keyColour: $('key-colour'), sceneHint: $('scene-hint'), coverHint: $('cover-hint'),
  skyRow: $('sky-row'), skyOpen: $('sky-open'), skyClear: $('sky-clear'), skyInput: $('sky-input'),
  build: $('build'), buildVal: $('build-val'), bodyHint: $('body-hint'),
  maskColour: $('mask-colour'), maskColourPick: $('mask-colour-pick'), maskFace: $('mask-face'), maskFaceSeg: $('mask-face-seg'), skinHair: $('skin-hair'), skinHairSeg: $('skin-hair-seg'), skinTentacles: $('skin-tentacles'),
  waiting: $('waiting'), waitingText: $('waiting-text'),
};
const exportKeys = all('[data-do=export]');
const recordKeys = all('[data-do=record]');
const openKeys = all('[data-do=open]');
const fitSliders = all('input[data-fit]');

const stage = new Stage(els.out);
let tracker = null;
/** The engines, once loaded: MediaPipe's landmarkers, those with Google's 729 points beside them, and the whole-body models. */
const engines = { lm: null, mediapipe: null, close: null, rtmw3d: null, loading: null, loadingName: '', hands: null, handsLoading: null, labeller: null, labellerLoading: null };

// the picture uses the family's own colours: read them from the tokens rather than repeat them
const token = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();
stage.setPalette({ accent: token('--accent'), accent2: token('--accent2'), stage: token('--stage') });

const query = new URLSearchParams(location.search);
const prefs = store.load('prefs', {
  mask: 'living', underlay: 'pixelate', margin: 1, strict: true, people: 4, peopleChosen: false, look: 'none', keepAudio: true, showMask: true,
  character: 'head', scene: 'camera', stageLook: 'void', build: 1, glow: 1, maskColor: '#ff4d6d', maskFace: 'cut', underlayFlat: 'off', keyColor: 'green', withVideo: true, handsFront: false, skinHair: 'off', skinTentacles: false,
});
const fits = store.load('fits', {});
const masks = [living, scribble, skin, satyr, helm, bag];

const state = {
  kind: null, // 'camera' | 'file'
  file: null,
  stream: null,
  tracks: [],
  exporting: false,
  exportText: '',
  calibrating: false,
  recorder: null,
  loop: 0,
  lastFrameAt: 0,
  fps: 0,
  scrubbing: false,
  manual: false,
  busy: false,
  again: false,
  held: false, // a video opened before the tracker was ready, waiting at its start
};

const pressed = (el) => el.getAttribute('aria-pressed') === 'true';
const setPressed = (el, on) => el.setAttribute('aria-pressed', String(!!on));
/** A key that stays on. */
function bindToggle(el, onChange) {
  el.addEventListener('click', () => { setPressed(el, !pressed(el)); onChange(pressed(el)); });
}
/** A segmented switch: family.js moves the light, this reports the choice. */
function bindSeg(el, onChange) {
  el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) onChange(b.dataset.value); });
}
function setSeg(el, value) {
  for (const b of el.querySelectorAll('button')) setPressed(b, b.dataset.value === value);
}
function savePref(key, value) { prefs[key] = value; store.save('prefs', prefs); }

// ---------------------------------------------------------------- masks and fit

const currentMask = () => masks.find((m) => m.id === prefs.mask) ?? masks[0];
function currentFit() {
  const id = currentMask().id;
  return (fits[id] ??= { ...IDENTITY_FIT });
}
const digits = (el) => (Number(el.step) < 0.1 ? 2 : 1);

function applyFit({ quiet = false } = {}) {
  const fit = currentFit();
  stage.setFit(fit);
  for (const el of fitSliders) {
    const key = el.dataset.fit;
    if (document.activeElement !== el) el.value = fit[key];
    paintRange(el);
    el.closest('.control').querySelector('output').textContent = Number(fit[key]).toFixed(digits(el));
  }
  // (measuring the mask builds it: that waits until the tracker is ready, like the pictures)
  const gaps = tracker ? stage.coverageGaps() : [];
  els.coverage.classList.toggle('warn', gaps.length > 0);
  els.coverage.textContent = currentMask().tight ? 'this mask places itself on your face. these move it away from there'
    : gaps.length ? `at this fit the mask does not reach ${gaps.join(', ')}. the cover under it still hides the face`
      : 'at this fit the mask encloses a real head on every side';
  if (!quiet) store.save('fits', fits);
  redraw();
}

for (const el of fitSliders) {
  el.addEventListener('input', () => { currentFit()[el.dataset.fit] = Number(el.value); applyFit(); });
}

/** A placeholder for a mask's picture, in its own colours: the pictures are drawn once the tracker is ready. */
function swatch(m) {
  const c = Object.assign(document.createElement('canvas'), { width: 88, height: 88 });
  const g = c.getContext('2d');
  const [a = '#555', b = a, d = b] = m.swatch ?? [];
  const grad = g.createRadialGradient(44, 40, 4, 44, 44, 44);
  grad.addColorStop(0, d); grad.addColorStop(0.45, a); grad.addColorStop(1, b);
  g.fillStyle = grad;
  g.beginPath(); g.arc(44, 44, 30, 0, Math.PI * 2); g.fill();
  return c.toDataURL('image/png');
}

/** Draw each mask's picture, one at a time when the page is idle: building them holds the page for a while. */
function drawThumbnails() {
  const next = masks.find((m) => !m.thumb && !waiting(m));
  if (!next) return;
  const idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 50));
  idle(() => {
    if (!next.thumb) next.thumb = stage.thumbnail(next);
    renderMaskList();
    drawThumbnails();
  });
}

function renderMaskList() {
  els.masks.replaceChildren();
  for (const m of masks) {
    // before the tracker is ready, the pictures wait (they hold the page); a mask added later is drawn at once.
    // A mask drawn flat draws its own picture, quickly
    if (!m.thumb && (tracker || m.thumbnail) && !waiting(m)) m.thumb = stage.thumbnail(m);
    const b = document.createElement('button');
    b.className = 'tile';
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(m.id === currentMask().id));
    const img = document.createElement('img');
    img.src = m.thumb ?? (m.placeholder ??= swatch(m));
    img.alt = '';
    const name = document.createElement('span');
    name.textContent = m.name;
    b.append(img, name);
    if (m.kind === 'glb') {
      const x = document.createElement('i');
      x.className = 'remove';
      x.title = 'remove this mask';
      x.textContent = '×';
      b.append(x);
    }
    b.addEventListener('click', (e) => { if (e.target.classList.contains('remove')) removeMask(m); else selectMask(m.id); });
    els.masks.append(b);
  }
}

/** A mask whose own files are not here yet (the Second Skin's head is fetched the first time it is chosen). */
const waiting = (m) => !!m.load && !m.ready;

/** @returns {Promise<void> | undefined} for a mask that had to fetch something: done when it is on */
function selectMask(id) {
  savePref('mask', id);
  const m = currentMask();
  stage.setMask(m);
  renderMaskList();
  els.maskHint.textContent = m.kind === 'glb' ? `${m.note.toLowerCase()}. size and place it under fit, on the right`
    : m.kind === 'rig' ? `${m.note.toLowerCase()}. it moves with your whole body`
      : m.flat ? flatHint()
        : m.tight ? tightHint()
          : 'drop a .glb anywhere: a head model, or a rigged character that moves with the whole body';
  els.maskColour.hidden = !m.colorable;
  els.maskFace.hidden = !m.faces;
  els.skinHair.hidden = !m.tight;
  showMaskFace();
  // fitting by points lines up a 3D mask's eyes and mouth with the wearer's: a mask drawn flat, or one that lays
  // itself on the face, is placed on them already
  els.fitPoints.disabled = !!m.flat || !!m.tight;
  // a mask that hides the face by itself has its own choice of cover (none, unless one is asked for). Until its
  // files are here there is no mask: the face is covered meanwhile, whatever was chosen
  stage.settings.underlay = waiting(m) ? 'pixelate' : prefs[underlayKey()];
  setSeg(els.underlay, prefs[underlayKey()]);
  syncBody();
  applyFit({ quiet: true });
  if (!waiting(m)) return undefined;
  // (said only when it takes a while: after the first time the browser has it)
  const slow = setTimeout(() => toast(`getting the ${m.name.toLowerCase()} ready: 4 mb the first time`), 1200);
  return m.load().then(() => {
    m.thumb = null;
    if (currentMask() === m) selectMask(m.id); else renderMaskList();
  }, (err) => {
    console.error(err);
    toast(`the ${m.name.toLowerCase()} did not load: ${String(err.message || err).toLowerCase()}`);
    if (currentMask() === m) selectMask(masks[0].id);
  }).finally(() => clearTimeout(slow));
}

/** Which saved choice of cover applies: a mask that hides the face by itself (drawn flat, or lying on it) has its own. */
const underlayKey = () => (currentMask().flat || currentMask().tight ? 'underlayFlat' : 'underlay');
/** What a mask that lies on the face does, in words. */
function tightHint() {
  if (tracker?.kind === 'rtmw3d') return 'with this engine it follows the head but cannot lie on the face (that takes the face points of the mediapipe engine), so the head is covered under it';
  const hair = stage.settings.scene === 'stage' ? '' : HAIR_HINTS[stage.settings.skinHair] ?? HAIR_HINTS.off;
  return `it takes the shape of your own face over the first seconds and lies on it: lips, brows and jaw are where yours are. ${maskFaceOf(currentMask()) === 'cut'
    ? 'your own eyes and mouth show through; they close over when your face cannot be read' : 'its eyes and mouth are its own, and move with yours'}${hair}`;
}
/** What happens to the rest of the head under a mask that lies on the face, in words. */
const HAIR_HINTS = {
  off: '. hair, beard and ears stay as they are',
  paint: '. hair, beard, scalp and ears are painted over in its colour',
  hood: '. hair, beard, scalp and ears go under one smooth shape in its colour',
  dye: '. hair and beard stay, in its colour: they can still be recognised. scalp and ears are painted over',
};
/** The choice of eyes and mouth as this mask has it: one that cannot leave them out draws them. */
const maskFaceOf = (m) => (Array.isArray(m.faces) && !m.faces.includes(stage.settings.maskFace) ? 'drawn' : stage.settings.maskFace);
/** The `eyes and mouth` keys for the mask that is on: only what it can do, said as it does it. */
function showMaskFace() {
  const m = currentMask();
  for (const b of els.maskFaceSeg.querySelectorAll('button')) {
    b.hidden = Array.isArray(m.faces) && !m.faces.includes(b.dataset.value);
    if (b.dataset.value === 'drawn') b.title = m.tight ? 'Eyes and a mouth of its own, which move with yours' : 'Cartoon eyes and a mouth that move with yours';
  }
  setSeg(els.maskFaceSeg, maskFaceOf(m));
}
/** What a mask drawn flat does with the eyes and the mouth, in words. */
function flatHint() {
  const face = stage.settings.maskFace;
  return `${face === 'cut' ? 'your own eyes and mouth show through the holes, which close when your face cannot be read'
    : face === 'drawn' ? 'the eyes blink and look where yours do, and the mouth opens with your words'
      : 'the whole face is scribbled out'}. size and place it under fit`;
}

/** Whether the tracker follows whole bodies, and what the controls that depend on it say. */
function syncBody() {
  const rig = currentMask().kind === 'rig';
  // a mask that lies on the face is a mask for the head only: the figure's neck would come through it
  const tight = !!currentMask().tight;
  const whole = rig || (stage.settings.character === 'body' && !tight);
  // hands in front: for a mask on the head, where the real picture is (or will be laid under: the layer)
  const hands = stage.settings.handsFront && !whole && stage.settings.scene !== 'stage' && !!engines.hands;
  if (tracker) {
    tracker.wantBody = whole;
    tracker.hander = engines.hands;
    tracker.wantHands = hands;
    // the segmenter only matters while something real is being covered (hands get close-ups of their own)
    // (and while the rest of the head is painted under a mask that lies on the face: also for a layer)
    const painted = tight && stage.settings.skinHair !== 'off' && stage.settings.scene !== 'stage';
    const covered = stage.settings.scene === 'camera' && stage.settings.underlay !== 'off';
    tracker.wantSegments = covered || painted;
    // Labels that only say where the hair is to be painted need not be of the very frame: they are made on a
    // thread of their own and the picture does not wait for them (a cover does: it is what hides somebody)
    tracker.looseSegments = painted && !covered;
    tracker.labeller = engines.labeller;
    // (made the first time it is of use: the other engine gives no face points, so its labels are never loose)
    if (tracker.looseSegments && tracker.kind !== 'rtmw3d' && !engines.labeller && engines.labellerLoading === null && engines.lm) {
      engines.labellerLoading = createLabeller(engines.lm).then((made) => {
        engines.labeller = made;
        for (const t of [engines.mediapipe, engines.close, engines.rtmw3d]) if (t) t.labeller = made;
      }, (err) => {
        // (it stays as it was in 0.9.0: labelled on the page's own thread, every frame)
        console.warn('[mask] no labelling thread:', err);
        engines.labellerLoading = false;
      });
    }
  }
  els.handsFront.disabled = whole || stage.settings.scene === 'stage';
  els.handsHint.hidden = !stage.settings.handsFront || els.handsFront.disabled;
  setSeg(els.character, whole ? 'body' : 'head');
  for (const b of els.character.querySelectorAll('button')) {
    b.disabled = (rig && b.dataset.value === 'head') || (tight && b.dataset.value === 'body');
  }
  const staged = stage.settings.scene === 'stage', screen = stage.settings.scene === 'layer';
  // (on a stage there is no real hair to paint)
  for (const b of els.skinHairSeg.querySelectorAll('button')) b.disabled = staged;
  if (tight) els.maskHint.textContent = tightHint();
  els.stageLook.hidden = els.skyRow.hidden = !staged;
  els.keyColour.hidden = !screen;
  els.layerRow.hidden = !screen;
  els.sceneHint.textContent = staged
    ? 'a simulated place: nothing of the real picture is shown. drop a 360 picture (2:1) to stand in it'
    : screen ? screenHint()
      : 'the character over the person, in the real picture';
  els.coverHint.textContent = staged ? 'on a stage nothing of the real picture is shown, so there is nothing to cover'
    : screen ? 'on a screen nothing of the real picture is shown, so there is nothing to cover'
    : whole ? 'the whole person is hidden under the figure too, so a gap never shows them. erase needs a camera that stays put'
      : currentMask().flat ? 'the scribble hides the face by itself. a cover hides the rest of the head under it as well'
        : currentMask().tight ? 'the second skin lies on the face and hides it by itself; while the face cannot be read the head is covered anyway. a cover hides hair and the rest of the head as well'
        : 'the face is hidden under the mask too, so a gap never shows skin';
  els.bodyHint.textContent = rig ? 'a rigged character is sized by your trunk; build makes it bigger or smaller'
    : 'how thick the figure is. it is strung between your own joints, so it always has your height and reach';
  redraw();
}

/**
 * Real hands in front of the mask. The hand tracker is not part of what everybody loads: it is fetched the first
 * time this is turned on (7.8 mb, then kept by the browser).
 */
async function setHandsFront(on, { save = true } = {}) {
  setPressed(els.handsFront, on);
  stage.settings.handsFront = on;
  if (save) savePref('handsFront', on);
  if (on && !engines.hands && engines.lm) {
    if (!engines.handsLoading) {
      // (said only when it takes a while: after the first time the browser has it)
      const slow = setTimeout(() => toast('getting the hand tracker ready: 8 mb the first time'), 1200);
      engines.handsLoading = createHandLandmarker(engines.lm, { maxHands: 4 })
        .then((h) => { engines.hands = h; })
        .finally(() => clearTimeout(slow));
    }
    try {
      await engines.handsLoading;
    } catch (err) {
      console.error(err);
      engines.handsLoading = null;
      toast(`the hand tracker did not load: ${String(err.message || err).toLowerCase()}`);
      setPressed(els.handsFront, false);
      stage.settings.handsFront = false;
    }
  }
  syncBody();
  // a picture standing still was tracked without hands: look at it again
  if (state.kind && els.video.paused && !state.exporting && !state.manual) tick();
}

function setCharacter(v) { stage.settings.character = v; savePref('character', v); syncBody(); }
function setScene(v) { stage.settings.scene = v; setSeg(els.scene, v); savePref('scene', v); syncBody(); }
/** The flat colours a character can be put on, to be keyed out in an editor. */
const SCREENS = { green: '#00ff00', blue: '#0000ff', pink: '#ff00ff' };
function setKeyColour(name, { save = true } = {}) {
  const key = SCREENS[name] ? name : 'green';
  stage.settings.keyColor = SCREENS[key];
  setSeg(els.keyColour, key);
  if (save) savePref('keyColor', key);
  syncBody();
}
/** The hue of a colour, 0 to 360, and how much colour it has (0: a grey). */
function hueOf(hex) {
  const n = parseInt(String(hex).slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (!(d > 0)) return { hue: 0, chroma: 0 };
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { hue: (h * 60 + 360) % 360, chroma: d };
}
/** What the screen is for, and a warning when the mask's own colour would be keyed out with it. */
function screenHint() {
  const name = Object.keys(SCREENS).find((k) => SCREENS[k] === stage.settings.keyColor) ?? 'green';
  const m = currentMask();
  let clash = false;
  if (m.colorable) {
    const a = hueOf(stage.settings.maskColor), b = hueOf(stage.settings.keyColor);
    const apart = Math.abs(((a.hue - b.hue + 540) % 360) - 180);
    clash = a.chroma > 0.25 && apart < 55;
  }
  return clash ? `the ${m.name.toLowerCase()} is close to ${name} and would be keyed out with the screen: pick another screen colour`
    : `only the character, on ${name}. export it, lay it over your original video in an editor and key the ${name} out${m.faces && stage.settings.maskFace === 'cut' ? ': your own eyes and mouth show through the holes' : ''}`;
}

async function removeMask(m) {
  masks.splice(masks.indexOf(m), 1);
  delete fits[m.id];
  store.save('fits', fits);
  await store.forgetMask(m.id);
  if (prefs.mask === m.id) selectMask('satyr'); else renderMaskList();
}

async function importGlb(file) {
  try {
    const buffer = await file.arrayBuffer();
    const name = file.name.replace(/\.(glb|vrm)$/i, '');
    const id = `glb-${name}-${file.size}`;
    if (!masks.some((m) => m.id === id)) {
      masks.push(await loadGlbMask(buffer.slice(0), name, id));
      await store.keepMask({ id, name, buffer });
    }
    selectMask(id);
    toast(`added ${name}`);
  } catch (err) {
    console.error(err);
    toast(`could not read ${file.name} as a .glb model: ${err.message}`);
  }
}

// ---------------------------------------------------------------- status

function describe() {
  const t = state.tracks;
  const running = !!state.kind && !els.video.paused && !state.exporting && !state.calibrating;
  els.ledLive.classList.toggle('on', running);
  const lost = t.some((x) => x.state === HOLD && x.established), body = t.some((x) => x.state === BODY);
  els.ledLock.classList.toggle('on', t.length > 0 && !lost && !state.calibrating);
  els.ledLock.classList.toggle('p', body && !lost);
  els.ledRec.classList.toggle('on', !!state.recorder);

  let text;
  if (state.exporting) text = state.exportText || 'exporting';
  else if (state.calibrating) text = 'fitting · drag the pins onto the mask, then apply';
  else if (!tracker) text = els.status.textContent;
  else if (!state.kind) text = 'ready · open a video or start the camera';
  else {
    const what = !t.length ? 'nobody in frame'
      : lost ? (stage.settings.strict ? 'head lost · picture hidden' : 'head lost · holding the mask')
        : body ? 'following the head from the body'
          : t.length > 1 ? `${t.length} faces locked` : 'face locked';
    const whole = tracker?.wantBody ? (t.some((x) => x.body) ? ' · body followed' : ' · looking for the body') : '';
    const where = stage.settings.scene === 'stage' ? ' · on stage' : stage.settings.scene === 'layer' ? ' · layer only' : '';
    text = `${what}${whole}${where} · ${state.fps.toFixed(0)} fps · ${stage.w} × ${stage.h}`;
  }
  els.status.textContent = text;
  if ((tracker?.kind === 'rtmw3d' || tracker?.kind === 'close') && performance.now() - (state.engineShown ?? 0) > 500) {
    state.engineShown = performance.now();
    describeEngine();
  }
}

/**
 * Where a frame's time goes, under Tracking: each part evened out over a second or so, said twice a second. It is
 * what tells a slow tracker from a slow picture on a computer nobody else can measure.
 */
function timed(began, tracked, drawn) {
  const s = tracker.stats, r = stage.report.ms, ms = (state.ms ??= {});
  const parts = {
    all: drawn - began, face: s.faceMs + (s.ranPose ? s.poseMs : 0) + (s.detMs ?? 0) + (s.closeMs ?? 0), labels: tracker.wantSegments ? s.segMs : 0,
    hands: tracker.wantHands ? s.handMs : 0, mask: r.mask, paint: r.paint, picture: drawn - tracked - r.mask - r.paint,
  };
  for (const k in parts) ms[k] = ms[k] == null ? parts[k] : ms[k] + (parts[k] - ms[k]) * 0.08;
  if (drawn - (state.msShown ?? 0) < 500) return;
  state.msShown = drawn;
  const n = (v) => String(Math.round(v));
  const list = [['finding the face', ms.face], ['hair labels', ms.labels], ['hands', ms.hands], ['mask', ms.mask], ['hair paint', ms.paint], ['picture', ms.picture]]
    .filter(([, v]) => v >= 0.5).map(([name, v]) => `${name} ${n(v)}`).join(' · ');
  // (labels made on their own thread cost the picture nothing: how long they take there is said apart)
  const aside = tracker.looseSegments && tracker.labeller && !tracker.labeller.broken && !tracker.labeller.slow && s.labelMs
    ? `. hair labels are made beside it, ${n(s.labelMs)} ms each` : '';
  els.timing.textContent = `a frame takes ${n(ms.all)} ms here: ${list}${aside}`;
}

/** Is there a graphics card behind WebGPU? (A browser can offer WebGPU and have none, or one made up in software.) */
let card = false;
async function findCard() {
  try {
    const a = await navigator.gpu?.requestAdapter();
    card = !!a && !(a.info?.isFallbackAdapter ?? a.isFallbackAdapter);
  } catch { card = false; }
}

/** The engine to start with. (Until 0.10 the choice was kept as `engine`, with MediaPipe standing for no choice.) */
function wantedEngine() {
  // close is a 48 MB download that a camera cannot use without a graphics card: not unasked for on a computer with
  // none, nor on a phone or a tablet (it can be chosen there)
  const own = card && !navigator.connection?.saveData && !matchMedia('(pointer: coarse)').matches ? 'close' : 'mediapipe';
  const asked = query.get('engine') ?? prefs.tracker ?? (prefs.engine === 'rtmw3d' ? 'rtmw3d' : own);
  return ['close', 'mediapipe', 'rtmw3d'].includes(asked) ? asked : own;
}
const choice = () => els.enginePick.querySelector('[aria-pressed=true]')?.dataset.value;

function describeEngine() {
  if (engines.loading && choice() === engines.loadingName) return; // the download reports itself
  if (tracker?.kind === 'rtmw3d') {
    const s = tracker.stats;
    const on = tracker.engine.device === 'webgpu' ? 'the graphics card (webgpu)' : 'the processor: slow. a browser with webgpu is much quicker';
    const times = s.poseMs ? ` · ${Math.round(s.detMs)} + ${Math.round(s.poseMs)} ms a frame` : '';
    els.engine.textContent = `tracker: rtmw3d on ${on}${times}. face, body and hands in one model, also in profile`;
  } else if (tracker?.kind === 'close') {
    const { marks, resting } = tracker, ms = marks.ms ? `, ${Math.round(marks.ms)} ms a face` : '';
    els.engine.textContent = marks.broken ? 'tracker: mediapipe. the close model stopped; choose it again to restart it'
      : !resting ? `tracker: 729 points on the skin, on the graphics card${ms}, with mediapipe beside it. holds in profile and behind a hand`
        : `tracker: mediapipe for the camera and playing video: the close model is too slow for that ${marks.device === 'webgpu' ? `here (${Math.round(marks.ms)} ms)` : 'without webgpu'}. a paused frame and an export are read with it, which takes longer and sits closer`;
  } else if (engines.lm) {
    els.engine.textContent = `tracker: mediapipe on ${engines.lm.delegate.toLowerCase()} · models ${engines.lm.localModels ? 'served from this page' : 'fetched from storage.googleapis.com'}. close is a 48 mb download, rtmw3d 235 mb, once each`;
  }
}

/** Fetch and start what an engine needs beyond MediaPipe. Everything is kept by the browser after the first time. */
const LOAD = {
  async close(progress) {
    const [{ createLandmarkModel }, { CloseTracker }, { loadHead }] = await Promise.all([
      import('./tracking/landmarkModel.js'), import('./tracking/closeTracker.js'), import('./masks/gnmHead.js')]);
    const head = await loadHead();
    const marks = await createLandmarkModel({
      accelerator: query.get('delegate') === 'cpu' ? 'wasm' : 'webgpu',
      onProgress: (f) => progress(f < 1 ? `close tracking: downloading ${Math.round(f * 100)}%. mediapipe follows meanwhile` : 'close tracking: starting'),
    });
    return new CloseTracker(engines.lm, marks, head);
  },
  async rtmw3d(progress) {
    const eng = await createWholeBody({
      onProgress(what, f, bytes) {
        const much = f < 1 ? `${Math.round(f * 100)}%` : bytes ? `${Math.round(bytes / 1e6)} mb` : '';
        progress(what === 'starting' ? 'rtmw3d: starting'
          : f === 1 && !bytes ? `rtmw3d: reading the ${what} from this browser`
            : `rtmw3d: downloading the ${what} ${much}`.trim());
      },
    });
    return new WholeBodyTracker(eng, engines.lm);
  },
};

/** Switch the tracking engine. Its models are downloaded the first time; the one in use follows in the meantime. */
async function useEngine(name, { save = true } = {}) {
  if (!engines.mediapipe) { toast('the tracker is still getting ready. a moment'); setSeg(els.enginePick, wantedEngine()); return; }
  if (state.exporting || state.calibrating) { setSeg(els.enginePick, tracker?.kind ?? 'mediapipe'); toast('finish the export or the fit first'); return; }
  setSeg(els.enginePick, name);
  if (engines.close?.marks.broken) engines.close = null; // (it stopped: a new one is started when it is asked for)
  if (LOAD[name] && !engines[name]) {
    // (one at a time: an engine asked for while another one loads waits its turn)
    while (engines.loading) { try { await engines.loading; } catch { /* said below, by whoever asked for it */ } if (choice() !== name) return; }
    if (!engines[name]) {
      engines.loadingName = name;
      els.engine.textContent = `${name}: loading`;
      const p = LOAD[name]((text) => { if (choice() === name) els.engine.textContent = text; }); // (switched back meanwhile: it carries on quietly)
      engines.loading = p;
      try {
        engines[name] = await p;
      } catch (err) {
        console.error(err);
        toast(`${name === 'close' ? 'close tracking' : name} did not load: ${String(err.message || err).toLowerCase()}`);
        engines.loading = null;
        if (choice() === name) setSeg(els.enginePick, tracker?.kind ?? 'mediapipe');
        describeEngine();
        return;
      }
      engines.loading = null;
    }
    if (choice() !== name) return; // changed mind meanwhile
    // (an export, a recording or a fit begun while it loaded keeps the engine it started with)
    while (state.exporting || state.calibrating || state.recorder) { await new Promise((r) => setTimeout(r, 300)); if (choice() !== name) return; }
  }
  const next = engines[name];
  if (!next) return;
  if (save) savePref('tracker', name);
  if (next !== tracker) {
    tracker?.reset();
    next.reset();
    tracker = next;
    if (currentMask().tight) els.maskHint.textContent = tightHint();
    tracker.failClosed = prefs.strict;
    await tracker.setMaxPeople(prefs.people);
    state.tracks = [];
    state.lastFrameAt = 0;
    stage.forget();
    syncBody();
  }
  describeEngine();
  if (state.kind && els.video.paused) tick();
}

// ---------------------------------------------------------------- frames

/** One frame: copy it, track it, mask it, show it. Nothing is shown before the last step. */
function tick() {
  const v = els.video;
  if (!tracker || state.exporting || state.calibrating || v.readyState < 2 || !v.videoWidth) return;
  const now = performance.now();
  let w = v.videoWidth, h = v.videoHeight;
  const cap = 1280 / Math.max(w, h);
  if (cap < 1) { w = Math.round(w * cap); h = Math.round(h * cap); }
  // the whole-body engine answers later (its models run on the graphics card): until it has, newer frames wait
  if (state.busy) { state.again = true; return; }
  stage.captureFrame(v, w, h);
  const dt = state.lastFrameAt ? Math.min(0.25, (now - state.lastFrameAt) / 1000) : 0;
  // (a picture that is playing: see HeadTracker.update. A frame stepped to while paused is tracked for itself)
  const r = tracker.update(stage.frame, w, h, now, { live: state.kind === 'camera' || !v.paused });
  if (!(r instanceof Promise)) { shown(r, now, dt); return; }
  state.busy = true;
  const loop = state.loop, by = tracker;
  r.then((tracks) => {
    state.busy = false;
    const live = loop === state.loop && !state.exporting && !state.calibrating;
    // no tracks (null) means the tracker was reset while this frame was in it (a seek, another engine): the
    // frame is never shown, since nothing was found in it to cover
    if (live && tracks && by === tracker) shown(tracks, now, dt);
    // a paused video asked for its frame while this one was being tracked
    if (state.again) { state.again = false; if (live && els.video.paused) tick(); }
  }, (err) => {
    state.busy = false;
    console.error(err);
    if (performance.now() - (state.errorShown ?? -1e9) > 5000) {
      state.errorShown = performance.now();
      toast(`tracking failed: ${String(err.message || err).toLowerCase()}`);
    }
  });
}

/** The second half of a frame, once it is tracked: mask it, show it. */
function shown(tracks, now, dt) {
  state.tracks = tracks;
  const tracked = performance.now();
  stage.render(state.tracks, dt);
  timed(now, tracked, performance.now());
  state.recorder?.frame(now);
  if (state.lastFrameAt) state.fps += (1000 / (now - state.lastFrameAt) - state.fps) * 0.1;
  state.lastFrameAt = now;
  describe();
  if (state.kind === 'file' && !state.scrubbing) updateScrub();
}

function redraw() {
  if (state.calibrating) { drawCalibration(); return; }
  if (state.exporting || !state.kind) return;
  stage.render(state.tracks, 0);
}

function startLoop() {
  const id = ++state.loop;
  const v = els.video;
  let lastTime = -1;
  const step = () => {
    if (id !== state.loop) return;
    if (v.requestVideoFrameCallback) {
      tick();
      v.requestVideoFrameCallback(step);
    } else {
      if (v.currentTime !== lastTime || state.kind === 'camera') { lastTime = v.currentTime; tick(); }
      requestAnimationFrame(step);
    }
  };
  if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(step); else requestAnimationFrame(step);
}

// ---------------------------------------------------------------- sources

function stopSource() {
  state.loop++;
  state.stream?.getTracks().forEach((t) => t.stop());
  state.stream = null;
  if (els.video.src) URL.revokeObjectURL(els.video.src);
  els.video.removeAttribute('src');
  els.video.srcObject = null;
  state.tracks = [];
  state.lastFrameAt = 0;
  state.ms = null;
  els.timing.textContent = '';
  tracker?.reset();
  stage.forget();
}

function setMirror(on) {
  stage.settings.mirror = on;
  setPressed(els.mirror, on);
  redraw();
}

function sourceReady(kind) {
  state.kind = kind;
  els.empty.hidden = true;
  els.out.hidden = false;
  els.scrubrow.hidden = kind !== 'file';
  for (const k of exportKeys) k.disabled = kind !== 'file';
  for (const k of recordKeys) k.disabled = false;
  els.pause.disabled = false;
  els.pause.textContent = 'Ⅱ pause';
  els.camera.textContent = kind === 'camera' ? 'stop camera' : 'camera';
  setPressed(els.camera, false);
  setMirror(kind === 'camera'); // a camera is a mirror; a video is as it was filmed
  startLoop();
  showLoading();
}

async function startCamera(deviceId) {
  stopSource();
  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }) },
    });
  } catch (err) {
    toast(err.name === 'NotAllowedError' ? 'the browser refused the camera. allow it for this page and try again' : 'no camera found');
    stopCamera();
    return;
  }
  els.video.srcObject = state.stream;
  els.video.muted = true;
  await els.video.play().catch(() => {});
  sourceReady('camera');
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  els.cameraSelect.hidden = cams.length < 2;
  const active = state.stream.getVideoTracks()[0]?.getSettings().deviceId;
  els.cameraSelect.replaceChildren(...cams.map((d, i) => new Option((d.label || `camera ${i + 1}`).toLowerCase(), d.deviceId, false, d.deviceId === active)));
}

function stopCamera() {
  stopSource();
  state.kind = null;
  showLoading();
  els.empty.hidden = false;
  els.out.hidden = true;
  els.cameraSelect.hidden = true;
  els.scrubrow.hidden = true;
  els.camera.textContent = 'camera';
  els.pause.disabled = true;
  for (const k of [...recordKeys, ...exportKeys]) k.disabled = true;
  describe();
}

async function openFile(file) {
  stopSource();
  state.file = file;
  const v = els.video;
  v.src = URL.createObjectURL(file);
  v.loop = true;
  v.muted = true;
  setPressed(els.sound, false);
  els.cameraSelect.hidden = true;
  try {
    await new Promise((resolve, reject) => {
      v.addEventListener('loadeddata', resolve, { once: true });
      v.addEventListener('error', () => reject(new Error(`this browser cannot play ${file.name}. try an mp4 or webm`)), { once: true });
    });
  } catch (err) {
    stopCamera();
    toast(err.message);
    return;
  }
  sourceReady('file');
  // before the tracker is ready, the video waits at its start rather than playing on unseen
  if (tracker) await v.play().catch(() => {}); else state.held = true;
}

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function updateScrub() {
  const v = els.video;
  if (!Number.isFinite(v.duration)) return;
  els.scrub.value = String(Math.round((v.currentTime / v.duration) * 1000));
  paintRange(els.scrub);
  els.time.textContent = clock(v.currentTime);
  els.duration.textContent = clock(v.duration);
}

function togglePause() {
  const v = els.video;
  if (!state.kind || state.exporting || state.calibrating) return;
  if (v.paused) { v.play().catch(() => {}); els.pause.textContent = 'Ⅱ pause'; } else { v.pause(); els.pause.textContent = '▶ play'; }
  describe();
}

// ---------------------------------------------------------------- saving

function showRecording(on) {
  for (const k of recordKeys) {
    k.classList.toggle('recording', on);
    k.querySelector('.label').textContent = on ? 'stop' : 'record';
  }
  describe();
}

// The video's sound, for a recording. Once a recording has needed it the video element plays through this graph
// for good (a browser allows one per element): to the speakers through `speakers`, and to the recorder through `tap`.
let sound = null;
function soundGraph() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!sound) {
    const ctx = new AC();
    const source = ctx.createMediaElementSource(els.video);
    const speakers = ctx.createGain();
    source.connect(speakers);
    speakers.connect(ctx.destination);
    const tap = ctx.createMediaStreamDestination();
    source.connect(tap);
    sound = { ctx, speakers, tap };
  }
  return sound;
}
/** Who hears the video. A recording with sound needs the element itself unmuted, so the `sound` key turns the
 *  speakers down instead; at any other time it mutes the element, as before. */
function applySound() {
  const on = pressed(els.sound), taping = !!state.recorder?.sound;
  if (sound) sound.speakers.gain.value = taping && !on ? 0 : 1;
  if (state.kind === 'file') els.video.muted = taping ? false : !on;
  if (on || taping) sound?.ctx.resume().catch(() => {});
}

async function toggleRecord() {
  if (!state.kind || state.exporting) return;
  if (!tracker && !state.recorder) { toast('the tracker is still getting ready. a moment'); return; }
  if (state.recorder) {
    const rec = state.recorder;
    state.recorder = null;
    showRecording(false);
    applySound();
    const res = await rec.stop();
    saveBlob(res.blob, res.filename);
    toast(`saved ${res.filename}`);
    els.saveNote.textContent = `saved ${res.filename}: ${res.seconds.toFixed(1)} s at ${res.fps} frames a second, every frame masked, ${res.sound ? 'with the sound' : 'without sound'}`;
    window.__lastRecording = res;
    return;
  }
  try {
    // a video file's own sound goes into the recording with `keep sound` on. A camera has none here: the
    // microphone is never asked for
    let track = null;
    const wanted = state.kind === 'file' && pressed(els.keepAudio) && await fileHasSound(state.file);
    if (wanted) {
      try {
        const graph = soundGraph();
        await graph.ctx.resume();
        track = graph.tap.stream.getAudioTracks()[0] ?? null;
      } catch (err) {
        console.warn('[mask] record sound:', err);
      }
    }
    state.recorder = await LiveRecorder.start(els.out, 30, { audioTrack: track });
    applySound();
    showRecording(true);
    els.saveNote.textContent = state.recorder.sound ? 'recording the picture as you see it, with the video\'s sound. press record again to stop'
      : state.kind === 'camera' ? 'recording the picture as you see it. a camera recording has no sound. press record again to stop'
        : wanted ? 'recording the picture as you see it. this browser cannot record the sound. press record again to stop'
          : 'recording the picture as you see it, without sound. press record again to stop';
  } catch (err) {
    toast(err.message);
  }
}

let exportAbort = null;
async function runExport() {
  if (!state.file || state.kind !== 'file' || state.exporting) return;
  if (!tracker) { toast('the tracker is still getting ready. a moment'); return; }
  if (state.recorder) await toggleRecord();
  const v = els.video;
  const wasPlaying = !v.paused;
  v.pause();
  state.exporting = true;
  state.exportText = 'exporting · reading the file';
  exportAbort = new AbortController();
  els.meter.hidden = false;
  els.exportBusy.hidden = false;
  els.scrubrow.hidden = true;
  els.pause.disabled = true;
  for (const k of [...exportKeys, ...recordKeys]) k.disabled = true;
  describe();
  const started = performance.now();
  // the character alone on a flat colour: a layer for an editor, not a masked video
  const layer = stage.settings.scene === 'layer';
  let first = null; // the file already saved, if the second one fails or is cancelled
  // two files: the sound goes on the real video and not on the layer, or an editor would play it twice.
  // one file, layer or masked video: the sound stays in it
  const both = layer && pressed(els.withVideo);
  try {
    const res = await exportFile(state.file, {
      tracker, stage, keepAudio: pressed(els.keepAudio) && !both, layer, signal: exportAbort.signal,
      onProgress: (p, frames) => {
        els.meterFill.style.width = `${(p * 100).toFixed(1)}%`;
        state.exportText = `exporting ${Math.round(p * 100)}% · ${frames} frames`;
        describe();
      },
    });
    saveBlob(res.blob, res.filename);
    first = res.filename;
    // with a layer, the real video too: written the same way, so the two match frame for frame in an editor
    let under = null;
    if (both) {
      els.meterFill.style.width = '0';
      under = await exportUnderneath(state.file, {
        keepAudio: pressed(els.keepAudio), signal: exportAbort.signal,
        onProgress: (p, frames) => {
          els.meterFill.style.width = `${(p * 100).toFixed(1)}%`;
          state.exportText = `the video underneath ${Math.round(p * 100)}% · ${frames} frames`;
          describe();
        },
      });
      saveBlob(under.blob, under.filename);
      res.underneath = under;
    }
    offerAgain(under ? [res, under] : []);
    const held = res.log.filter((f) => f.hidden).length;
    const body = res.log.filter((f) => f.states.includes(BODY)).length;
    const secs = ((performance.now() - started) / 1000).toFixed(0);
    toast(under ? 'saved two files' : `saved ${res.filename}`);
    const lost = res.log.filter((f) => f.states.includes(HOLD)).length;
    els.saveNote.textContent = layer
      ? (under
        ? `saved two files in ${secs} s, ${res.frames} frames each: ${res.filename} (the character, no sound) and ${under.filename} (your real video, nothing hidden`
          + `${under.audioKept ? ', with the sound' : ''}). put the layer over the other in an editor and key the colour out.`
          + (under.frames !== res.frames ? ` the two differ by ${Math.abs(under.frames - res.frames)} frames: tell jas.black.` : '')
          + ' if your browser kept only one of them, the keys above save each again.'
        : `saved ${res.filename}: ${res.frames} frames in ${secs} s, one for each frame of the original, ${res.audioKept ? 'with the sound' : 'without sound'}.`)
        + (pressed(els.keepAudio) && res.hadAudio && !(under ?? res).audioKept ? ' the sound could not be carried into the file.' : '')
        + (body ? ` on ${body} the face could not be read and the mask followed the head from the body.` : '')
        + (lost ? ` on ${lost} a head was lost: the mask stays where it last was, and the face may show in the original.` : '')
        + ' this layer hides nothing by itself. watch the finished video through before you publish it'
      : `saved ${res.filename}: ${res.frames} frames in ${secs} s, each masked before it was written.`
        + (body ? ` on ${body} the face could not be read and the mask followed the head from the body.` : '')
        + (held ? ` on ${held} a head was lost and the whole picture was hidden.` : '')
        + (pressed(els.keepAudio) && res.hadAudio && !res.audioKept ? ' the sound could not be carried into this file.' : '')
        + ' watch it through before you publish it';
    window.__lastExport = res;
  } catch (err) {
    const cancelled = exportAbort.signal.aborted;
    offerAgain([]);
    els.saveNote.textContent = (cancelled ? 'export cancelled. ' : `export failed: ${err.message}. `)
      + (first ? `${first} was saved before that; the video underneath was not` : cancelled ? 'nothing was saved' : '');
    toast(cancelled ? 'export cancelled' : `export failed: ${err.message}`);
    if (!cancelled) console.error(err);
  } finally {
    state.exporting = false;
    exportAbort = null;
    els.meter.hidden = true;
    els.meterFill.style.width = '0';
    els.exportBusy.hidden = true;
    els.scrubrow.hidden = false;
    els.pause.disabled = false;
    for (const k of [...exportKeys, ...recordKeys]) k.disabled = false;
    state.lastFrameAt = 0;
    if (wasPlaying) v.play().catch(() => {}); else tick();
    describe();
  }
}

/** Keys that save a finished file once more: a browser may keep only the first of two files saved in a row. */
function offerAgain(files) {
  els.saveAgain.replaceChildren(...files.map((f) => {
    const key = document.createElement('button');
    key.type = 'button';
    key.className = 'key';
    key.textContent = /-layer\./.test(f.filename) ? 'save layer again' : 'save video again';
    key.title = f.filename;
    key.addEventListener('click', () => saveBlob(f.blob, f.filename));
    return key;
  }));
  els.saveAgain.hidden = !files.length;
}

// ---------------------------------------------------------------- fit by points

const PIN_KEYS = ['rightEye', 'leftEye', 'mouth'];
const pinAt = {}; // key -> { x, y } as fractions of the picture
let calibSlot = null;
const _ray = new THREE.Raycaster();
const _v = new THREE.Vector3();

function pictureRect() {
  const r = els.out.getBoundingClientRect(), host = els.monitor.getBoundingClientRect();
  const ar = els.out.width / els.out.height;
  let w = r.width, h = r.height;
  if (w / h > ar) w = h * ar; else h = w / ar;
  return { left: r.left - host.left + (r.width - w) / 2, top: r.top - host.top + (r.height - h) / 2, width: w, height: h, host };
}

function placePins() {
  const rect = pictureRect();
  for (const el of els.pins.children) {
    const a = pinAt[el.dataset.key];
    el.style.left = `${rect.left + a.x * rect.width}px`;
    el.style.top = `${rect.top + a.y * rect.height}px`;
  }
}

function drawCalibration() {
  calibSlot = stage.renderCalibration();
  placePins();
}

function startCalibration() {
  if (state.exporting || state.calibrating) return;
  els.video.pause();
  state.calibrating = true;
  els.pins.hidden = false;
  els.fitbar.hidden = false;
  els.scrubrow.hidden = true;
  els.empty.hidden = true;
  els.out.hidden = false;
  showGuide(false);
  calibSlot = stage.renderCalibration();
  // start each pin where the wearer's own feature is, seen through the mask at its present fit
  for (const key of PIN_KEYS) {
    _v.set(...CANON[key]).applyMatrix4(calibSlot.root.matrix).project(stage.camera);
    pinAt[key] = { x: (_v.x + 1) / 2, y: (1 - _v.y) / 2 };
  }
  placePins();
  describe();
}

function endCalibration(apply) {
  if (!state.calibrating) return;
  if (apply && calibSlot) {
    calibSlot.root.updateMatrixWorld(true);
    const toMask = new THREE.Matrix4().copy(calibSlot.fit.matrixWorld).invert();
    const p = {}, q = {};
    for (const key of PIN_KEYS) {
      const a = pinAt[key];
      _ray.setFromCamera(new THREE.Vector2(a.x * 2 - 1, 1 - a.y * 2), stage.camera);
      const hit = _ray.intersectObject(calibSlot.fit, true)[0];
      const world = hit ? hit.point.clone() : (() => {
        // off the mask: take the point at the depth of the real feature
        const target = new THREE.Vector3(...CANON[key]).applyMatrix4(calibSlot.root.matrix);
        const k = (target.z - _ray.ray.origin.z) / _ray.ray.direction.z;
        return _ray.ray.at(k, new THREE.Vector3());
      })();
      p[key] = world.clone().applyMatrix4(toMask); // the mask's own feature, before any fit
      q[key] = new THREE.Vector3(...CANON[key]); // where that feature is on a real face
    }
    // New fit = offset + R * (scale * stretch) * p. Keep the user's rotation and stretch; solve size and offset.
    const fit = currentFit();
    const d = Math.PI / 180;
    const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(fit.pitch * d, fit.yaw * d, fit.roll * d, 'YXZ'));
    const shaped = (v) => v.clone().multiply(new THREE.Vector3(fit.sx, fit.sy, fit.sz)).applyQuaternion(rot);
    const eyeSpan = shaped(p.leftEye).distanceTo(shaped(p.rightEye));
    if (eyeSpan > 1e-4) {
      const s = q.leftEye.distanceTo(q.rightEye) / eyeSpan;
      const pm = shaped(p.leftEye).add(shaped(p.rightEye)).add(shaped(p.mouth)).multiplyScalar(s / 3);
      const qm = q.leftEye.clone().add(q.rightEye).add(q.mouth).multiplyScalar(1 / 3);
      fit.scale = Number(s.toFixed(3));
      fit.x = Number((qm.x - pm.x).toFixed(2));
      fit.y = Number((qm.y - pm.y).toFixed(2));
      fit.z = Number((qm.z - pm.z).toFixed(2));
    }
  }
  state.calibrating = false;
  calibSlot = null;
  stage.endCalibration();
  els.pins.hidden = true;
  els.fitbar.hidden = true;
  els.scrubrow.hidden = state.kind !== 'file';
  els.empty.hidden = !!state.kind;
  els.out.hidden = !state.kind;
  applyFit();
  if (state.kind) els.video.play().catch(() => {});
  els.pause.textContent = 'Ⅱ pause';
  describe();
}

for (const el of els.pins.children) {
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const rect = pictureRect();
      pinAt[el.dataset.key] = {
        x: THREE.MathUtils.clamp((ev.clientX - rect.host.left - rect.left) / rect.width, 0, 1),
        y: THREE.MathUtils.clamp((ev.clientY - rect.host.top - rect.top) / rect.height, 0, 1),
      };
      placePins();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', () => el.removeEventListener('pointermove', move), { once: true });
  });
  // arrow keys nudge a pin, for fine placement and for keyboards
  el.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.02 : 0.004;
    const a = pinAt[el.dataset.key];
    if (e.key === 'ArrowLeft') a.x -= step; else if (e.key === 'ArrowRight') a.x += step;
    else if (e.key === 'ArrowUp') a.y -= step; else if (e.key === 'ArrowDown') a.y += step; else return;
    e.preventDefault();
    placePins();
  });
}

// ---------------------------------------------------------------- controls

function showGuide(on) {
  els.guide.hidden = !on;
  els.guideKey.setAttribute('aria-expanded', String(on));
}
els.guideKey.addEventListener('click', () => showGuide(els.guide.hidden));
els.guideClose.addEventListener('click', () => showGuide(false));

bindSeg(els.underlay, (v) => { stage.settings.underlay = v; savePref(underlayKey(), v); syncBody(); });
bindSeg(els.character, setCharacter);
bindSeg(els.scene, setScene);
bindSeg(els.keyColour, (v) => setKeyColour(v));
bindSeg(els.stageLook, (v) => { stage.scenery.set(v); savePref('stageLook', v); redraw(); });
bindSeg(els.enginePick, useEngine);
els.build.addEventListener('input', () => {
  stage.settings.build = Number(els.build.value);
  els.buildVal.textContent = stage.settings.build.toFixed(2);
  savePref('build', stage.settings.build);
  redraw();
});

// a picture all the way round, to stand the character in on the stage
async function useSky(file) {
  try {
    const url = URL.createObjectURL(file);
    const texture = await new THREE.TextureLoader().loadAsync(url);
    URL.revokeObjectURL(url);
    const { width, height } = texture.image;
    stage.scenery.setPanorama(texture);
    els.skyClear.disabled = false;
    setScene('stage');
    toast(Math.abs(width / height - 2) > 0.1 ? `${file.name} is not 2:1, so it will look stretched. a 360 picture is twice as wide as it is tall` : `standing in ${file.name}`);
  } catch (err) {
    toast(`could not read ${file.name} as a picture: ${err.message}`);
  }
}
els.skyOpen.addEventListener('click', () => els.skyInput.click());
els.skyInput.addEventListener('change', () => { if (els.skyInput.files[0]) useSky(els.skyInput.files[0]); els.skyInput.value = ''; });
els.skyClear.addEventListener('click', () => { stage.scenery.setPanorama(null); els.skyClear.disabled = true; redraw(); });
bindToggle(els.strict, (on) => { stage.settings.strict = on; if (tracker) tracker.failClosed = on; savePref('strict', on); redraw(); });
bindToggle(els.showMask, (on) => { stage.settings.showMask = on; savePref('showMask', on); redraw(); });
bindToggle(els.handsFront, (on) => setHandsFront(on));
bindToggle(els.mirror, (on) => { stage.settings.mirror = on; redraw(); });
bindToggle(els.guideHead, (on) => { stage.settings.showGuide = on; redraw(); });
bindToggle(els.landmarks, (on) => { stage.settings.showLandmarks = on; redraw(); });
bindToggle(els.keepAudio, (on) => savePref('keepAudio', on));
bindToggle(els.withVideo, (on) => savePref('withVideo', on));
bindToggle(els.sound, () => applySound());

els.margin.addEventListener('input', () => {
  stage.settings.margin = Number(els.margin.value);
  els.marginVal.textContent = stage.settings.margin.toFixed(2);
  savePref('margin', stage.settings.margin);
  redraw();
});
els.look.addEventListener('input', () => { stage.settings.look = els.look.value; savePref('look', els.look.value); redraw(); });
/** The colour of a mask that takes one: a swatch, or any colour from the picker. */
function setMaskColor(color, { save = true } = {}) {
  stage.settings.maskColor = color;
  for (const b of els.maskColour.querySelectorAll('button.swatch')) b.setAttribute('aria-pressed', String(b.dataset.color === color));
  const preset = [...els.maskColour.querySelectorAll('button.swatch')].some((b) => b.dataset.color === color);
  const any = els.maskColourPick.parentElement;
  any.setAttribute('aria-pressed', String(!preset));
  any.style.background = preset ? '' : color;
  if (!preset) els.maskColourPick.value = color;
  if (save) savePref('maskColor', color);
  // its picture in the list is in the colour
  for (const m of masks) if (m.colorable) m.thumb = null;
  renderMaskList();
  if (stage.settings.scene === 'layer') els.sceneHint.textContent = screenHint();
  redraw();
}
for (const b of els.maskColour.querySelectorAll('button.swatch')) {
  b.style.background = b.dataset.color;
  b.addEventListener('click', () => setMaskColor(b.dataset.color));
}
els.maskColourPick.addEventListener('input', () => setMaskColor(els.maskColourPick.value));
/** The eyes and the mouth of a mask drawn flat: cut out, drawn, or none. */
function setMaskFace(face, { save = true } = {}) {
  stage.settings.maskFace = face;
  showMaskFace();
  if (save) savePref('maskFace', face);
  for (const m of masks) if (m.faces) m.thumb = null;
  renderMaskList();
  if (currentMask().flat) els.maskHint.textContent = flatHint();
  else if (currentMask().tight) els.maskHint.textContent = tightHint();
  if (stage.settings.scene === 'layer') els.sceneHint.textContent = screenHint();
  redraw();
}
bindSeg(els.maskFaceSeg, (v) => setMaskFace(v));

/** The wearer's hair and beard under a mask that lies on the face: bare, painted flat, under a smooth shape, dyed. */
function setSkinHair(look, { save = true } = {}) {
  stage.settings.skinHair = look;
  setSeg(els.skinHairSeg, look);
  if (save) savePref('skinHair', look);
  if (currentMask().tight) els.maskHint.textContent = tightHint();
  syncBody(); // (it needs the picture's labels)
  // a video standing still was tracked without them: its picture is read again
  if (look !== 'off' && state.kind === 'file' && els.video.paused && !state.manual && !state.tracks?.segments) tick();
}
bindSeg(els.skinHairSeg, (v) => setSkinHair(v));
/** A beard of living tentacles on such a mask. */
function setSkinTentacles(on, { save = true } = {}) {
  setPressed(els.skinTentacles, on);
  stage.settings.skinTentacles = on;
  if (save) savePref('skinTentacles', on);
  redraw();
}
bindToggle(els.skinTentacles, (on) => setSkinTentacles(on));

els.glow.addEventListener('input', () => {
  stage.settings.glow = Number(els.glow.value);
  els.glowVal.textContent = stage.settings.glow.toFixed(2);
  savePref('glow', stage.settings.glow);
  redraw();
});
els.people.addEventListener('change', async () => {
  prefs.peopleChosen = true;
  savePref('people', Number(els.people.value));
  await tracker?.setMaxPeople(prefs.people);
});

for (const b of [els.camera, els.emptyCamera]) b.addEventListener('click', () => (state.kind === 'camera' ? stopCamera() : startCamera()));
for (const b of openKeys) b.addEventListener('click', () => els.fileInput.click());
els.fileInput.addEventListener('change', () => { if (els.fileInput.files[0]) openFile(els.fileInput.files[0]); els.fileInput.value = ''; });
els.cameraSelect.addEventListener('change', () => startCamera(els.cameraSelect.value));
els.importBtn.addEventListener('click', () => els.glbInput.click());
els.glbInput.addEventListener('change', () => { if (els.glbInput.files[0]) importGlb(els.glbInput.files[0]); els.glbInput.value = ''; });

els.fitReset.addEventListener('click', () => { fits[currentMask().id] = { ...IDENTITY_FIT }; applyFit(); });
els.fitPoints.addEventListener('click', startCalibration);
els.fitApply.addEventListener('click', () => endCalibration(true));
els.fitCancel.addEventListener('click', () => endCalibration(false));

els.pause.addEventListener('click', togglePause);
for (const k of recordKeys) k.addEventListener('click', toggleRecord);
for (const k of exportKeys) k.addEventListener('click', runExport);
els.exportCancel.addEventListener('click', () => exportAbort?.abort());

els.scrub.addEventListener('input', () => {
  const v = els.video;
  state.scrubbing = true;
  if (Number.isFinite(v.duration)) v.currentTime = (Number(els.scrub.value) / 1000) * v.duration;
});
els.scrub.addEventListener('change', () => { state.scrubbing = false; });
// the place in the video is not a setting: a right-click here does nothing rather than jump to the start
els.scrub.addEventListener('contextmenu', (e) => e.preventDefault());
els.video.addEventListener('seeked', () => {
  if (state.manual) return; // a test is stepping the frames itself
  // a jump in time: nobody carries over, and a paused video still needs its new frame masked
  tracker?.reset();
  stage.forget();
  state.lastFrameAt = 0;
  if (els.video.paused) tick();
});

// drop a video to open it, or a .glb to add it as a mask
window.addEventListener('dragover', (e) => { e.preventDefault(); els.monitor.classList.add('over'); });
window.addEventListener('dragleave', () => els.monitor.classList.remove('over'));
window.addEventListener('drop', (e) => {
  e.preventDefault();
  els.monitor.classList.remove('over');
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  if (/\.(glb|vrm)$/i.test(f.name)) importGlb(f);
  else if (f.type.startsWith('image/')) useSky(f);
  else openFile(f);
});
window.addEventListener('resize', () => { if (state.calibrating) placePins(); });
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  const key = e.key.toLowerCase();
  if (e.code === 'Space') {
    if (e.target.tagName === 'BUTTON') return; // Space presses the key that has the focus
    e.preventDefault();
    togglePause();
  } else if (key === 'e') runExport();
  else if (key === 'r') toggleRecord();
  else if (key === 'm') { if (state.kind) setMirror(!stage.settings.mirror); }
  else if (key === 'b') { if (currentMask().kind !== 'rig' && !currentMask().tight) setCharacter(stage.settings.character === 'body' ? 'head' : 'body'); }
  else if (key === 'v') setScene({ camera: 'stage', stage: 'layer' }[stage.settings.scene] ?? 'camera');
  else if (key === 'f') document.querySelector('[data-action=fullscreen]').click();
  else if (key === 'escape') { if (state.calibrating) endCalibration(false); else showGuide(false); }
});

// ---------------------------------------------------------------- start

/** While the tracker is getting ready: the status line, and a card over the hidden picture if a source is open. */
let loadingText = 'getting the tracker ready';
function showLoading() {
  if (tracker) { els.waiting.hidden = true; return; }
  els.status.textContent = loadingText;
  els.waitingText.textContent = loadingText;
  els.waiting.hidden = !state.kind;
}

async function init() {
  // covering one person was the old default: everyone else walked through bare. Four, unless chosen
  if (!prefs.peopleChosen) prefs.people = 4;
  // ---- the tracker first: its downloads run while the rest of the page is set up. The ways in are usable at
  // once; a video or the camera opened before it is ready waits behind a card, nothing of it shown
  // (?delegate=cpu and ?pose=lite are for testing and for slow machines)
  const loading = createLandmarkers({
    maxPeople: prefs.people,
    delegate: query.get('delegate') === 'cpu' ? 'CPU' : 'GPU',
    pose: query.get('pose') === 'lite' ? 'lite' : 'full',
    onProgress: (f, step) => {
      loadingText = step === 'setup' ? 'getting the tracker ready · setting it up' : `getting the tracker ready · ${Math.round(f * 100)}%`;
      showLoading();
    },
  });
  loading.catch(() => {});
  if (!navigator.mediaDevices?.getUserMedia) { els.camera.disabled = true; els.emptyCamera.disabled = true; }
  showLoading();
  // a moment for the downloads to be asked for before the masks are built (that holds the page for a while)
  await new Promise((r) => setTimeout(r, 30));

  Object.assign(stage.settings, {
    underlay: prefs.underlay, margin: prefs.margin, strict: prefs.strict, look: prefs.look, showMask: prefs.showMask,
    character: prefs.character, scene: prefs.scene, build: prefs.build, glow: prefs.glow,
  });
  stage.scenery.set(prefs.stageLook);
  setSeg(els.scene, prefs.scene);
  setKeyColour(prefs.keyColor, { save: false });
  setSeg(els.stageLook, prefs.stageLook);
  els.build.value = prefs.build;
  paintRange(els.build);
  els.buildVal.textContent = Number(prefs.build).toFixed(2);
  setSeg(els.underlay, prefs.underlay);
  setPressed(els.strict, prefs.strict);
  setPressed(els.showMask, prefs.showMask);
  setPressed(els.keepAudio, prefs.keepAudio);
  setPressed(els.withVideo, prefs.withVideo);
  els.margin.value = prefs.margin;
  paintRange(els.margin);
  els.marginVal.textContent = Number(prefs.margin).toFixed(2);
  els.look.value = prefs.look;
  setMaskColor(prefs.maskColor, { save: false });
  setMaskFace(['cut', 'drawn', 'none'].includes(prefs.maskFace) ? prefs.maskFace : 'cut', { save: false });
  setSkinHair(['off', 'paint', 'hood', 'dye'].includes(prefs.skinHair) ? prefs.skinHair : 'off', { save: false });
  setSkinTentacles(!!prefs.skinTentacles, { save: false });
  els.glow.value = prefs.glow;
  paintRange(els.glow);
  els.glowVal.textContent = Number(prefs.glow).toFixed(2);
  els.people.value = String(prefs.people);

  for (const saved of await store.savedMasks()) {
    try { masks.push(await loadGlbMask(saved.buffer, saved.name, saved.id)); } catch (err) { console.warn('[mask] saved mask unreadable:', saved.name, err); }
  }
  selectMask(currentMask().id);

  try {
    const lm = await loading;
    engines.lm = lm;
    tracker = engines.mediapipe = new HeadTracker(lm);
    tracker.kind = 'mediapipe';
    tracker.maxPeople = prefs.people;
    tracker.failClosed = prefs.strict;
    syncBody();
    describeEngine();
    if (prefs.handsFront) setHandsFront(true, { save: false });
  } catch (err) {
    console.error(err);
    loadingText = 'the tracker did not load. reload the page; if it persists, try chrome or edge';
    showLoading();
    els.engine.textContent = String(err.message || err).toLowerCase();
    return;
  }
  showLoading();
  applyFit({ quiet: true });
  drawThumbnails();
  // a video opened while the tracker was getting ready was held at its start
  if (state.kind === 'file' && state.held) { state.held = false; els.video.play().catch(() => {}); }
  describe();
  // for the test scripts and for poking at from the console
  window.__mask = {
    stage, get tracker() { return tracker; }, state, openFile, startCamera, runExport, selectMask, setMaskColor, setMaskFace, setSkinHair, setSkinTentacles, setScene, setKeyColour, setHandsFront, engines, startCalibration, endCalibration, pinAt,
    createLandmarkers, useEngine, FACE_OVAL, FACE, BODY, HOLD,
  };
  // the engine chosen last time, else the best this page can run (MediaPipe follows while it loads)
  await findCard();
  const want = wantedEngine();
  if (want !== 'mediapipe') useEngine(want, { save: false });
}

init();
