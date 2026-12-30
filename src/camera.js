import * as THREE from 'three';
import { smooth01 } from './geo.js';
import { STAIR_CONFIG } from './spiralStaircase.js';
import { CZ as CROSSING_Z, HALF } from './dome.js';
import { PIER_IN, PIER_OUT, TRANSEPT_END_X } from './transepts.js';

/**
 * 2.5D Diorama Camera Controller (homepage visual language):
 * 1) 'loading'   : look straight down the spiral stairwell while the blueprint draws
 * 2) 'materialize': gold scan wave sweeps down through the stairwell
 * 3) 'autoplay'  : stairwell dive -> vault look-up -> chandelier ignition -> glide to the heroine
 * 4) 'explore'   : free third-person camera around the heroine (or an exhibit / the overview):
 *                  full turn, from steep top-down to looking straight up into the dome, wheel
 *                  zoom from the wide view into first person. A camera arm keeps it indoors.
 */

// Every camera stays INSIDE the cathedral (no exterior / roof views). This box bounds scripted
// poses: inside the nave arcade, below the vault springing, and below the organ gallery deck
// (y 9.2, z 10.8..28.5) in the last beat of the intro. The free camera uses isOpen() instead.
const INTERIOR = { xMax: 8.4, zMin: -24.0, zMax: 27.6, yMin: 0.9, yMax: 14.8, deckZ: 10.4, deckYMax: 8.7 };

// 全景俯瞰: interior wide shot from the organ gallery front, off-axis so the chandelier
// chains on the centre line never cross the lens, looking down the whole nave to the painting.
const OVERVIEW_POS = new THREE.Vector3(4.5, 12.4, 12.0);
const OVERVIEW_TARGET = new THREE.Vector3(0.0, 2.0, -14.0);
const OVERVIEW_FOV = 50;
const CINEMA_FOV = 42; // follow-camera fov (interior, so wider than the old exterior telephoto)

// Default HD-2D follow view: ~27deg three-quarter view from behind and slightly to the side
// of the heroine (clears the chandelier chains on x = 0), looking north down the nave.
const FOLLOW_RADIUS = 14.0;
const FOLLOW_PHI = 1.10; // ~27deg elevation
const FOLLOW_THETA = 0.35; // a little to the east of straight behind
const HEROINE_START_Z = 2.0; // open nave, just ahead of the intro's final eye-level spot

// Free look limits. phi is measured from straight up: past PI / 2 the camera sits below its pivot
// and looks up.
const PHI_MIN = 0.45;
const PHI_MAX = 2.95;
const RADIUS_MIN = 0.4; // first person
const RADIUS_MAX = 34.0;
const STAIR_RADIUS = 4.5; // stay close while she climbs, or the staircase hides her
const WIDE_FOV = 62; // looking up, or in first person
const TWEEN_DURATION = 1.15;

/** Pivot of the follow camera. In the wide view it leads the heroine a little (up and ahead), so
 *  she sits in the lower third of the frame; zoomed in it closes on her eyes. */
function followPivot(foot, theta, radius, out) {
  const k = smooth01(1.0, 9.0, radius);
  out.set(foot.x, foot.y + 1.55 + 0.55 * k, foot.z);
  for (let lead = 1.5 * k; lead > 0.1; lead -= 0.25) {
    out.x = foot.x - Math.sin(theta) * lead;
    out.z = foot.z - Math.cos(theta) * lead;
    if (isOpen(out)) return out;
  }
  out.x = foot.x;
  out.z = foot.z;
  return out;
}

const PIER_ZS = [22, 14.5, -8, -15.5, -22.5];
function inPier(p) {
  return p.y < 15.8 && Math.abs(Math.abs(p.x) - 9.2) < 1.1
    && PIER_ZS.some((z) => Math.hypot(Math.abs(p.x) - 9.2, p.z - z) < 1.1);
}

/** Is this point in open air inside the cathedral? */
function isOpen({ x, y, z }) {
  const ax = Math.abs(x);
  const across = Math.abs(z - CROSSING_Z);
  if (ax > PIER_IN && ax < TRANSEPT_END_X - 0.3 && across < HALF - 0.3 && y > 0.25) {
    // transept, entered between the crossing piers
    const half = ax < PIER_OUT + 0.2 ? PIER_IN - 0.2 : HALF - 0.3;
    return across < half && (y < 15.6 || Math.hypot(across, y - 15.6) < half);
  }
  if (Math.max(ax, across) < PIER_OUT + 0.2 && Math.min(ax, across) > PIER_IN - 0.2) return false; // crossing pier
  if (ax > 12.95 || z < -25.2 || z > (y > 9 ? 26.2 : 27.7)) return false; // walls, organ cases
  if (y < (ax < 5.9 && z < -16.8 ? 1.4 : 0.25)) return false; // floor, dais
  const overDeck = z > 10.5;
  if (overDeck && y > 8.4 && y < 9.45
    && Math.hypot(x - STAIR_CONFIG.centerX, z - STAIR_CONFIG.centerZ) > STAIR_CONFIG.rArcade - 0.3) return false;
  if (ax > 8.6) return y < 6.6 || (overDeck && y > 9.4 && y < 12.5); // aisles under their vaults
  return y < 15.6 || Math.hypot(ax, y - 15.6) < 8.2; // nave vault
}

const _probe = new THREE.Vector3();
/** How far the camera can back away from `pivot` along `dir`, up to `wanted` metres. */
function clearArm(pivot, dir, wanted) {
  const step = 0.1;
  let arm = 0;
  // a pivot that glides through a pier or wall: look for the open air behind it first
  while (arm < wanted && !isOpen(_probe.copy(pivot).addScaledVector(dir, arm))) arm += step;
  if (arm >= wanted) return 0.3;
  while (arm < wanted && isOpen(_probe.copy(pivot).addScaledVector(dir, Math.min(wanted, arm + step)))) arm += step;
  return Math.max(0.3, Math.min(wanted, arm));
}

const FOLLOW_START = followPivot(new THREE.Vector3(0, 0, HEROINE_START_Z), FOLLOW_THETA, FOLLOW_RADIUS, new THREE.Vector3());
const FOLLOW_START_POS = new THREE.Vector3().setFromSpherical(
  new THREE.Spherical(FOLLOW_RADIUS, FOLLOW_PHI, FOLLOW_THETA)
).add(FOLLOW_START);

// Opening sequence (restored from the first-person build, then lifted into the diorama):
//   dive   : straight down the spiral stairwell to eye level
//   lookup : step forward and tilt up into the dome
//   ignite : chandeliers light near->far, settle facing the veiled painting
//   rise   : glide back from eye level to the heroine, who now stands where you stood
const STAIRWELL_POS = new THREE.Vector3(0.0, 15.8, 18.0);
const SOVEREIGN_POS = new THREE.Vector3(0.0, 1.6, 12.0);
// The look-up happens a few steps further on, clear of the organ deck and the first chandelier,
// so the whole dome is in frame.
const LOOKUP_POS = new THREE.Vector3(0.0, 1.6, 9.3);
const SOVEREIGN_TARGET = new THREE.Vector3(0.0, 4.75, -20.5);
const SOVEREIGN_PITCH = Math.atan2(
  SOVEREIGN_TARGET.y - SOVEREIGN_POS.y,
  Math.abs(SOVEREIGN_TARGET.z - LOOKUP_POS.z)
);
// Timings and lighting below are the original first-person intro, verbatim.
const T_DIVE = 2.4;
const T_LOOK = 1.0;
const T_IGNITE = 2.5;
const T_RISE = 2.2; // hand-off glide from eye level back to the heroine
const AUTOPLAY_DURATION = T_DIVE + T_LOOK + T_IGNITE + T_RISE;
const B_LOOK = T_DIVE / AUTOPLAY_DURATION;
const B_IGNITE = (T_DIVE + T_LOOK) / AUTOPLAY_DURATION;
const B_RISE = (T_DIVE + T_LOOK + T_IGNITE) / AUTOPLAY_DURATION;
const TOUR_STOPS = [
  { id: 'dive', index: 0, label: '序 · 螺旋阶梯俯冲', tStart: 0 },
  { id: 'vault', index: 1, label: '仰望 · 星穹与先哲', tStart: B_LOOK },
  { id: 'ignite', index: 2, label: '点灯 · 未竟之作', tStart: B_IGNITE },
  { id: 'follow', index: -1, label: '导览少女 · 点击地面前往', tStart: B_RISE },
];

export function createCameraController(
  camera,
  domElement,
  _collider,
  { onMaterializeStep, onTourStep, onStageChange }
) {
  let stage = 'loading';
  let reducedMotion = false;

  let matElapsed = 0;
  let matFrozen = false;
  const MAT_DURATION = 1.35;

  let tourElapsed = 0;
  let tourPaused = false;

  const _pos = new THREE.Vector3();
  const _look = new THREE.Vector3();
  const _dir = new THREE.Vector3();

  const divePosCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, 15.8, 18.0),
    new THREE.Vector3(0.0, 10.6, 18.0),
    new THREE.Vector3(0.0, 5.2, 17.6),
    new THREE.Vector3(0.0, 2.4, 14.5),
    SOVEREIGN_POS.clone(),
  ]);
  // Pull back out of first person, up and behind the heroine into the 2.5D follow view
  const risePosCurve = new THREE.CatmullRomCurve3([
    LOOKUP_POS.clone(),
    new THREE.Vector3(2.2, 4.6, 11.4),
    FOLLOW_START_POS.clone(),
  ], false, 'centripetal', 0.5);

  function getStopForProgress(rawT) {
    let current = TOUR_STOPS[0];
    for (let i = 0; i < TOUR_STOPS.length; i += 1) {
      if (rawT >= TOUR_STOPS[i].tStart) current = TOUR_STOPS[i];
    }
    return current;
  }

  // ---- Explore-mode orbit state ----
  // `desired` is what the user asked for, `spherical` eases after it, and `arm` is the length that
  // actually fits in the room.
  const target = OVERVIEW_TARGET.clone();
  const desiredTarget = OVERVIEW_TARGET.clone();
  const focusPoint = OVERVIEW_TARGET.clone();
  const spherical = new THREE.Spherical(FOLLOW_RADIUS, FOLLOW_PHI, FOLLOW_THETA);
  const desiredSpherical = spherical.clone();
  let arm = FOLLOW_RADIUS;
  let baseFov = CINEMA_FOV;

  let followMode = true;
  const heroineFoot = new THREE.Vector3(0, 0, HEROINE_START_Z);

  function clampDesired() {
    desiredSpherical.phi = THREE.MathUtils.clamp(desiredSpherical.phi, PHI_MIN, PHI_MAX);
    desiredSpherical.radius = THREE.MathUtils.clamp(desiredSpherical.radius, RADIUS_MIN, RADIUS_MAX);
  }

  // Read the current orbit back from the camera, on the turn nearest to the desired angle
  function syncSphericalFromCamera() {
    spherical.setFromVector3(_pos.copy(camera.position).sub(target));
    const turns = Math.round((desiredSpherical.theta - spherical.theta) / (Math.PI * 2));
    spherical.theta += turns * Math.PI * 2;
    arm = spherical.radius;
  }

  // 0 in the miniature wide views, 1 when looking up or in first person
  function wideness() {
    return Math.max(smooth01(1.5, 2.3, spherical.phi), 1 - smooth01(1.5, 5.0, spherical.radius));
  }

  function placeFreeCamera(dt) {
    _dir.setFromSpherical(spherical).normalize();
    let wanted = spherical.radius;
    if (followMode && heroineFoot.y > 0.05
      && Math.hypot(heroineFoot.x - STAIR_CONFIG.centerX, heroineFoot.z - STAIR_CONFIG.centerZ) < STAIR_CONFIG.rArcade) {
      wanted = Math.min(wanted, STAIR_RADIUS);
    }
    const room = clearArm(target, _dir, spherical.radius);
    // Soft limits, eased in: with the subject out in the nave, stay on this side of the arcade,
    // and never rest inside a pier.
    let fits = Math.min(room, wanted);
    if (Math.abs(target.x) < 5.8) {
      const toArcade = (INTERIOR.xMax - target.x * Math.sign(_dir.x)) / Math.max(1e-3, Math.abs(_dir.x));
      const throughCrossing = Math.abs(target.z + _dir.z * toArcade - CROSSING_Z) < PIER_IN;
      if (!throughCrossing) fits = Math.min(fits, toArcade);
    }
    while (fits > 0.5 && inPier(_probe.copy(target).addScaledVector(_dir, fits))) fits -= 0.2;
    // walls and floors are hard: shorten at once
    arm = Math.min(room, arm + (fits - arm) * Math.min(1, dt * (fits < arm ? 9 : 5)));
    camera.position.copy(target).addScaledVector(_dir, arm);
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
    focusPoint.copy(target);
  }

  let tweenActive = false;
  let tweenElapsed = 0;
  const tweenStartPos = new THREE.Vector3();
  const tweenEndPos = new THREE.Vector3();
  const tweenStartTarget = new THREE.Vector3();
  const tweenEndTarget = new THREE.Vector3();

  // Glide from the current view to the desired orbit around `nextTarget`
  function startTween(nextTarget) {
    tweenStartPos.copy(camera.position);
    tweenStartTarget.copy(focusPoint);
    tweenEndTarget.copy(nextTarget);
    _dir.setFromSpherical(desiredSpherical).normalize();
    tweenEndPos.copy(nextTarget).addScaledVector(_dir, clearArm(nextTarget, _dir, desiredSpherical.radius));
    tweenElapsed = 0;
    tweenActive = true;
  }

  function setCameraNear(next) {
    if (Math.abs(camera.near - next) > 0.05) {
      camera.near = next;
      camera.updateProjectionMatrix();
    }
  }

  // Keep the camera inside the building. Under the organ gallery deck the ceiling is the
  // deck itself, so a trailing camera stays below it.
  function clampInterior(p, trailing) {
    p.x = THREE.MathUtils.clamp(p.x, -INTERIOR.xMax, INTERIOR.xMax);
    p.z = THREE.MathUtils.clamp(p.z, INTERIOR.zMin, INTERIOR.zMax);
    const yMax = trailing && p.z > INTERIOR.deckZ ? INTERIOR.deckYMax : INTERIOR.yMax;
    p.y = THREE.MathUtils.clamp(p.y, INTERIOR.yMin, yMax);
    return p;
  }

  function setCameraFov(nextFov) {
    if (Math.abs(camera.fov - nextFov) > 0.04) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }
  }

  function setStage(next) {
    if (stage === next) return;
    stage = next;
    onStageChange?.(next);
  }

  let tiltShift = 1;
  let motionBlur = 0;
  let bloomBoost = 0;
  const DARK = (ambient) => ({ ambient, lamps: [0, 0, 0, 0], corona: 0, pools: 0, painting: 0 });
  const FULL = { ambient: 1, lamps: [1, 1, 1, 1], corona: 1, pools: 1, painting: 1 };
  let lights = DARK(0.65);

  function emitTourProgress(rawT) {
    const stop = getStopForProgress(rawT);
    onTourStep?.({
      progress: rawT,
      paused: tourPaused,
      stopIndex: stop.index,
      stopId: stop.id,
      stopLabel: stop.label,
      tiltShift,
      motionBlur,
      bloomBoost,
      lights,
    });
  }

  // Point the camera along (yaw 0 = -Z) at the given pitch from pos
  function lookPitch(pos, pitchRad) {
    camera.position.copy(pos);
    _look.set(0, Math.sin(pitchRad), -Math.cos(pitchRad)).multiplyScalar(20).add(pos);
    camera.up.set(0, 1, 0);
    camera.lookAt(_look);
    focusPoint.copy(_look);
  }

  function applyStairwellPose(lift = 0) {
    _pos.copy(STAIRWELL_POS);
    _pos.y += lift;
    lookPitch(_pos, -1.555);
    setCameraFov(54);
    tiltShift = 0;
  }

  function applyMaterializeAt(m01) {
    const m = THREE.MathUtils.clamp(m01, 0, 1);
    applyStairwellPose((1 - smooth01(0, 1, m)) * 1.0);
    const scanY = THREE.MathUtils.lerp(16.5, -1.4, smooth01(0.0, 0.96, m));
    onMaterializeStep?.({ m, scanY, tiltShift: 0, lights: DARK(0.65) });
  }

  function applyTourAt(rawT) {
    const sec = THREE.MathUtils.clamp(rawT, 0, 1) * AUTOPLAY_DURATION;
    motionBlur = 0;
    bloomBoost = 0;
    if (sec < T_DIVE) {
      const u = sec / T_DIVE;
      const curveT = THREE.MathUtils.clamp(1.0 - Math.pow(1.0 - u, 1.32), 0, 1);
      divePosCurve.getPoint(curveT, _pos);
      lookPitch(_pos, THREE.MathUtils.lerp(-1.555, 0.02, smooth01(0.38, 0.96, u)));
      const stretch = Math.sin(smooth01(0.06, 0.92, u) * Math.PI);
      setCameraFov(THREE.MathUtils.lerp(54, 50, u) + stretch * 20.0);
      setCameraNear(0.1);
      motionBlur = Math.sin(smooth01(0.08, 0.90, u) * Math.PI) * 0.58;
      lights = DARK(0.55);
      tiltShift = 0;
    } else if (sec < T_DIVE + T_LOOK) {
      const u = (sec - T_DIVE) / T_LOOK;
      _pos.lerpVectors(SOVEREIGN_POS, LOOKUP_POS, smooth01(0, 1, u));
      lookPitch(_pos, THREE.MathUtils.lerp(0.02, 1.10, smooth01(0, 1, u)));
      setCameraFov(THREE.MathUtils.lerp(50, 58, smooth01(0, 1, u)));
      setCameraNear(0.1);
      lights = DARK(THREE.MathUtils.lerp(0.55, 0.15, smooth01(0, 0.30, u)));
      tiltShift = 0;
    } else if (sec < T_DIVE + T_LOOK + T_IGNITE) {
      const t = sec - T_DIVE - T_LOOK;
      const settle = smooth01(0.5, T_IGNITE, t);
      lookPitch(LOOKUP_POS, THREE.MathUtils.lerp(1.10, SOVEREIGN_PITCH, settle));
      setCameraFov(THREE.MathUtils.lerp(58, 48, settle));
      setCameraNear(0.1);
      let pulse = 0;
      for (let i = 0; i < 4; i += 1) {
        const d = (t - (i * 0.35 + 0.18)) / 0.11;
        pulse += Math.exp(-d * d) * 0.085;
      }
      bloomBoost = Math.min(0.20, pulse);
      lights = {
        ambient: 0.15 + 0.85 * smooth01(0.15, 2.05, t),
        lamps: [0, 1, 2, 3].map((i) => smooth01(i * 0.35, i * 0.35 + 0.42, t)),
        corona: smooth01(1.35, 2.05, t),
        pools: smooth01(0.55, 1.65, t),
        painting: smooth01(1.80, 2.48, t),
      };
      tiltShift = 0;
    } else {
      const u = Math.min(1, (sec - T_DIVE - T_LOOK - T_IGNITE) / T_RISE);
      const e = u * u * u * (u * (u * 6.0 - 15.0) + 10.0);
      risePosCurve.getPoint(e, _pos);
      _look.lerpVectors(SOVEREIGN_TARGET, FOLLOW_START, smooth01(0.0, 0.8, e));
      camera.position.copy(_pos);
      camera.up.set(0, 1, 0);
      camera.lookAt(_look);
      focusPoint.copy(_look);
      clampInterior(camera.position, true);
      camera.lookAt(_look);
      setCameraFov(THREE.MathUtils.lerp(48, CINEMA_FOV, smooth01(0.1, 1.0, e)));
      setCameraNear(0.2);
      lights = FULL;
      tiltShift = smooth01(0.5, 1.0, e);
    }
    emitTourProgress(THREE.MathUtils.clamp(rawT, 0, 1));
  }

  // ---- pointer input (drag-orbit + pinch zoom), click detection ----
  const activePointers = new Map();
  let lastPinchDist = null;
  let isDragging = false;
  let prevDrag = { x: 0, y: 0 };
  let downX = 0;
  let downY = 0;
  let movedDistance = 0;
  let lastWasClick = false;

  function onPointerDown(e) {
    if (stage === 'loading' || stage === 'materialize') {
      skipToExplore();
      return;
    }
    if (stage === 'autoplay') {
      // Homepage behavior: first drag interrupts the tour into free explore.
      interruptTourToExplore();
    }
    if (stage !== 'explore') return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size === 1) {
      isDragging = true;
      prevDrag = { x: e.clientX, y: e.clientY };
      downX = e.clientX;
      downY = e.clientY;
      movedDistance = 0;
      domElement.setPointerCapture?.(e.pointerId);
    }
    lastPinchDist = null;
    lastWasClick = false;
  }

  function onPointerMove(e) {
    if (stage !== 'explore') return;
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointers.size === 2) {
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (lastPinchDist !== null) {
        const delta = lastPinchDist - dist;
        desiredSpherical.radius *= Math.exp(delta * 0.007);
        clampDesired();
      }
      lastPinchDist = dist;
      tweenActive = false;
      return;
    }

    if (isDragging) {
      const dx = e.clientX - prevDrag.x;
      const dy = e.clientY - prevDrag.y;
      prevDrag = { x: e.clientX, y: e.clientY };
      movedDistance += Math.hypot(dx, dy);
      if (Math.abs(dx) + Math.abs(dy) > 1.5) tweenActive = false;
      desiredSpherical.theta -= dx * 0.0052;
      // dragging up lowers the camera and tilts it up, all the way into the dome
      desiredSpherical.phi -= dy * 0.0045;
      clampDesired();
    }
  }

  function onPointerUp(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) lastPinchDist = null;
    if (activePointers.size === 0) {
      isDragging = false;
      lastWasClick = movedDistance < 6 && Math.hypot(e.clientX - downX, e.clientY - downY) < 6;
      domElement.releasePointerCapture?.(e.pointerId);
    }
  }

  function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const node = e.target;
    if (node && node.closest && node.closest('input, textarea, [contenteditable="true"], [contenteditable=""]')) return;
    if (stage === 'loading' || stage === 'materialize') skipToExplore();
    else if (stage === 'autoplay') skipTour();
  }

  domElement.addEventListener('pointerdown', onPointerDown);
  domElement.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  window.addEventListener('keydown', onKeyDown);

  // ---- stage control API ----
  function setLoadingProgress(p01) {
    setStage('loading');
    // y 17.2 -> 16.8 while loading, exactly as the original
    applyStairwellPose(1.4 - THREE.MathUtils.clamp(p01, 0, 1) * 0.4);
  }

  function startMaterialize() {
    reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    setStage('materialize');
    matElapsed = 0;
    matFrozen = false;
    tweenActive = false;
    applyMaterializeAt(0);
  }

  function setMaterializeProgress(m01) {
    setStage('materialize');
    matFrozen = true;
    tweenActive = false;
    matElapsed = THREE.MathUtils.clamp(m01, 0, 1) * MAT_DURATION;
    applyMaterializeAt(m01);
  }

  function startTour() {
    setStage('autoplay');
    tourElapsed = 0;
    tourPaused = false;
    tweenActive = false;
    applyTourAt(0);
  }

  function seekTour(progress01 = 0) {
    setStage('autoplay');
    tourPaused = true;
    tweenActive = false;
    tourElapsed = THREE.MathUtils.clamp(progress01, 0, 1) * AUTOPLAY_DURATION;
    applyTourAt(THREE.MathUtils.clamp(progress01, 0, 1));
    return getTourState();
  }

  function pauseTour(paused = true) {
    if (stage !== 'autoplay') return false;
    tourPaused = Boolean(paused);
    const rawT = THREE.MathUtils.clamp(tourElapsed / AUTOPLAY_DURATION, 0, 1);
    emitTourProgress(rawT);
    return tourPaused;
  }

  function skipTour() {
    if (stage !== 'autoplay') return;
    tourPaused = false;
    enterExplore(true);
  }

  function skipToExplore() {
    if (stage === 'loading' || stage === 'materialize') {
      finishMaterializeVisuals();
    }
    if (stage === 'loading') {
      enterExplore(true);
    } else if (stage === 'materialize') {
      enterExplore(true);
    } else if (stage === 'autoplay') {
      skipTour();
    }
  }

  function finishMaterializeVisuals() {
    onMaterializeStep?.({ m: 1, scanY: -2.0 });
  }

  // First drag during the tour: hand over from wherever the camera is
  function interruptTourToExplore() {
    if (stage !== 'autoplay') return;
    enterExplore(camera.position.y > 8); // no glide out of the stairwell: it would cross the deck
  }

  // Default explore view: the HD-2D camera trailing the heroine
  function enterExplore(snap = false) {
    stage = 'explore';
    tourPaused = false;
    followMode = false;
    enterFollow({ snap, resetAngle: true });
    onStageChange?.('explore');
  }

  function enterFollow({ snap = false, resetAngle = false } = {}) {
    if (followMode && !snap) return;
    followMode = true;
    baseFov = CINEMA_FOV;
    // coming back from an exhibit or the overview keeps the direction the user was facing
    desiredSpherical.set(FOLLOW_RADIUS, FOLLOW_PHI, resetAngle ? FOLLOW_THETA : desiredSpherical.theta);
    followPivot(heroineFoot, desiredSpherical.theta, desiredSpherical.radius, desiredTarget);
    if (snap) snapToDesired();
    else startTween(desiredTarget);
  }

  function snapToDesired() {
    tweenActive = false;
    spherical.copy(desiredSpherical);
    target.copy(desiredTarget);
    arm = spherical.radius;
    placeFreeCamera(1);
    setCameraFov(THREE.MathUtils.lerp(baseFov, WIDE_FOV, wideness()));
    setCameraNear(0.2);
  }

  function enterOverview() {
    focusPose(OVERVIEW_POS.toArray(), OVERVIEW_TARGET.toArray(), false, OVERVIEW_FOV);
  }

  function setFollowTarget(x, y, z) {
    heroineFoot.set(x, y, z);
  }

  function focusPose(camPosArr, camTargetArr, snap = false, fov = CINEMA_FOV) {
    if (stage !== 'explore') {
      stage = 'explore';
      tourPaused = false;
      onStageChange?.('explore');
    }
    followMode = false;
    baseFov = fov;
    desiredTarget.fromArray(camTargetArr);
    _pos.fromArray(camPosArr);
    clampInterior(_pos, false);
    desiredSpherical.setFromVector3(_pos.sub(desiredTarget));
    clampDesired();
    if (snap) snapToDesired();
    else startTween(desiredTarget);
  }

  function zoomBy(deltaY) {
    if (stage !== 'explore') return;
    // proportional steps: coarse in the wide view, fine near the heroine
    desiredSpherical.radius *= Math.exp(THREE.MathUtils.clamp(deltaY, -240, 240) * 0.0014);
    clampDesired();
    tweenActive = false;
  }

  function getTourState() {
    const rawT = THREE.MathUtils.clamp(tourElapsed / AUTOPLAY_DURATION, 0, 1);
    const effectiveT = stage === 'autoplay' ? rawT : 1;
    const stop = getStopForProgress(effectiveT);
    return {
      active: stage === 'autoplay',
      paused: tourPaused,
      progress: effectiveT,
      stopIndex: stop.index,
      stopId: stop.id,
      stopLabel: stop.label,
      stage,
      fov: +camera.fov.toFixed(2),
    };
  }

  function update(dt) {
    if (stage === 'loading') return;

    if (stage === 'materialize') {
      if (!matFrozen) {
        matElapsed += dt;
        const m = THREE.MathUtils.clamp(matElapsed / MAT_DURATION, 0, 1);
        applyMaterializeAt(m);
        if (matElapsed >= MAT_DURATION) {
          if (reducedMotion) enterExplore(true);
          else startTour();
        }
      }
      return;
    }

    if (stage === 'autoplay') {
      if (!tourPaused) {
        tourElapsed += dt;
        const rawT = Math.min(1, tourElapsed / AUTOPLAY_DURATION);
        applyTourAt(rawT);
        if (rawT >= 1) enterExplore(true);
      }
      return;
    }

    setCameraNear(0.2);
    const damping = Math.min(1, dt * 7.5);
    if (tweenActive) {
      tweenElapsed += dt;
      const raw = Math.min(1, tweenElapsed / TWEEN_DURATION);
      const e = raw * raw * raw * (raw * (raw * 6.0 - 15.0) + 10.0);
      camera.position.lerpVectors(tweenStartPos, tweenEndPos, e);
      target.lerpVectors(tweenStartTarget, tweenEndTarget, e);
      focusPoint.copy(target);
      camera.up.set(0, 1, 0);
      camera.lookAt(target);
      // keep the orbit in step, so a drag can take over halfway
      syncSphericalFromCamera();
      if (raw >= 1) {
        tweenActive = false;
        spherical.copy(desiredSpherical);
      }
    } else {
      spherical.theta += (desiredSpherical.theta - spherical.theta) * damping;
      spherical.phi += (desiredSpherical.phi - spherical.phi) * damping;
      spherical.radius += (desiredSpherical.radius - spherical.radius) * damping;
      if (followMode) followPivot(heroineFoot, spherical.theta, spherical.radius, desiredTarget);
      target.lerp(desiredTarget, damping);
      placeFreeCamera(dt);
    }
    const fov = THREE.MathUtils.lerp(baseFov, WIDE_FOV, tweenActive ? 0 : wideness());
    setCameraFov(camera.fov + (fov - camera.fov) * damping);
  }

  function getFocusTarget(out) {
    return out.copy(focusPoint);
  }

  function dispose() {
    domElement.removeEventListener('pointerdown', onPointerDown);
    domElement.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    window.removeEventListener('keydown', onKeyDown);
  }

  return {
    HEROINE_START_Z,
    OVERVIEW_POS: OVERVIEW_POS.toArray(),
    OVERVIEW_TARGET: OVERVIEW_TARGET.toArray(),
    startMaterialize,
    setMaterializeProgress,
    seekTour,
    pauseTour,
    skipTour,
    interruptTourToExplore,
    enterExplore,
    enterFollow,
    enterOverview,
    setFollowTarget,
    isFollowing: () => followMode && stage === 'explore',
    getWideness: () => (tweenActive ? 0 : wideness()),
    focusPose,
    zoomBy,
    getTourStops: () => TOUR_STOPS.map(({ id, index, label, tStart }) => ({ id, index, label, tStart })),
    getTourState,
    getFocusTarget,
    setLoadingProgress,
    update,
    getStage: () => stage,
    wasClick: () => lastWasClick,
    dispose,
  };
}
