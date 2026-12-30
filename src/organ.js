import * as THREE from 'three';
import { paint } from './dome.js';
import { applyWorldPlanarUVs, buildOrderedWireframe, mergeClean, xform } from './geo.js';

/**
 * One organ across the whole south gallery: a single case with one console in the middle. The front
 * is low under the rose window and climbs on both sides, so its cornice runs concentric with the
 * window, and ends in two tall pedal towers.
 */
const DECK_Y = 9.2;
const SHELF_Y = 10.95; // the pipes stand here, on top of the lower case
const FRONT_Z = 26.72; // pipe flats
const BACK_Z = 27.46;
const ROSE_Y = 17.6;
const CORNICE_R = 4.12; // clear of the rose window's stone ring
const HALF_WIDTH = 7.95;
const CONSOLE_HALF = 1.25;

// half-round towers: centre, radius, height of the pipes, number of pipes
const TOWERS = [
  { x: 0, r: 0.72, top: 12.75, pipes: 7 },
  { x: 4.6, r: 0.70, top: 16.9, pipes: 7 },
  { x: 7.15, r: 0.76, top: 19.2, pipes: 7 },
];
const underRose = (x) => ROSE_Y - Math.sqrt(Math.max(0, CORNICE_R ** 2 - x * x));
// flats between the towers: from, to, cornice height at x, number of pipes
const FLATS = [
  { x0: 0.78, x1: 3.82, top: underRose, pipes: 13 },
  { x0: 5.36, x1: 6.34, top: () => 16.2, pipes: 5 },
];

/** Polished tin in pixel steps: one turn of a pipe, brightest a little left of the front. */
function paintPipe() {
  const tones = ['#1a2538', '#2b3a54', '#4d6180', '#8397b2', '#c3d0e0', '#f4f8fd', '#d5dfeb', '#9fb0c6', '#687c99', '#3a4b68', '#22304a'];
  return paint(32, 1, (ctx, w) => {
    for (let x = 0; x < w; x += 1) {
      // only the half towards the nave is ever seen: u from 0.25 to 0.75
      const f = (x + 0.5) / w * 2 - 0.5;
      ctx.fillStyle = tones[Math.max(0, Math.min(10, Math.floor(f * 11)))];
      ctx.fillRect(x, 0, 1, 1);
    }
  });
}

export function createOrganComponent(mats, textures) {
  const group = new THREE.Group();
  group.name = 'organ';
  const ivoryGeos = [];
  const goldGeos = [];
  const tinGeos = [];
  const navyGeos = [];

  function box(bucket, size, position, rotation) {
    const geo = new THREE.BoxGeometry(...size);
    xform(geo, position, rotation);
    applyWorldPlanarUVs(geo, 0.45, 0.45);
    bucket.push(geo);
  }

  function round(bucket, rTop, rBottom, height, position, segments = 20) {
    bucket.push(xform(new THREE.CylinderGeometry(rTop, rBottom, height, segments), position));
  }

  /** A speaking pipe: foot, body, and a gilt mouth turned towards `angle` (0 = the nave). */
  function pipe(x, z, top, radius, mouthY, angle = 0) {
    const foot = mouthY - SHELF_Y;
    round(tinGeos, radius, radius * 0.35, foot, [x, SHELF_Y + foot / 2, z], 10);
    round(tinGeos, radius, radius, top - mouthY, [x, (mouthY + top) / 2, z], 10);
    const reach = radius + 0.005;
    box(goldGeos, [radius * 1.2, radius * 1.9, 0.03],
      [x + Math.sin(angle) * reach, mouthY + radius, z - Math.cos(angle) * reach], [0, -angle, 0]);
  }

  for (const side of [-1, 1]) {
    for (const tower of TOWERS) {
      if (tower.x === 0 && side > 0) continue; // the middle tower stands once
      const cx = side * tower.x;
      const cz = FRONT_Z + 0.24;
      const spread = Math.PI * 0.42;
      for (let i = 0; i < tower.pipes; i += 1) {
        const f = (i / (tower.pipes - 1)) * 2 - 1;
        const angle = f * spread;
        const ring = tower.r - 0.16;
        const radius = ((ring * spread) / (tower.pipes - 1)) * 0.94;
        pipe(cx + Math.sin(angle) * ring, cz - Math.cos(angle) * ring, tower.top, radius,
          SHELF_Y + 0.75 - Math.abs(f) * 0.32, angle);
      }
      // corbel below, crown above
      round(ivoryGeos, tower.r, 0.2, 0.85, [cx, SHELF_Y - 0.55, cz]);
      round(ivoryGeos, tower.r + 0.05, tower.r, 0.14, [cx, SHELF_Y - 0.06, cz]);
      round(goldGeos, tower.r + 0.07, tower.r + 0.07, 0.05, [cx, SHELF_Y + 0.03, cz]);
      round(goldGeos, tower.r + 0.02, tower.r + 0.02, 0.2, [cx, tower.top - 0.04, cz]);
      round(ivoryGeos, tower.r + 0.12, tower.r + 0.02, 0.24, [cx, tower.top + 0.16, cz]);
      round(goldGeos, tower.r + 0.14, tower.r + 0.14, 0.05, [cx, tower.top + 0.3, cz]);
      if (tower.x > 0) {
        round(ivoryGeos, 0.06, tower.r * 0.8, 0.85, [cx, tower.top + 0.74, cz], 8);
        goldGeos.push(new THREE.SphereGeometry(0.1, 10, 8).translate(cx, tower.top + 1.22, cz));
      }
    }

    for (const { x0, x1, top, pipes } of FLATS) {
      const pitch = (x1 - x0) / pipes;
      for (let i = 0; i < pipes; i += 1) {
        const x = x0 + (i + 0.5) * pitch;
        // mouths dip towards the middle of the flat
        const dip = Math.abs((i / (pipes - 1)) * 2 - 1);
        pipe(side * x, FRONT_Z, top(x) - 0.14, pitch * 0.46, SHELF_Y + 0.36 + dip * 0.3);
      }
      // cornice, following the top of the flat
      const steps = top === underRose ? 14 : 1;
      for (let i = 0; i < steps; i += 1) {
        const a = [x0 + ((x1 - x0) * i) / steps, 0];
        const b = [x0 + ((x1 - x0) * (i + 1)) / steps, 0];
        a[1] = top(a[0]);
        b[1] = top(b[0]);
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]) + 0.04;
        const tilt = side * Math.atan2(b[1] - a[1], b[0] - a[0]);
        const mid = [side * (a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
        box(ivoryGeos, [length, 0.2, 0.62], [mid[0], mid[1], FRONT_Z + 0.12], [0, 0, tilt]);
        box(goldGeos, [length, 0.06, 0.68], [mid[0], mid[1] - 0.1, FRONT_Z + 0.12], [0, 0, tilt]);
      }
    }

    // stiles between the sections
    for (const [x, top] of [[0.79, 13.4], [3.86, 17.0], [5.33, 17.0], [6.36, 19.3], [HALF_WIDTH, 19.3]]) {
      box(ivoryGeos, [0.12, top - SHELF_Y, 0.34], [side * x, (SHELF_Y + top) / 2, FRONT_Z + 0.16]);
      box(goldGeos, [0.17, 0.1, 0.4], [side * x, top, FRONT_Z + 0.16]);
    }

    // lower case: navy panels in gilt frames, left and right of the console
    const width = HALF_WIDTH - CONSOLE_HALF;
    const count = 5;
    for (let i = 0; i < count; i += 1) {
      const x = side * (CONSOLE_HALF + ((i + 0.5) * width) / count);
      box(goldGeos, [width / count - 0.26, 1.02, 0.05], [x, DECK_Y + 0.82, FRONT_Z - 0.2]);
      box(navyGeos, [width / count - 0.36, 0.92, 0.05], [x, DECK_Y + 0.82, FRONT_Z - 0.22]);
    }
  }

  // the case behind it all is one piece, wall to wall
  const caseHeight = SHELF_Y - DECK_Y;
  box(ivoryGeos, [HALF_WIDTH * 2, caseHeight, BACK_Z - FRONT_Z + 0.18], [0, DECK_Y + caseHeight / 2, (FRONT_Z - 0.18 + BACK_Z) / 2]);
  box(ivoryGeos, [HALF_WIDTH * 2 + 0.1, 0.2, 0.3], [0, DECK_Y + 0.1, FRONT_Z - 0.16]);
  box(goldGeos, [HALF_WIDTH * 2 + 0.06, 0.05, 0.5], [0, SHELF_Y + 0.01, FRONT_Z]);
  const back = new THREE.Shape();
  back.moveTo(-HALF_WIDTH, SHELF_Y);
  back.lineTo(HALF_WIDTH, SHELF_Y);
  const outline = [[HALF_WIDTH, 19.4], [6.36, 19.4], [6.36, 16.2], [5.32, 16.2], [5.32, 17.1], [3.86, 17.1]];
  for (let x = 3.82; x > 0; x -= 0.38) outline.push([x, underRose(x)]);
  for (const [x, y] of outline) back.lineTo(x, y);
  for (const [x, y] of outline.reverse()) back.lineTo(-x, y);
  back.closePath();
  navyGeos.push(new THREE.ExtrudeGeometry(back, { depth: BACK_Z - FRONT_Z - 0.26, bevelEnabled: false })
    .translate(0, 0, FRONT_Z + 0.26));

  // ---- console: three manuals, stop jambs, music desk, bench ----
  const deskZ = FRONT_Z - 0.42;
  box(ivoryGeos, [2.3, 0.78, 0.6], [0, DECK_Y + 0.39, deskZ]);
  box(goldGeos, [2.36, 0.04, 0.64], [0, DECK_Y + 0.79, deskZ]);
  for (let row = 0; row < 3; row += 1) {
    const y = DECK_Y + 0.85 + row * 0.1;
    const z = deskZ - 0.2 + row * 0.15;
    box(ivoryGeos, [1.5, 0.05, 0.16], [0, y, z]);
    for (let key = 0; key < 28; key += 1) {
      if ([2, 6].includes(key % 7)) continue; // no black key between E-F and B-C
      box(navyGeos, [0.03, 0.03, 0.09], [-0.7 + key * 0.0535, y + 0.035, z + 0.03]);
    }
  }
  for (const side of [-1, 1]) {
    box(navyGeos, [0.3, 0.55, 0.5], [side * 0.95, DECK_Y + 1.08, deskZ + 0.02]);
    for (let i = 0; i < 8; i += 1) {
      goldGeos.push(new THREE.SphereGeometry(0.032, 6, 5)
        .translate(side * (0.89 + (i % 2) * 0.12), DECK_Y + 0.92 + Math.floor(i / 2) * 0.12, deskZ - 0.25));
    }
    box(ivoryGeos, [0.1, 0.5, 0.34], [side * 0.62, DECK_Y + 0.25, deskZ - 0.85]);
  }
  box(goldGeos, [0.9, 0.5, 0.03], [0, DECK_Y + 1.42, deskZ + 0.2], [-0.2, 0, 0]);
  box(ivoryGeos, [0.8, 0.42, 0.03], [0, DECK_Y + 1.42, deskZ + 0.18], [-0.2, 0, 0]);
  box(navyGeos, [1.5, 0.09, 0.4], [0, DECK_Y + 0.54, deskZ - 0.85]);

  const ivoryGeo = mergeClean(ivoryGeos);
  const goldGeo = mergeClean(goldGeos);
  const tinGeo = mergeClean(tinGeos);
  const navyGeo = mergeClean(navyGeos);
  // No window reaches this wall, so the case carries a little light of its own
  const lit = (material, color, intensity) => {
    const own = material.clone();
    own.emissive.set(color);
    own.emissiveIntensity = intensity;
    return own;
  };
  const ivoryMesh = new THREE.Mesh(ivoryGeo, lit(mats.whiteMarbleMat, '#8c8f9c', 0.22));
  const goldMesh = new THREE.Mesh(goldGeo, lit(mats.paleGoldMat, '#C9A961', 0.3));
  const pipeMap = textures.register('organ-pipe', paintPipe());
  const tinMat = new THREE.MeshStandardMaterial({
    map: pipeMap, emissive: '#ffffff', emissiveMap: pipeMap, emissiveIntensity: 0.42, roughness: 0.5, metalness: 0.2,
  });
  const tinMesh = new THREE.Mesh(tinGeo, tinMat);
  const navyMesh = new THREE.Mesh(navyGeo, lit(mats.navyStoneMat, '#173a80', 0.45));
  ivoryMesh.receiveShadow = true;
  tinMesh.receiveShadow = true;
  group.add(navyMesh, ivoryMesh, goldMesh, tinMesh);
  const wireframeMesh = new THREE.LineSegments(
    buildOrderedWireframe(
      mergeClean([ivoryGeo.clone(), goldGeo.clone(), tinGeo.clone(), navyGeo.clone()]),
      25, 9.0, 20.5, 0.34, 0.52
    ),
    mats.wireframeLineMat
  );
  wireframeMesh.name = 'organWireframe';

  return {
    group,
    wireframeMesh,
    update() {},
    dispose() {},
  };
}
