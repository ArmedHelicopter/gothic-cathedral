# 2.5D HD-2D 沙盘（Diorama）改造规格

> 目标：把第一人称步行教堂博物馆，改成与 `_ref/github_front`（2.5D HD-2D 校园沙盘）同一视觉语言的剖切式沙盘：远摄 fov 24 高斜视角、拖拽环绕、滚轮缩放、地标自动巡游（进度条 + 暂停 + 跳过）、像素 Q 版女主角精灵、移轴景深。**保留**现有藏青/象牙/淡金配色、蓝调时刻光照、吊灯、星形拱顶肋、棋盘格地面、10 展台、帷幕画与管风琴楼廊 —— 同一座教堂的剖切模型，而非重绘。

## 1. 剖切（Dollhouse Cutaway）
- 拆除屋顶外壳与 y≈17 以上拱顶（vault webs/拱肋上半段、脊线、屋面 ExtrudeGeometry 塔楼式外壳）。
- 保留：束柱拱顶起始段（vaulting shafts / springers）、半高肋残段（低 stub，拱顶语言仍可读）。
- 朝向相机的外墙自动淡出：按视线方向对每面墙段计算法线与视线夹角，平滑透明度（无突跳）；
  北端后墙、束柱、花窗保持实体。从俯瞰视角可见中殿、侧廊、10 展台、吊灯、管风琴楼廊与主画。
- 吊灯缩短吊链至可见锚点，保持悬挂。

## 2. 导航（Homepage 式）
- `src/camera.js` 重写为 `OVERVIEW_POS / OVERVIEW_TARGET` 模式（按 ~27×55m 教堂足迹缩放），
  `PerspectiveCamera fov 24` 远摄；拖拽 orbit：仰角限制 ~22°–62°，模型始终在画面内；滚轮缩放（radius clamp）。
- 女主角（`src/heroine.js`，改编自 `_ref/.../heroineChibi.js` + `protagonist.js` 的精灵/接触阴影/行走循环，
  Q 版像素画在 `heroineAtlas.js` 中以纯像素数据程序化生成，NearestFilter）：
  点击地面 → 走过去（沿用 `collision.js` 地面解算，避开柱/展台/墙；中殿+侧廊+楼梯+楼廊可走）。
  点击展台 → 相机缓动到该展台的斜向远摄特写（existing project card 照常弹出），她走到展台旁站立。
- 删除 WASD/FPV 代码路径与 FPV 俯冲。

## 3. 开场（Homepage 式引导巡游，替代 FPV 俯冲）
- 保留真实加载期间的蓝图线框绘制与金色扫描波实体化（全部在高俯瞰视角进行）。
- 之后自动巡游站点：入口与螺旋梯 → 中殿展台（左/右）→ 管风琴楼廊 → 星形拱顶仰角 → 未竟之作。
  巡游中按 近→远 点燃吊灯；主画金束光在巡游中出现。
- 巡游 UI 改编自 `_ref/.../ui.js + styles.css` 的 autoplay-bar 模式：站点序号+名称、进度条、暂停/继续、
  跳过巡游、站点 chips；配色换为教堂藏青/象牙/淡金。
- 跳过 = 与巡游结束完全相同的终态；`prefers-reduced-motion` → 无巡游，直接淡入俯瞰。

## 4. 画面（HD-2D 手法，不改材质基调）
- `src/postfx.js` 合并 `_ref/.../postfx.js` 的 tilt-shift 景深（焦点带 + 上下柔焦）与现有 bloom、暗角。
- 女主精灵 NearestFilter 保持像素锐利；不引入主页的明亮卡通材质。

## 约束（全部沿用）
- 单文件、零外部资源；`python tools/build_cathedral.py` 必须成功。
- D3D11 NaN 防护（shader 无裸 pow/normalize/div；`lighting.js` `bayProgress` 保持 8 槽）。
- ≤8 动态光、不新增阴影投射体；update 循环无逐帧分配。
- `node --check` 每个改动文件；`tools/capture_cathedral_shots.py` 更新为：俯瞰、巡游站"中殿"、
  展台特写、管风琴楼廊、主画 → 存入 `shots/`（不入库）。
