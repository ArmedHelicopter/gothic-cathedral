import * as THREE from 'three';
import { HEROINE_ATLAS_META, HEROINE_ATLAS_URL } from './heroineAtlasData.js';

/**
 * Guide heroine for the 2.5D diorama: the SAME sprite-atlas character as the homepage
 * (silver bob, gold star clips, royal-blue coat, white dress; heroineAtlasData.js is copied
 * verbatim from github_front/src). One camera-facing NearestFilter billboard shows one atlas
 * cell at a time; idle / walk / wave cycles come from the atlas metadata. A soft radial
 * contact AO stays on the floor.
 */

// ---------------------------------------------------------------------------
// three.js billboard rig
// ---------------------------------------------------------------------------
// Same sizing as the homepage rig: the character's own pixel height (88 px) maps to CHAR_HEIGHT_M.
const CHAR_HEIGHT_M = 1.42;
const CHAR_PX = 88;
const CHAR_CENTER_COL = 57; // body centre column inside a 118 px atlas cell
const PX = CHAR_HEIGHT_M / CHAR_PX;
const WALK_SPEED = 3.4; // m/s
const IDLE_FRAME_MS = 340;

export function createHeroine() {
  const group = new THREE.Group();
  group.name = 'diorama-heroine';

  const { cell: [CELL_W, CELL_H], columns: COLS, baseline: BASELINE, frames: FRAME_COUNT, animations: ANIMS } = HEROINE_ATLAS_META;
  const ROWS = Math.ceil(FRAME_COUNT / COLS);
  const ATLAS_W = CELL_W * COLS;
  const ATLAS_H = CELL_H * ROWS;

  const atlas = new THREE.TextureLoader().load(HEROINE_ATLAS_URL);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.magFilter = THREE.NearestFilter;
  atlas.minFilter = THREE.NearestFilter;
  atlas.generateMipmaps = false;
  atlas.wrapS = THREE.ClampToEdgeWrapping;
  atlas.wrapT = THREE.ClampToEdgeWrapping;
  atlas.repeat.set(1 / COLS - 1 / ATLAS_W, 1 / ROWS - 1 / ATLAS_H);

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
  const rigFlip = new THREE.Group();
  rigBillboard.add(rigFlip);

  // One plane the size of an atlas cell, shifted so the feet sit on y~0.02 and the body is centred
  const planeW = CELL_W * PX;
  const planeH = CELL_H * PX;
  const spriteGeo = new THREE.PlaneGeometry(planeW, planeH);
  const feetY = planeH / 2 - (BASELINE + 1) * PX;
  const centreX = (CELL_W / 2 - (CHAR_CENTER_COL + 0.5)) * PX;
  spriteGeo.translate(centreX, 0.02 - feetY, 0);
  const sprite = new THREE.Mesh(spriteGeo, mat);
  sprite.name = 'heroine-sprite';
  sprite.castShadow = false;
  sprite.receiveShadow = false;
  sprite.position.z = 0.3; // pull the wide plane toward the camera so it does not slice pedestals
  rigFlip.add(sprite);

  function showFrame(index) {
    const i = THREE.MathUtils.clamp(index | 0, 0, FRAME_COUNT - 1);
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    atlas.offset.set(col / COLS + 0.5 / ATLAS_W, 1 - (row + 1) / ROWS + 0.5 / ATLAS_H);
  }

  function frameOf(name, t) {
    const anim = ANIMS[name] || ANIMS.idle;
    const ms = name === 'idle' ? IDLE_FRAME_MS : anim.ms;
    const step = Math.floor((t * 1000) / ms);
    return anim.frames[step % anim.frames.length];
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

    // Atlas cells face screen-right; mirror the plane while walking leftward on screen
    rigFlip.scale.x = facingRight ? 1 : -1;
    showFrame(walking ? frameOf('run', elapsed) : frameOf('idle', elapsed));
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
