import * as THREE from 'three';
import { CENTERPIECE, PROJECTS } from './data.js';
import { createCathedralTextures } from './textures.js';
import { createCathedralMaterials } from './materials.js';
import { createSpiralStaircaseComponent } from './spiralStaircase.js';
import { createFoundationComponent } from './foundation.js';
import { createGothicShellComponent } from './gothicShell.js';
import { createDomeComponent } from './dome.js';
import { createTranseptsComponent } from './transepts.js';
import { createVeiledPaintingComponent } from './veiledPainting.js';
import { createPedestalsComponent } from './pedestals.js';
import { createChandeliersComponent } from './chandeliers.js';
import { createOrganComponent } from './organ.js';
import { createLightingComponent } from './lighting.js';
import { createCathedralPostFX } from './postfx.js';
import { createInteriorCollider } from './collision.js';
import { createCameraController } from './camera.js';
import { createHeroine } from './heroine.js';
import { createUIController } from './ui.js';

function showFallback() {
  const fb = document.getElementById('webgl-fallback');
  if (fb) fb.hidden = false;
}

const smooth01 = (e0, e1, v) => {
  const t = Math.max(0, Math.min(1, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

// Intro beats (9.3 s): dive 0-0.26, look-up 0.26-0.37, ignite 0.37-0.63, rise 0.63-1.
// Dim during the dive, chandeliers ignite near->far, painting beam lands as the camera settles.
function lightingForTourProgress(p) {
  const dip = smooth01(0.24, 0.34, p) * (1 - smooth01(0.38, 0.56, p));
  return {
    ambient: Math.max(0.3, 0.6 + 0.4 * smooth01(0.40, 0.62, p) - 0.3 * dip),
    lamps: [0, 1, 2, 3].map((i) => smooth01(0.38 + i * 0.038, 0.43 + i * 0.038, p)),
    corona: smooth01(0.52, 0.59, p),
    pools: smooth01(0.42, 0.56, p),
    painting: smooth01(0.56, 0.63, p),
  };
}

// Oblique telephoto close-up poses for exhibits (diorama style: high, off-axis, framed)
function exhibitDioramaPose(id) {
  if (id === CENTERPIECE.id) {
    return {
      camPos: [10.5, 6.8, -13.2],
      camTarget: [0.0, 4.6, -20.5],
      stand: [2.6, 0, -14.6],
    };
  }
  const proj = PROJECTS.find((p) => p.id === id);
  if (!proj) return null;
  const sign = proj.side === 'left' ? -1 : 1;
  const px = sign * 5.6;
  const pz = proj.bayZ;
  const approach = Math.sign(pz - 20) || -1;
  return {
    camPos: [-sign * 6.4, 5.4, pz + approach * 6.8],
    camTarget: [px, 1.5, pz],
    // beside the pedestal on the camera side, so she is in the close-up frame
    stand: [sign * 4.0, 0, pz + approach * 1.6],
  };
}

async function init() {
  const canvas = document.getElementById('cathedral-canvas');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
  } catch {
    showFallback();
    return;
  }
  if (!renderer || !renderer.getContext()) {
    showFallback();
    return;
  }

  let currentDpr = Math.min(window.devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(currentDpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.localClippingEnabled = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, window.innerWidth / window.innerHeight, 1.0, 380);

  const textures = createCathedralTextures(renderer);
  const matFactory = createCathedralMaterials(textures);
  const { mats } = matFactory;

  const lighting = createLightingComponent(scene, renderer, mats);
  const postfx = createCathedralPostFX(renderer, window.innerWidth, window.innerHeight, currentDpr);
  const collider = createInteriorCollider();

  const wireframeGroup = new THREE.Group();
  wireframeGroup.name = 'architecturalWireframe';
  const solidWorldGroup = new THREE.Group();
  solidWorldGroup.name = 'sanctuarySolidWorld';
  solidWorldGroup.visible = false;
  scene.add(wireframeGroup, solidWorldGroup);

  // Horizontal world clipping plane for the top-down Wireframe -> Solid Marble scan wave
  const scanClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -30.0);

  let ui = null;
  let cameraRig = null;
  let activeExhibitId = null;
  let hoveredExhibitId = null;
  let realLoadProgress = 0.0;
  let heroine = null;
  let lastTourLighting = null;
  const _focusTarget = new THREE.Vector3();
  const _heroinePos = new THREE.Vector3();
  const _worldNormal = new THREE.Vector3();

  let foundation = null;
  let gothicShell = null;
  let spiralStaircase = null;
  let veiledPainting = null;
  let pedestals = null;
  let chandeliers = null;
  let organ = null;

  function applyLoadingVisuals(p01) {
    const p = THREE.MathUtils.clamp(p01, 0, 1);
    realLoadProgress = p;
    renderer.clippingPlanes = [];
    solidWorldGroup.visible = false;
    wireframeGroup.visible = true;
    mats.wireframeLineMat.uniforms.uScanY.value = 30.0;
    mats.wireframeLineMat.uniforms.uWireProgress.value = smooth01(0.0, 0.96, p);
    mats.wireframeLineMat.uniforms.uWireOpacity.value = 1.0;
    lighting.setIntroVisuals({ ambient: 0.62, lamps: [0, 0, 0, 0], corona: 0, pools: 0, painting: 0 });

    ui?.setLoadProgress(p);
    cameraRig?.setLoadingProgress(p);
  }

  function applyMaterializeVisuals(m01, scanY) {
    solidWorldGroup.visible = true;
    const wireFade = 1.0 - smooth01(0.86, 1.0, m01);
    wireframeGroup.visible = wireFade > 0.01;
    mats.wireframeLineMat.uniforms.uWireProgress.value = 1.0;
    mats.wireframeLineMat.uniforms.uScanY.value = scanY;
    mats.wireframeLineMat.uniforms.uWireOpacity.value = wireFade;

    scanClipPlane.constant = -scanY;
    renderer.clippingPlanes = m01 < 0.99 ? [scanClipPlane] : [];
    lighting.setMaterializeProgress(0.35 + 0.65 * smooth01(0.0, 0.85, m01));
  }

  const FULLY_LIT = { ambient: 1, lamps: [1, 1, 1, 1], corona: 1, pools: 1, painting: 1 };

  function settleTourLighting() {
    lastTourLighting = FULLY_LIT;
    lighting.setMaterializeProgress(1.0);
    lighting.setIntroVisuals(FULLY_LIT);
    postfx.setBloomBoost(0.0);
    postfx.setMotionBlur(0.0);
    postfx.setTiltShift(1);
  }

  cameraRig = createCameraController(camera, canvas, collider, {
    onMaterializeStep({ m, scanY, lights }) {
      applyMaterializeVisuals(m, scanY);
      if (lights) lighting.setIntroVisuals(lights);
    },
    onTourStep(info) {
      if (!info) return;
      ui?.updateTour(info);
      // Cathedral beats: chandelier ignition (near->far), painting gold beam late in the tour
      // Original intro lighting: dark dive, near-black look-up, chandeliers ignite near->far
      const lights = info.lights || lightingForTourProgress(info.progress);
      lighting.setIntroVisuals(lights);
      lighting.setMaterializeProgress(1.0);
      lastTourLighting = lights;
      postfx.setTiltShift(info.tiltShift ?? 1);
      postfx.setMotionBlur(info.motionBlur || 0);
      postfx.setBloomBoost(info.bloomBoost || 0);
    },
    onStageChange(stage) {
      ui?.setStage(stage);
      if (stage === 'loading' || stage === 'materialize') postfx.setTiltShift(0);
      if (stage === 'loading') {
        renderer.clippingPlanes = [];
        solidWorldGroup.visible = false;
        wireframeGroup.visible = true;
      } else if (stage === 'materialize') {
        solidWorldGroup.visible = true;
        wireframeGroup.visible = true;
      } else {
        renderer.clippingPlanes = [];
        wireframeGroup.visible = false;
        mats.wireframeLineMat.uniforms.uWireOpacity.value = 0.0;
        solidWorldGroup.visible = true;
        lighting.setMaterializeProgress(1.0);
        if (stage === 'explore') {
          // Every tour exit (skip, drag-interrupt, completion) settles fully lit
          settleTourLighting();
        }
      }
    },
  });

  function renderAll() {
    const floorMaterialized = renderer.clippingPlanes.length === 0 || scanClipPlane.constant >= 0.0;
    if (foundation && solidWorldGroup.visible && floorMaterialized) {
      foundation.updateReflection(renderer, scene, camera);
    }
    postfx.render(scene, camera);
    const showHud = cameraRig.getStage() === 'explore' && document.body.dataset.hideUi !== 'true';
    ui?.updatePins(camera, window.innerWidth, window.innerHeight, showHud);
  }

  function onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(w, h);
    postfx.setSize(w, h, currentDpr);
  }
  window.addEventListener('resize', onResize);

  // ---- WASD / arrow keys: walk relative to the camera ----
  const WALK_KEYS = {
    KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1],
    KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
  };
  const heldKeys = new Set();
  let steering = false;
  window.addEventListener('keydown', (e) => {
    if (!WALK_KEYS[e.code] || e.ctrlKey || e.metaKey || e.altKey) return;
    if (cameraRig.getStage() !== 'explore') return;
    e.preventDefault();
    heldKeys.add(e.code);
    leaveExhibit();
  });
  window.addEventListener('keyup', (e) => heldKeys.delete(e.code));
  window.addEventListener('blur', () => heldKeys.clear());

  function steerHeroine() {
    if (!heroine) return;
    let right = 0;
    let ahead = 0;
    for (const code of heldKeys) {
      right += WALK_KEYS[code][0];
      ahead += WALK_KEYS[code][1];
    }
    const moving = (right !== 0 || ahead !== 0) && cameraRig.getStage() === 'explore';
    if (!moving && !steering) return;
    heroine.getPosition(_heroinePos);
    if (moving) {
      camera.getWorldDirection(_worldNormal);
      const yaw = Math.atan2(_worldNormal.x, _worldNormal.z) - Math.atan2(right, ahead);
      heroine.walkTo(_heroinePos.x + Math.sin(yaw), _heroinePos.z + Math.cos(yaw));
    } else {
      heroine.walkTo(_heroinePos.x, _heroinePos.z); // released: stop here
    }
    steering = moving;
  }

  let lastTime = null;
  let perfFrames = 0;
  let perfSum = 0;
  let fps = 60;
  let fpsFrames = 0;
  let fpsTimer = 0;

  function animate(now) {
    requestAnimationFrame(animate);
    if (document.hidden) {
      lastTime = null;
      return;
    }
    const rawDt = lastTime === null ? 0 : Math.max(0, (now - lastTime) / 1000);
    lastTime = now;

    if (rawDt > 0 && rawDt < 0.25) {
      perfFrames += 1;
      perfSum += rawDt;
      if (perfFrames >= 45) {
        const avgMs = (perfSum / perfFrames) * 1000;
        perfFrames = 0;
        perfSum = 0;
        if (avgMs > 22 && currentDpr > 0.85) {
          currentDpr = Math.max(0.85, +(currentDpr - 0.2).toFixed(2));
          onResize();
        }
      }
      fpsFrames += 1;
      fpsTimer += rawDt;
      if (fpsTimer >= 0.5) {
        fps = Math.max(1, Math.round(fpsFrames / fpsTimer));
        fpsFrames = 0;
        fpsTimer = 0;
      }
    }

    const dt = Math.min(0.05, rawDt);
    const elapsed = now * 0.001;

    steerHeroine();
    cameraRig.update(dt);
    heroine?.update(dt, elapsed, camera);
    veiledPainting?.update(dt, elapsed);
    pedestals?.update(dt, elapsed);
    chandeliers?.update(dt, elapsed, camera);
    organ?.update(dt, elapsed);
    if (heroine) {
      // Hidden during the first-person intro; she appears as the camera pulls back behind her
      const st = cameraRig.getStage();
      heroine.getPosition(_heroinePos);
      // ...and steps out of the way when the free camera moves into her (first person, looking up)
      const gap = Math.hypot(camera.position.x - _heroinePos.x, camera.position.y - _heroinePos.y - 0.8, camera.position.z - _heroinePos.z);
      heroine.group.visible = (st === 'explore' && gap > 1.9)
        || (st === 'autoplay' && cameraRig.getTourState().stopId === 'follow');
      if (st === 'explore') postfx.setTiltShift(1 - cameraRig.getWideness());
      cameraRig.setFollowTarget(_heroinePos.x, _heroinePos.y, _heroinePos.z);
    }
    // The camera now always stays inside. Only the spiral-stair drum (centre 0,18, r ~4.7)
    // can stand between a trailing camera and the heroine: lift it out when the camera is in
    // it or the sight line to her crosses it.
    if (spiralStaircase) {
      const trailing = cameraRig.isFollowing()
        || (cameraRig.getStage() === 'autoplay' && cameraRig.getTourState().stopId === 'follow');
      let blocks = false;
      if (trailing && heroine) {
        const ax = camera.position.x;
        const az = camera.position.z;
        const bx = _heroinePos.x;
        const bz = _heroinePos.z;
        const dx = bx - ax;
        const dz = bz - az;
        const len2 = dx * dx + dz * dz || 1;
        const t = THREE.MathUtils.clamp(((0 - ax) * dx + (18 - az) * dz) / len2, 0, 1);
        const cx = ax + dx * t;
        const cz = az + dz * t;
        // while she climbs it, the staircase stays
        blocks = Math.hypot(cx, cz - 18) < 5.6 && Math.hypot(bx, bz - 18) > 5.2;
      }
      spiralStaircase.group.visible = !blocks;
    }
    cameraRig.getFocusTarget(_focusTarget);
    gothicShell?.update(dt, camera, _focusTarget);
    lighting.update(dt, elapsed, camera);
    if (mats.vaultSkyTime) mats.vaultSkyTime.value = elapsed; // nebula vault star twinkle

    renderAll();
  }
  requestAnimationFrame(animate);

  const earlyUI = createUIController({
    pinAnchors: {},
    onSelectExhibit: () => {},
    onStepExhibit: () => {},
    onPresetSelect: () => {},
    onToggleTourPause: () => {},
    onSkipTour: () => {},
    onReplayTour: () => {},
  });
  ui = earlyUI;
  applyLoadingVisuals(0.0);

  const loadTasks = [
    {
      weight: 10,
      run: () => {
        spiralStaircase = createSpiralStaircaseComponent(mats);
        wireframeGroup.add(spiralStaircase.wireframeMesh);
        solidWorldGroup.add(spiralStaircase.group);
      },
    },
    {
      weight: 10,
      run: () => {
        gothicShell = createGothicShellComponent(mats);
        wireframeGroup.add(gothicShell.wireframeMesh);
        solidWorldGroup.add(gothicShell.group);
      },
    },
    { weight: 10, run: () => matFactory.buildCoreStoneAndMetal() },
    { weight: 10, run: () => matFactory.buildFloorsAndDraperies() },
    { weight: 8, run: () => matFactory.buildStainedGlassAndVFX() },
    {
      weight: 8,
      run: () => {
        for (const part of [createDomeComponent(textures, mats), createTranseptsComponent(textures, mats)]) {
          wireframeGroup.add(part.wireframeMesh);
          solidWorldGroup.add(part.group);
        }
      },
    },
    { weight: 10, run: () => textures.uploadAllToGPU(renderer) },
    {
      weight: 8,
      run: () => {
        foundation = createFoundationComponent(mats);
        solidWorldGroup.add(foundation.group);
        if (foundation.wireframeMesh) wireframeGroup.add(foundation.wireframeMesh);
      },
    },
    {
      weight: 8,
      run: () => {
        veiledPainting = createVeiledPaintingComponent(textures, mats);
        solidWorldGroup.add(veiledPainting.group);
        textures.uploadAllToGPU(renderer);
      },
    },
    {
      weight: 8,
      run: () => {
        pedestals = createPedestalsComponent(textures, mats);
        solidWorldGroup.add(pedestals.group);
        if (pedestals.wireframeMesh) wireframeGroup.add(pedestals.wireframeMesh);
        textures.uploadAllToGPU(renderer);
      },
    },
    {
      weight: 8,
      run: () => {
        chandeliers = createChandeliersComponent(mats);
        solidWorldGroup.add(chandeliers.group);
        if (chandeliers.wireframeMesh) wireframeGroup.add(chandeliers.wireframeMesh);
      },
    },
    {
      weight: 8,
      run: () => {
        organ = createOrganComponent(mats, textures);
        solidWorldGroup.add(organ.group);
        if (organ.wireframeMesh) wireframeGroup.add(organ.wireframeMesh);
      },
    },
    {
      weight: 8,
      run: () => {
        lighting.buildEnvironment();
        lighting.buildLightsAndRays();
        lighting.bindComponents({ gothicShell, chandeliers, pedestals });
        lighting.setIntroVisuals({ ambient: 1, lamps: [1, 1, 1, 1], corona: 1, pools: 1, painting: 1 });
        solidWorldGroup.add(lighting.group);
      },
    },
    {
      weight: 6,
      run: () => {
        heroine = createHeroine();
        heroine.setCollider(collider);
        heroine.placeAt(0.0, cameraRig.HEROINE_START_Z, true); // open nave, just ahead of the intro's eye point
        solidWorldGroup.add(heroine.group);
      },
    },
    {
      weight: 6,
      run: () => {
        lighting.setMaterializeProgress(1.0);
        solidWorldGroup.visible = true;
        // Pre-compile both clipping-plane materialize shaders and bake static shadows
        scanClipPlane.constant = -8.0;
        renderer.clippingPlanes = [scanClipPlane];
        renderer.compile(scene, camera);
        lighting.bakeStaticShadows();
        postfx.render(scene, camera);
        renderer.clippingPlanes = [];
        renderer.compile(scene, camera);
        postfx.render(scene, camera);
        solidWorldGroup.visible = false;
      },
    },
  ];

  const totalWeight = loadTasks.reduce((a, t) => a + t.weight, 0);
  let doneWeight = 0;

  for (let i = 0; i < loadTasks.length; i++) {
    loadTasks[i].run();
    doneWeight += loadTasks[i].weight;
    const pct = doneWeight / totalWeight;
    applyLoadingVisuals(pct);
    renderAll();
    // 3 frames per real resource batch lets the architectural wireframe sweep clearly
    await nextFrame();
    await nextFrame();
    await nextFrame();
  }

  window.__CATHEDRAL_COMPONENTS__ = {
    spiralStaircase,
    foundation,
    gothicShell,
    veiledPainting,
    pedestals,
    chandeliers,
    organ,
    lighting,
    postfx,
    collider,
    heroine,
  };

  const exhibitOrder = [CENTERPIECE.id, ...PROJECTS.map((p) => p.id)];

  function selectExhibit(id) {
    activeExhibitId = id;
    pedestals.setActiveExhibit(activeExhibitId, hoveredExhibitId);
    if (!id) {
      ui?.closeExhibit();
      return;
    }
    ui?.showExhibit(id);
    // Close-up first (the oblique telephoto framing), while the heroine walks over beside it
    const pose = exhibitDioramaPose(id);
    if (pose) {
      cameraRig.focusPose(pose.camPos, pose.camTarget, false, 26);
      heroine?.walkTo(pose.stand[0], pose.stand[2]);
    }
  }

  // Walking on closes the exhibit card and returns the camera to the heroine
  function leaveExhibit() {
    if (activeExhibitId) selectExhibit(null);
    cameraRig.enterFollow();
  }

  function stepExhibit(dir) {
    const curIdx = activeExhibitId ? exhibitOrder.indexOf(activeExhibitId) : -1;
    const nextIdx =
      curIdx === -1
        ? dir > 0
          ? 1
          : exhibitOrder.length - 1
        : (curIdx + dir + exhibitOrder.length) % exhibitOrder.length;
    selectExhibit(exhibitOrder[nextIdx]);
  }

  ui = createUIController({
    pinAnchors: {
      ...pedestals.pinAnchors,
      [CENTERPIECE.id]: veiledPainting.pinAnchor,
    },
    onSelectExhibit: selectExhibit,
    onStepExhibit: stepExhibit,
    onPresetSelect: (presetKey) => {
      activeExhibitId = null;
      pedestals.setActiveExhibit(null, hoveredExhibitId);
      ui?.setActivePreset(presetKey);
      if (presetKey === 'overview') {
        cameraRig.enterOverview();
      }
    },
    onToggleTourPause: () => {
      const st = cameraRig.getTourState();
      cameraRig.pauseTour(!st.paused);
    },
    onSkipTour: () => {
      cameraRig.skipTour();
    },
    onReplayTour: () => {
      activeExhibitId = null;
      pedestals.setActiveExhibit(null, null);
      ui?.closeExhibit();
      lastTourLighting = null;
      cameraRig.startMaterialize();
    },
  });

  window.addEventListener(
    'wheel',
    (e) => {
      const insideCard = e.target && e.target.closest && e.target.closest('#exhibit-card');
      if (insideCard) return;
      e.preventDefault();
      cameraRig.zoomBy(e.deltaY);
    },
    { passive: false }
  );

  // ---- picking: pedestal / painting click, else floor walk ----
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const interactiveMeshes = [...pedestals.hitMeshes, veiledPainting.hitMesh];
  const floorMeshes = [foundation.group];

  canvas.addEventListener('pointermove', (e) => {
    if (cameraRig.getStage() !== 'explore') return;
    const rect = canvas.getBoundingClientRect();
    ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(interactiveMeshes, false);
    hoveredExhibitId = hits.length > 0 ? hits[0].object.userData.exhibitId : null;
    canvas.style.cursor = hoveredExhibitId ? 'pointer' : 'grab';
    pedestals.setActiveExhibit(activeExhibitId, hoveredExhibitId);
  });

  canvas.addEventListener('click', (e) => {
    if (cameraRig.getStage() !== 'explore' || !cameraRig.wasClick()) return;
    const rect = canvas.getBoundingClientRect();
    ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(interactiveMeshes, false);
    if (hits.length > 0) {
      selectExhibit(hits[0].object.userData.exhibitId);
      return;
    }
    // Click the floor -> the heroine walks there (diorama click-to-walk)
    const floorHits = raycaster.intersectObjects(floorMeshes, true);
    for (let i = 0; i < floorHits.length; i += 1) {
      const h = floorHits[i];
      if (!h.object || h.object.name === 'floorMirror' || h.object.name === 'outdoorGround') continue;
      // face.normal is in the mesh's local space; the nave floor is a rotated plane,
      // so compare the WORLD normal or every nave click is rejected
      if (!h.face) continue;
      _worldNormal.copy(h.face.normal).transformDirection(h.object.matrixWorld);
      if (_worldNormal.y < 0.5) continue;
      if (!h.object.visible || !h.object.parent?.visible) continue;
      heroine?.walkTo(h.point.x, h.point.z);
      leaveExhibit();
      return;
    }
  });

  const params = new URLSearchParams(window.location.search);
  window.__CATHEDRAL_READY__ = true;

  if (params.get('intro') === '0') {
    cameraRig.enterExplore(true);
    lighting.setIntroVisuals({ ambient: 1, lamps: [1, 1, 1, 1], corona: 1, pools: 1, painting: 1 });
  } else {
    // 100% loaded -> gold scan materialization from the high overview, then guided tour
    cameraRig.startMaterialize();
  }

  window.__CATHEDRAL_DEBUG__ = {
    scene,
    camera,
    setLoadingProgress(p01, { hideUi = true } = {}) {
      document.body.dataset.hideUi = hideUi ? 'true' : 'false';
      cameraRig.setLoadingProgress(p01);
      applyLoadingVisuals(p01);
      renderAll();
    },
    setMaterializeProgress(m01, { hideUi = true } = {}) {
      document.body.dataset.hideUi = hideUi ? 'true' : 'false';
      cameraRig.setMaterializeProgress(m01);
      lighting.update(0, 1.0, camera);
      renderAll();
    },
    seekTour(progress01, { hideUi = true } = {}) {
      document.body.dataset.hideUi = hideUi ? 'true' : 'false';
      const st = cameraRig.seekTour(progress01);
      lighting.update(0, 1.0, camera);
      renderAll();
      return st;
    },
    // The only remaining preset is the overview; goToOverview snaps to it deterministically.
    goToOverview({ hideUi = true } = {}) {
      document.body.dataset.hideUi = hideUi ? 'true' : 'false';
      renderer.clippingPlanes = [];
      wireframeGroup.visible = false;
      solidWorldGroup.visible = true;
      lighting.setMaterializeProgress(1.0);
      ui?.setActivePreset('overview');
      cameraRig.enterExplore(true);
      lighting.update(0, 1.0, camera);
      renderAll();
    },
    setCamera(posArr, targetArr, { hideUi = true, fov = 24 } = {}) {
      document.body.dataset.hideUi = hideUi ? 'true' : 'false';
      renderer.clippingPlanes = [];
      wireframeGroup.visible = false;
      solidWorldGroup.visible = true;
      lighting.setMaterializeProgress(1.0);
      cameraRig.focusPose(posArr, targetArr, true, fov);
      heroine?.update(0, 1.0, camera);
      lighting.update(0, 1.0, camera);
      renderAll();
    },
    selectExhibit,
    getHeroineState() {
      if (!heroine) return null;
      const p = new THREE.Vector3();
      heroine.getPosition(p);
      return { walking: heroine.isWalking(), position: p.toArray().map((n) => +n.toFixed(3)) };
    },
    getCameraState() {
      return {
        stage: cameraRig.getStage(),
        tour: cameraRig.getTourState(),
        loadProgress: +realLoadProgress.toFixed(3),
        position: camera.position.toArray().map((n) => +n.toFixed(3)),
        fov: +camera.fov.toFixed(1),
      };
    },
    getMetrics() {
      const texStats = textures.getStats();
      const sceneStats = postfx.getSceneStats();
      return {
        drawCalls: sceneStats.calls,
        triangles: sceneStats.triangles,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        textureKB: texStats.totalKB,
        fps,
        stage: cameraRig.getStage(),
        loadProgress: +realLoadProgress.toFixed(3),
      };
    },
  };
}

init();
