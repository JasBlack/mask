// "Scribble": the head scribbled out with a marker, in a colour of the wearer's choosing. Not a 3D mask: it is drawn
// flat over the picture, like ink on the video, inside the outline of the whole head (skull and jaw, projected as the
// head is turned, so it covers a profile too). It is drawn again about twelve times a second with new strokes, the
// jitter of hand-drawn animation.
//
// Three layers. A fat marker zigzag fills the outline: each pass overlaps the last by construction, so nothing of the
// face shows between strokes, and the pen overshoots the outline at every turn, so the edge is drawn, not cut. Then
// looping scribbles in a darker and a lighter shade of the colour, for the texture of a hand going round and round.
import * as THREE from 'three';
import { rng } from './geom.js';

const BOIL = 12; // new strokes per second

/** The colour a shade lighter (+) or darker (-): mixed toward white or black. */
function shade(hex, k) {
  const c = new THREE.Color(hex);
  const t = k > 0 ? new THREE.Color(1, 1, 1) : new THREE.Color(0, 0, 0);
  return `#${c.lerp(t, Math.abs(k)).getHexString()}`;
}

/** Where a convex outline crosses the line v = const, in a frame turned by `angle`: [u0, u1], or null. */
function span(poly, v) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [u1, v1] = poly[i], [u2, v2] = poly[(i + 1) % poly.length];
    if ((v1 - v) * (v2 - v) > 0 || v1 === v2) continue;
    const u = u1 + ((v - v1) / (v2 - v1)) * (u2 - u1);
    lo = Math.min(lo, u); hi = Math.max(hi, u);
  }
  return hi > lo ? [lo, hi] : null;
}

/**
 * Scribble out one head.
 * @param {CanvasRenderingContext2D} ctx
 * @param {[number, number][]} outline the head's outline in the picture (convex, pixels)
 * @param {{ time: number, color: string, seed?: number }} o
 */
export function drawScribble(ctx, outline, { time, color, seed = 0 }) {
  if (!outline || outline.length < 3) return;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of outline) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const W = x1 - x0, H = y1 - y0, S = Math.max(W, H);
  if (!(S > 4)) return;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const rand = rng(Math.floor(time * BOIL) * 7919 + seed * 104729 + 1);
  const c = new THREE.Color(color);
  const dark = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b < 0.12;
  const ink = (k) => shade(color, dark ? Math.abs(k) * 0.9 : k); // a shade for the texture: lighter on a dark colour
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // ---- the ink: a zigzag filling the outline, at a slant that changes a little every time it is drawn
  const angle = -0.5 + (rand() - 0.5) * 0.45;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const toUV = ([x, y]) => [(x - cx) * ca + (y - cy) * sa, -(x - cx) * sa + (y - cy) * ca];
  const toXY = (u, v) => [cx + u * ca - v * sa, cy + u * sa + v * ca];
  const poly = outline.map(toUV);
  let vmin = Infinity, vmax = -Infinity;
  for (const [, v] of poly) { vmin = Math.min(vmin, v); vmax = Math.max(vmax, v); }
  const lw = 0.13 * S;
  const step = lw * 0.55; // passes overlap: the ink is solid
  const rows = [];
  for (let v = vmin + step * 0.3; v <= vmax - step * 0.2; v += step) {
    const s = span(poly, v + (rand() - 0.5) * step * 0.25);
    if (s) rows.push({ v, s });
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.beginPath();
  rows.forEach(({ v, s }, i) => {
    const over = () => rand() * 0.05 * S; // the pen runs a little past the edge
    const a = s[0] - over(), b = s[1] + over();
    const [ua, ub] = i % 2 ? [b, a] : [a, b];
    const wob = (rand() - 0.5) * step * 0.6;
    const p0 = toXY(ua, v + (rand() - 0.5) * step * 0.3);
    const pm = toXY((ua + ub) / 2, v + wob);
    const p1 = toXY(ub, v + (rand() - 0.5) * step * 0.3);
    if (i === 0) ctx.moveTo(p0[0], p0[1]); else ctx.lineTo(p0[0], p0[1]);
    ctx.quadraticCurveTo(pm[0], pm[1], p1[0], p1[1]);
  });
  ctx.stroke();
  // ---- a hand going back and forth: a darker hatch on the ink, at another slant, the turns rounded
  const angle2 = angle + 1.0 + (rand() - 0.5) * 0.5;
  const c2 = Math.cos(angle2), s2 = Math.sin(angle2);
  const poly2 = outline.map(([x, y]) => [(x - cx) * c2 + (y - cy) * s2, -(x - cx) * s2 + (y - cy) * c2]);
  let w0 = Infinity, w1 = -Infinity;
  for (const [, v] of poly2) { w0 = Math.min(w0, v); w1 = Math.max(w1, v); }
  const at2 = (u, v) => [cx + u * c2 - v * s2, cy + u * s2 + v * c2];
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = ink(-0.28);
  ctx.lineWidth = 0.03 * S;
  ctx.beginPath();
  let first = true, dir = 1;
  const gap = 0.085 * S;
  for (let v = w0 + gap * 0.8; v <= w1 - gap * 0.6; v += gap * (0.5 + rand())) {
    if (!first && rand() < 0.22) { ctx.stroke(); ctx.lineWidth = (0.02 + 0.025 * rand()) * S; ctx.beginPath(); first = true; } // the pen lifts
    const sp = span(poly2, v);
    if (!sp) continue;
    const inset = 0.06 * S;
    const a = sp[0] + inset * (0.5 + rand()), b = sp[1] - inset * (0.5 + rand());
    if (b - a < 0.05 * S) continue;
    const [ua, ub] = dir > 0 ? [a, b] : [b, a];
    const tilt = (rand() - 0.5) * gap * 2.2; // each stroke at its own slant
    const p0 = at2(ua, v - tilt / 2), p1 = at2(ub, v + tilt / 2 + (rand() - 0.5) * gap * 0.5), pm = at2((ua + ub) / 2, v + (rand() - 0.5) * gap * 1.2);
    if (first) ctx.moveTo(p0[0], p0[1]);
    else ctx.quadraticCurveTo(p0[0] + (rand() - 0.5) * gap, p0[1] + (rand() - 0.5) * gap, p0[0], p0[1]);
    ctx.quadraticCurveTo(pm[0], pm[1], p1[0], p1[1]);
    first = false;
    dir = -dir;
  }
  ctx.stroke();

  // ---- loops: a hand going round and round, like a ball of yarn. Smooth curves through many points, each loop
  // drifting, steered back toward the middle when it nears the outline
  const insideNow = (x, y) => { const [u, v] = toUV([x, y]); const sp = span(poly, v); return !!sp && u > sp[0] + 0.04 * S && u < sp[1] - 0.04 * S; };
  const loops = (n, width, style, alpha, size) => {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    for (let k = 0; k < n; k++) {
      let px = cx + (rand() - 0.5) * W * 0.4, py = cy + (rand() - 0.5) * H * 0.4;
      let vx = (rand() - 0.5) * S * 0.01, vy = (rand() - 0.5) * S * 0.01;
      const r = S * size * (0.8 + 0.4 * rand()), turn = (0.22 + 0.08 * rand()) * (rand() < 0.5 ? -1 : 1);
      const squash = 0.6 + 0.4 * rand(), tilt = rand() * Math.PI;
      const ct = Math.cos(tilt), st = Math.sin(tilt);
      const pts = [];
      for (let i = 0; i < 240; i++) {
        // the centre wanders over the head, and turns back from the edge
        vx += (rand() - 0.5) * S * 0.009; vy += (rand() - 0.5) * S * 0.009;
        if (!insideNow(px, py)) { vx += (cx - px) * 0.03; vy += (cy - py) * 0.03; }
        vx *= 0.95; vy *= 0.95;
        px += vx; py += vy;
        const a = i * turn, rr = r * (0.75 + 0.25 * Math.sin(i * 0.05));
        const lx = Math.cos(a) * rr, ly = Math.sin(a) * rr * squash;
        pts.push([px + lx * ct - ly * st, py + lx * st + ly * ct]);
      }
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      ctx.stroke();
    }
  };
  loops(4, 0.02 * S, ink(-0.45), 0.9, 0.1);
  loops(1, 0.011 * S, dark ? shade(color, 0.75) : shade(color, 0.42), 0.6, 0.08);
  ctx.restore();
}

/** The list picture: a scribbled oval in the colour. */
export function scribbleThumbnail(color, size = 176) {
  const c = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const g = c.getContext('2d');
  const oval = [];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    oval.push([size / 2 + Math.cos(a) * size * 0.28, size / 2 + Math.sin(a) * size * 0.36]);
  }
  drawScribble(g, oval, { time: 0, color });
  return c.toDataURL('image/png');
}

export const scribble = {
  id: 'scribble',
  name: 'Scribble',
  note: 'The head scribbled out in marker, drawn again every moment. Pick its colour below',
  swatch: ['#ff4d6d', '#c2185b', '#ffd1dc'],
  body: 'pearl',
  // drawn flat over the picture by the stage, not in 3D
  flat: true,
  colorable: true,
  draw: drawScribble,
  thumbnail: (color, size) => scribbleThumbnail(color, size),
  create() {
    return { object: new THREE.Group(), update() {}, dispose() {} };
  },
};
