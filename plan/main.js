import * as THREE from 'three';
import { HEROINE_ATLAS_META, HEROINE_ATLAS_URL } from '../src/heroineAtlasData.js';
import * as S from './shaders.js';

// ---- data written by build.py ------------------------------------------------------------------------------
window.__planBooted = true;
const lang = window.__planLang, { t: tr } = lang;
const step = (msg) => { if (window.__planStep) window.__planStep(msg); };
step('data');
const DATA = JSON.parse(document.getElementById('plan-data').textContent);
const bytes = (b64) => {
  const s = atob(b64), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
};
const _imgHold = [];
const image = (url, label = 'img') => new Promise((ok, bad) => {
  const i = new Image();
  _imgHold.push(i);
  let done = false;
  const timer = setTimeout(() => { if (!done) { done = true; bad(new Error('Image decode timeout: ' + label)); } }, 10000);
  const finish = () => { if (!done) { done = true; clearTimeout(timer); ok(i); } };
  i.onload = finish;
  i.onerror = () => { if (!done) { done = true; clearTimeout(timer); bad(new Error('Image decode failed: ' + label)); } };
  i.src = url;
  if (i.complete && i.naturalWidth > 0) finish();
});

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const rad = Math.PI / 180;

const { marks, axis, circle } = DATA;
const L = (a, b = 0, y = 0) => V3(axis[2] + a * axis[0] - b * axis[1], y, axis[3] + a * axis[1] + b * axis[0]);
const C = V3(circle[0], 0, circle[1]);
const entry = V3(-0.4527, 0, -0.8917); // from the rotunda's centre to the door she comes in by

// ---- the walk ----------------------------------------------------------------------------------------------
const walk = new Float32Array(bytes(DATA.walk));
const probe = new Float32Array(bytes(DATA.probe));
const steps = walk.length / 3;
const arc = new Float32Array(steps);
for (let i = 1; i < steps; i++) arc[i] = arc[i - 1] + Math.hypot(walk[3 * i] - walk[3 * i - 3], walk[3 * i + 1] - walk[3 * i - 2], walk[3 * i + 2] - walk[3 * i - 1]);
function indexAt(s) {
  let lo = 0, hi = steps - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arc[m] <= s) lo = m; else hi = m; }
  return lo + (s - arc[lo]) / (arc[hi] - arc[lo]);
}
/** Point on the walk at arc length s, lifted by h. Runs straight on beyond both ends. */
function W(s, h = 0) {
  const f = indexAt(s), i = clamp(Math.floor(f), 0, steps - 2), t = f - i;
  const at = (k) => walk[3 * i + k] + (walk[3 * i + 3 + k] - walk[3 * i + k]) * t;
  return V3(at(0), at(1) + h, at(2));
}

// ---- timeline ----------------------------------------------------------------------------------------------
const END = 72;
const round = (v) => Math.round(v * 100) / 100;
const exp = { line: 0.72, samples: [0.48, 0.61, 0.52, 0.66, 0.55, 0.54], mean: 0.56, seen: false, past: [], adjusting: false, shake: -1 };
const holds = () => exp.mean >= exp.line;
const height = (v) => mix(0.75, 2.6, (v - 0.4) / 0.6);
const lands = (i) => 31.8 + i * 0.42;
function restart() {
  if (!exp.seen) return;
  exp.past = [{ line: exp.line, mean: exp.mean }, ...exp.past].slice(0, 3);
  exp.samples = exp.samples.map(() => round(clamp(0.58 + 0.08 * Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()), 0.4, 0.8)));
  exp.mean = Math.round(exp.samples.reduce((a, b) => a + Math.round(b * 100), 0) / 6) / 100; // in whole hundredths, or the order of the samples could pick the door
  exp.seen = false;
}
const road = new THREE.CatmullRomCurve3([L(14.2), L(15.1, -1.6), L(15.6, -3), L(16.6, -5.2), L(18.4, -8)]);
const progress = (t) => clamp((t - 46.4) / 5.6);
const outside = (t) => road.getPointAt(progress(t));
const CHAPTERS = [0, 11, 24, 38, 50, 63].map((t) => ({ t }));
const CAPTIONS = [[3.0, 8.4], [14.8, 21.0], [28.4, 35.0], [40.6, 47.0], [51.5, 61.5], [69.0, 99.0]];
const WALK_KEYS = [[9.6, 0], [15.4, marks.circle], [20.4, marks.circle], [27.2, marks.cell], [35.4, marks.cell], [42.0, marks.fork], [46.4, marks.fork], [49.6, marks.bridge], [61.6, marks.landing], [64.4, marks.home]];
function walkedAt(t) {
  if (t <= WALK_KEYS[0][0]) return 0;
  for (let i = 1; i < WALK_KEYS.length; i++) {
    const [t0, s0] = WALK_KEYS[i - 1], [t1, s1] = WALK_KEYS[i];
    if (t > t1) continue;
    // cruise with a short ease at each end that is a stop, none where the walk runs on
    const x = (t - t0) / (t1 - t0), a = i > 1 && WALK_KEYS[i - 2][1] !== s0 ? 0 : 0.12, b = WALK_KEYS[i + 1] && WALK_KEYS[i + 1][1] !== s1 ? 0 : 0.12;
    const area = 1 - (a + b) / 2;
    const y = x < a ? x * x / (2 * a) : x > 1 - b ? area - (1 - x) * (1 - x) / (2 * b || 1) : x - a / 2;
    return s0 + (s1 - s0) * y / area;
  }
  return marks.home;
}

const KEYS = ['sun', 'sky', 'night', 'glow', 'exposure', 'stars', 'wet', 'sr', 'sg', 'sb', 'kr', 'kg', 'kb', 'zr', 'zg', 'zb', 'bloom', 'vignette'];
const DAY = { sun: 1, sky: 1, night: 0, glow: 0, exposure: 1, stars: 0, wet: 0, sr: 1, sg: 1, sb: 1, kr: 1, kg: 1, kb: 1, zr: 0.66, zg: 0.73, zb: 0.82, bloom: 0.10, vignette: 0 };
const LIGHT = [
  [0, DAY], [2, DAY],
  [8, { ...DAY, vignette: 0.25, wet: 0.15 }],
  [22.5, { ...DAY, vignette: 0.35, glow: 0.12, wet: 0.15 }],
  [26.5, { ...DAY, night: 0.34, glow: 0.42, exposure: 2.6, vignette: 0.5, bloom: 0.45 }],
  [35.6, { ...DAY, night: 0.34, glow: 0.42, exposure: 2.6, vignette: 0.5, bloom: 0.45 }],
  [39, { ...DAY, sun: 0.95, sg: 0.74, sb: 0.46, sky: 0.60, kr: 0.92, kg: 0.86, night: 0.4, glow: 0.42, exposure: 1.1, wet: 0.4, zr: 0.20, zg: 0.24, zb: 0.40, bloom: 0.35, vignette: 0.45 }],
  [46, { ...DAY, sun: 0.42, sg: 0.55, sb: 0.26, sky: 0.26, kr: 0.80, kg: 0.78, night: 0.9, glow: 0.65, exposure: 1.2, wet: 0.7, stars: 0.1, zr: 0.055, zg: 0.075, zb: 0.17, bloom: 0.5, vignette: 0.5 }],
  [51.5, { ...DAY, sun: 0, sg: 0.5, sb: 0.2, sky: 0.012, night: 1.25, glow: 0.85, exposure: 1.5, wet: 1, stars: 0.9, zr: 0.004, zg: 0.008, zb: 0.026, bloom: 0.75, vignette: 0.5 }],
  [62.5, { ...DAY, sun: 0, sg: 0.5, sb: 0.2, sky: 0.012, night: 1.25, glow: 0.85, exposure: 1.5, wet: 1, stars: 0.9, zr: 0.004, zg: 0.008, zb: 0.026, bloom: 0.75, vignette: 0.5 }],
  [67.5, DAY], [END, DAY],
];
function lightAt(t) {
  let i = 1;
  while (i < LIGHT.length - 1 && LIGHT[i][0] < t) i++;
  const k = smooth(LIGHT[i - 1][0], LIGHT[i][0], t), out = {};
  for (const n of KEYS) out[n] = mix(LIGHT[i - 1][1][n], LIGHT[i][1][n], k);
  return out;
}
const riseAt = (t) => t < 40 ? clamp((t - 1.6) / 6.0) : 1 - clamp((t - 64.0) / 4.6);

// ---- camera: a list of shots, each a moving {eye, target, fov}, dissolved into one take ----------------------
let aspect = 16 / 9;
/** A view set by what it shows: target, compass angle, elevation (degrees), metres visible top to bottom. */
function orbit(q, az, el, high, fov) {
  const d = high / (2 * Math.tan(fov * rad / 2)) * Math.max(1, (16 / 9) / aspect);
  const e = el * rad, a = az * rad;
  return { p: V3(q.x + d * Math.cos(e) * Math.sin(a), q.y + d * Math.sin(e), q.z + d * Math.cos(e) * Math.cos(a)), q: q.clone(), fov };
}
function orbitKeys(keys, t) {
  let i = 1;
  while (i < keys.length - 1 && keys[i][0] < t) i++;
  const a = keys[i - 1], b = keys[i], k = smooth(a[0], b[0], t);
  const m = (n) => mix(a[n], b[n], k);
  return orbit(V3(m(1), m(2), m(3)), m(4), m(5), Math.exp(mix(Math.log(a[6]), Math.log(b[6]), k)), m(7));
}
//            t   target x,y,z    azimuth elev. height fov
const OPEN = [[0.8, 0, 0, 1.9, 0, 89.9, 31, 20], [6.6, -2.5, 0.6, 2.6, -26, 34, 27, 28], [11, -8, 1.5, 0, -46, 24, 17, 34]];
const CLOSE = [[49, 14, 1.2, 4, 52, 27, 13, 34], [56, 5, 1, 5, 16, 30, 18, 32], [62, -3.5, 0.5, 2.5, -16, 37, 28, 27], [69, 0, 0, 1.9, 0, 89.9, 31, 20]];
const follow = (lag, h, lead, look, fov) => (t, s) => ({ p: W(s - lag, h), q: W(s + lead, look), fov });
const SHOTS = [
  // [dissolve starts, dissolve ends, shot]
  [0, 0, (t) => orbitKeys(OPEN, t)],
  // over the dome, down through its eye, and there she comes through the door
  [7.8, 10.2, (t) => {
    const k = smooth(10.4, 12.8, t), y = mix(17, 1.7, smooth(9.4, 12.8, t));
    return { p: V3(C.x - 0.75 * entry.x, y, C.z - 0.75 * entry.z), q: V3(C.x + entry.x * mix(1.2, 5, k), mix(0, 1.35, k), C.z + entry.z * mix(1.2, 5, k)), fov: mix(50, 58, k) };
  }],
  [12.9, 14.0, (t) => {
    const a = mix(63, 166, smooth(14.2, 21, t)) * rad, far = mix(0.75, 3.7, smooth(12.6, 15, t)), up = smooth(15, 17.5, t) * (1 - smooth(18.6, 21, t));
    return { p: V3(C.x + far * Math.cos(a), mix(1.65, 0.7, up), C.z + far * Math.sin(a)), q: V3(C.x - 1.2 * Math.cos(a), mix(1.3, 3.5, up), C.z - 1.2 * Math.sin(a)), fov: mix(58, 74, up) };
  }],
  [20.4, 21.6, follow(3.5, 1.6, 3.2, 1.45, 56)],
  [26.9, 28.3, () => ({ p: L(-2.8, 2.9, 1.5), q: L(1.6, -0.5, 1.3), fov: 58 })],
  [28.0, 29.9, (t) => ({ p: L(2.9 - 0.06 * (t - 28), 3.0, 1.15), q: L(-3.4, -0.5, 1.75), fov: 62 })],
  [31.4, 33.4, (t) => ({ p: L(-3.3 + 0.10 * (t - 32), 2.8, 1.25), q: L(4.4, -1.7, 1.95), fov: 58 })],
  [35.4, 37.2, follow(3.5, 1.6, 3.4, 1.5, 58)],
  [39.8, 42.0, (t) => ({ p: L(10.0, 0.1, 1.6 + 0.10 * (t - 40)), q: L(17.5, 0, 2.7), fov: 66 })],
  [45.6, 48.4, () => ({ p: L(11.4, 4.0, 15.0), q: L(16.2, 2.6, 0), fov: 44 })],
  [48.4, 51.6, (t) => orbitKeys(CLOSE, t)],
];
function cameraAt(t) {
  const s = walkedAt(t);
  let view = null;
  for (const [t0, t1, shot] of SHOTS) {
    if (t < t0) break;
    let v = shot(t, s);
    if (holds() && t0 === 45.6) v = { p: L(11.4, -4, 15), q: L(16.2, -2.6), fov: 44 };
    if (holds() && t0 === 48.4) {
      // low beside her first, then up over the wall until the word on the paper can be read
      const b = smooth(53.6, 57.6, t), k = smooth(58.4, 62, t);
      const o = orbit(V3(mix(16.2, 15.6, b), 0.65, mix(-10.6, -11, b)), mix(104, 90, smooth(49, 54, t)) - 36 * b, mix(34, 56, b), mix(8, 9, b), mix(50, 40, b));
      v = { p: o.p.lerp(v.p, k), q: o.q.lerp(v.q, k), fov: mix(o.fov, v.fov, k) };
    }
    const k = t1 > t0 ? smooth(t0, t1, t) : 1;
    view = !view || k >= 1 ? v : { p: view.p.lerp(v.p, k), q: view.q.lerp(v.q, k), fov: mix(view.fov, v.fov, k) };
  }
  return view;
}

// ---- the drawing's ink: everything on the sheet that never stands up -----------------------------------------
const INK = [-24.5, -14, 49, 28];
function drawInk(canvas) {
  const w = canvas.width, k = w / INK[2], en = lang.get() === 'en';
  canvas.width = w; canvas.height = Math.round(INK[3] * k);
  const g = canvas.getContext('2d');
  g.scale(k, k); g.translate(-INK[0], -INK[1]);
  const navy = '#1b3157', soft = 'rgba(27,49,87,0.38)';
  const text = (str, x, z, size, { font = 'PlanHeavy', angle = 0, align = 'left', colour = navy, track = 0 } = {}) => {
    g.save(); g.translate(x, z); g.rotate(angle); g.fillStyle = colour; g.textAlign = align;
    g.font = `100px ${font}`; g.letterSpacing = `${track * 100}px`; g.scale(size / 100, size / 100); g.fillText(str, 0, 0); g.restore();
  };
  const stroke = (pts, width, dash = []) => { g.lineWidth = width; g.setLineDash(dash); g.beginPath(); pts.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z))); g.stroke(); };
  const xz = (a, b) => { const p = L(a, b); return [p.x, p.z]; };
  const tilt = Math.atan2(axis[1], axis[0]);

  g.strokeStyle = soft;
  stroke([xz(-24, 0), xz(24.2, 0)], 0.035, [0.5, 0.16, 0.08, 0.16]);
  stroke([xz(9.2, -12), xz(9.2, 8)], 0.025, [0.18, 0.14]);
  stroke([xz(0, -7.6), xz(0, 7.6)], 0.025, [0.18, 0.14]);
  g.setLineDash([]); g.lineWidth = 0.03;
  g.beginPath(); g.arc(C.x, C.z, 8.3, -0.35, 1.0); g.stroke();
  g.beginPath(); g.arc(C.x, C.z, 8.3, 2.6, 4.0); g.stroke();
  for (const [x, z] of [[-23.4, 12.9], [23.4, -12.9], [23.4, 12.9]]) { stroke([[x - 0.35, z], [x + 0.35, z]], 0.035); stroke([[x, z - 0.35], [x, z + 0.35]], 0.035); }
  g.strokeStyle = navy; g.lineWidth = 0.075;
  for (const [x, z, hollow] of DATA.dots) if (hollow) { g.beginPath(); g.arc(x, z, 0.27, 0, 7); g.stroke(); }

  text('research-loop', -8.3, 8.75, 2.62, { track: -0.012 });
  text(tr('motto'), -8.05, 10.05, 0.72, { font: 'PlanMedium', track: en ? 0.02 : 0.13 });
  text(tr('literature'), -11.0, -11.45, en ? 0.56 : 0.72, { track: en ? 0.02 : 0.1 });
  const label = (i, a, b) => {
    const [x, z] = xz(a, b);
    text(tr('rooms')[i], x, z, en ? 0.68 : 0.95, { angle: tilt, track: en ? 0.07 : 0.08 });
  };
  label(0, -12.6, -5.9); label(1, -5, -5.5); label(2, 9.6, -6.9);
  text(tr('holds'), ...xz(18.2, -5.6), en ? 0.56 : 0.72, { track: 0.08 });
  text(tr('fails'), 20.9, 2.1, en ? 0.56 : 0.72, { track: 0.04 });
}

// ---- scene ---------------------------------------------------------------------------------------------------
function probeHalfFloat(gl) {
  if (!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return false;
  for (let k = 0; k < 8 && gl.getError() !== gl.NO_ERROR; k++) {}
  const tex = gl.createTexture(), fb = gl.createFramebuffer();
  let ok = false;
  try {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE && gl.getError() === gl.NO_ERROR;
  } catch {}
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.deleteFramebuffer(fb);
  gl.deleteTexture(tex);
  return ok;
}

async function main() {
  const layout = window.__planLayout;
  const coarse = !!(layout && layout.state.isTouch);
  step('webgl');

  const canvas = document.getElementById('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the final pass encodes for the screen itself
  renderer.autoClear = true;
  renderer.debug.onShaderError = (glCtx, program, vs, fs) => {
    const log = [glCtx.getShaderInfoLog(vs), glCtx.getShaderInfoLog(fs), glCtx.getProgramInfoLog(program)].filter(Boolean).join(' | ');
    if (window.__planFail) window.__planFail(new Error('Shader error: ' + log));
  };
  const caps = renderer.capabilities;
  if (!caps.isWebGL2) throw new Error('WebGL 2 is not available');
  const gl = renderer.getContext();
  const canHalfFloat = probeHalfFloat(gl);
  const rtType = canHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const samples = !coarse && canHalfFloat ? Math.min(4, caps.maxSamples || 0) : 0;
  const maxDpr = coarse ? 1.5 : 2;

  step('decode');
  const fontReady = (spec) => document.fonts?.load
    ? Promise.race([document.fonts.load(spec, tr('rooms')[0]).catch(() => {}), new Promise((r) => setTimeout(r, 1500))])
    : Promise.resolve();
  const [day, night, sun, atlasImage] = await Promise.all([
    image(DATA.day, 'day'), image(DATA.night, 'night'), image(DATA.sun, 'sun'), image(HEROINE_ATLAS_URL, 'heroine'),
    fontReady('40px PlanHeavy'), fontReady('40px PlanMedium'),
  ]);
  step('scene');
  const map = (img, filter = THREE.LinearFilter) => {
    const t = new THREE.Texture(img);
    t.minFilter = t.magFilter = filter; t.generateMipmaps = false; t.needsUpdate = true;
    return t;
  };
  const light = (img) => { const t = map(img); t.flipY = false; return t; };
  const sheet = document.createElement('canvas');
  sheet.width = Math.min(coarse ? 2048 : 4096, caps.maxTextureSize);
  drawInk(sheet);
  const ink = new THREE.CanvasTexture(sheet);
  ink.flipY = false; ink.premultiplyAlpha = true; ink.generateMipmaps = true; ink.minFilter = THREE.LinearMipmapLinearFilter; ink.anisotropy = caps.getMaxAnisotropy();

  const geometry = new THREE.BufferGeometry();
  const verts = new THREE.InterleavedBuffer(new Int16Array(bytes(DATA.vertices)), 10);
  geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(verts, 3, 0));
  geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(verts, 3, 3, true));
  const uv = new THREE.InterleavedBufferAttribute(verts, 2, 6, true);
  geometry.setAttribute('light', uv);
  geometry.setAttribute('packed', new THREE.InterleavedBufferAttribute(verts, 2, 8));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes(DATA.index)), 1));
  // unpack to floats once: millimetres to metres, and phase/layer/material out of two shorts
  const n = verts.count, pos = new Float32Array(n * 3), meta = new Float32Array(n * 4), a = verts.array;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) pos[3 * i + k] = a[10 * i + k] / 900;
    meta[4 * i] = a[10 * i + 8] / 10000; meta[4 * i + 1] = a[10 * i + 9] & 15; meta[4 * i + 2] = a[10 * i + 9] >> 4;
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('meta', new THREE.BufferAttribute(meta, 4));
  geometry.deleteAttribute('packed');

  const U = (value) => ({ value });
  const toSun = V3(...DATA.toSun);
  const lin = (hex) => { const c = new THREE.Color(hex); return V3(c.r, c.g, c.b); }; // THREE.Color parses to linear
  const palette = DATA.palette.map(lin);
  const shared = {
    uT: U(0), uBaked: U(0), uDraw: U(0), uInkShow: U(0), uDetail: U(1), uPulse: U(1), uTime: U(0),
    uPalette: U(palette), uPaper: U(palette[0]), uDay: U(light(day)), uNightMap: U(light(night)), uSunMap: U(light(sun)), uInk: U(ink),
    uScale: U(new THREE.Vector2(...DATA.scale)), uRes: U(new THREE.Vector2(1, 1)), uCircle: U(new THREE.Vector2(...circle)),
    uInkRect: U(new THREE.Vector4(...INK)), uAxis: U(new THREE.Vector4(...axis)), uToSun: U(toSun), uEye: U(V3(0, 0, 0)), uWalker: U(V3(0, 0, 0)),
    uGlow: U(0), uWord: U(0), uGlowColour: U(V3(2.6, 1.42, 0.42)), uWet: U(0), uNight: U(0), uStars: U(0),
    uSunLight: U(V3(0, 0, 0)), uSkyLight: U(V3(0, 0, 0)), uNightSky: U(V3(...DATA.nightSky)), uZenith: U(V3(0, 0, 0)),
    uShadow: U(null), uShadowMatrix: U(new THREE.Matrix4()), uSlit: U(new THREE.Vector4(...DATA.slit)), uDrift: U(new THREE.Vector2(...DATA.drift)), uBeam: U(0),
  };
  const shader = (vertexShader, fragmentShader, uniforms = {}, more = {}) =>
    new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: { ...shared, ...uniforms }, ...more });

  // sun shadow for the seconds in which the walls are moving; once they stand the baked one takes over
  const shadowSize = coarse ? 1024 : 2048;
  const shadowTarget = new THREE.WebGLRenderTarget(shadowSize, shadowSize, { depthTexture: new THREE.DepthTexture(shadowSize, shadowSize, THREE.UnsignedIntType) });
  shadowTarget.depthTexture.compareFunction = THREE.LessEqualCompare;
  shadowTarget.depthTexture.minFilter = shadowTarget.depthTexture.magFilter = THREE.LinearFilter;
  shared.uShadow.value = shadowTarget.depthTexture;
  const sunCamera = new THREE.OrthographicCamera(-29, 29, 22, -22, 1, 120);
  sunCamera.position.copy(toSun).multiplyScalar(60);
  sunCamera.lookAt(0, 0, 0); sunCamera.updateMatrixWorld();
  shared.uShadowMatrix.value.makeTranslation(0.5, 0.5, 0.5).scale(V3(0.5, 0.5, 0.5)).multiply(sunCamera.projectionMatrix).multiply(sunCamera.matrixWorldInverse);
  const shadowScene = new THREE.Scene();

  const add = (scene, geo, mat, order = 0) => { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = order; scene.add(m); return m; };
  add(shadowScene, geometry, shader(S.depthVert, S.depthFrag, {}, { side: THREE.DoubleSide, colorWrite: false }));

  const scene = new THREE.Scene(), mirrorScene = new THREE.Scene();
  const reflection = new THREE.WebGLRenderTarget(2, 2, { type: rtType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1); blank.needsUpdate = true;
  add(scene, geometry, shader(S.buildingVert, S.buildingFrag, { uMirror: U(1), uRefl: U(reflection.texture) }));
  add(mirrorScene, geometry, shader(S.buildingVert, S.buildingFrag, { uMirror: U(-1), uRefl: U(blank) }, { side: THREE.BackSide }));
  const dome = new THREE.SphereGeometry(200, 32, 24);
  add(scene, dome, shader(S.skyVert, S.skyFrag, { uMirror: U(1) }, { side: THREE.DoubleSide, depthWrite: false }), 1);
  const mirrorSky = add(mirrorScene, dome, shader(S.skyVert, S.skyFrag, { uMirror: U(-1) }, { side: THREE.DoubleSide, depthWrite: false }), 1);
  // the paper goes on beyond the sheet that was baked
  const beyond = shader(`out vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
    `precision highp float; in vec3 vP; out vec4 outColour; uniform vec3 uSunLight, uSkyLight, uNightSky, uPaper; uniform float uNight;
     void main() { outColour = vec4(uPaper * (uSunLight + uSkyLight + uNightSky * uNight), 1.0); }`);
  const frame = new THREE.Shape([[-400, -400], [400, -400], [400, 400], [-400, 400]].map((p) => new THREE.Vector2(...p)));
  frame.holes.push(new THREE.Path([[-34, -23], [34, -23], [34, 23], [-34, 23]].map((p) => new THREE.Vector2(...p))));
  add(scene, new THREE.ShapeGeometry(frame).rotateX(-Math.PI / 2), beyond);

  // the gate that drops behind her in the locked room, hidden in the wall until then
  const gate = add(scene, new THREE.BoxGeometry(0.16, 2.7, 1.72), shader(S.gateVert, S.gateFrag, { uColour: U(V3(0.02, 0.03, 0.05)) }));
  gate.rotation.y = -Math.atan2(axis[1], axis[0]);

  const doors = [-1, 1].map((side) => {
    const group = new THREE.Group();
    group.position.copy(L(15.6, 3 * side));
    group.rotation.y = gate.rotation.y - Math.atan2(-side * 6.3, 12.2);
    for (let i = -5; i <= 5; i++) {
      const bar = add(group, new THREE.BoxGeometry(0.054, 2.7, 0.065), gate.material);
      bar.position.set(i * 0.174, 1.35, 0);
    }
    scene.add(group);
    return group;
  });
  const gold = shader(S.gateVert, S.gateFrag, { uColour: U(V3(3.3, 1.6, 0.35)) });
  const cross = add(scene, new THREE.BoxGeometry(1.12, 0.1, 1.06), shader(S.gateVert, S.gateFrag, { uColour: U(V3(2.4, 0.8, 0.1)) }));
  cross.rotation.y = gate.rotation.y;
  const points = exp.samples.map(() => add(scene, new THREE.SphereGeometry(0.083, 12, 8), gold));
  const result = add(scene, new THREE.BoxGeometry(0.06, 0.055, 1.12), gold);
  result.rotation.y = gate.rotation.y + 0.67;
  function measure(t, shake) {
    cross.visible = t >= 9 && t < 64;
    cross.position.copy(L(4.5, -2.3, height(exp.line) + shake));
    const join = smooth(34.2, 35, t);
    const beamAt = (y, offset) => L(DATA.slit[0] + DATA.drift[0] * (5.6 - y) - 2.75 * (5.6 - y) / 4.4, DATA.slit[1] + DATA.drift[1] * (5.6 - y) + offset, y);
    const centre = beamAt(height(exp.mean), -1.05);
    points.forEach((m, i) => {
      m.visible = t >= lands(i) - 0.6 && t < 35;
      const y = mix(5.6, height(exp.samples[i]), 1 - clamp((lands(i) - t) / 0.6) ** 2);
      m.position.copy(beamAt(y, -1.75 + i * 0.26)).lerp(centre, join);
    });
    result.visible = t >= 34.2 && t < 39;
    result.position.copy(centre);
    result.scale.z = Math.max(0.01, join);
    doors.forEach((d, i) => {
      d.visible = t >= 8 && t < 64;
      d.position.y = i === Number(!holds()) ? -2.8 * smooth(45, 46.2, t) : -2.8 * smooth(62, 63.8, t);
    });
  }

  const additive = { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthWrite: false };
  const beam = add(scene, new THREE.BoxGeometry(7.96, 5.56, 7.96), shader(S.beamVert, S.beamFrag, {}, { ...additive, side: THREE.BackSide }), 5);
  beam.position.copy(L(0, 0, 2.8)); beam.rotation.y = gate.rotation.y;
  const dustAt = new Float32Array(2400 * 3);
  for (let i = 0; i < 2400; i++) dustAt.set([(Math.random() - 0.5) * 8, Math.random() * 5.6, (Math.random() - 0.5) * 8], i * 3);
  const dust = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(dustAt, 3)), shader(S.dustVert, S.dustFrag, { uPx: U(1000) }, additive));
  dust.frustumCulled = false; dust.renderOrder = 6; scene.add(dust);

  // ---- heroine: the same sprite as on the homepage and in the cathedral ----
  const { cell: [cw, ch], columns, baseline, frames, animations } = HEROINE_ATLAS_META;
  const rows = Math.ceil(frames / columns), px = 1.42 / 88;
  const plane = new THREE.PlaneGeometry(cw * px, ch * px).translate((cw / 2 - 57.5) * px, (baseline + 1 - ch / 2) * px, 0);
  const spriteU = { uAtlas: U(map(atlasImage, THREE.NearestFilter)), uCell: U(new THREE.Vector4()), uFlip: U(1), uShow: U(0) };
  const sprite = add(scene, plane, shader(S.spriteVert, S.spriteFrag, { ...spriteU, uLight: U(V3(1, 1, 1)), uShade: U(0) }, { side: THREE.DoubleSide, transparent: true }), 4);
  const shade = add(scene, plane, shader(S.spriteVert, S.spriteFrag, { ...spriteU, uShade: U(0.5), uLight: U(V3(0, 0, 0)) }, { side: THREE.DoubleSide, transparent: true, depthWrite: false }), 3);
  const mirrorSprite = add(mirrorScene, plane, sprite.material, 4);
  shade.matrixAutoUpdate = mirrorSprite.matrixAutoUpdate = false;
  let flip = 1;
  const right = V3(0, 0, 0);
  function placeHeroine(t, s, clock) {
    const pass = holds() && t >= 46.4;
    const here = pass ? outside(t) : W(s), ahead = pass ? outside(t + 0.1) : W(s + 0.1);
    const moving = pass ? t < 52 : Math.abs(walkedAt(t + 0.05) - walkedAt(t - 0.05)) > 0.02;
    const speed = (walkedAt(t + 0.05) - walkedAt(t - 0.05)) / 0.1;
    const show = smooth(8.6, 9.6, t) * (1 - smooth(64.6, 66, t));
    sprite.visible = mirrorSprite.visible = show > 0.01;
    shared.uWalker.value.copy(here);
    const name = pass ? moving ? 'walk' : t < 56 ? 'victory' : 'idle' : moving ? (speed > 2.6 ? 'run' : 'walk') : t > 15 && t < 21 ? 'read' : t > 27 && t < 47 ? 'look' : 'idle';
    const anim = animations[name], f = anim.frames[Math.floor(clock * 1000 / anim.ms) % anim.frames.length];
    spriteU.uCell.value.set((f % columns) / columns, 1 - (Math.floor(f / columns) + 1) / rows, 1 / columns, 1 / rows);
    spriteU.uShow.value = show;
    const yaw = Math.atan2(camera.position.x - here.x, camera.position.z - here.z);
    if (moving) {
      const side = (ahead.x - here.x) * Math.cos(yaw) - (ahead.z - here.z) * Math.sin(yaw);
      if (Math.abs(side) > 0.012) flip = Math.sign(side);
    }
    spriteU.uFlip.value = flip;
    sprite.position.set(here.x, here.y + (pass ? 0.04 : 0.05), here.z);
    sprite.rotation.set(0, yaw, 0);
    sprite.updateMatrix();
    // her own shadow: the sprite slid along the sun onto the floor
    const k = 1 / toSun.y;
    shade.matrix.set(1, -toSun.x * k, 0, here.x, 0, 0, 0, here.y + 0.055, 0, -toSun.z * k, 1, here.z, 0, 0, 0, 1)
      .multiply(new THREE.Matrix4().makeRotationY(Math.atan2(toSun.x, toSun.z)));
    mirrorSprite.matrix.makeScale(1, -1, 1).multiply(sprite.matrix);
    // light around her, from the baked probes
    const blend = pass ? smooth(47.4, 49.6, t) : 0;
    const g = clamp(indexAt(mix(s, marks.bridge, blend)) / 8, 0, probe.length / 7 - 1.001), i = Math.floor(g), at = (c) => mix(probe[7 * i + c], probe[7 * i + 7 + c], g - i);
    const vis = at(6), out = sprite.material.uniforms.uLight.value;
    ['x', 'y', 'z'].forEach((c, j) => {
      out[c] = 0.045 + at(j) * 1.5 * shared.uSkyLight.value[c] / DATA.sky[j] + shared.uSunLight.value[c] * vis * 0.6 + at(3 + j) * shared.uNight.value * 1.1;
    });
    shade.material.uniforms.uShade.value = 0.55 * vis * clamp(shared.uSunLight.value.x * 1.4);
    shade.visible = sprite.visible && shade.material.uniforms.uShade.value > 0.01;
  }

  // ---- post: bloom chain and the final grade ----
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quadScene = new THREE.Scene();
  const quad = add(quadScene, new THREE.PlaneGeometry(2, 2), null);
  const post = (frag, uniforms, more = {}) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: S.quadVert, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, ...more });
  const down = post(S.downFrag, { uTex: U(null), uTexel: U(new THREE.Vector2()), uFirst: U(0) });
  const up = post(S.upFrag, { uTex: U(null), uTexel: U(new THREE.Vector2()) }, { ...additive });
  const grade = post(S.finalFrag, { uTex: U(null), uBloomTex: U(null), uExposure: U(1), uBloom: U(0), uVignette: U(0), uGrain: U(0.014), uTime: shared.uTime });
  const hdr = { type: rtType, depthBuffer: false };
  const main_ = new THREE.WebGLRenderTarget(2, 2, { type: rtType, samples });
  const chain = Array.from({ length: 6 }, () => new THREE.WebGLRenderTarget(2, 2, hdr));
  const pass = (material, target) => { quad.material = material; renderer.setRenderTarget(target); renderer.render(quadScene, quadCamera); };

  const camera = new THREE.PerspectiveCamera(30, 1, 0.12, 420);
  let scale = 1, rotated = false, portraitBlocked = false;
  function resize(st = layout.state) {
    if (rotated !== st.rotated || st.portraitBlocked) finish();
    rotated = st.rotated;
    portraitBlocked = st.portraitBlocked;
    const w = st.w, h = st.h;
    const ratio = Math.min(devicePixelRatio, maxDpr) * scale;
    renderer.setPixelRatio(ratio); renderer.setSize(w, h, false);
    const W_ = Math.max(2, Math.round(w * ratio)), H = Math.max(2, Math.round(h * ratio));
    main_.setSize(W_, H); reflection.setSize(Math.max(2, W_ >> 1), Math.max(2, H >> 1));
    chain.forEach((c, i) => c.setSize(Math.max(2, W_ >> (i + 1)), Math.max(2, H >> (i + 1))));
    shared.uRes.value.set(W_, H); dust.material.uniforms.uPx.value = H;
    aspect = w / h;
  }

  // ---- playing -----------------------------------------------------------------------------------------------
  const ui = { body: document.body, cap: document.getElementById('caption'), name: document.getElementById('cap-name'), line: document.getElementById('cap-line'), nav: document.getElementById('chapters'), play: document.getElementById('play') };
  let t = 0, playing = false, jump = null, intro = 0, clock = 0;
  const look = { x: 0, y: 0, tx: 0, ty: 0, held: false, id: -1, px: 0, py: 0 };
  const started = () => t > 0 || playing;
  CHAPTERS.forEach((c, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.addEventListener('click', () => { go(i); b.blur(); });
    ui.nav.append(b); c.button = b;
  });
  const ruler = document.getElementById('scale'), grip = ruler.querySelector('#grip'), readout = ruler.querySelector('#result');
  const mark = (v, cls = '') => {
    const m = document.createElement('i');
    m.className = cls;
    m.style.bottom = 100 * (v - 0.4) / 0.6 + '%';
    ruler.append(m);
    return m;
  };
  for (let i = 4; i <= 10; i++) mark(i / 10);
  const dots = exp.samples.map(v => mark(v, 'dot'));
  let past = null, drag = null, until = 0;
  function finish(wait = false) {
    const id = drag?.id;
    drag = null;
    if (id !== undefined && grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
    until = wait && exp.adjusting ? performance.now() + 1200 : 0;
    exp.adjusting = !!until;
  }
  function setLine(value) {
    if (t >= 20.4 || t < 14 || jump) return;
    const next = round(clamp(value, 0.5, 1));
    if (next !== exp.line) restart(); // whoever has seen the result does not get to move the line under it
    exp.line = next;
    exp.adjusting = true;
    until = performance.now() + 1200;
    drawScale(0);
  }
  const change = (v) => { if (t >= 20.4) exp.shake = clock; else setLine(v); };
  grip.onpointerdown = (e) => {
    if (drag || jump) return;
    grip.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, start: rotated ? -e.clientX : e.clientY, value: exp.line };
    change(exp.line);
  };
  grip.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return;
    const dy = (rotated ? -e.clientX : e.clientY) - drag.start;
    change(drag.value - dy * 0.6 / ruler.clientHeight);
  };
  grip.onpointerup = grip.onpointercancel = grip.onlostpointercapture = (e) => {
    if (drag?.id === e.pointerId) finish(true);
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) finish(); });
  function drawScale(shake) {
    ruler.hidden = t < 14 || t >= 47.5;
    if (ruler.hidden) return;
    ruler.style.opacity = smooth(14, 14.6, t) * (1 - smooth(46.8, 47.5, t));
    const label = (el, text) => { if (el.textContent !== text) el.textContent = text; };
    const value = exp.line.toFixed(2);
    grip.setAttribute('aria-label', tr('pass'));
    grip.setAttribute('aria-valuenow', value);
    grip.setAttribute('aria-readonly', t >= 20.4);
    grip.style.bottom = (height(exp.line) + shake - 0.75) / 1.85 * 100 + '%';
    label(grip, tr('pass') + ' ' + value);
    label(ruler.querySelector('#hint'), tr(t < 20.4 ? 'drag' : 'lock'));
    label(ruler.querySelector('#demo'), tr('demo'));
    const guess = ruler.querySelector('#guess');
    label(guess, tr('guess') + ' 0.50');
    guess.hidden = t >= 34.2 && Math.abs(exp.mean - 0.5) < 0.08;
    ruler.classList.toggle('open', t < 20.4);
    if (past !== exp.past) {
      past = exp.past;
      ruler.querySelectorAll('.past').forEach(m => m.remove());
      past.forEach(({ line, mean }) => {
        mark(line, 'past').style.cssText += ';opacity:.35;background:var(--gold);width:24px';
        mark(mean, 'past').style.opacity = .35;
      });
    }
    label(ruler.querySelector('#last'), past.length ? tr('last') + ' ' + past[0].line.toFixed(2) + ' / ' + past[0].mean.toFixed(2) : '');
    dots.forEach((m, i) => {
      m.hidden = t < lands(i) || t >= 35;
      m.style.bottom = (exp.samples[i] - 0.4) / 0.6 * 100 + '%';
      m.style.left = 2 - i * 5 + 'px';
    });
    readout.hidden = t < 34.2;
    readout.style.bottom = (exp.mean - 0.4) / 0.6 * 100 + '%';
    readout.style.opacity = smooth(34.2, 35, t);
    label(readout, tr('result') + ' ' + exp.mean.toFixed(2));
  }
  function toggle() {
    finish();
    intro = 1;
    if (t >= END) { restart(); t = 0; playing = true; } else playing = !playing;
    jump = null;
  }
  function go(i) {
    finish();
    intro = 1;
    const to = CHAPTERS[clamp(i, 0, CHAPTERS.length - 1)].t;
    jump = { from: t, to: to || 0, at: 0, long: clamp(Math.abs(to - t) / 9, 0.6, 1.8) };
    playing = to > 0;
  }
  const chapterNow = () => { const at = jump ? jump.to : t; let i = 0; CHAPTERS.forEach((c, k) => { if (at >= c.t - 0.01) i = k; }); return i; };
  addEventListener('keydown', (e) => {
    if (portraitBlocked || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if ((k === 'ArrowUp' || k === 'ArrowDown') && !ruler.hidden && !jump) change(exp.line + (k === 'ArrowUp' ? 0.01 : -0.01));
    else if (k === ' ' || k === 'Enter') { if (document.activeElement?.tagName === 'BUTTON') return; toggle(); }
    else if (k === 'ArrowRight' || k === 'PageDown') { if (t === 0 && !jump) toggle(); else if (chapterNow() < CHAPTERS.length - 1) go(chapterNow() + 1); }
    else if (k === 'ArrowLeft' || k === 'PageUp') go(chapterNow() - 1);
    else if (k === 'r' || k === 'R' || k === 'Home') go(0);
    else return;
    e.preventDefault();
  });
  ui.play.addEventListener('click', () => { toggle(); ui.play.blur(); });
  canvas.addEventListener('pointerdown', (e) => {
    if (portraitBlocked) return;
    if (!started()) return toggle();
    if (look.held) return;
    look.held = true; look.id = e.pointerId; look.px = e.clientX; look.py = e.clientY;
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!look.held || e.pointerId !== look.id) return;
    let dx = e.clientX - look.px, dy = e.clientY - look.py;
    look.px = e.clientX; look.py = e.clientY;
    if (rotated) [dx, dy] = [dy, -dx];
    look.tx = clamp(look.tx + dx * 0.0022, -0.7, 0.7);
    look.ty = clamp(look.ty + dy * 0.0018, -0.4, 0.4);
  });
  for (const type of ['pointerup', 'pointercancel']) {
    canvas.addEventListener(type, (e) => { if (e.pointerId === look.id) { look.held = false; look.id = -1; } });
  }

  // the story is longer than most phones wait before they switch the screen off
  let awake = null;
  function keepAwake() {
    if (awake) { awake.release().catch(() => {}); awake = null; }
    if (!playing || document.hidden || !navigator.wakeLock) return;
    navigator.wakeLock.request('screen').then((lock) => { if (playing && !awake) awake = lock; else lock.release().catch(() => {}); }).catch(() => {});
  }
  document.addEventListener('visibilitychange', keepAwake);

  function render() {
    const s = walkedAt(t), rise = riseAt(t), l = lightAt(t), u = shared;
    u.uT.value = rise; u.uBaked.value = smooth(0.985, 1, rise); u.uTime.value = clock;
    u.uDraw.value = mix(0, 1.02, intro); u.uInkShow.value = smooth(0.55, 1, intro);
    u.uGlow.value = l.glow; u.uNight.value = l.night; u.uStars.value = l.stars; u.uWet.value = l.wet; u.uPulse.value = 0.75 + 0.25 * Math.sin(clock * 1.7);
    u.uSunLight.value.set(DATA.sunLight[0] * l.sr, DATA.sunLight[1] * l.sg, DATA.sunLight[2] * l.sb).multiplyScalar(l.sun);
    u.uSkyLight.value.set(DATA.sky[0] * l.kr, DATA.sky[1] * l.kg, DATA.sky[2] * l.kb).multiplyScalar(l.sky);
    u.uZenith.value.set(l.zr, l.zg, l.zb);
    u.uBeam.value = 0.20 * smooth(22, 26, t) * (1 - smooth(36, 39, t));
    mirrorSky.visible = t < 24.5 || t > 37;
    beam.visible = dust.visible = u.uBeam.value > 0;

    const v = cameraAt(t);
    camera.position.copy(v.p); camera.up.set(0, 1, 0); camera.lookAt(v.q);
    camera.rotateOnWorldAxis(camera.up, look.x * rise); camera.rotateX(look.y * rise);
    camera.fov = v.fov; camera.aspect = aspect; camera.near = clamp(v.p.y * 0.05, 0.12, 2);
    camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    u.uEye.value.copy(camera.position);

    const shut = smooth(29.9, 31.1, t) * (t < 60 ? 1 : 0);
    gate.visible = shut > 0; gate.position.copy(L(-4.5, 0, 1.35 + 2.7 * (1 - shut) ** 1.6));
    const age = clock - exp.shake;
    const shake = age >= 0 && age < 0.35 ? 0.07 * Math.sin(age * 52) * (1 - age / 0.35) : 0;
    u.uWord.value = holds() ? smooth(50.8, 52.6, t) * (1 - smooth(62, 64, t)) : 0;
    measure(t, shake);
    drawScale(shake);
    placeHeroine(t, s, clock);

    if (rise > 0 && u.uBaked.value < 1) { renderer.setRenderTarget(shadowTarget); renderer.render(shadowScene, sunCamera); }
    else if (rise === 0) { renderer.setRenderTarget(shadowTarget); renderer.clear(); }
    if (rise > 0.2) { renderer.setRenderTarget(reflection); renderer.render(mirrorScene, camera); }
    renderer.setRenderTarget(main_); renderer.render(scene, camera);

    let from = main_;
    chain.forEach((c, i) => { down.uniforms.uTex.value = from.texture; down.uniforms.uTexel.value.set(1 / from.width, 1 / from.height); down.uniforms.uFirst.value = i ? 0 : 0.95 / l.exposure ** 0.3; pass(down, c); from = c; });
    renderer.autoClear = false;
    for (let i = chain.length - 1; i > 0; i--) { up.uniforms.uTex.value = chain[i].texture; up.uniforms.uTexel.value.set(1 / chain[i].width, 1 / chain[i].height); pass(up, chain[i - 1]); }
    renderer.autoClear = true;
    const g = grade.uniforms;
    g.uTex.value = main_.texture; g.uBloomTex.value = chain[0].texture; g.uExposure.value = l.exposure; g.uBloom.value = l.bloom * 0.35; g.uVignette.value = l.vignette;
    pass(grade, null);
  }

  let shown = -1, mode = '';
  function updateCaption() {
    if (shown < 0) return;
    const success = shown === 4 && holds();
    ui.name.textContent = success ? tr('success') : tr('heading')[shown];
    ui.line.textContent = success ? tr('successLine') : tr('line')[shown];
  }
  function updatePlay() {
    ui.play.textContent = tr(playing ? 'pause' : t >= END ? 'replay' : 'resume');
  }
  function updateUi() {
    const c = CAPTIONS.findIndex(([a, b]) => t >= a && t < b);
    if (c !== shown) {
      shown = c;
      ui.cap.classList.toggle('on', c >= 0);
      updateCaption();
    }
    const isStarted = started(), isEnded = t >= END, isDark = t > 24 && t < 65.6;
    const next = `${isStarted ? 1 : 0}${isEnded ? 2 : playing ? 1 : 0}${isDark ? 1 : 0}`;
    if (next !== mode) {
      mode = next;
      const cl = ui.body.classList;
      cl.toggle('started', isStarted); cl.toggle('poster', !isStarted);
      cl.toggle('ended', isEnded); cl.toggle('playing', !isEnded && playing); cl.toggle('paused', !isEnded && !playing);
      cl.toggle('dark', isDark); cl.toggle('light', !isDark);
      updatePlay();
      keepAwake();
    }
    const fifth = exp.seen && holds() ? tr('successChapter') : tr('chapter')[4];
    if (CHAPTERS[4].button.textContent !== fifth) CHAPTERS[4].button.textContent = fifth;
    const now = chapterNow();
    CHAPTERS.forEach((x, i) => { if ((x.button.getAttribute('aria-current') === 'step') !== (i === now)) x.button.setAttribute('aria-current', i === now ? 'step' : 'false'); });
  }

  let last = performance.now(), slow = 0, held = false, ready = false, crashed = false, painted = false;
  function markReady() {
    if (!ready) { ready = true; ui.body.classList.add('ready'); }
  }
  function paintFirst() {
    if (painted || crashed || portraitBlocked) return;
    painted = true;
    step('paint');
    try {
      render(); updateUi(); markReady();
    } catch (e) {
      crashed = true;
      console.error(e);
      if (window.__planFail) window.__planFail(e);
    }
  }
  function tick(now) {
    if (crashed) return;
    requestAnimationFrame(tick);
    if (held) return;
    if (portraitBlocked) { last = now; updateUi(); return; }
    try {
      const raw = (now - last) / 1000, dt = Math.min(raw, 0.05); last = now; clock += dt;
      // a computer that cannot keep up gets fewer pixels, never a slower story
      slow = raw < 0.2 ? slow * 0.97 + (raw > 0.024 ? 1 : 0) * 0.03 : slow;
      if (slow > 0.7 && scale > (coarse ? 0.7 : 0.5) && clock > 3) { scale *= 0.8; slow = 0; resize(); }
      intro = Math.min(1, intro + dt / 3.4);
      if (exp.adjusting && !drag && now >= until) finish();
      if (jump) {
        jump.at += dt / jump.long;
        t = mix(jump.from, jump.to, smooth(0, 1, jump.at));
        if (jump.at >= 1) { t = jump.to; jump = null; if (t <= 11) restart(); }
      } else if (playing && !exp.adjusting) { t = Math.min(END, t + Math.min(raw, 0.1)); if (t >= END) playing = false; }
      if (t >= 31.2) exp.seen = true;
      if (!look.held) { look.tx *= 1 - 1.6 * dt; look.ty *= 1 - 1.6 * dt; }
      look.x += (look.tx - look.x) * Math.min(1, dt * 9); look.y += (look.ty - look.y) * Math.min(1, dt * 9);
      render(); updateUi(); markReady();
    } catch (e) {
      crashed = true;
      console.error(e);
      if (window.__planFail) window.__planFail(e);
    }
  }
  let inkLang = lang.get();
  lang.subscribe((next) => {
    CHAPTERS.forEach((c, i) => { c.button.textContent = tr('chapter')[i]; });
    updateCaption();
    updateUi();
    updatePlay();
    drawScale(0);
    if (inkLang !== next) {
      inkLang = next;
      drawInk(sheet);
      ink.needsUpdate = true;
      if (held && !crashed) render();
    }
  });
  // used by check.py to look at exact moments
  window.__plan = {
    set: setLine,
    END, CHAPTERS: CHAPTERS.map((c) => c.t), state: () => ({ ...exp, holds: holds(), position: sprite.position.toArray(), lang: lang.get(), t, playing, scale, rotated, portraitBlocked, ready, calls: renderer.info.render.calls }),
    hold(at, draw = 1) { finish(); held = true; t = at; if (t >= 31.2) exp.seen = true; intro = draw; clock = at; jump = null; render(); updateUi(); markReady(); },
    release() { held = false; last = performance.now(); },
  };
  layout.subscribe(resize);
  layout.subscribe(() => paintFirst());
  requestAnimationFrame(tick);
}

main().catch((e) => {
  console.error(e);
  if (window.__planFail) window.__planFail(e);
});
