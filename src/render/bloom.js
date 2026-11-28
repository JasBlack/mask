// The glow: light that spills past the edges of what shines. Only what shines takes part. The scene is drawn a
// second time, small, with every other surface black (so a tentacle in front still hides the light behind it),
// then blurred at five sizes and the blurs added together: tight around a stripe, wide and soft further out.
// The result is drawn into the renderer's canvas; the stage adds it over the finished picture ('lighter').
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { GLOW_PASS } from './fx.js';

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const LEVELS = 5;

export class Glow {
  constructor(renderer) {
    this.renderer = renderer;
    this.black = new THREE.MeshBasicMaterial({ color: 0x000000 });
    this.quad = new FullScreenQuad(null);
    this.src = null;
    this.down = [];
    this.up = [];
    this.w = 0; this.h = 0;
    // dual-filter blur (Kawase): cheap, smooth, no ringing
    this.downMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uHalf: { value: new THREE.Vector2() } },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        uniform sampler2D tSrc; uniform vec2 uHalf; varying vec2 vUv;
        void main() {
          vec4 s = texture2D(tSrc, vUv) * 4.0;
          s += texture2D(tSrc, vUv - uHalf);
          s += texture2D(tSrc, vUv + uHalf);
          s += texture2D(tSrc, vUv + vec2(uHalf.x, -uHalf.y));
          s += texture2D(tSrc, vUv - vec2(uHalf.x, -uHalf.y));
          gl_FragColor = s / 8.0;
        }`,
      depthTest: false, depthWrite: false,
    });
    this.upMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, tAdd: { value: null }, uHalf: { value: new THREE.Vector2() }, uAdd: { value: 1 } },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        uniform sampler2D tSrc, tAdd; uniform vec2 uHalf; uniform float uAdd; varying vec2 vUv;
        void main() {
          vec4 s = texture2D(tSrc, vUv + vec2(-uHalf.x * 2.0, 0.0));
          s += texture2D(tSrc, vUv + vec2(-uHalf.x, uHalf.y)) * 2.0;
          s += texture2D(tSrc, vUv + vec2(0.0, uHalf.y * 2.0));
          s += texture2D(tSrc, vUv + vec2(uHalf.x, uHalf.y)) * 2.0;
          s += texture2D(tSrc, vUv + vec2(uHalf.x * 2.0, 0.0));
          s += texture2D(tSrc, vUv + vec2(uHalf.x, -uHalf.y)) * 2.0;
          s += texture2D(tSrc, vUv + vec2(0.0, -uHalf.y * 2.0));
          s += texture2D(tSrc, vUv + vec2(-uHalf.x, -uHalf.y)) * 2.0;
          gl_FragColor = s / 12.0 + texture2D(tAdd, vUv) * uAdd;
        }`,
      depthTest: false, depthWrite: false,
    });
    this.outMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uStrength: { value: 1 } },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        uniform sampler2D tSrc; uniform float uStrength; varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tSrc, vUv).rgb * uStrength;
          c = 1.0 - exp(-c);              // soft roll-off: never a hard white blob
          c = pow(c, vec3(1.0 / 2.2));    // light to screen values
          gl_FragColor = vec4(c, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
  }

  _size(w, h) {
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    for (const rt of [this.src, ...this.down, ...this.up]) rt?.dispose();
    const opts = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    let sw = Math.max(8, Math.round(w / 2)), sh = Math.max(8, Math.round(h / 2));
    this.src = new THREE.WebGLRenderTarget(sw, sh, { ...opts, depthBuffer: true });
    this.down = []; this.up = [];
    for (let i = 0; i < LEVELS; i++) {
      sw = Math.max(4, Math.round(sw / 2)); sh = Math.max(4, Math.round(sh / 2));
      this.down.push(new THREE.WebGLRenderTarget(sw, sh, opts));
      this.up.push(new THREE.WebGLRenderTarget(sw, sh, opts));
    }
    this.upTop?.dispose();
    this.upTop = new THREE.WebGLRenderTarget(this.src.width, this.src.height, opts);
  }

  /** Is anything in the scene able to shine? Without that, there is no need for the second render. */
  static wanted(scene) {
    let any = false;
    scene.traverseVisible((o) => { if (o.userData.glowSelf || o.userData.glowMaterial) any = true; });
    return any;
  }

  /**
   * Draw the glow of `scene` into the renderer's canvas (which is cleared first).
   * @param {number} strength 0 for none, 1 as designed
   */
  render(scene, camera, w, h, strength) {
    const r = this.renderer;
    this._size(w, h);
    // ---- what shines, everything else black
    const swapped = [];
    scene.traverseVisible((o) => {
      if (o.isLine || o.isPoints || o.isSprite) { swapped.push([o, null]); return; }
      if (!o.isMesh || o.userData.glowSelf) return;
      swapped.push([o, o.material]);
      o.material = o.userData.glowMaterial ?? this.black;
    });
    for (const [o, m] of swapped) if (m === null) o.visible = false;
    const bg = scene.background, fog = scene.fog, env = scene.environment;
    scene.background = null; scene.fog = null;
    const clear = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
    r.setClearColor(0x000000, 1);
    GLOW_PASS.value = 1;
    r.setRenderTarget(this.src);
    r.clear();
    r.render(scene, camera);
    GLOW_PASS.value = 0;
    for (const [o, m] of swapped) { if (m === null) o.visible = true; else o.material = m; }
    scene.background = bg; scene.fog = fog; scene.environment = env;

    // ---- blur down, then back up, adding each size in
    let from = this.src;
    for (let i = 0; i < LEVELS; i++) {
      this.downMat.uniforms.tSrc.value = from.texture;
      this.downMat.uniforms.uHalf.value.set(0.5 / from.width, 0.5 / from.height);
      this.quad.material = this.downMat;
      r.setRenderTarget(this.down[i]);
      this.quad.render(r);
      from = this.down[i];
    }
    for (let i = LEVELS - 2; i >= -1; i--) {
      const to = i >= 0 ? this.up[i] : this.upTop;
      this.upMat.uniforms.tSrc.value = from.texture;
      this.upMat.uniforms.tAdd.value = i >= 0 ? this.down[i].texture : this.src.texture;
      this.upMat.uniforms.uAdd.value = i >= 0 ? 1 : 0.6;
      this.upMat.uniforms.uHalf.value.set(0.5 / from.width, 0.5 / from.height);
      this.quad.material = this.upMat;
      r.setRenderTarget(to);
      this.quad.render(r);
      from = to;
    }

    // ---- out to the canvas
    this.outMat.uniforms.tSrc.value = from.texture;
    this.outMat.uniforms.uStrength.value = strength * 0.2;
    this.quad.material = this.outMat;
    r.setRenderTarget(null);
    r.clear();
    this.quad.render(r);
    r.setClearColor(clear, alpha);
  }
}
