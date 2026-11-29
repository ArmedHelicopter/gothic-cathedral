import * as THREE from 'three';
import { smooth01 } from './geo.js';

/**
 * 2.5D Diorama Camera Controller (homepage visual language):
 * 1) 'loading'   : hold high telephoto overview while blueprint wireframe draws
 * 2) 'materialize': gold scan wave rises while camera holds the overview (no FPV dive)
 * 3) 'autoplay'  : guided landmark tour over 6 stops with pause/skip support
 * 4) 'explore'   : damped spherical drag-orbit (elevation clamp) + wheel zoom, telephoto fov 24
 */

const OVERVIEW_TARGET = new THREE.Vector3(0.0, 6.5, 1.0);
// Same viewing direction as before, pulled in to 0.62x distance (~105 m) so the
// cut-open model fills ~75-80% of the frame instead of ~45%.
const OVERVIEW_POS = new THREE.Vector3(80.4, 140.9, 68.5)
  .sub(OVERVIEW_TARGET)
  .multiplyScalar(0.62)
  .add(OVERVIEW_TARGET);
const CINEMA_FOV = 24;

const PHI_MIN = 0.489; // 62deg elevation cap
const PHI_MAX = 1.186; // 22deg elevation floor
const RADIUS_MIN = 10.0;
const RADIUS_MAX = 190.0;
const TWEEN_DURATION = 1.15;

// Guided tour stops (pos, look-at target, label) — high oblique telephoto with
// sight lines through the open dollhouse cut (near walls auto-fade).
const TOUR_KF = [
  {
    pos: [13.5, 18.5, 34.0], att: [0.0, 2.0, 19.0],
    stop: { id: 'entrance', index: 0, label: '01/06 · 入口与螺旋梯' },
  },
  {
    // Above the dollhouse cut (y 27 > cut ~17) and inside the wall line, looking north
    // down the pedestal row: no wall, window tracery or mezzanine deck crosses the view.
    // Camera over the nave on the opposite side of the axis, so the row's own
    // elevation (x = ±9.2) sits BEHIND the pedestals rather than between.
    pos: [3.5, 27.0, 18.0], att: [-5.6, 1.4, 0.5],
    stop: { id: 'nave-left', index: 1, label: '02/06 · 中殿展台 · 左列' },
  },
  {
    pos: [-3.5, 27.0, 18.0], att: [5.6, 1.4, 0.5],
    stop: { id: 'nave-right', index: 2, label: '03/06 · 中殿展台 · 右列' },
  },
  {
    pos: [0.0, 18.0, 42.0], att: [0.0, 11.0, 27.0],
    stop: { id: 'organ', index: 3, label: '04/06 · 管风琴楼廊' },
  },
  {
    pos: [9.5, 21.0, 3.0], att: [0.0, 15.5, -4.5],
    stop: { id: 'vault', index: 4, label: '05/06 · 星形拱顶仰角' },
  },
  {
    pos: [9.0, 18.5, -10.0], att: [0.0, 4.4, -20.5],
    stop: { id: 'painting', index: 5, label: '06/06 · 未竟之作' },
  },
  {
    pos: OVERVIEW_POS.toArray(), att: OVERVIEW_TARGET.toArray(),
    stop: { id: 'overview', index: -1, label: '全景俯瞰 · 剖切沙盘' },
  },
];

const AUTOPLAY_DURATION = 30.0;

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
  const _prev = new THREE.Vector3();
  const _dir = new THREE.Vector3();

  const tourPosCurve = new THREE.CatmullRomCurve3(
    TOUR_KF.map((k) => new THREE.Vector3(...k.pos)),
    false,
    'centripetal',
    0.5
  );
  tourPosCurve.arcLengthDivisions = 1600;
  const tourAttCurve = new THREE.CatmullRomCurve3(
    TOUR_KF.map((k) => new THREE.Vector3(...k.att)),
    false,
    'centripetal',
    0.5
  );
  tourAttCurve.arcLengthDivisions = 1600;

  // Uniform-arc-length sampled tour track with light 2-pass smoothing (kills knot shudder).
  const CURVE_DIVS = 1200;
  const bakedPos = [];
  const bakedAtt = [];
  for (let k = 0; k <= CURVE_DIVS; k += 1) {
    const u = k / CURVE_DIVS;
    bakedPos.push(tourPosCurve.getPoint(u));
    bakedAtt.push(tourAttCurve.getPoint(u));
  }
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 1; i < CURVE_DIVS; i += 1) {
      bakedPos[i].lerp(bakedPos[i - 1].clone().add(bakedPos[i + 1]).multiplyScalar(0.5), 0.34);
      bakedAtt[i].lerp(bakedAtt[i - 1].clone().add(bakedAtt[i + 1]).multiplyScalar(0.5), 0.34);
    }
  }

  // Angular-velocity-limited speed profile: cap pan rate so the telephoto look stays smooth.
  const progressTable = new Float64Array(CURVE_DIVS + 1);
  {
    const ds = tourPosCurve.getLength() / CURVE_DIVS;
    let accumT = 0;
    for (let k = 1; k <= CURVE_DIVS; k += 1) {
      const uMid = (k - 0.5) / CURVE_DIVS;
      const pMid = bakedPos[k].distanceTo(bakedPos[k - 1]);
      const dAngRad = Math.acos(
        THREE.MathUtils.clamp(_dir.copy(bakedAtt[k]).sub(bakedPos[k]).normalize().dot(
          _prev.copy(bakedAtt[k - 1]).sub(bakedPos[k - 1]).normalize()
        ), -1, 1)
      );
      const dMid = pMid > 0.01 ? pMid : 0.01;
      const angPerMeter = dAngRad / dMid;
      const edge = (0.42 + 0.58 * smooth01(0, 8, uMid * ds * CURVE_DIVS))
        * (0.30 + 0.70 * smooth01(0, 10, 1 - uMid));
      const turnCap = 0.05 / Math.max(angPerMeter, 0.008);
      accumT += ds / Math.max(0.35, edge * Math.min(1.0, turnCap));
      progressTable[k] = accumT;
    }
    const total = progressTable[CURVE_DIVS] || 1;
    for (let k = 0; k <= CURVE_DIVS; k += 1) progressTable[k] /= total;
    progressTable[CURVE_DIVS] = 1;
  }

  function uFromProgress(rawT) {
    const p = THREE.MathUtils.clamp(rawT, 0, 1);
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    let lo = 0;
    let hi = CURVE_DIVS;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (progressTable[mid] <= p) lo = mid;
      else hi = mid;
    }
    const span = progressTable[hi] - progressTable[lo];
    const frac = span > 1e-9 ? (p - progressTable[lo]) / span : 0;
    return (lo + frac) / CURVE_DIVS;
  }

  const TOUR_STOPS = TOUR_KF.map((k, idx) => {
    if (!k.stop) return null;
    const u = idx / (TOUR_KF.length - 1);
    // Derive the stop's progress from the arc-length/velocity progressTable at its
    // keyframe so the label matches where the camera actually is on the curve.
    const sampleIdx = Math.min(CURVE_DIVS, Math.max(0, Math.round(u * CURVE_DIVS)));
    return { ...k.stop, tStart: idx === 0 ? 0 : progressTable[sampleIdx] };
  }).filter(Boolean);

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

  function emitTourProgress(rawT) {
    const stop = getStopForProgress(rawT);
    onTourStep?.({
      progress: rawT,
      paused: tourPaused,
      stopIndex: stop.index,
      stopId: stop.id,
      stopLabel: stop.label,
    });
  }

function applyOverviewPose(p01 = 1) {
  const p = THREE.MathUtils.clamp(p01, 0, 1);
  camera.position.set(
    OVERVIEW_POS.x,
    OVERVIEW_POS.y + (1 - p) * 4.0,
    OVERVIEW_POS.z + (1 - p) * 5.0
  );
  camera.up.set(0, 1, 0);
  camera.lookAt(OVERVIEW_TARGET);
  setCameraFov(CINEMA_FOV);
}

  function applyMaterializeAt(m01) {
    const m = THREE.MathUtils.clamp(m01, 0, 1);
    applyOverviewPose(1);
    const scanY = THREE.MathUtils.lerp(20.5, -1.4, smooth01(0.0, 0.96, m));
    onMaterializeStep?.({ m, scanY });
  }

  function applyTourAt(rawT) {
    const clampedT = THREE.MathUtils.clamp(rawT, 0, 1);
    const u = uFromProgress(clampedT);
    const c = u * CURVE_DIVS;
    const lo = Math.min(CURVE_DIVS - 1, Math.floor(c));
    const hi = lo + 1;
    const frac = c - lo;

    _pos.copy(bakedPos[lo]).lerp(bakedPos[hi], frac);
    _look.copy(bakedAtt[lo]).lerp(bakedAtt[hi], frac);

    camera.position.copy(_pos);
    camera.up.set(0, 1, 0);
    camera.lookAt(_look);
    focusPoint.copy(_look);
    setCameraFov(CINEMA_FOV);
    emitTourProgress(clampedT);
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
    applyOverviewPose(THREE.MathUtils.clamp(p01, 0, 1));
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
