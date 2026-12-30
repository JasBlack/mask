// Draws one finished frame. Over the camera's picture: the video frame that was analysed, a cover over each
// person, then the masks and bodies. On a stage: a simulated place with the figures in it, and none of the picture.
//
// The order matters for the promise the app makes. The frame is copied once into `frame`; the tracker reads that
// copy, and the picture is composed from that same copy. So a mask can never be late for its frame, and no frame
// reaches the screen or a recording before its masks are on it.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { FOV_DEG, HEAD_PROXY, CANON, FACE_OVAL } from '../tracking/canonical.js';
import { FACE, HOLD } from '../tracking/headTracker.js';
import { createPuppet } from '../body/puppet.js';
import { Cover, HEAD_SHAPES, SPHERE, hull } from './cover.js';
import { Scenery } from './scenery.js';
import { Glow } from './bloom.js';
import { Hands } from './hands.js';

// Under a mask that lies on the face, the face's own outline is filled in the mask's colour, this much larger
// (the judge of the leak test reads the same outline a few pixels differently); with holes for the eyes and the
// mouth only a rim of it is, from the outline in to this much of it. Toward the chin (face point 152) it is
// larger by up to RIM_CHIN more as the head turns from the lens: none while the face looks at it within the first
// of RIM_TURN (the cosine of the angle between the two), all of it past the second. And the same way, by up to
// RIM_EAR, toward the ear that comes into view (away from the tip of the nose, face point 4)
const RIM = 1.04, RIM_INNER = 0.8, RIM_CHIN = 0.06, RIM_EAR = 0.06, RIM_TURN = [0.9, 0.6], CHIN = 152, NOSE = 4;
// how squarely a head has to face the lens for MediaPipe's outline to count beside the fitted head's: from the first it
// begins to, at the second it does fully
const RIM_OTHER = [0.78, 0.9];
const eased = (x) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
/** The outline (and the chin and the nose) part of the way from one reading of a face to another. */
function blended(a, b, k) {
  const out = [];
  for (const i of [...FACE_OVAL, CHIN, NOSE]) out[i] = { x: a[i].x + (b[i].x - a[i].x) * k, y: a[i].y + (b[i].y - a[i].y) * k };
  return out;
}

export const LOOKS = {
  none: 'none',
  mono: 'grayscale(1) contrast(1.08)',
  noir: 'grayscale(1) contrast(1.45) brightness(0.92)',
  warm: 'sepia(0.28) saturate(1.25) hue-rotate(-8deg)',
  cool: 'saturate(1.1) hue-rotate(14deg) brightness(1.03)',
  vivid: 'saturate(1.6) contrast(1.08)',
};

export const IDENTITY_FIT = Object.freeze({ scale: 1, x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0, sx: 1, sy: 1, sz: 1 });

const _q = new THREE.Quaternion();
const _qPrev = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

export class Stage {
  /** @param {HTMLCanvasElement} out the canvas the finished picture is drawn on */
  constructor(out) {
    this.out = out;
    this.octx = out.getContext('2d', { alpha: false });
    this.frame = document.createElement('canvas');
    this.fctx = this.frame.getContext('2d', { alpha: false });
    this.tiny = document.createElement('canvas');
    this.tctx = this.tiny.getContext('2d', { alpha: false });
    this.w = 0;
    this.h = 0;

    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(1);
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.gl = this.renderer.domElement;

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
    pmrem.dispose();
    this.scene.environmentIntensity = 0.85;
    const key = new THREE.DirectionalLight(0xffffff, 1.0);
    key.position.set(-30, 60, 80);
    this.scene.add(key, new THREE.HemisphereLight(0xdfe6ff, 0x2a2238, 0.35));

    this.camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 1, 4000);

    this.glow = new Glow(this.renderer);
    this.cover = new Cover();
    this.hands = new Hands();
    this.scenery = new Scenery();
    this.scene.add(this.scenery.group);

    this.settings = {
      character: 'head', // 'head': a mask on the head. 'body': a whole figure, head to foot
      scene: 'camera', // 'camera': over the real picture. 'stage': in a simulated place, nothing real shown.
      // 'layer': the character alone, where it is in the picture, on a flat colour to key out in an editor
      keyColor: '#00ff00',
      build: 1, // how thick the figure is
      underlay: 'pixelate', // 'pixelate' | 'solid' | 'blur' | 'erase' | 'off'
      underlayColor: '#0b0b0c',
      margin: 1,
      strict: true,
      mirror: false,
      look: 'none',
      showGuide: false,
      showLandmarks: false,
      showMask: true,
      glow: 1, // how bright what shines is, and how far its light spills (0: none)
      maskColor: '#ff4d6d', // for masks whose colour can be chosen (the Scribble)
      maskFace: 'cut', // the eyes and the mouth of a mask drawn flat: 'cut' (holes, the wearer's own show), 'drawn', 'none'
      handsFront: false, // real hands raised before a mask are drawn in front of it (hands.js): head masks, not on a stage
      // under a mask that lies on the face (the Second Skin): the wearer's hair, beard, scalp and ears in the mask's
      // colour. 'off', 'paint' (flat), 'hood' (rounded and lit), 'dye' (skin painted, hair kept and coloured)
      skinHair: 'off',
      skinTentacles: false, // a beard of living tentacles on such a mask
    };
    this.fit = { ...IDENTITY_FIT };
    this.maskDef = null;
    this.slots = new Map(); // track id -> slot
    /** Colours drawn into the picture. The page hands over the family's tokens with setPalette(). */
    this.palette = { accent: '#39ff88', accent2: '#b36bff', stage: '#0b0b0c' };
    this.time = 0;
    this._learnTick = 0;
    /** What the last frame did, for the status line and for tests. */
    this.report = { heads: 0, hidden: false, hands: 0, ms: { mask: 0, paint: 0 } };
  }

  /** @param {{ accent: string, accent2: string, stage: string }} palette green, violet and the stage colour */
  setPalette(palette) {
    this.palette = { ...this.palette, ...Object.fromEntries(Object.entries(palette).filter(([, v]) => v)) };
    this.settings.underlayColor = this.palette.stage;
    for (const slot of this.slots.values()) slot.guide.material.color.set(this.palette.accent2);
  }

  /**
   * A small picture of a mask on its own, for the list of masks.
   * @returns {string} a PNG data URL with a clear background
   */
  thumbnail(def, size = 176) {
    if (def.thumbnail) return def.thumbnail(this.settings.maskColor, size, this.settings.maskFace); // a mask drawn flat draws its own
    const made = def.create();
    made.update?.({ dt: 0, time: 0, blend: {}, state: FACE, angVel: _v.set(0, 0, 0), color: this.settings.maskColor, face: this.settings.maskFace });
    const holder = new THREE.Group();
    holder.add(made.object);
    holder.rotation.y = -0.35; // a little to one side, so horns and depth show
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(holder);
    const centre = box.getCenter(new THREE.Vector3());
    const span = box.getSize(new THREE.Vector3());
    const cam = new THREE.PerspectiveCamera(28, 1, 1, 4000);
    const dist = (Math.max(span.x, span.y) / 2 / Math.tan((14 * Math.PI) / 180)) * 1.08 + span.z / 2;
    cam.position.set(centre.x, centre.y + dist * 0.06, centre.z + dist);
    cam.lookAt(centre);
    const hidden = [...this.slots.values()].map((slot) => slot.group).filter((root) => root.visible);
    for (const root of hidden) root.visible = false;
    this.scenery.group.visible = false;
    this.scene.background = null;
    this.scene.fog = null;
    this.scene.add(holder);
    this.renderer.setSize(size, size, false);
    this.renderer.render(this.scene, cam);
    const out = document.createElement('canvas');
    out.width = out.height = size;
    out.getContext('2d').drawImage(this.gl, 0, 0);
    this.scene.remove(holder);
    for (const root of hidden) root.visible = true;
    made.dispose?.();
    this.renderer.setSize(this.w || this.out.width, this.h || this.out.height, false);
    return out.toDataURL('image/png');
  }

  setSize(w, h) {
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.frame.width = w; this.frame.height = h;
    this.out.width = w; this.out.height = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = this.scenery.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.scenery.camera.updateProjectionMatrix();
    this.cover.resize(w, h);
    this.hands.resize(w, h);
  }

  /** A new source or a jump in time: the empty place learned for `erase` belongs to the old picture. */
  forget() {
    this.cover.reset();
  }

  /** Copy the source's current picture. Everything after this works from the copy. */
  captureFrame(source, w, h) {
    this.setSize(w, h);
    this.fctx.drawImage(source, 0, 0, w, h);
  }

  /** The same, for a source that draws itself (a decoded frame during export). */
  captureVia(draw, w, h) {
    this.setSize(w, h);
    draw(this.fctx);
  }

  setMask(def) {
    for (const slot of this.slots.values()) this._dropSlot(slot);
    this.slots.clear();
    this.maskDef = def;
    this._maskBox = null;
  }

  setFit(fit) {
    this.fit = { ...IDENTITY_FIT, ...fit };
    for (const slot of this.slots.values()) this._applyFit(slot);
  }

  _applyFit(slot) {
    const f = this.fit;
    const d = Math.PI / 180;
    slot.fit.position.set(f.x, f.y, f.z);
    slot.fit.rotation.set(f.pitch * d, f.yaw * d, f.roll * d, 'YXZ');
    slot.fit.scale.set(f.scale * f.sx, f.scale * f.sy, f.scale * f.sz);
  }

  _slot(id) {
    let slot = this.slots.get(id);
    if (slot) return slot;
    // everything of one person hangs in one group, so the whole of them can be stood on a stage together
    const group = new THREE.Group();
    const root = new THREE.Group();
    root.matrixAutoUpdate = false;
    const fit = new THREE.Group();
    root.add(fit);
    const mask = this.maskDef ? this.maskDef.create() : null;
    if (mask) fit.add(mask.object);
    const guide = makeGuide(this.palette.accent2);
    root.add(guide);
    group.add(root);
    this.scene.add(group);
    slot = { group, root, fit, mask, guide, body: null, shadow: null, hipHeight: 0, lastQuat: null, angVel: new THREE.Vector3() };
    this._applyFit(slot);
    this.slots.set(id, slot);
    return slot;
  }

  /** The figure under (or instead of) the head: a rigged character if that is what is chosen, else the lay figure. */
  _figure(slot) {
    if (!slot.body) {
      slot.body = this.maskDef?.kind === 'rig' ? this.maskDef.createBody() : createPuppet(this.maskDef?.body ?? 'pearl');
      slot.body.object.traverse((o) => { o.frustumCulled = false; });
      slot.group.add(slot.body.object);
    }
    return slot.body;
  }

  _dropSlot(slot) {
    this.scene.remove(slot.group);
    slot.mask?.dispose?.();
    slot.body?.dispose?.();
    slot.shadow?.material.dispose();
    slot.guide.geometry.dispose();
    slot.guide.material.dispose();
  }

  /**
   * Compose and draw the frame last captured.
   * @param {import('../tracking/headTracker.js').Track[]} tracks
   * @param {number} dt seconds since the previous frame (0 to redraw the same moment)
   */
  render(tracks, dt = 0) {
    const { w, h, octx, settings } = this;
    if (!w) return;
    this.time += dt;
    const rig = this.maskDef?.kind === 'rig';
    // (a mask that lies on the face is never worn with the whole-body figure: main.js keeps that key off)
    const whole = rig || (settings.character === 'body' && !this.maskDef?.tight);
    const staged = settings.scene === 'stage';

    // (how long the masks' own work and the painted head take: main.js says it under Tracking)
    const ms = this.report.ms;
    ms.mask = ms.paint = 0;
    // ---- 3D: a mask on each head, and under it a body where one is wanted and tracked
    const live = new Set();
    for (const t of tracks) {
      live.add(t.id);
      const slot = this._slot(t.id);
      slot.root.matrix.compose(t.pos, t.quat, _s.setScalar(t.scale));
      slot.root.matrixWorldNeedsUpdate = true;
      slot.fit.visible = settings.showMask && !rig;
      slot.guide.visible = settings.showGuide && settings.scene === 'camera';
      // how fast the head is turning, in its own axes: the masks use it for follow-through
      if (slot.lastQuat && dt > 0) {
        _q.copy(_qPrev.copy(slot.lastQuat).invert()).multiply(t.quat);
        if (_q.w < 0) _q.set(-_q.x, -_q.y, -_q.z, -_q.w);
        _v.set(_q.x, _q.y, _q.z).multiplyScalar(2 / dt);
        slot.angVel.lerp(_v, 0.35);
      }
      (slot.lastQuat ??= new THREE.Quaternion()).copy(t.quat);
      const began = performance.now();
      slot.mask?.update?.({
        dt, time: this.time, blend: t.blend, state: t.state, angVel: slot.angVel, glow: settings.glow, color: settings.maskColor,
        // for a mask that lays itself on the face (skin.js): this frame's own points, and how the head is seen.
        // Holes for the wearer's own eyes and mouth only where the real picture is under the mask
        track: t, face: staged ? 'drawn' : settings.maskFace, tentacles: settings.skinTentacles,
        view: { w, h, f: h / 2 / Math.tan((FOV_DEG * Math.PI) / 360), root: slot.root.matrix, solid: settings.scene === 'layer' },
      });
      ms.mask += performance.now() - began;

      // the figure is posed in the camera's own space: undo last frame's move onto a stage first, because a rig
      // measures its bones in world space
      slot.group.position.set(0, 0, 0);
      slot.group.scale.setScalar(1);
      slot.group.updateMatrixWorld(true);
      let stood = null;
      if (whole && t.body) {
        const figure = this._figure(slot);
        figure.object.visible = settings.showMask;
        stood = figure.update(t.body, { build: settings.build, track: t, dt });
      } else if (slot.body) {
        slot.body.object.visible = false;
      }

      // On a stage the person is moved, whole, to stand on its floor; over the camera's picture they stay put.
      // A body is built to lie over the person in the picture, which makes it the right size only at the distance
      // the tracker thinks they are. On a stage it is brought back to the size the pose model measured them at,
      // and kept as far left or right of the middle as they are in the picture.
      if (slot.shadow) slot.shadow.visible = false;
      if (staged) {
        const k = stood ? 1 / Math.max(0.3, t.body.k) : 1;
        const anchor = stood ? stood.hips : t.pos;
        // with a body: feet on the floor. With only a head: at the height a head is
        const height = stood ? Math.max(20, (stood.hips.y - stood.ground) * k) : 152;
        slot.hipHeight = slot.hipHeight ? slot.hipHeight + (height - slot.hipHeight) * (dt > 0 ? 0.15 : 0) : height;
        const across = (anchor.x / Math.max(50, -anchor.z)) * this.scenery.camera.position.z;
        slot.group.scale.setScalar(k);
        slot.group.position.set(across - anchor.x * k, slot.hipHeight - anchor.y * k, -anchor.z * k);
        if (stood) {
          if (!slot.shadow) { slot.shadow = this.scenery.shadow(); slot.group.add(slot.shadow); }
          slot.shadow.visible = true;
          slot.shadow.material.opacity = this.scenery.shadowStrength;
          slot.shadow.position.set(anchor.x, (0.6 - slot.group.position.y) / k, anchor.z);
          slot.shadow.scale.set(stood.S * 3.4, stood.S * 2.3, 1);
        }
      } else {
        slot.hipHeight = 0;
      }
    }
    for (const [id, slot] of this.slots) {
      if (!live.has(id)) { this._dropSlot(slot); this.slots.delete(id); }
    }
    this.scenery.group.visible = staged;
    this.scene.background = staged ? this.scenery.background : null;
    this.scene.fog = staged && !this.scenery.panorama ? this.scenery.fog : null;
    const camera = staged ? this.scenery.camera : this.camera;
    this.renderer.render(this.scene, camera);

    // ---- 2D
    octx.save();
    if (settings.mirror) octx.setTransform(-1, 0, 0, 1, w, 0);
    this.report.heads = tracks.length;
    this.report.hands = 0;
    // hands in front of a mask on the head: a whole figure has hands of its own, and on a stage nothing real is shown
    const inFront = settings.handsFront && !whole && !staged && settings.showMask && this.hands.build(tracks);
    if (staged) {
      // a simulated place: the camera's picture is not drawn at all
      octx.drawImage(this.gl, 0, 0, w, h);
      this._shine(camera);
      this._flat(camera, tracks, dt, null);
      octx.restore();
      this.report.hidden = false;
      return;
    }
    if (settings.scene === 'layer') {
      // only the character, where it is in the picture, on a flat colour: laid over the original video in an editor
      // and the colour keyed out, it lands on the person. Holes cut in a flat mask stay empty, so the original shows
      octx.fillStyle = settings.keyColor;
      octx.fillRect(0, 0, w, h);
      if (!this._hair(tracks)) this._rim(tracks);
      octx.drawImage(this.gl, 0, 0, w, h);
      this._shine(camera);
      this._flat(camera, tracks, dt, { open: true });
      // where a hand is in front the layer is left empty too: laid over the original, the hand shows
      if (inFront) { this.hands.punch(octx, settings.keyColor); this.report.hands = this.hands.report.shown; }
      octx.restore();
      this.report.hidden = false;
      return;
    }
    // over the camera's picture: the frame, then the cover over each person, then what was drawn in 3D
    const look = LOOKS[settings.look] ?? 'none';
    if (look !== 'none') octx.filter = look;
    octx.drawImage(this.frame, 0, 0);
    octx.filter = 'none';

    // Blind on a head that was just there: hide the whole picture rather than guess.
    // (only for somebody followed a while: a ghost seen for a moment is not a person who went missing)
    const blind = settings.strict && tracks.some((t) => t.state === HOLD && t.established);
    if (blind) {
      this._pixelate(0, 0, w, h, Math.max(24, Math.round(Math.max(w, h) / 22)));
    } else {
      // the empty place is learned all the time, so `erase` has it when it is asked for; more often when it is on
      if (dt > 0 && (settings.underlay === 'erase' || this._learnTick++ % 5 === 0)) this.cover.learn(this.frame, tracks, whole, settings.margin);
      // A mask that lies on the face hides it by itself, but only while the face is read: followed from the pose
      // alone (a profile, the body, a hold, the other engine) it is only near the face, so the head is covered
      // whatever was chosen
      const loose = this.maskDef?.tight && settings.underlay === 'off' && tracks.some((t) => !t.landmarks);
      this.cover.apply(octx, this.frame, tracks, { mode: loose ? 'pixelate' : settings.underlay, color: settings.underlayColor, margin: settings.margin, body: whole });
    }
    // (the rest of the head in the mask's colour takes in the outline of the face: nothing more to fill then)
    if (blind || !this._hair(tracks)) this._rim(tracks);
    octx.drawImage(this.gl, 0, 0, w, h);
    this._shine(camera);
    // (with the whole picture hidden there is nothing to show through a hole)
    this._flat(camera, tracks, dt, blind ? null : { picture: this.frame, filter: look });
    // (with the whole picture hidden the hands stay hidden with it)
    if (inFront && !blind) { this.hands.draw(octx, this.frame, look); this.report.hands = this.hands.report.shown; }

    if (settings.showLandmarks) {
      octx.fillStyle = this.palette.accent;
      for (const t of tracks) {
        if (t.landmarks) for (const p of t.landmarks) octx.fillRect(p.x * w - 1, p.y * h - 1, 2, 2);
        // the other engine's 133 points: face and hands small, body large
        if (t.points) {
          const { kp, sc } = t.points;
          for (let i = 0; i < 133; i++) {
            if (sc[i] < 0.3) continue;
            const r = i < 23 ? 2 : 1;
            octx.fillRect(kp[i * 3] - r, kp[i * 3 + 1] - r, 2 * r, 2 * r);
          }
        }
        if (whole && t.body) for (let i = 0; i < 33; i++) octx.fillRect(t.body.px[i * 2] - 2, t.body.px[i * 2 + 1] - 2, 4, 4);
      }
      for (const hand of tracks.hands ?? []) for (let i = 0; i < 21; i++) octx.fillRect(hand.px[i * 2] - 1, hand.px[i * 2 + 1] - 1, 3, 3);
    }
    octx.restore();
    this.report.hidden = blind;
  }

  /** Under a mask that lies on the face: the rest of the head in the mask's colour, if that is asked for (cover.js). */
  _hair(tracks) {
    const def = this.maskDef, { settings } = this;
    if (!def?.tight || def.ready === false || !settings.showMask || (settings.skinHair ?? 'off') === 'off') return false;
    const began = performance.now();
    const painted = this.cover.skin(this.octx, this.frame, tracks, { look: settings.skinHair, color: settings.maskColor, open: settings.maskFace === 'cut' });
    this.report.ms.paint = performance.now() - began;
    return painted;
  }

  /**
   * Under a mask that lies on the face (skin.js): the outline of the face as this frame's own points give it, filled
   * in the mask's colour. The mask is fitted to the face and can be a few millimetres short of its rim (the jaw and
   * the cheek before an ear, which no face point pins down); whatever shows there is then this, not skin. It is what
   * makes the mask hide the face by itself. With holes for the wearer's own eyes and mouth only the rim is filled.
   */
  _rim(tracks) {
    const def = this.maskDef, { octx, w, h, settings } = this;
    if (!def?.tight || def.ready === false || !settings.showMask) return;
    const ring = settings.maskFace === 'cut';
    octx.fillStyle = settings.maskColor;
    for (const t of tracks) {
      const own = t.landmarks;
      // (a head followed from behind: there the outline of the face lies across the neck)
      if (!own || (t.close && t.facing < 0)) continue;
      // With the head fitted to Google's points there are two outlines, that head's and MediaPipe's. Facing the lens
      // MediaPipe's reaches further round the jaw, and what is between them is face; turned away it reads the turn
      // differently and stood out past the nose as a fin. So it counts for less the more the head is turned.
      const other = t.close?.mesh;
      const share = other ? eased((t.facing - RIM_OTHER[0]) / (RIM_OTHER[1] - RIM_OTHER[0])) : 0;
      const outlines = !other ? [own] : share > 0 ? [other, blended(other, own, share)] : [other];
      for (const lm of outlines) this._outline(lm, t, ring);
    }
  }

  /** One outline of a face, filled in the mask's colour (see `_rim`). */
  _outline(lm, t, ring) {
    const { octx, w, h, settings } = this;
    let cx = 0, cy = 0;
    for (const i of FACE_OVAL) { cx += lm[i].x; cy += lm[i].y; }
    cx = (cx / FACE_OVAL.length) * w; cy = (cy / FACE_OVAL.length) * h;
    octx.beginPath();
    // Turned away from the lens the underside of the jaw comes into view, and there the face points end before
    // the skin does: the more the head is turned, the further the fill reaches toward the chin. Not from the
    // front, where it would stand under the chin as a flat band.
    // (the head fitted to Google's points reaches both: there the longer fill stood out under the chin as a spike)
    const turned = t.close ? 0 : Math.min(1, Math.max(0, (RIM_TURN[0] - t.facing) / (RIM_TURN[0] - RIM_TURN[1])));
    const chin = RIM_CHIN * turned * turned * (3 - 2 * turned);
    let ux = lm[CHIN].x * w - cx, uy = lm[CHIN].y * h - cy;
    const ul = Math.hypot(ux, uy) || 1;
    ux /= ul; uy /= ul;
    // and, turned, toward the ear on the side that is seen (away from the nose): the mask has no ears, and ends a
    // few pixels before the ear does
    const ear = RIM_EAR * turned * turned * (3 - 2 * turned);
    let bx = cx - lm[NOSE].x * w, by = cy - lm[NOSE].y * h;
    const bl = Math.hypot(bx, by) || 1;
    bx /= bl; by /= bl;
    for (const inner of ring ? [false, true] : [false]) {
      FACE_OVAL.forEach((i, n) => {
        const dx = lm[i].x * w - cx, dy = lm[i].y * h - cy;
        const dl = Math.hypot(dx, dy) || 1;
        const down = Math.max(0, (dx * ux + dy * uy) / dl), back = Math.max(0, (dx * bx + dy * by) / dl);
        const k = inner ? RIM_INNER : RIM + chin * down * down + ear * back * back;
        const x = cx + dx * k, y = cy + dy * k;
        if (n) octx.lineTo(x, y); else octx.moveTo(x, y);
      });
      octx.closePath();
    }
    octx.fill('evenodd');
    // (a little darker than the mask: where it shows it reads as the mask's own edge, turned from the light)
    octx.fillStyle = 'rgba(0, 0, 0, 0.14)';
    octx.fill('evenodd');
    octx.fillStyle = settings.maskColor;
  }

  /**
   * The glow, added over the picture: light that spills from whatever shines. It is a second render of the scene,
   * so it comes after the first has been drawn into the picture (it reuses the renderer's canvas).
   */
  _shine(camera) {
    const strength = this.settings.glow;
    if (!(strength > 0) || !Glow.wanted(this.scene)) return;
    this.glow.render(this.scene, camera, this.w, this.h, strength);
    const { octx } = this;
    octx.globalCompositeOperation = 'lighter';
    octx.drawImage(this.gl, 0, 0, this.w, this.h);
    octx.globalCompositeOperation = 'source-over';
  }

  /**
   * A mask drawn flat over the picture (the Scribble): over the outline of the mask's own shapes (the face) as the
   * head is turned and where the fit puts it, seen through the camera the picture was drawn with. The mask is told
   * where the wearer's eyes and mouth are, and is handed the real picture for the holes it may cut for them.
   * @param {{ picture?: CanvasImageSource, filter?: string, open?: boolean } | null} real null where the real picture is
   *   not shown and cannot be laid under later (a stage); `open` for holes left empty (the layer on a flat colour)
   */
  _flat(camera, tracks, dt, real) {
    const def = this.maskDef;
    if (!def?.flat || !this.settings.showMask) return;
    const { w, h, settings } = this;
    const px = (v) => [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
    /** Head space into the picture through `m`, and how squarely a direction in head space faces the camera. */
    const viewOf = (m) => ({
      project: (x, y, z) => {
        _v.set(x, y, z).applyMatrix4(m).project(camera);
        return _v.z < -1 || _v.z > 1 ? null : px(_v);
      },
      facing: (n) => {
        _v.set(n[0], n[1], n[2]).transformDirection(m);
        _w.setFromMatrixPosition(m).sub(camera.position).negate().normalize();
        return _v.dot(_w);
      },
    });
    // holes show the real eyes: only over the real picture; on a stage the face is drawn instead
    const face = settings.maskFace === 'cut' && !real ? 'drawn' : settings.maskFace;
    const byId = new Map(tracks.map((t) => [t.id, t]));
    for (const [id, slot] of this.slots) {
      if (id === 'calibration' || !slot.group.visible) continue;
      const m = slot.fit.matrixWorld;
      const track = byId.get(id);
      // followed from the body (a profile, a head turned away) the head is placed less exactly: a larger outline
      const loose = track && track.state !== FACE ? 1.15 : 1;
      slot.loose = dt > 0 ? (slot.loose ?? loose) + (loose - (slot.loose ?? loose)) * (1 - Math.exp(-dt / 0.12)) : slot.loose ?? loose;
      const pts = [];
      for (const { c, r } of def.shapes ?? HEAD_SHAPES) {
        for (const [x0, y0, z0] of SPHERE) {
          _v.set(c[0] + x0 * r[0] * slot.loose, c[1] + y0 * r[1] * slot.loose, c[2] + z0 * r[2] * slot.loose).applyMatrix4(m).project(camera);
          if (_v.z < -1 || _v.z > 1) continue;
          pts.push(px(_v));
        }
      }
      if (pts.length < 3) continue;
      // holes sit on the real eyes (the head as tracked, this frame's own points); a drawn face goes with the mask
      const exact = face === 'cut';
      const features = face !== 'none' && def.features
        ? def.features(track, viewOf(exact ? slot.root.matrixWorld : m), { w, h, exact, head: viewOf(slot.root.matrixWorld), memory: (slot.flat ??= {}), dt })
        : null;
      // holes open while the face is read, and close when it is not: no guessing where the eyes are
      const want = exact && features?.exact ? 1 : 0;
      slot.holes = dt > 0 ? (slot.holes ?? want) + (want - (slot.holes ?? want)) * (1 - Math.exp(-dt / 0.09)) : slot.holes ?? want;
      def.draw(this.octx, hull(pts), {
        time: this.time, color: settings.maskColor, seed: typeof id === 'number' ? id : 0,
        face, features, amount: slot.holes, picture: real?.picture ?? null, filter: real?.filter ?? 'none', open: !!real?.open,
      });
    }
  }

  _pixelate(x, y, w, h, block) {
    const { octx, tiny, tctx } = this;
    x = Math.max(0, Math.floor(x / block) * block);
    y = Math.max(0, Math.floor(y / block) * block);
    w = Math.min(this.w - x, Math.ceil(w / block + 1) * block);
    h = Math.min(this.h - y, Math.ceil(h / block + 1) * block);
    if (w <= 0 || h <= 0) return;
    const tw = Math.max(1, Math.round(w / block));
    const th = Math.max(1, Math.round(h / block));
    if (tiny.width < tw) tiny.width = tw;
    if (tiny.height < th) tiny.height = th;
    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(this.frame, x, y, w, h, 0, 0, tw, th);
    octx.imageSmoothingEnabled = false;
    octx.drawImage(tiny, 0, 0, tw, th, x, y, w, h);
    octx.imageSmoothingEnabled = true;
  }

  /**
   * The mask alone, facing the viewer, for fitting by points.
   * @returns {{ matrix: THREE.Matrix4 }} the pose the mask was drawn in
   */
  renderCalibration() {
    const { octx } = this;
    if (!this.w) this.setSize(960, 720);
    const { w, h } = this;
    const slot = this._slot('calibration');
    slot.root.matrix.makeTranslation(0, 3, -50);
    slot.root.matrixWorldNeedsUpdate = true;
    slot.fit.visible = true;
    slot.guide.visible = true;
    slot.mask?.update?.({ dt: 0, time: this.time, blend: {}, state: FACE, angVel: _v.set(0, 0, 0), color: this.settings.maskColor });
    slot.group.position.set(0, 0, 0);
    if (slot.body) slot.body.object.visible = false;
    for (const [id, other] of this.slots) other.group.visible = id === 'calibration';
    this.scenery.group.visible = false;
    this.scene.background = null;
    this.scene.fog = null;
    this.renderer.render(this.scene, this.camera);
    for (const other of this.slots.values()) other.group.visible = true;
    octx.save();
    octx.fillStyle = this.palette.stage;
    octx.fillRect(0, 0, w, h);
    octx.drawImage(this.gl, 0, 0, w, h);
    octx.restore();
    return slot;
  }

  endCalibration() {
    const slot = this.slots.get('calibration');
    if (slot) { this._dropSlot(slot); this.slots.delete('calibration'); }
  }

  /** Does the fitted mask reach round a real head? A list of the sides where it falls short. */
  coverageGaps() {
    if (!this.maskDef || this.maskDef.kind === 'rig' || this.maskDef.flat || this.maskDef.tight) return [];
    if (!this._maskBox) {
      // the mask's own extent, measured once per mask
      const probe = this.maskDef.create();
      probe.object.updateMatrixWorld(true);
      this._maskBox = new THREE.Box3().setFromObject(probe.object);
      probe.dispose?.();
    }
    const f = this.fit, d = Math.PI / 180;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(f.x, f.y, f.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(f.pitch * d, f.yaw * d, f.roll * d, 'YXZ')),
      new THREE.Vector3(f.scale * f.sx, f.scale * f.sy, f.scale * f.sz),
    );
    const box = this._maskBox.clone().applyMatrix4(m);
    const [cx, cy, cz] = HEAD_PROXY.center;
    const [rx, ry, rz] = HEAD_PROXY.radii;
    const gaps = [];
    if (box.max.x < cx + rx || box.min.x > cx - rx) gaps.push('the sides');
    if (box.max.y < cy + ry) gaps.push('the top');
    if (box.min.y > CANON.chin[1]) gaps.push('the chin');
    if (box.max.z < CANON.noseTip[2]) gaps.push('the nose');
    if (box.min.z > cz - rz) gaps.push('the back');
    return gaps;
  }
}

function makeGuide(color) {
  const geo = new THREE.WireframeGeometry(new THREE.SphereGeometry(1, 14, 10));
  const guide = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.6, depthTest: false }));
  guide.position.set(...HEAD_PROXY.center);
  guide.scale.set(...HEAD_PROXY.radii);
  guide.renderOrder = 10;
  guide.visible = false;
  return guide;
}
