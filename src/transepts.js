import * as THREE from 'three';
import { applyWorldPlanarUVs, buildOrderedWireframe, mergeClean, xform } from './geo.js';
import { BAND, CZ, HALF, SPRING_Y, lancetPath, noise, paint, paintedMaterial, paintPlate, surface } from './dome.js';
import { MURALS } from './muralData.js';

/**
 * The two arms of the cross. The side arches of the dome open into barrel-vaulted transepts as wide
 * as the nave: a mural with tall windows above it on each end wall, two lancets in each side wall,
 * and a passage back into the aisles beside every crossing pier.
 *
 * The plan is symmetric about the dome centre, so everything is built once for the east arm and
 * turned half a circle for the west arm. Local frame: x as in the world, z measured from CZ.
 */
export const TRANSEPT_END_X = 26; // inner face of the end walls
export const PIER_IN = HALF - 0.8; // crossing piers fill x and z from here ...
export const PIER_OUT = HALF + BAND; // ... to here, measured from the dome centre
const WALL = 0.6;
const PASSAGE = { x: 12.3, width: 1.7, height: 6.2 };
const END_WINDOWS = [[0, 10.2, 3.0, 11.0], [-4.9, 10.2, 2.4, 8.6], [4.9, 10.2, 2.4, 8.6]]; // centre, sill, width, height
const SIDE_WINDOWS = [[17.2, 3.6, 2.2, 9.5], [22.4, 3.6, 2.2, 9.5]];

const RIBS = [14.7, 19.8]; // painted transverse arches, on the wall shafts between the windows
const RIB_HALF = 0.5;
const COFFERS_AROUND = 15; // odd, so one row runs along the crown
const COFFER_DEPTH = 0.42;

const UP = new THREE.Vector3(0, 1, 0);

function paintGlass() {
  return paint(32, 64, (ctx, w, h) => {
    const rand = noise(907);
    const tones = ['#f4faff', '#e2f0fd', '#cfe5fb', '#b4d4f6', '#ffffff'];
    const accents = ['#4f86d8', '#2b5cb4', '#e6c676', '#7fb6e6'];
    for (let y = 0; y < h; y += 8) {
      for (let x = 0; x < w; x += 8) {
        ctx.fillStyle = rand() < 0.2 ? accents[Math.floor(rand() * 4)] : tones[Math.floor(rand() * 5)];
        ctx.fillRect(x, y, 8, 8);
      }
    }
    ctx.fillStyle = '#16305f';
    for (let y = 0; y < h; y += 8) ctx.fillRect(0, y, w, 1);
    for (let x = 0; x < w; x += 8) ctx.fillRect(x, 0, 1, h);
  });
}

/** Two ceiling coffers side by side: ivory frame, stepped reveal, lapis field with a gilt rosette or
 *  a silver cross. */
function paintCoffers() {
  const S = 40;
  return paint(S * 2, S, (ctx) => {
    const rand = noise(311);
    const square = (x, inset, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(x + inset, inset, S - inset * 2, S - inset * 2);
    };
    for (const cell of [0, 1]) {
      const x0 = cell * S;
      square(x0, 0, '#e4ecf6');
      for (let i = 0; i < 260; i += 1) {
        ctx.fillStyle = rand() < 0.5 ? '#d6e1ef' : '#eef3fa';
        ctx.fillRect(x0 + Math.floor(rand() * S), Math.floor(rand() * S), 1, 1);
      }
      square(x0, 3, '#d3b46e');
      square(x0, 4, '#e4ecf6');
      square(x0, 5, '#b9cde8');
      square(x0, 7, '#e8c77a');
      square(x0, 8, '#1b3f86');
      square(x0, 9, '#2a5cb4');
      for (let y = 0; y < 20; y += 1) {
        for (let x = 0; x < 20; x += 1) {
          const ax = Math.abs(x - 9.5);
          const ay = Math.abs(y - 9.5);
          const near = Math.min(ax, ay);
          const far = Math.max(ax, ay);
          const r = Math.hypot(ax, ay);
          let color = null;
          if (cell === 0) {
            const petal = 5.4 + 2.6 * Math.cos(8 * Math.atan2(ay, ax));
            if (r < petal) color = r > petal - 1.3 ? '#b99a55' : '#ecd08a';
            if (r < 2.6) color = r < 1.5 ? '#fff3cf' : '#a98443';
          } else {
            if ((near < 1 && far < 8) || (near < 2 && far > 5 && far < 7)) color = '#f1f6fc';
            if (r < 2.3) color = '#e8c77a';
            if (near === far && far > 3 && far < 6) color = '#8fb4e4';
          }
          if (!color) continue;
          ctx.fillStyle = color;
          ctx.fillRect(x0 + 10 + x, 10 + y, 1, 1);
        }
      }
    }
  });
}

/** Navy band for the transverse arches, the little sister of the big dome arches. */
function paintRibBand() {
  return paint(48, 25, (ctx, w, h) => {
    const rand = noise(77);
    const tones = ['#0d2050', '#122a63', '#18367a', '#0f2558'];
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        ctx.fillStyle = tones[Math.floor(rand() * 4)];
        ctx.fillRect(x, y, 1, 1);
      }
    }
    ctx.fillStyle = '#dfe8f4';
    for (const y of [0, h - 2]) ctx.fillRect(0, y, w, 2);
    ctx.fillStyle = '#d3b46e';
    for (const y of [2, h - 3]) ctx.fillRect(0, y, w, 1);
    ctx.fillStyle = '#f1f6fc'; // cross
    ctx.fillRect(12, 6, 1, 13);
    ctx.fillRect(6, 12, 13, 1);
    for (const y of [7, 17]) ctx.fillRect(11, y, 3, 1);
    for (const x of [7, 17]) ctx.fillRect(x, 11, 1, 3);
    ctx.fillStyle = '#e8c77a';
    ctx.fillRect(11, 11, 3, 3);
    for (let i = -4; i <= 4; i += 1) { // lozenge
      const half = 4 - Math.abs(i);
      ctx.fillRect(36 + i, 12 - half, 1, half * 2 + 1);
    }
    ctx.fillStyle = '#122a63';
    ctx.fillRect(35, 11, 3, 3);
  });
}

/** Matrix for a wall whose drawing plane is seen from inside: x right, y up, z towards the room. */
function wallFrame(out, distance) {
  const right = new THREE.Vector3().crossVectors(out, UP);
  return new THREE.Matrix4().makeBasis(right, UP, out.clone().negate()).setPosition(out.clone().multiplyScalar(distance));
}

function buildArm() {
  const stone = [];
  const gold = [];
  const glass = [];
  const box = (list, w, h, d, x, y, z) => {
    const geo = xform(new THREE.BoxGeometry(w, h, d), [x, y, z]);
    list.push(applyWorldPlanarUVs(geo, 0.32, 0.32));
  };
  const cylinder = (list, r, h, x, y, z, rot = [0, 0, 0]) => {
    list.push(xform(new THREE.CylinderGeometry(r, r, h, 10), [x, y, z], rot));
  };

  /** Extrude a wall drawing away from the room, glaze its windows and trim them with a moulding. */
  function addWall(shape, windows, frame, depth, back = 0) {
    for (const [cx, sill, w, h] of windows) {
      shape.holes.push(lancetPath(THREE.Path, cx, sill, w, h));
      const pane = new THREE.ShapeGeometry(lancetPath(THREE.Shape, cx, sill, w, h), 12);
      const uv = pane.attributes.uv;
      for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) / 1.8, uv.getY(i) / 3.6);
      glass.push(pane.translate(0, 0, -depth * 0.8).applyMatrix4(frame));
      const outline = lancetPath(THREE.Path, cx, sill, w + 0.2, h + 0.14).getPoints(10)
        .map((p) => new THREE.Vector3(p.x, p.y, 0.02));
      const moulding = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(outline, false, 'catmullrom', 0), 90, 0.1, 6);
      stone.push(moulding.applyMatrix4(frame));
      const sillBox = new THREE.BoxGeometry(w + 0.7, 0.16, 0.36).translate(cx, sill - 0.1, 0.1);
      stone.push(sillBox.applyMatrix4(frame));
    }
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 40 });
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * 0.32, uv.getY(i) * 0.32);
    stone.push(geo.translate(0, 0, -depth - back).applyMatrix4(frame));
  }

  // ---- end wall ----
  const endFrame = wallFrame(new THREE.Vector3(1, 0, 0), TRANSEPT_END_X);
  const end = new THREE.Shape();
  end.moveTo(-HALF - WALL, 0);
  end.lineTo(HALF + WALL, 0);
  end.lineTo(HALF + WALL, SPRING_Y);
  end.absarc(0, SPRING_Y, HALF + WALL, 0, Math.PI, false);
  end.closePath();
  addWall(end, END_WINDOWS, endFrame, 0.7);
  for (const [y, h, d] of [[0.35, 0.7, 0.5], [9.2, 0.3, 0.5]]) box(stone, d, h, HALF * 2, TRANSEPT_END_X - d / 2, y, 0);
  box(gold, 0.56, 0.06, HALF * 2, TRANSEPT_END_X - 0.27, 9.38, 0);

  // ---- side walls, with the passage and the thick wall that ends each aisle ----
  for (const s of [-1, 1]) {
    const frame = wallFrame(new THREE.Vector3(0, 0, s), HALF);
    // seen from inside, world x runs right to left on the south wall
    const flip = -s;
    const outline = (x0, x1) => {
      const shape = new THREE.Shape();
      const [a, b] = flip > 0 ? [x0, x1] : [-x1, -x0];
      shape.moveTo(a, 0);
      shape.lineTo(b, 0);
      shape.lineTo(b, SPRING_Y);
      shape.lineTo(a, SPRING_Y);
      shape.closePath();
      shape.holes.push(lancetPath(THREE.Path, PASSAGE.x * flip, 0.01, PASSAGE.width, PASSAGE.height));
      return shape;
    };
    addWall(outline(PIER_OUT, TRANSEPT_END_X + 0.7), SIDE_WINDOWS.map(([x, ...rest]) => [x * flip, ...rest]), frame, WALL);
    addWall(outline(PIER_OUT, 13.96), [], frame, BAND - WALL, WALL);

    const length = TRANSEPT_END_X - PIER_OUT;
    const mid = (TRANSEPT_END_X + PIER_OUT) / 2;
    box(stone, length, 0.36, 0.44, mid, SPRING_Y, s * (HALF - 0.1));
    box(gold, length, 0.07, 0.5, mid, SPRING_Y + 0.2, s * (HALF - 0.1));
    box(stone, TRANSEPT_END_X - 13.4, 0.7, 0.3, (TRANSEPT_END_X + 13.4) / 2, 0.35, s * (HALF - 0.1));
    // wall shafts under the vault ribs
    for (const x of [...RIBS, 25.7]) {
      cylinder(stone, 0.2, SPRING_Y - 0.2, x, SPRING_Y / 2, s * (HALF - 0.12));
      for (const y of [0.9, 14.9]) cylinder(gold, 0.25, 0.12, x, y, s * (HALF - 0.12));
    }

    // ---- crossing pier: one mass under the feet of two arches ----
    const c = (PIER_IN + PIER_OUT) / 2;
    const w = PIER_OUT - PIER_IN;
    box(stone, w, SPRING_Y - 0.3, w, c, (SPRING_Y - 0.3) / 2, s * c);
    box(stone, w + 0.36, 0.9, w + 0.36, c, 0.45, s * c);
    for (const y of [7.2, 10.3]) box(stone, w + 0.22, 0.24, w + 0.22, c, y, s * c);
    for (const y of [0.95, 7.36, 10.46]) box(gold, w + 0.26, 0.06, w + 0.26, c, y, s * c);
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1]]) {
      cylinder(stone, 0.17, SPRING_Y - 0.3, c + (dx * w) / 2, (SPRING_Y - 0.3) / 2, s * (c + (dz * w) / 2));
    }
  }

  // ---- coffered barrel vault, in the ivory, lapis and gold of the dome ----
  const onVault = (x, a, r) => new THREE.Vector3(x, SPRING_Y + Math.cos(a) * r, Math.sin(a) * r);
  const coffers = [];
  const steps = [0, 0.125, 0.2, 0.8, 0.875, 1]; // frame, reveal, field
  const edges = [PIER_OUT, ...RIBS.flatMap((x) => [x - RIB_HALF, x + RIB_HALF]), TRANSEPT_END_X];
  for (let bay = 0; bay < edges.length; bay += 2) {
    const [x0, x1] = [edges[bay], edges[bay + 1]];
    const count = Math.round((x1 - x0) / ((Math.PI * HALF) / COFFERS_AROUND));
    for (let i = 0; i < count; i += 1) {
      for (let j = 0; j < COFFERS_AROUND; j += 1) {
        const cell = surface(5, 5, (u, v) => {
          const [s, t] = [steps[Math.round(u * 5)], steps[Math.round(v * 5)]];
          const deep = Math.min(s, 1 - s, t, 1 - t) > 0.19 ? COFFER_DEPTH : 0;
          const a = ((j + s) / COFFERS_AROUND - 0.5) * Math.PI;
          return [onVault(x0 + ((i + t) / count) * (x1 - x0), a, HALF + deep), (((i + j) % 2) + s) / 2, t];
        });
        coffers.push(cell.index ? cell.toNonIndexed() : cell);
      }
    }
  }
  const vault = mergeClean(coffers);
  vault.computeVertexNormals(); // crisp edges

  const bands = [];
  for (const x of RIBS) {
    const low = HALF - 0.24;
    const strip = (xa, ra, xb, rb) => surface(64, 1, (u, v) => {
      const a = (u - 0.5) * Math.PI;
      return [onVault(THREE.MathUtils.lerp(xa, xb, v), a, THREE.MathUtils.lerp(ra, rb, v)), u * 15, v];
    });
    bands.push(strip(x - RIB_HALF, low, x + RIB_HALF, low));
    for (const s of [-1, 1]) stone.push(strip(x + s * RIB_HALF, low, x + s * RIB_HALF, HALF + 0.02));
  }
  for (const x of [PIER_OUT + 0.12, TRANSEPT_END_X - 0.12]) {
    stone.push(xform(new THREE.TorusGeometry(HALF, 0.16, 7, 64, Math.PI), [x, SPRING_Y, 0], [0, Math.PI / 2, 0]));
  }

  return { stone, gold, glass, vault, bands, endFrame };
}

export function createTranseptsComponent(textures, mats) {
  const group = new THREE.Group();
  group.name = 'transepts';
  const add = (geo, material, name, shadows = false) => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    group.add(mesh);
  };

  const arm = buildArm();
  const toWorld = [0, Math.PI].map((turn) => new THREE.Matrix4().makeRotationY(turn).setPosition(0, 0, CZ));
  const both = (geos) => {
    const merged = mergeClean(geos);
    return mergeClean(toWorld.map((m) => merged.clone().applyMatrix4(m)));
  };

  const stoneMat = mats.whiteMarbleMat.clone();
  stoneMat.side = THREE.DoubleSide;
  const stoneGeo = both(arm.stone);
  add(stoneGeo, stoneMat, 'transept-stone', true);
  add(both(arm.gold), mats.paleGoldMat, 'transept-gilding');
  add(both([arm.vault]), paintedMaterial(textures.register('transept-coffers', paintCoffers()), 0.62), 'transept-coffers');
  add(both(arm.bands), paintedMaterial(textures.register('transept-ribs', paintRibBand()), 0.5), 'transept-ribs');
  add(both(arm.glass), paintedMaterial(textures.register('lattice-glass', paintGlass()), 1.25), 'transept-glass');

  // chequered floor from the nave to the end wall, laid over the aisle paving
  const depth = TRANSEPT_END_X - HALF;
  const floorMat = mats.naveInlayMat.clone();
  floorMat.map = mats.naveInlayMat.map.clone();
  floorMat.map.repeat.set(depth / 4.8, (HALF * 2) / 4.8);
  const floor = new THREE.PlaneGeometry(depth, HALF * 2).rotateX(-Math.PI / 2).translate(HALF + depth / 2, 0.015, 0);
  add(both([floor]), floorMat, 'transept-floor', true);

  // ---- murals: east arm first, then west ----
  // metal alone goes black on an unlit wall, so the frames glow a little like the paint does
  const frameMat = mats.paleGoldMat.clone();
  frameMat.emissive.set('#C9A961');
  frameMat.emissiveIntensity = 0.35;
  MURALS.forEach((mural, i) => {
    const height = 5.7;
    const width = (height * mural.width) / mural.height;
    const place = toWorld[i].clone().multiply(arm.endFrame);
    const y = 5.35;
    const map = new THREE.TextureLoader().load(mural.url);
    map.colorSpace = THREE.SRGBColorSpace;
    map.magFilter = THREE.NearestFilter;
    const name = `mural-${mural.name}`;
    add(new THREE.PlaneGeometry(width, height).translate(0, y, 0.06).applyMatrix4(place), paintedMaterial(map, 0.6), name);
    const frame = [];
    for (const s of [-1, 1]) {
      frame.push(new THREE.BoxGeometry(width + 0.5, 0.25, 0.22).translate(0, y + (s * (height + 0.25)) / 2, 0.08));
      frame.push(new THREE.BoxGeometry(0.25, height, 0.22).translate((s * (width + 0.25)) / 2, y, 0.08));
    }
    add(mergeClean(frame).applyMatrix4(place), frameMat, `${name}-frame`);
    const plate = new THREE.PlaneGeometry(5.6, 0.56).translate(0, y - height / 2 - 0.62, 0.1).applyMatrix4(place);
    const plateMap = textures.register(`${name}-title`, paintPlate(mural.title, 480), { pixel: false });
    add(plate, paintedMaterial(plateMap, 0.7), `${name}-title`);
  });

  const wireframeMesh = new THREE.LineSegments(
    buildOrderedWireframe(stoneGeo, 31, 0, 25, 0.1, 0.9),
    mats.wireframeLineMat
  );
  wireframeMesh.name = 'transeptsWireframe';
  return { group, wireframeMesh };
}
