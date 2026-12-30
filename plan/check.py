# -*- coding: utf-8 -*-
"""Opens plan/index.html in a real browser and fails on errors, network requests, blank frames or low speed.

    python plan/check.py --out DIR [--at 0,5,17.5] [--size 1600x900] [--play]
"""
import argparse
import io
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import Error, sync_playwright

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


def experiment(page, problems):
    state = lambda: page.evaluate('__plan.state()')
    grip = page.locator('#grip')
    mouse = page.mouse

    def expect(what, ok):
        if not ok:
            problems.append(f'experiment: {what}, got {state()}')

    def start(t):
        page.evaluate('t => { __plan.hold(t); __plan.release() }', t)
        box = grip.bounding_box()
        x, y = box['x'] + 20, box['y'] + 22
        mouse.move(x, y)
        mouse.down()
        return x, y

    expect('first run', state()['samples'] == [.48, .61, .52, .66, .55, .54] and state()['mean'] == .56)
    for t in (0, 72):  # nothing of it on the untouched sheet
        page.evaluate('t => __plan.hold(t)', t)
        expect('untouched', not grip.is_visible() and not state()['holds'])
    page.evaluate('__plan.hold(53)')
    expect('loop', state()['position'][1] > 2 and page.locator('#cap-name').inner_text() == '循环')
    page.evaluate('__plan.hold(17); __plan.release()')
    page.keyboard.press('Space')
    before = state()
    x, y = start(17)
    expect('a touch alone keeps the run', state()['samples'] == before['samples'] and not state()['past'])
    before['t'] = state()['t']
    mouse.move(x, y + 45)
    expect('drag down', 0.5 <= state()['line'] < before['line'])
    # 53 s has been on screen: moving the line now must cost the old samples
    expect('no moving the line under a known result', len(state()['past']) == 1 and not state()['seen'] and state()['samples'] != before['samples'])
    mouse.move(x, y + 350)
    page.wait_for_timeout(150)
    expect('frozen while dragging', state()['line'] == 0.5 and state()['playing'] and state()['t'] == before['t'])
    mouse.up()
    page.wait_for_timeout(500)
    expect('still frozen', state()['playing'] and state()['t'] == before['t'])
    page.wait_for_timeout(1000)
    expect('resumes', state()['playing'] and state()['t'] > before['t'])
    x, y = start(32)
    mouse.move(x, y - 55)
    page.keyboard.press('ArrowUp')
    page.wait_for_timeout(150)
    expect('locked', state()['line'] == 0.5 and state()['t'] > 32.1 and not state()['adjusting'])
    mouse.up()
    for cancel in ('pointercancel', 'Space'):
        x, y = start(17)
        a = state()
        expect(f'{cancel}: the drag is on', a['adjusting'])
        if cancel == 'Space':
            page.keyboard.press('Space')
            expect('Space wins at once', state()['playing'] != a['playing'] and not state()['adjusting'])
        else:
            grip.dispatch_event(cancel, {'pointerId': 1})
        mouse.move(x, y - 60)
        expect(f'{cancel} lets go of the bar', state()['line'] == a['line'])
        mouse.up()
        page.wait_for_timeout(1300)
        expect(cancel, not state()['adjusting'])
    page.reload()
    page.wait_for_function('window.__plan && __plan.state().ready', timeout=20000)
    page.add_style_tag(content='* { transition: none !important; }')
    page.evaluate('__plan.hold(17); __plan.set(.56)')
    expect('equality counts', state()['holds'])
    page.evaluate('__plan.set(.52); __plan.hold(53)')
    a = state()
    frame = np.asarray(Image.open(io.BytesIO(page.screenshot())))
    expect('pass door', a['holds'] and a['position'][2] < -10 and page.locator('#cap-name').inner_text() == '成立'
           and frame.std() > 4 and frame.mean() > 8)
    page.evaluate('__plan.release()')
    page.locator('#chapters button').nth(1).click()
    page.wait_for_timeout(1950)
    b = state()
    expect('new run', len(b['past']) == 1 and b['samples'] != a['samples'] and not b['seen'] and b['line'] == .52)
    page.evaluate('__plan.hold(43); __plan.release()')
    page.keyboard.press('PageUp')
    page.wait_for_timeout(1950)
    expect('same run', state()['samples'] == b['samples'] and state()['past'] == b['past'])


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
    page.goto(PAGE.as_uri() + '?lang=zh')
    page.wait_for_function('window.__plan', timeout=20000)
    expect('upright shows the prompt', page.locator('#rotate').is_visible())
    page.locator('#rotate .language').tap()
    expect('the prompt switches in place', page.evaluate("""__plan.state().lang === 'en'
        && document.querySelector('#rotate-title').textContent === 'Turn your phone sideways'
        && document.querySelector('#enter-landscape').textContent === 'Turn it for me'
        && document.querySelector('#start').textContent === 'Tap to raise the plan'
        && __plan.state().portraitBlocked && !__plan.state().playing"""))
    page.locator('#rotate .language').tap()
    expect('the prompt returns to Chinese', page.locator('#rotate-title').inner_text() == '请横屏观看')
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
    page.evaluate('__plan.hold(17); __plan.release()')
    box = page.locator('#grip').bounding_box()
    x, y = box['x'] + 22, box['y'] + 20
    session = page.context.new_cdp_session(page)
    for kind, points in [('touchStart', [dict(x=x, y=y)]), ('touchMove', [dict(x=x + 50, y=y)]), ('touchEnd', [])]:
        session.send('Input.dispatchTouchEvent', dict(type=kind, touchPoints=points))
    expect('rotated drag', page.evaluate('__plan.state().line > .72 && !__plan.state().playing'))
    page.set_viewport_size({'width': 844, 'height': 390})
    page.wait_for_timeout(500)
    expect('turning the phone itself works', page.evaluate('!__plan.state().rotated && !__plan.state().portraitBlocked'))
    page.close()

    page = browser.new_page(viewport={'width': 1600, 'height': 900}, has_touch=True)
    page.add_init_script(fake)
    page.goto(PAGE.as_uri() + '?lang=zh')
    page.wait_for_function('window.__plan && __plan.state().ready', timeout=20000)
    expect('a touch PC keeps smooth edges and the keyboard hint', page.evaluate("samples.includes(4) && document.getElementById('start').textContent.includes('空格')"))
    page.close()


def languages(browser, problems):
    def expect(what, ok):
        if not ok:
            problems.append(f'language: {what}')

    for locale, query, expected in [('zh-CN', '?lang=en', 'en'), ('zh-CN', '', 'zh'),
                                    ('de-DE', '?lang=zh', 'zh'), ('de-DE', '', 'en')]:
        page = browser.new_page(locale=locale, viewport={'width': 1024, 'height': 768})
        page.goto(PAGE.as_uri() + query)
        page.wait_for_function('window.__plan && __plan.state().ready', timeout=20000)
        expect(f'{locale} {query} selects {expected}', page.evaluate(
            '() => [navigator.language, __plan.state().lang, document.documentElement.lang]') ==
            [locale, expected, 'zh-CN' if expected == 'zh' else 'en'])
        if locale == 'de-DE' and not query:
            live_switch(page, expect)
        page.close()


def live_switch(page, expect):
    page.add_style_tag(content='* { transition: none !important; }')
    page.evaluate('__plan.hold(0)')
    switch = page.locator('#language')
    expect('English title and hint', page.title() == 'research-loop · A plan that stands up'
           and page.locator('#start').inner_text() == 'Press Space to raise the plan')
    # Exclude the controls and hint so only ink on the sheet can change.
    clip = dict(x=100, y=130, width=820, height=460)
    before = page.screenshot(clip=clip)
    switch.click()
    expect('the poster waits in Chinese', page.evaluate("""__plan.state().t === 0 && !__plan.state().playing
        && document.documentElement.lang === 'zh-CN'""") and page.title() == 'research-loop · 一张会站起来的图纸'
           and page.locator('#start').inner_text() == '按空格，让图纸站起来')
    expect('the drawing changes', before != page.screenshot(clip=clip))
    page.keyboard.press('Space')
    page.evaluate('__plan.release()')
    page.wait_for_function('__plan.state().playing')
    page.evaluate('__plan.hold(33)')
    switch.click()
    expect('button keeps time and play state', page.evaluate("""__plan.state().lang === 'en'
        && __plan.state().playing && __plan.state().t === 33"""))
    expect('English caption and controls', page.locator('#cap-name').inner_text() == 'Execute'
           and page.locator('#cap-line').inner_text() == 'The rules are locked. You can see them. You cannot change them.'
           and page.locator('#play').inner_text() == 'Pause'
           and page.locator('#chapters button').all_inner_texts() == ['Plan', 'Propose', 'Execute', 'Audit', 'Loop', 'Paper'])
    text = page.evaluate("document.body.innerText.replace('中文', '')")
    expect(f'no Chinese outside the switch, got {text!r}', not any(0x3400 <= ord(ch) <= 0x9fff for ch in text))
    for modifier in ('Control', 'Meta', 'Alt'):
        page.keyboard.press(modifier + '+l')
    expect('modified keys are ignored', page.evaluate('__plan.state().lang') == 'en')
    page.keyboard.press('L')
    expect('L keeps time and play state', page.evaluate("""__plan.state().lang === 'zh'
        && __plan.state().playing && __plan.state().t === 33""")
           and page.locator('#cap-name').inner_text() == '执行' and page.locator('#play').inner_text() == '暂停')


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
        flags = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist']
        try:
            browser = p.chromium.launch(args=flags)
        except Error as error:
            if "Executable doesn't exist" not in str(error):
                raise
            browser = p.chromium.launch(channel='chrome', args=flags)
        page = browser.new_page(viewport={'width': w, 'height': h})
        page.on('console', lambda m: problems.append(f'console {m.type}: {m.text[:900]}') if m.type in ('error', 'warning') else None)
        page.on('pageerror', lambda e: problems.append(f'page error: {e}'))
        page.on('request', lambda r: None if r.url.startswith(('file:', 'data:', 'blob:')) else problems.append(f'request: {r.url[:120]}'))
        page.goto(PAGE.as_uri() + '?lang=zh')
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
            page.reload()
            page.wait_for_function('window.__plan && __plan.state().ready', timeout=20000)
            page.add_style_tag(content='* { transition: none !important; }')
            experiment(page, problems)

            phone(browser, problems)
            languages(browser, problems)
            if args.play:
                page.reload()
                page.wait_for_function('window.__plan && __plan.state().ready', timeout=20000)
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
