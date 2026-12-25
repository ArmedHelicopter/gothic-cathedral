# 2.5D HD-2D Cathedral Diorama & Open-Source Project Museum

A fully procedural, offline single-file Three.js diorama in ivory stone, midnight navy and pale gold — the same cathedral, seen as a cut-open model in the visual language of ArmedHelicopter.github.io (telephoto fov 24 from a high oblique angle, drag-orbit + wheel-zoom, guided landmark tour, pixel chibi guide, tilt-shift depth of field).

## Highlights
- **Zero external assets**: geometry, marble, stained glass, project emblems, organ pipes, candle flames and the pixel heroine are generated in code; Three.js is bundled locally.
- **Dollhouse cutaway**: the roof shell and vault webs above y ≈ 17 are removed; vaulting shafts, springers and arch-profiled rib stubs keep the vault language readable; the cut gables carry gold cornices.
- **View-fading walls**: the outer aisle walls, three-storey elevation, aisle vault webs and gables dissolve smoothly per side per bay when they face the camera (damped opacity, no popping), so the nave, aisles, all 8 pedestals, chandeliers, organ gallery and painting stay visible from the overview. Back walls, piers and windows stay solid.
- **Homepage-style navigation**: telephoto PerspectiveCamera fov 24 with an OVERVIEW pose scaled to the ~27×55 m footprint; drag to orbit (elevation clamped ~22°–62°), wheel to zoom (clamped radius), pinch on touch.
- **Pixel chibi guide**: a 72×88 procedural pixel heroine (idle blink + 4-frame walk cycle, mirrored) on a NearestFilter billboard with contact AO. Click the floor and she walks there through the interior collider (nave, aisles, spiral stair and organ gallery are walkable).
- **Exhibit close-ups**: click a pedestal or the veiled painting and the camera eases to an oblique telephoto close-up while the existing project card opens and she walks to stand beside it.
- **Guided tour intro**: the blueprint wireframe and gold scan-wave materialization play from the high overview, then an autoplay tour visits 入口与螺旋梯 → 中殿展台（左/右）→ 管风琴楼廊 → 星形拱顶仰角 → 未竟之作, with chandelier near-to-far ignition and the painting's gold beam during the tour. Tour bar shows stop index + label, progress, 暂停/继续 and 跳过巡游; skip lands on the same end state; reduced motion skips the tour entirely.
- **HD-2D look**: tilt-shift miniature focal band merged with the cathedral's navy bloom, vignette and NaN-safe HDR pipeline; pixel sprite stays crisp with nearest filtering. Blue-hour palette, chandeliers, stellar vault ribs, checkerboard floor and 8 pedestals all preserved.

## Controls
- **Drag**: orbit the diorama; **wheel**: zoom; **pinch**: zoom on touch
- **Click the floor**: the heroine walks there
- **Click an exhibit** (pedestal, pin, dock chip): oblique telephoto close-up + project details
- **全景俯瞰** button: return to the overview; **重播开场巡游**: replay the tour

## Build and run

```bash
python tools/build_cathedral.py
```

Open `index.html` directly. Add `?intro=0` to start at the final illuminated overview. Runtime components are exposed through `window.__CATHEDRAL_COMPONENTS__`, and deterministic capture/debug controls through `window.__CATHEDRAL_DEBUG__`.

## Acceptance captures

```bash
python tools/capture_cathedral_shots.py shots
```

This saves the diorama overview, the 中殿 tour stop, a pedestal close-up with the heroine, the organ gallery and the veiled painting into `shots/` (not committed).

## 会站起来的图纸

`plan/index.html` 是一张单独的网页，和教堂互不影响。它把开源项目 research-loop 画成一张平面图，然后让这张图立成一座建筑：圆厅是提案，锁上的方屋是执行，两扇门的三角厅是审计，高架桥把不成立的结论送回起点。

- 空格或翻页笔开始，再按空格暂停。
- 左右方向键换章节，R 回到图纸。
- 按住鼠标拖动可以转头看。

改了 `plan/model.py` 里的建筑，就重新烘焙光照，再打包：

```bash
python plan/bake.py --samples 192   # 烘焙光照，要几分钟
python plan/build.py                # 打包成 plan/index.html
python plan/check.py --out shots    # 用真浏览器检查画面、按键和联网请求，加 --play 再测一遍帧率
```
