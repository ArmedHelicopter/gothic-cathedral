# -*- coding: utf-8 -*-
import os
import sys
import time
from playwright.sync_api import sync_playwright

out_dir = sys.argv[1] if len(sys.argv) > 1 else 'shots'
os.makedirs(out_dir, exist_ok=True)

html_path = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'index.html')).replace('\\', '/')
file_url = f'file:///{html_path}?intro=0'

# Diorama acceptance shots: overview, tour stop 中殿, pedestal close-up,
# organ gallery, veiled painting, dome. Every camera pose must lie inside the cathedral:
# camera.js clamps anything outside to the interior box, which puts it against a wall.
shots = [
    # 1) Overview of the cut-open dollhouse
    ('01_diorama_overview.png', 'overview', None, True),
    # 2) Nave pedestal row from in front of the organ gallery
    ('02_tour_nave_stop.png', 'camera', ([6.0, 9.5, 9.8], [-3.6, 1.4, -5.0], 46), True),
    # 3) Pedestal close-up with heroine standing beside it
    ('03_pedestal_closeup.png', 'exhibit', 'magpie', False),
    # 4) Organ gallery across the nave
    ('04_organ_gallery.png', 'camera', ([3.2, 13.6, 2.0], [0.0, 13.2, 27.0], 40), True),
    # 5) Veiled painting gold beam
    ('05_veiled_painting.png', 'exhibit', 'unfinished-opus', False),
    # 6) Philosophers' dome at the look-up beat of the intro
    ('06_philosophers_dome.png', 'tour', 0.425, True),
]

console_errors = []
external_requests = []

with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True,
        args=['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
    )
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    page.on('console', lambda msg: console_errors.append(f'{msg.text} @ {msg.location}') if msg.type == 'error' else None)
    page.on('pageerror', lambda err: console_errors.append(str(err)))
    page.on(
        'request',
        lambda req: external_requests.append(req.url)
        if not req.url.startswith('file://') and not req.url.startswith('data:')
        else None,
    )

    page.goto(file_url)
    page.wait_for_function('() => window.__CATHEDRAL_READY__ === true', timeout=25000)

    gpu_renderer = page.evaluate('''() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2');
      if (!gl) return 'no-webgl2';
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    }''')
    print('GPU_RENDERER:', gpu_renderer)
    time.sleep(0.45)

    for fname, mode, arg, hide_ui in shots:
        hide_js = str(hide_ui).lower()
        if mode == 'load':
            page.evaluate(f'() => window.__CATHEDRAL_DEBUG__.setLoadingProgress({arg}, {{ hideUi: {hide_js} }})')
        elif mode == 'mat':
            page.evaluate(f'() => window.__CATHEDRAL_DEBUG__.setMaterializeProgress({arg}, {{ hideUi: {hide_js} }})')
        elif mode == 'tour':
            page.evaluate(f'() => window.__CATHEDRAL_DEBUG__.seekTour({arg}, {{ hideUi: {hide_js} }})')
        elif mode == 'camera':
            pos, target, fov = arg
            page.evaluate(f'() => window.__CATHEDRAL_DEBUG__.setCamera({list(pos)}, {list(target)}, {{ hideUi: {hide_js}, fov: {fov} }})')
        elif mode == 'exhibit':
            page.evaluate(
                f'() => window.__CATHEDRAL_DEBUG__.selectExhibit({arg!r})'
            )
            page.evaluate('() => document.body.dataset.hideUi = "false"')
            # wait until the heroine has finished walking beside the exhibit
            page.wait_for_function(
                '() => window.__CATHEDRAL_DEBUG__.getHeroineState().walking === false',
                timeout=25000,
            )
        else:
            page.evaluate(f'() => window.__CATHEDRAL_DEBUG__.goToOverview({{ hideUi: {hide_js} }})')
        time.sleep(2.6)
        out_path = os.path.join(out_dir, fname)
        page.screenshot(path=out_path)
        print(f'Saved {out_path}')

    heroine = page.evaluate('() => window.__CATHEDRAL_DEBUG__.getHeroineState()')
    print('HEROINE:', heroine)
    metrics = page.evaluate('() => window.__CATHEDRAL_DEBUG__.getMetrics()')
    print('METRICS:', metrics)
    print('CONSOLE_ERRORS:', len(console_errors), console_errors)
    print('EXTERNAL_REQUESTS:', len(external_requests), external_requests)
    browser.close()
