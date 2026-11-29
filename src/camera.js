import * as THREE from 'three';
import { smooth01 } from './geo.js';

/**
 * 2.5D Diorama Camera Controller (homepage visual language):
 * 1) 'loading'   : look straight down the spiral stairwell while the blueprint draws
 * 2) 'materialize': gold scan wave sweeps down through the stairwell
 * 3) 'autoplay'  : stairwell dive -> vault look-up -> chandelier ignition -> rise to overview
 * 4) 'explore'   : damped spherical drag-orbit (elevation clamp) + wheel zoom, telephoto fov 24
 */

const OVERVIEW_TARGET = new THREE.Vector3(0.0, 6.5, 1.0);
// High oblique (~52deg) so the sight line clears the near arcade piers into the nave,
// pulled in to 0.56x of the original distance so the cut-open model fills the frame.
const OVERVIEW_POS = new THREE.Vector3(80.4, 140.9, 68.5)
  .sub(OVERVIEW_TARGET)
  .multiplyScalar(0.56)
  .add(OVERVIEW_TARGET);
const CINEMA_FOV = 24;

const PHI_MIN = 0.489; // 62deg elevation cap
const PHI_MAX = 1.186; // 22deg elevation floor
const RADIUS_MIN = 10.0;
const RADIUS_MAX = 190.0;
const TWEEN_DURATION = 1.15;

// Opening sequence (restored from the first-person build, then lifted into the diorama):
//   dive   : straight down the spiral stairwell to eye level
//   lookup : tilt up toward the brass chandeliers (the diorama cut has no vault)
//   ignite : chandeliers light near->far, settle facing the veiled painting
//   rise   : pull back and up out of the cut into the dollhouse overview
const STAIRWELL_POS = new THREE.Vector3(0.0, 15.8, 18.0);
const SOVEREIGN_POS = new THREE.Vector3(0.0, 1.6, 12.0);
const SOVEREIGN_TARGET = new THREE.Vector3(0.0, 4.75, -20.5);
const SOVEREIGN_PITCH = Math.atan2(
  SOVEREIGN_TARGET.y - SOVEREIGN_POS.y,
  Math.abs(SOVEREIGN_TARGET.z - SOVEREIGN_POS.z)
);
const T_DIVE = 2.4;
const T_LOOK = 1.0;
const T_IGNITE = 2.5;
const T_RISE = 3.4;
const AUTOPLAY_DURATION = T_DIVE + T_LOOK + T_IGNITE + T_RISE;
const B_LOOK = T_DIVE / AUTOPLAY_DURATION;
const B_IGNITE = (T_DIVE + T_LOOK) / AUTOPLAY_DURATION;
const B_RISE = (T_DIVE + T_LOOK + T_IGNITE) / AUTOPLAY_DURATION;
const TOUR_STOPS = [
  { id: 'dive', index: 0, label: '序 · 螺旋阶梯俯冲', tStart: 0 },
  { id: 'chandeliers', index: 1, label: '仰望 · 黄铜吊灯', tStart: B_LOOK },
  { id: 'ignite', index: 2, label: '点灯 · 未竟之作', tStart: B_IGNITE },
  { id: 'overview', index: -1, label: '全景俯瞰 · 剖切沙盘', tStart: B_RISE },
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
  const MAT_DURATION = 1.60;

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
  const risePosCurve = new THREE.CatmullRomCurve3([
    SOVEREIGN_POS.clone(),
    new THREE.Vector3(1.5, 5.5, 18.0),
    new THREE.Vector3(14.0, 30.0, 34.0),
    OVERVIEW_POS.clone(),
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

  function syncSphericalFromPos(posVec, tgtVec) {
    const offset = _pos.copy(posVec).sub(tgtVec);
    spherical.setFromVector3(offset);
    spherical.phi = THREE.MathUtils.clamp(spherical.phi, PHI_MIN, PHI_MAX);
    spherical.radius = THREE.MathUtils.clamp(spherical.radius, RADIUS_MIN, RADIUS_MAX);
    desiredSpherical.copy(spherical);
  }
  syncSphericalFromPos(OVERVIEW_POS, OVERVIEW_TARGET);

  let tweenActive = false;
  let tweenElapsed = 0;
  const tweenStartPos = new THREE.Vector3();
  const tweenEndPos = new THREE.Vector3();
  const tweenStartTarget = new THREE.Vector3();
  const tweenEndTarget = new THREE.Vector3();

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

  function emitTourProgress(rawT) {
    const stop = getStopForProgress(rawT);
    onTourStep?.({
      progress: rawT,
      paused: tourPaused,
      stopIndex: stop.index,
      stopId: stop.id,
      stopLabel: stop.label,
      tiltShift,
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
    const scanY = THREE.MathUtils.lerp(20.5, -1.4, smooth01(0.0, 0.96, m));
    onMaterializeStep?.({ m, scanY, tiltShift: 0 });
  }

  function applyTourAt(rawT) {
    const sec = THREE.MathUtils.clamp(rawT, 0, 1) * AUTOPLAY_DURATION;
    if (sec < T_DIVE) {
      const u = sec / T_DIVE;
      const curveT = THREE.MathUtils.clamp(1.0 - Math.pow(1.0 - u, 1.32), 0, 1);
      divePosCurve.getPoint(curveT, _pos);
      lookPitch(_pos, THREE.MathUtils.lerp(-1.555, 0.02, smooth01(0.38, 0.96, u)));
      const stretch = Math.sin(smooth01(0.06, 0.92, u) * Math.PI);
      setCameraFov(THREE.MathUtils.lerp(54, 50, u) + stretch * 20.0);
      tiltShift = 0;
    } else if (sec < T_DIVE + T_LOOK) {
      const u = (sec - T_DIVE) / T_LOOK;
      lookPitch(SOVEREIGN_POS, THREE.MathUtils.lerp(0.02, 0.42, smooth01(0, 1, u)));
      setCameraFov(THREE.MathUtils.lerp(50, 58, smooth01(0, 1, u)));
      tiltShift = 0;
    } else if (sec < T_DIVE + T_LOOK + T_IGNITE) {
      const t = sec - T_DIVE - T_LOOK;
      const settle = smooth01(0.5, T_IGNITE, t);
      lookPitch(SOVEREIGN_POS, THREE.MathUtils.lerp(0.42, SOVEREIGN_PITCH, settle));
      setCameraFov(THREE.MathUtils.lerp(58, 48, settle));
      tiltShift = 0;
    } else {
      const u = Math.min(1, (sec - T_DIVE - T_LOOK - T_IGNITE) / T_RISE);
      const e = u * u * u * (u * (u * 6.0 - 15.0) + 10.0);
      risePosCurve.getPoint(e, _pos);
      _look.lerpVectors(SOVEREIGN_TARGET, OVERVIEW_TARGET, smooth01(0.0, 0.7, e));
      camera.position.copy(_pos);
      camera.up.set(0, 1, 0);
      camera.lookAt(_look);
      focusPoint.copy(_look);
      setCameraFov(THREE.MathUtils.lerp(48, CINEMA_FOV, smooth01(0.15, 1.0, e)));
      tiltShift = smooth01(0.55, 1.0, e);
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
        desiredSpherical.radius = THREE.MathUtils.clamp(
          desiredSpherical.radius + delta * 0.09,
          RADIUS_MIN,
          RADIUS_MAX
        );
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
      desiredSpherical.phi = THREE.MathUtils.clamp(desiredSpherical.phi - dy * 0.0045, PHI_MIN, PHI_MAX);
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
    applyStairwellPose((1 - THREE.MathUtils.clamp(p01, 0, 1)) * 1.4);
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

  function enterExplore(snap = false) {
    stage = 'explore';
    tourPaused = false;
    tweenActive = false;
    setCameraFov(CINEMA_FOV);
    if (snap) {
      target.copy(OVERVIEW_TARGET);
      desiredTarget.copy(OVERVIEW_TARGET);
      focusPoint.copy(OVERVIEW_TARGET);
      camera.position.copy(OVERVIEW_POS);
      syncSphericalFromPos(OVERVIEW_POS, OVERVIEW_TARGET);
      camera.up.set(0, 1, 0);
      camera.lookAt(target);
    } else {
      focusPose(OVERVIEW_POS.toArray(), OVERVIEW_TARGET.toArray(), false);
    }
    onStageChange?.('explore');
  }

  function focusPose(camPosArr, camTargetArr, snap = false, fov = CINEMA_FOV) {
    if (stage !== 'explore') {
      stage = 'explore';
      tourPaused = false;
      tweenActive = false;
      onStageChange?.('explore');
    }
    setCameraFov(fov);
    const nextPos = new THREE.Vector3(camPosArr[0], camPosArr[1], camPosArr[2]);
    const nextTgt = new THREE.Vector3(camTargetArr[0], camTargetArr[1], camTargetArr[2]);

    if (snap) {
      tweenActive = false;
      target.copy(nextTgt);
      desiredTarget.copy(nextTgt);
      focusPoint.copy(nextTgt);
      camera.position.copy(nextPos);
      syncSphericalFromPos(nextPos, nextTgt);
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
    desiredSpherical.radius = THREE.MathUtils.clamp(
      desiredSpherical.radius + deltaY * 0.030,
      RADIUS_MIN,
      RADIUS_MAX
    );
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
      camera.position.y += Math.sin(e * Math.PI) * 1.4;
      target.lerpVectors(tweenStartTarget, tweenEndTarget, e);
      desiredTarget.copy(target);
      focusPoint.copy(target);
      syncSphericalFromPos(camera.position, target);
      camera.up.set(0, 1, 0);
      camera.lookAt(target);
      if (raw >= 1) tweenActive = false;
      return;
    }

    const damping = Math.min(1, dt * 7.5);
    spherical.theta += (desiredSpherical.theta - spherical.theta) * damping;
    spherical.phi += (desiredSpherical.phi - spherical.phi) * damping;
    spherical.radius += (desiredSpherical.radius - spherical.radius) * damping;
    target.lerp(desiredTarget, damping);
    focusPoint.copy(target);

    _offset.setFromSpherical(spherical);
    camera.position.copy(target).add(_offset);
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
    OVERVIEW_POS: OVERVIEW_POS.toArray(),
    OVERVIEW_TARGET: OVERVIEW_TARGET.toArray(),
    startMaterialize,
    setMaterializeProgress,
    seekTour,
    pauseTour,
    skipTour,
    interruptTourToExplore,
    enterExplore,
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
