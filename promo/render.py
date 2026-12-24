# Draws frames of the film in headless Chrome.
#   render.py OUT_DIR 0,4.5,12           the pictures at these seconds
#   render.py OUT_DIR all PART PARTS     every frame whose number leaves PART when divided by PARTS, so several can draw at once
# Paper and edge may follow, such as `white 2`; otherwise they come from script.json.
import sys, base64, json, pathlib
from playwright.sync_api import sync_playwright

here = pathlib.Path(__file__).resolve().parent
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
FPS, W, H = 30, 1080, 1350
name = json.loads((here / '../app-name.json').read_text())['name']
script = json.loads((here / 'script.json').read_text().replace('{{name}}', name))
font = base64.b64encode((here / '../public/atkinson-next.woff2').read_bytes()).decode()
if sys.argv[2] == 'all':
    part, parts = int(sys.argv[3]), int(sys.argv[4]); rest = sys.argv[5:]
    todo = [(f, f / FPS) for f in range(round(script['seconds'] * FPS)) if f % parts == part]
else:
    rest = sys.argv[3:]; todo = [(round(float(t) * 100), float(t)) for t in sys.argv[2].split(',')]
look = {'paper': rest[0] if rest else script['look']['paper'], 'edge': float(rest[1]) if len(rest) > 1 else script['look']['edge']}

with sync_playwright() as p:
    browser = p.chromium.launch(); page = browser.new_page(viewport={'width': W, 'height': H})
    wrong = []; page.on('pageerror', lambda e: wrong.append(str(e)))
    page.set_content(f'<canvas width={W} height={H}></canvas>')
    page.add_style_tag(content=f'@font-face{{font-family:Film;src:url(data:font/woff2;base64,{font});font-weight:200 800}}')
    page.add_script_tag(type='module', content=(here / 'film.js').read_text() + '\nwindow.makeFilm = makeFilm;')
    page.wait_for_function('!!window.makeFilm')  # a bare function would be called
    # Without waiting for the typeface, the first frames would be drawn in another one.
    clashes = page.evaluate('''async (script) => {
        await document.fonts.load('800 100px Film');
        const paper = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
        window.film = makeFilm(paper, 'Film', script); window.canvas = document.querySelector('canvas'); window.ctx = canvas.getContext('2d');
        return film.clashes;
    }''', script)
    if clashes: sys.exit('Two trains meet on a crossing: ' + '; '.join(clashes))
    for f, t in todo:
        jpeg = page.evaluate(f"([t, look]) => {{ film.draw(ctx, {W}, {H}, t, look); return canvas.toDataURL('image/jpeg', 0.97); }}", [t, look])
        (out / f'f{f:04d}.jpg').write_bytes(base64.b64decode(jpeg.split(',')[1]))
    browser.close()
    if wrong: sys.exit('The page failed: ' + '; '.join(wrong))
