import * as THREE from 'three';
import { smooth01 } from './geo.js';

/**
 * 2.5D Diorama Camera Controller (homepage visual language):
 * 1) 'loading'   : look straight down the spiral stairwell while the blueprint draws
 * 2) 'materialize': gold scan wave sweeps down through the stairwell
 * 3) 'autoplay'  : stairwell dive -> vault look-up -> chandelier ignition -> glide to the heroine
 * 4) 'explore'   : interior HD-2D follow camera behind the heroine (or the gallery overview);
 *                  every pose is clamped inside the building
 */

// Every camera stays INSIDE the cathedral (no exterior / roof views).
// Interior box: inside the nave arcade, below the vault springing, and below the organ
// gallery deck (y 9.2, z 10.8..28.5) whenever the camera trails the heroine.
const INTERIOR = { xMax: 8.4, zMin: -24.0, zMax: 27.6, yMin: 0.9, yMax: 14.8, deckZ: 10.4, deckYMax: 8.7 };

// 全景俯瞰: interior wide shot from the organ gallery front, off-axis so the chandelier
// chains on the centre line never cross the lens, looking down the whole nave to the painting.
const OVERVIEW_POS = new THREE.Vector3(4.5, 12.4, 12.0);
const OVERVIEW_TARGET = new THREE.Vector3(0.0, 2.0, -14.0);
const OVERVIEW_FOV = 50;
const CINEMA_FOV = 42; // follow-camera fov (interior, so wider than the old exterior telephoto)

// HD-2D follow camera, interior: ~27deg three-quarter view from behind and slightly to the
// side of the heroine (clears the chandelier chains on x = 0), looking north down the nave.
const FOLLOW_RADIUS = 14.0;
const FOLLOW_PHI = 1.10; // ~27deg elevation
const FOLLOW_THETA = 0.35; // a little to the east of straight behind
const FOLLOW_PHI_MIN = 0.98;
const FOLLOW_PHI_MAX = 1.26;
const FOLLOW_THETA_SPAN = 0.5;
const FOLLOW_R_MIN = 9.0;
const FOLLOW_R_MAX = 18.0;
const FOLLOW_EYE_Y = 1.3;
const FOLLOW_LEAD_Y = 0.8;
const FOLLOW_LEAD_Z = 1.5;
// The heroine starts in the open nave just ahead of the intro's final eye-level spot,
// so the hand-off glide stays in front of the gallery deck and clear of the stair drum.
const HEROINE_START_Z = 2.0;
const HEROINE_START = new THREE.Vector3(0.0, FOLLOW_EYE_Y + FOLLOW_LEAD_Y, HEROINE_START_Z - FOLLOW_LEAD_Z);
const FOLLOW_START_POS = new THREE.Vector3().setFromSpherical(
  new THREE.Spherical(FOLLOW_RADIUS, FOLLOW_PHI, FOLLOW_THETA)
).add(HEROINE_START);

// Overview orbit limits (around the interior overview target)
const PHI_MIN = 1.0;
const PHI_MAX = 1.42;
const RADIUS_MIN = 12.0;
const RADIUS_MAX = 34.0;
const TWEEN_DURATION = 1.15;

// Opening sequence (restored from the first-person build, then lifted into the diorama):
//   dive   : straight down the spiral stairwell to eye level
//   lookup : tilt up into the stellar vault
//   ignite : chandeliers light near->far, settle facing the veiled painting
//   rise   : glide back from eye level to the heroine, who now stands where you stood
const STAIRWELL_POS = new THREE.Vector3(0.0, 15.8, 18.0);
const SOVEREIGN_POS = new THREE.Vector3(0.0, 1.6, 12.0);
const SOVEREIGN_TARGET = new THREE.Vector3(0.0, 4.75, -20.5);
const SOVEREIGN_PITCH = Math.atan2(
  SOVEREIGN_TARGET.y - SOVEREIGN_POS.y,
  Math.abs(SOVEREIGN_TARGET.z - SOVEREIGN_POS.z)
);
// Timings, poses and lighting below are the original first-person intro, verbatim.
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
  { id: 'vault', index: 1, label: '仰望 · 星形拱顶', tStart: B_LOOK },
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
    SOVEREIGN_POS.clone(),
    new THREE.Vector3(2.2, 4.6, 12.2),
    FOLLOW_START_POS.clone(),
  ], false, 'centripetal', 0.5);

  function getStopForProgress(rawT) {
    let current = TOUR_STOPS[0];
    for (let i = 0; i < TOUR_STOPS.length; i += 1) {
      if (rawT >= TOUR_STOPS[i].tStart) current = TOUR_STOPS[i];
    }
    return current;
  }

  // ---- Explore-mode spherical orbit state ----
  const target = OVERVIEW_TARGET.clone();
  const desiredTarget = OVERVIEW_TARGET.clone();
  const focusPoint = OVERVIEW_TARGET.clone();
  const spherical = new THREE.Spherical();
  const desiredSpherical = new THREE.Spherical();

  let followMode = true;
  let anchorTheta = FOLLOW_THETA;
  const followTarget = HEROINE_START.clone();
  const limits = () => (followMode
    ? { pMin: FOLLOW_PHI_MIN, pMax: FOLLOW_PHI_MAX, rMin: FOLLOW_R_MIN, rMax: FOLLOW_R_MAX }
    : { pMin: PHI_MIN, pMax: PHI_MAX, rMin: RADIUS_MIN, rMax: RADIUS_MAX });
  function clampDesired() {
    const L = limits();
    desiredSpherical.phi = THREE.MathUtils.clamp(desiredSpherical.phi, L.pMin, L.pMax);
    desiredSpherical.radius = THREE.MathUtils.clamp(desiredSpherical.radius, L.rMin, L.rMax);
    // Drag-orbit only sways around the current view's own angle, so it can never swing
    // round to the far end of the nave or behind exhibits.
    const anchor = followMode ? FOLLOW_THETA : anchorTheta;
    let d = desiredSpherical.theta - anchor;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    desiredSpherical.theta = anchor + THREE.MathUtils.clamp(d, -FOLLOW_THETA_SPAN, FOLLOW_THETA_SPAN);
  }

  function syncSphericalFromPos(posVec, tgtVec) {
    const offset = _pos.copy(posVec).sub(tgtVec);
    spherical.setFromVector3(offset);
    desiredSpherical.copy(spherical);
    clampDesired();
    spherical.copy(desiredSpherical);
  }
  syncSphericalFromPos(OVERVIEW_POS, OVERVIEW_TARGET);

  let tweenActive = false;
  let tweenElapsed = 0;
  const tweenStartPos = new THREE.Vector3();
  const tweenEndPos = new THREE.Vector3();
  const tweenStartTarget = new THREE.Vector3();
  const tweenEndTarget = new THREE.Vector3();

  // Near-plane cutaway: in the follow view, clip whatever sits right in front of the lens
  // (south gable tracery, rose window) so it never buries the heroine.
  const FOLLOW_NEAR_K = 0.35;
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
      lookPitch(SOVEREIGN_POS, THREE.MathUtils.lerp(0.02, 1.10, smooth01(0, 1, u)));
      setCameraFov(THREE.MathUtils.lerp(50, 58, smooth01(0, 1, u)));
      setCameraNear(0.1);
      lights = DARK(THREE.MathUtils.lerp(0.55, 0.15, smooth01(0, 0.30, u)));
      tiltShift = 0;
    } else if (sec < T_DIVE + T_LOOK + T_IGNITE) {
      const t = sec - T_DIVE - T_LOOK;
      const settle = smooth01(0.5, T_IGNITE, t);
      lookPitch(SOVEREIGN_POS, THREE.MathUtils.lerp(1.10, SOVEREIGN_PITCH, settle));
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
      _look.lerpVectors(SOVEREIGN_TARGET, HEROINE_START, smooth01(0.0, 0.8, e));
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
        desiredSpherical.radius += delta * 0.09;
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

  function interruptTourToExplore() {
    if (stage !== 'autoplay') return;
    const forward = _dir.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const fallbackTarget = _look.copy(camera.position).addScaledVector(forward, 22);
    fallbackTarget.y = THREE.MathUtils.clamp(fallbackTarget.y, 1.2, 16.0);

    stage = 'explore';
    tourPaused = false;
    tweenActive = false;
    setCameraFov(CINEMA_FOV);
    target.copy(fallbackTarget);
    desiredTarget.copy(fallbackTarget);
    syncSphericalFromPos(camera.position, fallbackTarget);
    onStageChange?.('explore');
  }

  // Default explore view: the HD-2D camera trailing the heroine
  function enterExplore(snap = false) {
    stage = 'explore';
    tourPaused = false;
    setCameraFov(CINEMA_FOV);
    enterFollow({ snap, resetAngle: true });
    onStageChange?.('explore');
  }

  function enterFollow({ snap = false, resetAngle = false, radius = null } = {}) {
    const wasFollowing = followMode;
    followMode = true;
    if (resetAngle || !wasFollowing) {
      desiredSpherical.set(radius ?? FOLLOW_RADIUS, FOLLOW_PHI, FOLLOW_THETA);
    } else if (radius !== null) {
      desiredSpherical.radius = radius;
    }
    clampDesired();
    if (snap) {
      tweenActive = false;
      spherical.copy(desiredSpherical);
      target.copy(followTarget);
      desiredTarget.copy(followTarget);
      focusPoint.copy(followTarget);
      camera.position.copy(target).add(_pos.setFromSpherical(spherical));
      clampInterior(camera.position, true);
      camera.up.set(0, 1, 0);
      camera.lookAt(target);
      setCameraNear(0.2);
    } else if (!wasFollowing) {
      // glide from wherever we are (overview, exhibit) down into the follow pose
      const endPos = new THREE.Vector3().setFromSpherical(desiredSpherical).add(followTarget);
      focusPose(endPos.toArray(), followTarget.toArray(), false, CINEMA_FOV);
      followMode = true;
    }
  }

  function enterOverview() {
    focusPose(OVERVIEW_POS.toArray(), OVERVIEW_TARGET.toArray(), false, OVERVIEW_FOV);
  }

  // Aim a little ahead of the heroine (toward the painting) so she sits in the lower
  // third of the frame with the nave opening up in front of her.
  function setFollowTarget(x, y, z) {
    followTarget.set(x, y + FOLLOW_EYE_Y + FOLLOW_LEAD_Y, z - FOLLOW_LEAD_Z);
  }

  function focusPose(camPosArr, camTargetArr, snap = false, fov = CINEMA_FOV) {
    followMode = false;
    if (stage !== 'explore') {
      stage = 'explore';
      tourPaused = false;
      tweenActive = false;
      onStageChange?.('explore');
    }
    setCameraFov(fov);
    const nextPos = new THREE.Vector3(camPosArr[0], camPosArr[1], camPosArr[2]);
    const nextTgt = new THREE.Vector3(camTargetArr[0], camTargetArr[1], camTargetArr[2]);
    anchorTheta = Math.atan2(nextPos.x - nextTgt.x, nextPos.z - nextTgt.z);

    if (snap) {
      tweenActive = false;
      target.copy(nextTgt);
      desiredTarget.copy(nextTgt);
      focusPoint.copy(nextTgt);
      camera.position.copy(clampInterior(nextPos, false));
      syncSphericalFromPos(camera.position, nextTgt);
      camera.up.set(0, 1, 0);
      camera.lookAt(target);
      return;
    }

    tweenStartPos.copy(camera.position);
    tweenStartTarget.copy(target);
    tweenEndPos.copy(nextPos);
    tweenEndTarget.copy(nextTgt);
    tweenElapsed = 0;
    tweenActive = true;
  }

  function zoomBy(deltaY) {
    if (stage !== 'explore') return;
    desiredSpherical.radius += deltaY * 0.030;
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

  const _offset = new THREE.Vector3();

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

    if (tweenActive) {
      tweenElapsed += dt;
      const raw = Math.min(1, tweenElapsed / TWEEN_DURATION);
      const e = raw * raw * raw * (raw * (raw * 6.0 - 15.0) + 10.0);
      camera.position.lerpVectors(tweenStartPos, tweenEndPos, e);
      camera.position.y += Math.sin(e * Math.PI) * 0.6;
      clampInterior(camera.position, followMode);
      target.lerpVectors(tweenStartTarget, tweenEndTarget, e);
      desiredTarget.copy(target);
      focusPoint.copy(target);
      syncSphericalFromPos(camera.position, target);
      camera.up.set(0, 1, 0);
      camera.lookAt(target);
      setCameraNear(0.2);
      if (raw >= 1) {
        tweenActive = false;
        if (followMode) clampDesired();
      }
      return;
    }

    if (followMode) desiredTarget.copy(followTarget);
    const damping = Math.min(1, dt * 7.5);
    spherical.theta += (desiredSpherical.theta - spherical.theta) * damping;
    spherical.phi += (desiredSpherical.phi - spherical.phi) * damping;
    spherical.radius += (desiredSpherical.radius - spherical.radius) * damping;
    target.lerp(desiredTarget, damping);
    focusPoint.copy(target);

    setCameraNear(0.2);
    _offset.setFromSpherical(spherical);
    camera.position.copy(target).add(_offset);
    clampInterior(camera.position, followMode);
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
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
