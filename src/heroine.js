import * as THREE from 'three';

/**
 * Pixel chibi heroine for the 2.5D diorama (adapted from the homepage's heroineChibi.js
 * + protagonist.js billboard/walk-cycle pattern, restyled to the cathedral palette).
 *
 * 72x88 pixel frames are drawn whole from layered pixel grids (no external assets):
 * poses idle / walk1..4, expression 'open'. One camera-facing NearestFilter billboard
 * shows one frame at a time; a soft radial contact AO stays on the floor.
 */

const CHIBI_W = 72;
const CHIBI_H = 88;
const CX = 36;

const CHIBI_PAL = {
  '.': null,
  K: '#281c3d',
  // hair (silver bob in cathedral moonlight)
  H: '#ffffff', S: '#e4e9f6', M: '#b6c0e0', D: '#8791bf', E: '#666fa1',
  // skin
  f: '#fff2e8', s: '#ffdccb', c: '#f3b8a0', b: '#ff97ad', m: '#7d3446', r: '#e8687f',
  // eyes: lash, amber, gold, pale gold, blue rim
  L: '#2b1b2e', o: '#7a4716', y: '#e7a12a', Y: '#ffd65a', j: '#fff2a6', u: '#7cc0ff', w: '#ffffff',
  // gold star clips
  G: '#ffe07a', g: '#c98a2a', W: '#ffffff',
  // coat (deep navy with silver trim, cathedral uniform)
  B: '#5c80f2', T: '#2e50d2', t: '#1f379f', d: '#16246c',
  Z: '#e1e6f3', z: '#9aa3c6',
  // dress / bow / socks
  V: '#ffffff', v: '#d4dbf1', p: '#a9b3d8', J: '#2f6bff',
  // loafers
  N: '#1d1c2a', n: '#4c4b63',
};

const layer = () => Array.from({ length: CHIBI_H }, () => Array(CHIBI_W).fill('.'));
const inB = (x, y) => x >= 0 && y >= 0 && x < CHIBI_W && y < CHIBI_H;
const set = (g, x, y, ch) => { if (inB(x, y)) g[y][x] = ch; };
const get = (g, x, y) => (inB(x, y) ? g[y][x] : '.');
const mirrorRow = (r) => r.split('').reverse().join('');

function eachEllipse(cx, cy, rx, ry, fn) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const r = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
      if (r <= 1) fn(x, y, Math.sqrt(r));
    }
  }
}

function stamp(g, rows, ox, oy, mirror = false) {
  rows.forEach((row, y) => {
    const src = mirror ? mirrorRow(row) : row;
    for (let x = 0; x < src.length; x++) if (src[x] !== '.') set(g, ox + x, oy + y, src[x]);
  });
}

function outline(g, ch = 'K') {
  const marks = [];
  for (let y = 0; y < CHIBI_H; y++) {
    for (let x = 0; x < CHIBI_W; x++) {
      if (g[y][x] !== '.') continue;
      if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => get(g, x + dx, y + dy) !== '.' && get(g, x + dx, y + dy) !== ch)) marks.push([x, y]);
    }
  }
  for (const [x, y] of marks) g[y][x] = ch;
  return g;
}

function over(dst, src, dx = 0, dy = 0) {
  for (let y = 0; y < CHIBI_H; y++) {
    for (let x = 0; x < CHIBI_W; x++) if (src[y][x] !== '.') set(dst, x + dx, y + dy, src[y][x]);
  }
}

function line(g, x0, y0, x1, y1, fn) {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= n; i++) fn(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), i / n);
}

// ---------------------------------------------------------------------------
// head
// ---------------------------------------------------------------------------
const EYE_ROW = 29;
const EYE_L = 24;
const EYE_R = 2 * CX - EYE_L - 8;

const EYES = {
  open: ['..LLLLL.', '.LLLLLLL', 'LLwwyyLL', '.uowwyyu', '.uyyoyyu', '.uYYYYYu', '.uYjjwYu', '..ujjju.', '...uuu..'],
  blink: ['........', '........', '........', '........', '........', 'LLLLLLL.', '.LooooL.', '........', '........'],
};
const MOUTHS = { cat: ['m...m', '.mmm.'] };

const STAR_BIG = ['...g...', '...Gg..', '..GGGg.', 'gGGWGGg', '.gGGGg.', '..gGg..', '...g...'];
const STAR_SMALL = ['..g..', '.gGg.', 'gGWGg', '.gGg.', '..g..'];
const BANGS = [[19, 24, 22, 31], [25, 30, 28, 28], [31, 35, 33, 32], [36, 41, 39, 29], [42, 47, 45, 29], [48, 53, 50, 33]];
const SIDE_L = { 16: 41, 17: 44, 18: 46, 19: 45, 20: 47, 21: 45, 22: 43 };
const SIDE_R = { 50: 43, 51: 45, 52: 47, 53: 45, 54: 46, 55: 44, 56: 42, 57: 40 };

function bangBottom(x) {
  for (const [a, b, tx, ty] of BANGS) if (x >= a && x <= b) return ty - Math.floor(Math.abs(x - tx) * 1.4);
  return 0;
}
function bangSplit(x) {
  return BANGS.some(([a]) => a === x);
}

function headLayer(expression) {
  const g = layer();
  const capCX = CX, capCY = 24, capRX = 18.5, capRY = 17.5;
  const faceCX = CX, faceCY = 31.5, faceRX = 14.5, faceRY = 12.5;
  const hairTone = (x, y) => {
    const r = Math.sqrt(((x - capCX) / capRX) ** 2 + ((y - capCY) / capRY) ** 2);
    if (y < 21 && r > 0.6 && r < 0.71 && (x % 6) !== 0) return 'H';
    if (x === CX && y < 13) return 'M';
    if (bangSplit(x) && y > 12) return y > 25 ? 'D' : 'M';
    if (x > 49) return y > 30 ? 'M' : 'S';
    if (x < 22 && y > 28) return 'M';
    return 'S';
  };
  eachEllipse(capCX, capCY, capRX, capRY, (x, y) => set(g, x, y, hairTone(x, y)));
  for (const side of [SIDE_L, SIDE_R]) {
    for (const [xs, bot] of Object.entries(side)) {
      const x = +xs;
      for (let y = 28; y <= bot; y++) set(g, x, y, y >= bot - 1 ? 'D' : x % 3 === 0 ? 'M' : 'S');
    }
  }
  eachEllipse(faceCX, faceCY, faceRX, faceRY, (x, y) => {
    if (y <= bangBottom(x) || x < 22 || x > 50) return;
    let ch = 'f';
    if (y === bangBottom(x) + 1) ch = 's';
    else if (x > 46 || y > faceCY + faceRY - 2) ch = 's';
    set(g, x, y, ch);
  });
  stamp(g, ['...SS', '..S..', '..S..'], 34, 4);
  stamp(g, STAR_BIG, 43, 11);
  stamp(g, STAR_SMALL, 47, 20);
  const blink = expression === 'blink';
  stamp(g, blink ? EYES.blink : EYES.open, EYE_L, EYE_ROW);
  stamp(g, blink ? EYES.blink : EYES.open, EYE_R, EYE_ROW, true);
  stamp(g, ['.b.b', 'b.b.'], 23, 39);
  stamp(g, ['b.b.', '.b.b'], 45, 39);
  stamp(g, MOUTHS.cat, CX - 2, 40);
  return outline(g);
}

// ---------------------------------------------------------------------------
// body
// ---------------------------------------------------------------------------
function lerpTable(table, y) {
  const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
  if (y <= keys[0]) return table[keys[0]];
  for (let i = 1; i < keys.length; i++) {
    if (y <= keys[i]) {
      const k0 = keys[i - 1], k1 = keys[i];
      return table[k0] + ((table[k1] - table[k0]) * (y - k0)) / (k1 - k0);
    }
  }
  return table[keys[keys.length - 1]];
}
const COAT_HALF = { 44: 10, 46: 12, 50: 13, 56: 13, 62: 15, 66: 17, 70: 19 };
const COAT_OPEN = { 44: 2, 50: 4, 58: 6, 70: 11 };
const COAT_HEM = 70;

function bodyLayer(sway = 0) {
  const g = layer();
  eachEllipse(CX, 46, 15, 4.5, (x, y) => set(g, x, y, y < 45 ? 'B' : 'T'));
  for (let y = 44; y <= COAT_HEM; y++) {
    const half = Math.round(lerpTable(COAT_HALF, y));
    const open = Math.round(lerpTable(COAT_OPEN, y));
    const swayY = y > 64 ? sway : 0;
    const hemWave = y >= COAT_HEM - 2 ? ((Math.floor((y * 3) / 2) % 2) ? 1 : 0) : 0;
    for (let x = CX - half + swayY; x <= CX + half + swayY + (y > 64 ? 2 : 0); x++) {
      if (y === COAT_HEM && (x + hemWave) % 5 === 0) continue;
      const rel = x - (CX + swayY);
      let ch = 'T';
      if (rel < -half + 3) ch = 'B';
      if (rel > half - 3) ch = 't';
      if (y >= COAT_HEM - 1) ch = 'd';
      if (Math.abs(rel) === open + 1) ch = 'Z';
      if (Math.abs(rel) <= open) { if (y > 64) continue; ch = y < 58 ? 'V' : 'v'; }
      if (y === COAT_HEM - 2 && Math.abs(rel) > open + 1) ch = 'Z';
      set(g, x, y, ch);
    }
  }
  for (let y = 58; y <= 64; y++) {
    const half = Math.round(7 + (y - 58) * 0.6);
    for (let x = CX - half; x <= CX + half; x++) set(g, x, y, (x - CX) % 3 === 0 ? 'p' : y > 62 ? 'v' : 'V');
  }
  for (let y = 43; y <= 46; y++) for (let x = CX - 4; x <= CX + 4; x++) set(g, x, y, x > CX + 2 ? 'v' : 'V');
  line(g, 24, 48, 48, 55, (x, y, t) => set(g, x, y, Math.round(t * 24) % 2 ? 'Z' : 'z'));
  stamp(g, ['..vVJVv..', '.VVvJvVV.', 'VVv.V.vVV', '.v..V..v.', '...VVV...', '...VvV...', '..VV.VV..', '..V...V..'], CX - 4, 47);
  stamp(g, ['.Z.', 'ZZZ', '.Z.'], 22, 62);
  stamp(g, ['.Z.', 'ZZZ', '.Z.'], 49, 60);
  return outline(g);
}

function legsLayer(phase = 0) {
  const g = layer();
  const legs = [[CX - 8, phase === 1 ? -1 : 0], [CX + 4, phase === -1 ? -1 : 0]];
  for (const [lx, lift] of legs) {
    for (let y = 68; y <= 82; y++) {
      for (let x = lx; x <= lx + 4; x++) {
        let ch = y < 75 ? (x === lx + 4 ? 's' : 'f') : (x === lx + 4 ? 'v' : 'V');
        if (y === 75) ch = 'v';
        set(g, x, y + lift, ch);
      }
    }
    set(g, lx + 1, 78 + lift, 'u');
    stamp(g, ['.NNNN.', 'NnNNNN', 'NNNNNNN'], lx - 1, 83 + lift);
  }
  return outline(g);
}

function armDownLayer(side, dy = 0) {
  const g = layer();
  const sx = CX + side * 11, sy = 46 + dy;
  const ex = CX + side * 16, ey = 61 + dy;
  line(g, sx, sy, ex, ey, (x, y, t) => {
    const w = 2.5 + t * 1.2;
    for (let o = -w; o <= w; o++) set(g, Math.round(x + o), y, side * o > 1 ? 't' : 'T');
  });
  for (let o = -4; o <= 4; o++) set(g, ex + o, ey, 'Z');
  for (let o = -3; o <= 3; o++) set(g, ex + o, ey + 1, 'V');
  stamp(g, ['.ff.', 'ffss', 'fffs', '.ss.'], ex - 2, ey + 2);
  return outline(g);
}

// ---------------------------------------------------------------------------
// frames
// ---------------------------------------------------------------------------
const CHIBI_POSES = {
  idle: { body: 0, head: 0, legs: 0, sway: 0, armL: 0, armR: 0 },
  walk1: { body: 0, head: 0, legs: 1, sway: -1, armL: -1, armR: 1 },
  walk2: { body: -1, head: -1, legs: 0, sway: 0, armL: 0, armR: 0 },
  walk3: { body: 0, head: 0, legs: -1, sway: 1, armL: 1, armR: -1 },
  walk4: { body: -1, head: -1, legs: 0, sway: 0, armL: 0, armR: 0 },
};

function chibiFrameRows({ pose = 'idle', expression = 'open', mirror = false } = {}) {
  const p = CHIBI_POSES[pose] || CHIBI_POSES.idle;
  const out = layer();
  over(out, legsLayer(p.legs), 0, Math.min(0, p.body));
  over(out, armDownLayer(-1, p.armL), 0, p.body);
  over(out, bodyLayer(p.sway), 0, p.body);
  over(out, armDownLayer(1, p.armR), 0, p.body);
  over(out, headLayer(expression), 0, p.body + p.head);
  const rows = out.map((r) => r.join(''));
  return mirror ? rows.map(mirrorRow) : rows;
}

const WALK_CYCLE = ['walk1', 'walk2', 'walk3', 'walk4'];
const WALK_FRAME_MS = 150;
const IDLE_FRAME_MS = 380;

// ---------------------------------------------------------------------------
// three.js billboard rig
// ---------------------------------------------------------------------------
const CHAR_HEIGHT_M = 1.42;
const CHAR_PX = 88;
const PX = CHAR_HEIGHT_M / CHAR_PX;
const WALK_SPEED = 3.4; // m/s

export function createHeroine() {
  const group = new THREE.Group();
  group.name = 'diorama-heroine';

  // 10-frame atlas: idle(open) idle(blink) walk1..4 mirrored walk1..4
  const frames = [
    chibiFrameRows({ pose: 'idle', expression: 'open' }),
    chibiFrameRows({ pose: 'idle', expression: 'blink' }),
    chibiFrameRows({ pose: 'walk1' }),
    chibiFrameRows({ pose: 'walk2' }),
    chibiFrameRows({ pose: 'walk3' }),
    chibiFrameRows({ pose: 'walk4' }),
    chibiFrameRows({ pose: 'walk1', mirror: true }),
    chibiFrameRows({ pose: 'walk2', mirror: true }),
    chibiFrameRows({ pose: 'walk3', mirror: true }),
    chibiFrameRows({ pose: 'walk4', mirror: true }),
  ];
  const atlasCanvas = document.createElement('canvas');
  atlasCanvas.width = CHIBI_W;
  atlasCanvas.height = CHIBI_H * frames.length;
  const ctx = atlasCanvas.getContext('2d');
  frames.forEach((rows, fi) => {
    for (let y = 0; y < rows.length; y++) {
      for (let x = 0; x < rows[y].length; x++) {
        const col = CHIBI_PAL[rows[y][x]];
        if (!col) continue;
        ctx.fillStyle = col;
        ctx.fillRect(x, fi * CHIBI_H + y, 1, 1);
      }
    }
  });

  const atlas = new THREE.CanvasTexture(atlasCanvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.magFilter = THREE.NearestFilter;
  atlas.minFilter = THREE.NearestFilter;
  atlas.generateMipmaps = false;
  atlas.wrapS = THREE.ClampToEdgeWrapping;
  atlas.wrapT = THREE.ClampToEdgeWrapping;
  atlas.repeat.set(1, 1 / frames.length);

  const mat = new THREE.MeshStandardMaterial({
    map: atlas,
    color: new THREE.Color('#ffffff'),
    emissive: new THREE.Color('#2a3050'),
    emissiveMap: atlas,
    emissiveIntensity: 0.16,
    roughness: 0.9,
    metalness: 0.0,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
  });
  // Flat sprite lighting: fixed up-and-toward-camera normal, mildly desaturated
  mat.customProgramCacheKey = () => 'heroine_atlas_norm_v1';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <normal_fragment_begin>',
        `
        #include <normal_fragment_begin>
        normal = normalize((viewMatrix * vec4(0.0, 0.88, 0.47, 0.0)).xyz);
        nonPerturbedNormal = normal;
        `
      )
      .replace(
        '#include <lights_fragment_end>',
        `
        #include <lights_fragment_end>
        float directLum = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
        reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, vec3(directLum), 0.45);
        float indirectLum = dot(reflectedLight.indirectDiffuse, vec3(0.299, 0.587, 0.114));
        reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, vec3(indirectLum), 0.35);
        reflectedLight.indirectDiffuse = max(reflectedLight.indirectDiffuse, diffuseColor.rgb * 0.34);
        `
      );
  };

  const rigBillboard = new THREE.Group();
  group.add(rigBillboard);

  const planeW = CHIBI_W * PX;
  const planeH = CHIBI_H * PX;
  const spriteGeo = new THREE.PlaneGeometry(planeW, planeH);
  spriteGeo.translate(0, planeH * 0.5 + 0.02, 0);
  const sprite = new THREE.Mesh(spriteGeo, mat);
  sprite.name = 'heroine-sprite';
  sprite.castShadow = false;
  sprite.receiveShadow = false;
  sprite.position.z = 0.12;
  rigBillboard.add(sprite);

  function showFrame(index) {
    const i = THREE.MathUtils.clamp(index | 0, 0, frames.length - 1);
    atlas.offset.set(0, 1 - (i + 1) / frames.length);
  }

  // Soft radial contact AO under the feet (stays on the ground)
  const aoCanvas = document.createElement('canvas');
  aoCanvas.width = 48;
  aoCanvas.height = 48;
  const aoCtx = aoCanvas.getContext('2d');
  const aoGrad = aoCtx.createRadialGradient(24, 24, 2, 24, 24, 22);
  aoGrad.addColorStop(0.0, 'rgba(14, 20, 38, 0.68)');
  aoGrad.addColorStop(0.55, 'rgba(14, 20, 38, 0.34)');
  aoGrad.addColorStop(1.0, 'rgba(14, 20, 38, 0.0)');
  aoCtx.fillStyle = aoGrad;
  aoCtx.fillRect(0, 0, 48, 48);
  const contactAoMat = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(aoCanvas),
    transparent: true,
    opacity: 0.66,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const contactAoGeo = new THREE.PlaneGeometry(0.62, 0.46);
  contactAoGeo.rotateX(-Math.PI / 2);
  const contactAoMesh = new THREE.Mesh(contactAoGeo, contactAoMat);
  contactAoMesh.position.y = 0.03;
  group.add(contactAoMesh);

  // ---- walk state ----
  const _toTarget = new THREE.Vector3();
  const _prevPos = new THREE.Vector3();
  const moveState = { zone: 'ground', footY: 0.0, stairTheta: 0.24 * Math.PI };
  const simPos = new THREE.Vector3(0.0, 0.0, 24.0); // start at the entrance apron
  const walkTarget = new THREE.Vector3(0.0, 0.0, 24.0);
  let hasTarget = false;
  let walking = false;
  let facingRight = true;
  let collider = null;
  let stuckTime = 0.0;

  function setCollider(c) {
    collider = c;
  }

  function placeAt(x, z, snap = false) {
    simPos.set(x, 0, z);
    if (collider) {
      moveState.zone = 'ground';
      moveState.footY = 0.0;
      collider.resolvePosition(simPos, moveState);
    }
    simPos.y = 0;
    walkTarget.copy(simPos);
    hasTarget = false;
    walking = false;
    if (snap) group.position.set(simPos.x, simPos.y, simPos.z);
  }

  function walkTo(x, z) {
    walkTarget.set(x, 0, z);
    hasTarget = true;
    walking = true;
  }

  function isWalking() {
    return walking;
  }

  function getPosition(out) {
    out.copy(simPos);
    return out;
  }

  function update(dt, elapsed, camera) {
    if (camera) {
      const dx = camera.position.x - simPos.x;
      const dz = camera.position.z - simPos.z;
      rigBillboard.rotation.y = Math.atan2(dx, dz);
    }

    if (walking && hasTarget) {
      _prevPos.copy(simPos);
      _toTarget.set(walkTarget.x - simPos.x, 0, walkTarget.z - simPos.z);
      const dist = Math.hypot(_toTarget.x, _toTarget.z);
      if (dist < 0.08) {
        simPos.x = walkTarget.x;
        simPos.z = walkTarget.z;
        walking = false;
        stuckTime = 0;
      } else {
        const step = Math.min(WALK_SPEED * dt, dist);
        _toTarget.x /= dist || 1;
        _toTarget.z /= dist || 1;
        simPos.x += _toTarget.x * step;
        simPos.z += _toTarget.z * step;
        // face the direction of travel relative to the camera's screen-right
        if (camera) {
          const cdx = camera.position.x - simPos.x;
          const cdz = camera.position.z - simPos.z;
          const len = Math.hypot(cdx, cdz) || 1;
          const rx = cdz / len;
          const rz = -cdx / len;
          facingRight = (_toTarget.x * rx + _toTarget.z * rz) >= 0;
        }
        if (collider) {
          collider.resolvePosition(simPos, moveState);
        }
        // Give up when pinned against an obstacle (no real progress for ~1.2s)
        const progress = Math.hypot(simPos.x - _prevPos.x, simPos.z - _prevPos.z);
        if (progress < step * 0.25) {
          stuckTime += dt;
          if (stuckTime > 1.2) {
            walking = false;
            stuckTime = 0;
          }
        } else {
          stuckTime = 0;
        }
      }
      simPos.y = moveState.footY;
    } else if (collider) {
      // Idle: settle to the ground height under current zone
      simPos.y = moveState.footY;
    }

    group.position.set(simPos.x, simPos.y, simPos.z);

    // frame selection: mirrored walk frames 6..9 while walking leftward on screen
    if (walking) {
      const step = Math.floor((elapsed * 1000) / WALK_FRAME_MS);
      const idx = facingRight ? 2 + (step % WALK_CYCLE.length) : 6 + (step % WALK_CYCLE.length);
      showFrame(idx);
    } else {
      const step = Math.floor((elapsed * 1000) / IDLE_FRAME_MS);
      showFrame((step % 6 === 5) ? 1 : 0);
    }
  }

  showFrame(0);
  group.position.copy(simPos);

  return {
    group,
    setCollider,
    placeAt,
    walkTo,
    isWalking,
    getPosition,
    update,
  };
}
