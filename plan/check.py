# -*- coding: utf-8 -*-
"""Opens plan/index.html in a real browser and fails on errors, network requests, blank frames or low speed.

    python plan/check.py --out DIR [--at 0,5,17.5] [--size 1600x900] [--play]
"""
import argparse
import io
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

PAGE = Path(__file__).resolve().parent / 'index.html'
MOMENTS = '0,3.6,5,8,11,13.5,17.8,22,26,29.2,33,37,43,48,52,57,61,65.5,67,72'


def drive(page, problems):
    """The keys a speaker or a presentation remote sends, starting from the untouched drawing."""
    state = lambda: page.evaluate('__plan.state()')
    starts = page.evaluate('__plan.CHAPTERS')

    def expect(what, ok):
        if not ok:
            problems.append(f'keys: {what}, got {state()}')

    page.evaluate('__plan.hold(0); __plan.release()')
    page.wait_for_timeout(300)
    expect('the drawing waits', state()['t'] == 0)
    page.keyboard.press('PageDown')
    page.wait_for_timeout(500)
    expect('PageDown starts the story', 0 < state()['t'] < 2)
    for k in (1, 2):
        page.keyboard.press('ArrowRight')
        page.wait_for_timeout(2200)
        expect(f'right arrow reaches chapter {k}', starts[k] <= state()['t'] < starts[k] + 2.5)
    page.keyboard.press('Space')
    before = state()['t']
    page.wait_for_timeout(500)
    expect('space pauses', state()['t'] == before and not state()['playing'])
    page.keyboard.press('PageUp')
    page.wait_for_timeout(2200)
    expect('PageUp goes back one chapter', starts[1] <= state()['t'] < starts[1] + 2.5)
    page.locator('#chapters button').nth(5).click()
    page.wait_for_timeout(2500)
    expect('a chapter button jumps', starts[5] <= state()['t'] < starts[5] + 2.5)
    page.evaluate('__plan.hold(__plan.END); __plan.release()')
    page.wait_for_timeout(200)
    page.keyboard.press('Space')
    page.wait_for_timeout(500)
    expect('space at the end plays again', 0 < state()['t'] < 2)
    page.keyboard.press('r')
    page.wait_for_timeout(1500)
    expect('R returns to the drawing', state()['t'] == 0 and not state()['playing'])


def phone(browser, problems):
    """A phone held upright gets the prompt and can be turned by the button; a PC with a touch screen is not a phone."""
    fake = '''window.awake = 0; window.samples = [];
      Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { awake++; return { release: async () => { awake--; } }; } } });
      const gl = WebGL2RenderingContext.prototype, f = gl.renderbufferStorageMultisample;
      gl.renderbufferStorageMultisample = function (a, n, ...b) { samples.push(n); return f.call(this, a, n, ...b); };'''
    agent = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36'

    def expect(what, ok):
        if not ok:
            problems.append(f"phone: {what}, got {page.evaluate('({ ...__plan.state(), awake, samples, body: document.body.className })')}")

    page = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, user_agent=agent)
    page.add_init_script(fake)
    page.goto(PAGE.as_uri())
    page.wait_for_function('window.__plan', timeout=20000)
    expect('upright shows the prompt', page.locator('#rotate').is_visible())
    page.locator('#enter-landscape').tap()
    page.wait_for_timeout(900)
    expect('the button turns the page', page.evaluate('__plan.state().rotated') and not page.locator('#rotate').is_visible())
    page.touchscreen.tap(195, 422)
    page.wait_for_timeout(500)
    expect('a tap starts the story and keeps the screen on', page.evaluate('__plan.state().playing && awake === 1'))
    page.evaluate("void setTimeout(() => { throw new Error('stray') }, 0)")
    page.wait_for_timeout(200)
    expect('a stray error does not cover the scene', not page.locator('#failed').is_visible())
    page.evaluate("document.getElementById('play').click()")
    page.wait_for_timeout(300)
    expect('pausing lets the screen sleep', page.evaluate('!__plan.state().playing && awake === 0'))
    page.evaluate('() => document.fullscreenElement && document.exitFullscreen()')
    page.set_viewport_size({'width': 844, 'height': 390})
    page.wait_for_timeout(500)
    expect('turning the phone itself works', page.evaluate('!__plan.state().rotated && !__plan.state().portraitBlocked'))
    page.close()

    page = browser.new_page(viewport={'width': 1600, 'height': 900}, has_touch=True)
    page.add_init_script(fake)
    page.goto(PAGE.as_uri())
    page.wait_for_function('window.__plan && __plan.state().ready', timeout=20000)
    expect('a touch PC keeps smooth edges and the keyboard hint', page.evaluate("samples.includes(4) && document.getElementById('start').textContent.includes('空格')"))
    page.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True, type=Path)
    ap.add_argument('--at', default=MOMENTS)
    ap.add_argument('--size', default='1600x900')
    ap.add_argument('--play', action='store_true', help='also play it through once and measure the frame rate')
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    w, h = map(int, args.size.split('x'))
    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch(args=['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'])
        page = browser.new_page(viewport={'width': w, 'height': h})
        page.on('console', lambda m: problems.append(f'console {m.type}: {m.text[:900]}') if m.type in ('error', 'warning') else None)
        page.on('pageerror', lambda e: problems.append(f'page error: {e}'))
        page.on('request', lambda r: None if r.url.startswith(('file:', 'data:', 'blob:')) else problems.append(f'request: {r.url[:120]}'))
        page.goto(PAGE.as_uri())
        try:
            page.wait_for_function('window.__plan', timeout=20000)
        except Exception as e:
            problems.append(f'never ready: {e}')
        else:
            page.add_style_tag(content='* { transition: none !important; }')
            shots = []
            for t in (float(x) for x in args.at.split(',')):
                page.evaluate('t => __plan.hold(t)', t)
                page.wait_for_timeout(60)
                shot = Image.open(io.BytesIO(page.screenshot())).convert('RGB')
                shot.save(args.out / f't{t:05.1f}.png')
                if np.asarray(shot, float).std() < 4:
                    problems.append(f'blank frame at {t} s')
                shots.append(shot.resize((800, round(800 * h / w)), Image.LANCZOS))
            for k in range(0, len(shots), 6):
                part = shots[k:k + 6]
                sheet = Image.new('RGB', (1600, part[0].height * ((len(part) + 1) // 2)))
                for i, s in enumerate(part):
                    sheet.paste(s, (800 * (i % 2), s.height * (i // 2)))
                sheet.save(args.out / f'sheet{k // 6}.png')
            drive(page, problems)
            phone(browser, problems)
            if args.play:
                page.wait_for_timeout(300)
                page.keyboard.press('Space')
                times = page.evaluate('''() => new Promise((done) => {
                  const out = []; let last = performance.now();
                  const f = (n) => { out.push(n - last); last = n; __plan.state().t >= __plan.END ? done(out) : requestAnimationFrame(f); };
                  requestAnimationFrame(f); })''')
                ms = np.array(times[5:])
                print(f'played {ms.sum() / 1000:.1f} s: median {np.median(ms):.1f} ms, 99% {np.percentile(ms, 99):.1f} ms, worst {ms.max():.0f} ms;', page.evaluate('__plan.state()'))
                if np.percentile(ms, 95) > 34:
                    problems.append('slower than 30 frames a second')
        browser.close()
    print('\n'.join(dict.fromkeys(problems)) or 'OK')
    raise SystemExit(bool(problems))


if __name__ == '__main__':
    main()
