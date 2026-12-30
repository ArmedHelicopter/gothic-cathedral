import * as THREE from 'three';
import { buildOrderedWireframe, mergeClean, xform } from './geo.js';
import { PHILOSOPHER_ATLAS, PHILOSOPHER_ATLAS_URL } from './philosopherAtlasData.js';

/**
 * Central dome over the three middle bays (z 14.5 .. -8), over the crossing of nave and transepts:
 *   four painted arches -> four pendentives -> cornice -> luminous shell with 16 windows -> sky cap.
 * The cap reuses the nebula sky material, so the sky runs on from the nave vault into the dome.
 * The painted figures are twelve philosophers instead of saints: Greeks, German idealists, and
 * the thinkers after them.
 */
export const DOME_Z_SOUTH = 14.5;
export const DOME_Z_NORTH = -8;

export const CZ = (DOME_Z_SOUTH + DOME_Z_NORTH) * 0.5;
export const HALF = 9.2; // half side of the square under the dome (the nave pier line)
export const BAND = (DOME_Z_SOUTH - DOME_Z_NORTH) * 0.5 - HALF; // depth of the painted arches
export const SPRING_Y = 15.6;
const ARCH_R = 8.4; // soffit radius; the 0.8 m face up to HALF carries the inscription
const SPHERE_R = HALF * Math.SQRT2; // pendentive sphere through the four corners
const CORNICE_Y = SPRING_Y + HALF;
const SHELL_R = 9.0;
const SHELL_Y = 25.5;
const SHELL_RISE = 9.6;
const CAP_PHI = Math.acos(6.3 / SHELL_R); // the sky starts where the shell narrows to 6.3 m
const WINDOWS = 16;
const MEDALLION_FOOT = 0.44; // angle above the springing of the small arch medallions

const UP = new THREE.Vector3(0, 1, 0);

// The four arches. `out` points away from the dome centre. `figures` stand at the left and right
// foot of the arch as seen from inside. The inscriptions are checked against the original texts:
// Kant AA V 161, Zarathustra Vorrede 5, Metaphysics 980a21, Theses on Feuerbach 11.
const ARCHES = [
  { out: [0, 0, -1], figures: ['socrates', 'heraclitus'], text: 'DER BESTIRNTE HIMMEL ÜBER MIR UND DAS MORALISCHE GESETZ IN MIR' }, // Kant
  { out: [1, 0, 0], figures: ['nietzsche', 'schopenhauer'], text: 'MAN MUSS NOCH CHAOS IN SICH HABEN, UM EINEN TANZENDEN STERN GEBÄREN ZU KÖNNEN' }, // Nietzsche
  { out: [0, 0, 1], figures: ['fichte', 'schelling'], text: 'ΠΑΝΤΕΣ ΑΝΘΡΩΠΟΙ ΤΟΥ ΕΙΔΕΝΑΙ ΟΡΕΓΟΝΤΑΙ ΦΥΣΕΙ' }, // Aristotle
  { out: [-1, 0, 0], figures: ['marx', 'engels'], text: 'DIE PHILOSOPHEN HABEN DIE WELT NUR VERSCHIEDEN INTERPRETIRT, ES KÖMMT DRAUF AN SIE ZU VERÄNDERN' }, // Marx, 1845 manuscript spelling
];
const PENDENTIVES = [
  { x: -1, z: -1, figure: 'plato' },
  { x: 1, z: -1, figure: 'aristotle' },
  { x: 1, z: 1, figure: 'kant' },
  { x: -1, z: 1, figure: 'hegel' },
];
const NAMES = {
  plato: 'ΠΛΑΤΩΝ', aristotle: 'ΑΡΙΣΤΟΤΕΛΗΣ', socrates: 'ΣΩΚΡΑΤΗΣ', heraclitus: 'ΗΡΑΚΛΕΙΤΟΣ',
  kant: 'KANT', hegel: 'HEGEL', fichte: 'FICHTE', schelling: 'SCHELLING',
  schopenhauer: 'SCHOPENHAUER', nietzsche: 'NIETZSCHE', marx: 'MARX', engels: 'ENGELS',
};

/** Ceiling height above a point on the nave axis, for the chandelier chains. */
export function domeCeilingY(z) {
  const d = Math.abs(z - CZ) / SHELL_R;
  return d < 1 ? SHELL_Y + SHELL_RISE * Math.sqrt(1 - d * d) : null;
}

/** Indexed grid surface: fn(u, v) returns [Vector3, uvX, uvY]; faces are drawn double-sided. */
export function surface(nu, nv, fn) {
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let j = 0; j <= nv; j += 1) {
    for (let i = 0; i <= nu; i += 1) {
      const [p, s, t] = fn(i / nu, j / nv);
      positions.push(p.x, p.y, p.z);
      uvs.push(s, t);
      if (i < nu && j < nv) {
        const a = j * (nu + 1) + i;
        indices.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function lancetPath(PathType, cx, baseY, width, height) {
  const h = width * 0.5;
  const spring = baseY + height - width * 0.87;
  const path = new PathType();
  path.moveTo(cx - h, baseY);
  path.lineTo(cx + h, baseY);
  path.lineTo(cx + h, spring);
  path.absarc(cx - h, spring, width, 0, Math.PI / 3, false);
  path.absarc(cx + h, spring, width, (Math.PI * 2) / 3, Math.PI, false);
  path.closePath();
  return path;
}

// ---------------------------------------------------------------------------
// Pixel-art paint
// ---------------------------------------------------------------------------
export function paint(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  return canvas;
}

export function noise(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function speckle(ctx, w, h, colors, density, seed) {
  const rand = noise(seed);
  for (let i = 0; i < w * h * density; i += 1) {
    ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
    ctx.fillRect(Math.floor(rand() * w), Math.floor(rand() * h), 1, 1);
  }
}

/** Greek key border, one pixel thick, repeating every 8 px along x. */
function greekKey(ctx, y, w, color, flip) {
  const rows = ['11111110', '10000010', '10111010', '10100010', '10111111'];
  ctx.fillStyle = color;
  rows.forEach((row, r) => {
    for (let x = 0; x < w; x += 1) {
      if (row[x % 8] === '1') ctx.fillRect(x, y + (flip ? 4 - r : r), 1, 1);
    }
  });
}

/** Ornate cross: slim arms ending in trefoils, short rays between them, a gilt heart. */
function flourishCross(ctx, cx, cy) {
  const disc = (x, y, px, py, r) => (x - px) ** 2 + (y - py) ** 2 <= r * r;
  const inside = (ax, ay) => {
    const x = Math.min(ax, ay); // across the arm
    const y = Math.max(ax, ay); // along the arm
    return (x <= 1 && y <= 12) || disc(x, y, 0, 14, 1.5) || disc(x, y, 3, 11, 1.5)
      || (x <= 3 && y === 7) || (x === y && y <= 6);
  };
  const N = 17;
  for (const outline of [true, false]) {
    for (let y = -N; y <= N; y += 1) {
      for (let x = -N; x <= N; x += 1) {
        const near = outline
          ? [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => inside(Math.abs(x + dx), Math.abs(y + dy)))
          : inside(Math.abs(x), Math.abs(y));
        if (!near) continue;
        const r = Math.hypot(x, y);
        ctx.fillStyle = outline ? '#060d26' : r < 1.5 ? '#fff3cf' : r < 3.7 ? '#e8c77a' : r > 9 ? '#f1f6fc' : '#bdd0e8';
        ctx.fillRect(cx + x, cy + y, 1, 1);
      }
    }
  }
}

function paintArchBand() {
  // 4 cm pixels along the soffit
  const w = Math.round((Math.PI * ARCH_R) / 0.04 / 8) * 8;
  const h = Math.round(BAND / 0.04);
  return paint(w, h, (ctx) => {
    ctx.fillStyle = '#122a63';
    ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, ['#0d2050', '#18367a', '#0f2558', '#1d4088'], 0.55, 71);
    speckle(ctx, w, h, ['#8fb4e4', '#cfe0f4', '#d9bd7c'], 0.016, 233);
    for (const [y, flip] of [[2, false], [h - 7, true]]) greekKey(ctx, y, w, '#8fb0dc', flip);
    ctx.fillStyle = '#d3b46e';
    for (const y of [0, 8, h - 9, h - 1]) ctx.fillRect(0, y, w, 1);
    // crosses at the crown and twice down each haunch; the medallions sit below them
    for (const a of [-0.76, -0.38, 0, 0.38, 0.76]) {
      flourishCross(ctx, Math.round(w * (0.5 + a / Math.PI)), Math.floor(h / 2));
    }
    for (const a of [-0.57, -0.19, 0.19, 0.57]) {
      const x = Math.round(w * (0.5 + a / Math.PI));
      const y = Math.floor(h / 2);
      ctx.fillStyle = '#e8c77a';
      ctx.fillRect(x - 2, y, 5, 1);
      ctx.fillRect(x, y - 2, 1, 5);
    }
  });
}

function paintInscription(text) {
  const w = 2208;
  const h = 64;
  return paint(w, h, (ctx) => {
    ctx.fillStyle = '#dfe8f4';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#b99a55';
    for (const y of [4, h - 8]) ctx.fillRect(0, y, w, 4);
    ctx.fillStyle = '#10265c';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // long quotations shrink to stay clear of the arch feet
    let size = 46;
    do {
      ctx.font = `bold ${size}px Georgia, "Times New Roman", serif`;
      size -= 1;
    } while (ctx.measureText(text).width > w * 0.86);
    ctx.fillText(text, w / 2, h / 2 + 2);
    const half = ctx.measureText(text).width / 2;
    for (let x = half + 40; x < w / 2; x += 40) {
      for (const s of [-1, 1]) ctx.fillRect(w / 2 + s * x - 4, h / 2 - 4, 8, 8);
    }
  });
}

/** Silver scrollwork for the pendentives, one mirrored vine tile. */
function paintScrolls() {
  const big = paint(256, 256, (ctx) => {
    ctx.fillStyle = '#2a4f8f';
    ctx.fillRect(0, 0, 256, 256);
    ctx.lineCap = 'round';
    const spiral = (cx, cy, r, turn, dir) => {
      ctx.beginPath();
      for (let i = 0; i <= 60; i += 1) {
        const t = i / 60;
        const a = turn + dir * t * Math.PI * 3.2;
        const rr = r * (1 - t * 0.86);
        ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
      }
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.16, 0, Math.PI * 2);
      ctx.fill();
    };
    // a dark pass first, shifted down-right, reads as the relief shadow
    for (const [stroke, dots, width, shift] of [['#142f68', '#142f68', 13, 4], ['#c3d6ec', '#e6cb87', 8, 0]]) {
      ctx.strokeStyle = stroke;
      ctx.fillStyle = dots;
      ctx.lineWidth = width;
      for (const mirrored of [false, true]) {
        ctx.save();
        ctx.translate(shift, shift);
        if (mirrored) {
          ctx.translate(256, 0);
          ctx.scale(-1, 1);
        }
        spiral(64, 64, 50, Math.PI * 0.5, 1);
        spiral(64, 192, 50, -Math.PI * 0.5, -1);
        ctx.beginPath();
        ctx.moveTo(64, 114);
        ctx.lineTo(128, 128);
        ctx.lineTo(64, 142);
        ctx.stroke();
        ctx.restore();
      }
    }
  });
  return paint(64, 64, (ctx) => ctx.drawImage(big, 0, 0, 64, 64));
}

/** One sixteenth of the shell, v running up from the cornice. Returns [colour, glow] canvases. */
function paintShell() {
  const w = 72;
  const h = 160;
  const draw = (glow) => paint(w, h, (ctx) => {
    ctx.fillStyle = glow ? '#8fa9cc' : '#e4ecf6';
    ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, glow ? ['#86a1c6', '#9ab2d3'] : ['#d6e1ef', '#eef3fa'], 0.35, 17);
    const y = (v) => Math.round(h * (1 - v)); // canvas rows run downwards
    // window: gilt frame, blue reveal, then the blazing pane with thin leading
    const arch = (inset, color) => {
      ctx.fillStyle = color;
      const half = 11 - inset;
      const top = y(0.70) + inset;
      const bottom = y(0.12) - inset;
      for (let r = 0; r < half; r += 1) {
        const span = Math.round(Math.sqrt(half * half - (half - r - 0.5) ** 2));
        ctx.fillRect(w / 2 - span, top + r, span * 2, 1);
      }
      ctx.fillRect(w / 2 - half, top + half, half * 2, bottom - top - half);
    };
    arch(-2, glow ? '#4a5a78' : '#d3b46e');
    arch(0, glow ? '#22407c' : '#2d5296');
    arch(3, '#ffffff');
    ctx.fillStyle = glow ? '#7fa8e0' : '#5f8fd0';
    ctx.fillRect(w / 2 - 1, y(0.66), 1, y(0.13) - y(0.66));
    for (let v = 0.20; v < 0.64; v += 0.09) ctx.fillRect(w / 2 - 8, y(v), 16, 1);
    // pilaster strips between the windows, gilt courses, and a small star under the cap
    ctx.fillStyle = glow ? '#6f8cb8' : '#a9c0de';
    ctx.fillRect(0, 0, 2, h);
    ctx.fillRect(w - 2, 0, 2, h);
    ctx.fillStyle = glow ? '#b08f4e' : '#d3b46e';
    for (const v of [0.05, 0.80, 0.95]) ctx.fillRect(0, y(v), w, 2);
    ctx.fillRect(w / 2 - 5, y(0.875), 10, 1);
    ctx.fillRect(w / 2 - 1, y(0.905), 1, 9);
  });
  return [draw(false), draw(true)];
}

/** Gold lettering on a navy plate. */
export function paintPlate(text, width = 320) {
  return paint(width, 48, (ctx, w, h) => {
    ctx.fillStyle = '#0a1638';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d3b46e';
    ctx.fillRect(0, 0, w, 4);
    ctx.fillRect(0, h - 4, w, 4);
    ctx.fillStyle = '#f3dfae';
    ctx.font = 'bold 34px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 2, w - 20);
  });
}

/** Painted surface that glows a little by itself. This is daylight from the windows, and it keeps
 *  the paint readable in the dark look-up beat of the intro. */
export function paintedMaterial(map, glow, glowMap = map) {
  return new THREE.MeshStandardMaterial({
    map,
    emissive: '#ffffff',
    emissiveMap: glowMap,
    emissiveIntensity: glow,
    roughness: 0.86,
    envMapIntensity: 0.4,
    side: THREE.DoubleSide,
  });
}

// ---------------------------------------------------------------------------
export function createDomeComponent(textures, mats) {
  const group = new THREE.Group();
  group.name = 'philosophers-dome';
  const center = new THREE.Vector3(0, SPRING_Y, CZ);
  const stone = [];
  const gold = [];

  const painted = (label, canvas, glow, { glowCanvas = null, pixel = true } = {}) => {
    const map = textures.register(label, canvas, { pixel });
    return paintedMaterial(map, glow, glowCanvas ? textures.register(`${label}-glow`, glowCanvas) : map);
  };
  const add = (geo, material, name) => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    group.add(mesh);
  };

  // ---- medallions ----
  const atlas = new THREE.TextureLoader().load(PHILOSOPHER_ATLAS_URL);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.magFilter = THREE.NearestFilter;
  const portraitMat = new THREE.MeshStandardMaterial({
    map: atlas, emissive: '#ffffff', emissiveMap: atlas, emissiveIntensity: 0.62, roughness: 0.9, envMapIntensity: 0.3,
  });
  const portraits = [];
  const nameplates = [];
  const frame = new THREE.Matrix4();

  /** Round portrait at `pos` facing along `normal`, upright, in a gilt frame with a nameplate. */
  function addMedallion(figure, pos, normal, radius) {
    const right = new THREE.Vector3().crossVectors(UP, normal).normalize();
    const up = new THREE.Vector3().crossVectors(normal, right);
    frame.makeBasis(right, up, normal).setPosition(pos);
    const { names, columns, rows } = PHILOSOPHER_ATLAS;
    const index = names.indexOf(figure);
    const col = index % columns;
    const row = Math.floor(index / columns);
    const disc = new THREE.CircleGeometry(radius, 48);
    const uv = disc.attributes.uv;
    for (let i = 0; i < uv.count; i += 1) {
      uv.setXY(i, (col + 0.01 + uv.getX(i) * 0.98) / columns, 1 - (row + 0.99 - uv.getY(i) * 0.98) / rows);
    }
    portraits.push(disc.applyMatrix4(frame));
    gold.push(new THREE.TorusGeometry(radius * 1.03, radius * 0.055, 8, 56).applyMatrix4(frame));
    stone.push(new THREE.TorusGeometry(radius * 1.13, radius * 0.05, 8, 56).applyMatrix4(frame));
    const plate = new THREE.PlaneGeometry(radius * 1.5, radius * 0.225);
    plate.translate(0, -radius * 0.98, radius * 0.09);
    nameplates.push([figure, plate.applyMatrix4(frame)]);
  }

  // ---- painted arches, with their inscribed faces ----
  const bandGeos = [];
  ARCHES.forEach((arch, i) => {
    const out = new THREE.Vector3(...arch.out);
    const right = new THREE.Vector3().crossVectors(out, UP);
    const inward = out.clone().negate();
    const at = (theta, radius, depth) => center.clone()
      .addScaledVector(right, Math.cos(theta) * radius)
      .addScaledVector(UP, Math.sin(theta) * radius)
      .addScaledVector(out, HALF + depth);
    const axisAt = (depth) => center.clone().addScaledVector(out, HALF + depth);

    bandGeos.push(surface(64, 1, (u, v) => [at(Math.PI * (1 - u), ARCH_R, v * BAND), u, v]));
    add(
      surface(64, 1, (u, v) => [at(Math.PI * (1 - u), ARCH_R + v * (HALF - ARCH_R), 0), u, v]),
      painted(`dome-inscription-${i}`, paintInscription(arch.text), 0.62, { pixel: false }),
      `dome-inscription-${i}`
    );
    // gilt edge where the soffit turns into the face
    const edge = new THREE.TorusGeometry(ARCH_R, 0.07, 6, 72, Math.PI);
    gold.push(edge.applyMatrix4(frame.makeBasis(right, UP, inward).setPosition(axisAt(0))));

    arch.figures.forEach((figure, side) => {
      const theta = side ? MEDALLION_FOOT : Math.PI - MEDALLION_FOOT;
      const pos = at(theta, ARCH_R - 0.07, BAND * 0.5);
      addMedallion(figure, pos, axisAt(BAND * 0.5).sub(pos).normalize(), 0.80);
    });

    // impost blocks under the arch feet
    for (const s of [-1, 1]) {
      const foot = axisAt(BAND * 0.5).addScaledVector(right, s * (ARCH_R + 0.4));
      const [w, d] = arch.out[0] ? [BAND, 1] : [1, BAND];
      stone.push(xform(new THREE.BoxGeometry(w + 0.1, 0.42, d + 0.1), [foot.x, SPRING_Y - 0.16, foot.z]));
      gold.push(xform(new THREE.BoxGeometry(w + 0.2, 0.09, d + 0.2), [foot.x, SPRING_Y + 0.05, foot.z]));
    }

    // back face, stepping up from the soffit to the barrel vault behind it
    stone.push(surface(64, 1, (u, v) => {
      const r = THREE.MathUtils.lerp(ARCH_R, HALF + 0.1, v);
      return [at(Math.PI * (1 - u), r, BAND), u * 9, v * 0.3];
    }));
  });
  add(mergeClean(bandGeos), painted('dome-arch-band', paintArchBand(), 0.50), 'dome-painted-arches');

  // ---- pendentives: the corner pieces of one sphere ----
  const pendentiveGeos = PENDENTIVES.map(({ x, z }) => surface(28, 18, (u, v) => {
    const a = u * Math.PI * 0.5;
    const low = Math.acos(Math.min(1, Math.SQRT1_2 / Math.max(Math.cos(a), Math.sin(a))));
    const e = THREE.MathUtils.lerp(low, Math.PI * 0.25, v);
    const pos = new THREE.Vector3(x * Math.cos(e) * Math.cos(a), Math.sin(e), z * Math.cos(e) * Math.sin(a));
    return [pos.multiplyScalar(SPHERE_R).add(center), (a - Math.PI * 0.25) * 4.4, e * 5.2];
  }));
  add(mergeClean(pendentiveGeos), painted('dome-scrolls', paintScrolls(), 0.44), 'dome-pendentives');
  for (const { x, z, figure } of PENDENTIVES) {
    const dir = new THREE.Vector3(x, 1, z).normalize();
    addMedallion(figure, center.clone().addScaledVector(dir, SPHERE_R - 0.16), dir.clone().negate(), 1.72);
  }

  // ---- cornice ring, shell and sky cap ----
  const ring = (radius, tube, y, list) => {
    list.push(xform(new THREE.TorusGeometry(radius, tube, 8, 96), [0, y, CZ], [Math.PI / 2, 0, 0]));
  };
  ring(HALF - 0.02, 0.20, CORNICE_Y + 0.05, stone);
  ring(HALF - 0.16, 0.08, CORNICE_Y + 0.28, gold);
  ring(SHELL_R + 0.02, 0.17, SHELL_Y - 0.12, stone);
  const collar = new THREE.CylinderGeometry(SHELL_R + 0.05, HALF, SHELL_Y - CORNICE_Y, 96, 1, true);
  stone.push(collar.translate(0, (CORNICE_Y + SHELL_Y) * 0.5, CZ));

  const shellPoint = (u, phi) => {
    const a = u * Math.PI * 2;
    const r = SHELL_R * Math.cos(phi);
    return new THREE.Vector3(Math.sin(a) * r, SHELL_Y + SHELL_RISE * Math.sin(phi), CZ - Math.cos(a) * r);
  };
  const [shellPaint, shellGlow] = paintShell();
  add(
    surface(96, 16, (u, v) => [shellPoint(u, v * CAP_PHI), u * WINDOWS + 0.5, v]),
    painted('dome-shell', shellPaint, 1.05, { glowCanvas: shellGlow }),
    'dome-shell'
  );
  // Nebula cap: the sky shader reads uv as metres, so lay the pixel grid flat over the cap. The
  // offset picks a violet stretch of the pattern; straight above the nave axis it is nearly black.
  add(surface(64, 14, (u, v) => {
    const pos = shellPoint(u, THREE.MathUtils.lerp(CAP_PHI, Math.PI * 0.5, v));
    return [pos, pos.x + 24, pos.z - CZ - 10.5];
  }), mats.navyWebMat, 'dome-sky-cap');
  const capR = SHELL_R * Math.cos(CAP_PHI);
  const capY = SHELL_Y + SHELL_RISE * Math.sin(CAP_PHI);
  ring(capR - 0.03, 0.12, capY, gold);
  for (let i = 0; i < 64; i += 1) {
    const a = (i / 64) * Math.PI * 2;
    const bead = new THREE.SphereGeometry(0.13, 8, 6);
    gold.push(bead.translate(Math.cos(a) * (capR + 0.17), capY - 0.24, CZ + Math.sin(a) * (capR + 0.17)));
  }

  // ---- merged meshes ----
  const stoneMat = mats.whiteMarbleMat.clone();
  stoneMat.map = textures.carraraMarble('carrara-main', [1, 1], 101);
  stoneMat.color.set('#b9cbe6');
  stoneMat.emissive.set('#2c4b86');
  stoneMat.emissiveIntensity = 0.55;
  stoneMat.side = THREE.DoubleSide;
  const goldMat = mats.paleGoldMat.clone();
  goldMat.emissive.set('#8a6a2c');
  goldMat.emissiveIntensity = 0.55;
  add(mergeClean(stone), stoneMat, 'dome-stone');
  add(mergeClean(gold), goldMat, 'dome-gilding');
  add(mergeClean(portraits), portraitMat, 'dome-philosophers');
  for (const [figure, geo] of nameplates) {
    add(geo, painted(`dome-name-${figure}`, paintPlate(NAMES[figure]), 0.7, { pixel: false }), `dome-name-${figure}`);
  }

  const wireframeMesh = new THREE.LineSegments(
    buildOrderedWireframe(mergeClean([...bandGeos, ...pendentiveGeos, ...stone]), 31, SPRING_Y, 35.2, 0, 0.5),
    mats.wireframeLineMat
  );
  wireframeMesh.name = 'domeWireframe';

  return { group, wireframeMesh };
}
