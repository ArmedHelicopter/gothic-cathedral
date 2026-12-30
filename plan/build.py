# -*- coding: utf-8 -*-
"""Packs the baked building, the fonts and the code into one page that needs no network.

    python plan/bake.py      # only after model.py changes
    python plan/build.py     # writes plan/index.html
"""
import base64
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from fontTools import subset

import model

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
FONT_DIRS = [Path.home() / 'AppData/Local/Microsoft/Windows/Fonts', Path('C:/Windows/Fonts')]
FONTS = {'PlanHeavy': 'SourceHanSerifCN-Heavy.ttf', 'PlanMedium': 'SourceHanSerifCN-Medium.ttf'}


def b64(data):
    return base64.b64encode(data).decode()


def subset_font(name, text):
    path = next(d / name for d in FONT_DIRS if (d / name).exists())
    options = subset.Options(flavor='woff', layout_features=['kern', 'liga', 'locl', 'palt'], name_IDs=[0, 13, 14])
    font = subset.load_font(str(path), options)
    s = subset.Subsetter(options)
    s.populate(text=text)
    s.subset(font)
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / 'f.woff'
        subset.save_font(font, str(out), options)
        return b64(out.read_bytes())


def esbuild():
    """This project has no node_modules of its own, so borrow the bundler from a neighbour, else fetch it."""
    exe = 'node_modules/@esbuild/win32-x64/esbuild.exe'
    found = [p for p in (ROOT / exe, *sorted(ROOT.parent.glob(f'paseo-*/{exe}'))) if p.exists()]
    return [str(found[0])] if found else [shutil.which('npx'), '--yes', 'esbuild']


def main():
    z = np.load(HERE / 'baked/mesh.npz')
    n = len(z['pos'])
    v = np.zeros((n, 10), np.int16)
    v[:, 0:3] = np.round(z['pos'] * 900)
    v[:, 3:6] = np.round(z['nrm'] * 32767)
    v[:, 6:8] = np.round(z['uv'] * 32767)
    v[:, 8] = np.round(z['phase'] * 10000)
    v[:, 9] = z['layer'].astype(int) + 16 * z['mat']
    assert n < 65536
    drift = model.SUN_DRIFT
    data = dict(
        vertices=b64(v.tobytes()), index=b64(z['tri'].astype(np.uint16).tobytes()),
        walk=b64(z['walk'].astype(np.float32).tobytes()), probe=b64(z['probe'].astype(np.float32).tobytes()),
        dots=[[round(float(x), 3), round(float(y), 3), bool(h)] for x, y, h in z['dots']],
        marks={str(k): round(float(m), 3) for k, m in zip(z['mark_names'], z['marks'])},
        axis=[*model.D, *model.ORIGIN], circle=list(model.CIRCLE_C), toSun=list(model.TO_SUN), palette=model.PALETTE,
        scale=z['scale'].tolist(), sunLight=z['sun'].tolist(), sky=z['sky'].tolist(), nightSky=z['night_sky'].tolist(),
        drift=list(drift), slit=[*(np.array(model.SLIT) + drift * 0.8), *model.SLIT_HALF],
        **{k: 'data:image/webp;base64,' + b64((HERE / f'baked/{k}.webp').read_bytes()) for k in ('day', 'night', 'sun')},
    )

    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / 'plan.js'
        subprocess.run([*esbuild(), 'plan/main.js', '--bundle', '--minify', '--format=iife', '--target=es2018', '--log-level=warning',
                        '--alias:three=./vendor/three.module.min.js', f'--outfile={out}'], cwd=ROOT, check=True)
        js = re.sub(r'</script', '<\\/script', out.read_text(encoding='utf-8'), flags=re.I)

    page = (HERE / 'page.html').read_text(encoding='utf-8')
    source = page + (HERE / 'main.js').read_text(encoding='utf-8')
    text = ''.join(sorted(set(re.findall(r'[\u00b7\u2026\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]', source)))) + ''.join(map(chr, range(32, 127)))
    for family, name in FONTS.items():
        page = page.replace(f'{{{{{family}}}}}', subset_font(name, text))
    page = page.replace('{{data}}', json.dumps(data)).replace('{{script}}', js)
    assert '{{' not in re.sub(r'<script.*?</script>', '', page, flags=re.S)
    (HERE / 'index.html').write_text(page, encoding='utf-8')
    print(f'plan/index.html {len(page.encode()) / 1e6:.2f} MB, {n} vertices, {len(z["tri"])} triangles')


if __name__ == '__main__':
    main()
