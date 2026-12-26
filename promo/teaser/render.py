"""Films a page frame by frame: calls its draw(t) for each frame and pipes the
screenshots to ffmpeg. Usage: render.py PAGE.html OUT.mp4 [FIRST LAST]
FIRST and LAST are frames; LAST may be 'end'.
Or, for stills to look at: render.py PAGE.html OUT.png SECONDS..."""
import io, os, pathlib, subprocess, sys
from playwright.sync_api import sync_playwright

FPS, SIZE = 30, dict(width=1080, height=1920)
page_path, out, *rest = sys.argv[1:]

with sync_playwright() as p:
    browser = p.chromium.launch(args=['--allow-file-access-from-files'])
    page = browser.new_page(viewport=SIZE)
    page.on('pageerror', lambda e: sys.exit(f'{page_path}: {e}'))
    page.goto(pathlib.Path(page_path).resolve().as_uri())
    page.evaluate('ready')

    def shot(t):
        page.evaluate(f'draw({t})')
        return page.screenshot(type='jpeg', quality=92)

    if out.endswith('.png'):
        from PIL import Image
        stills = [Image.open(io.BytesIO(shot(float(t)))).resize((405, 720)) for t in rest]
        sheet = Image.new('RGB', (410 * len(stills), 720))
        for i, still in enumerate(stills):
            sheet.paste(still, (410 * i, 0))
        sheet.save(out)
        sys.exit()

    first, last = rest or (0, 'end')
    first, last = int(first), page.evaluate('SECONDS') * FPS if last == 'end' else int(last)
    ffmpeg = subprocess.Popen(
        ['ffmpeg', '-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', str(FPS), '-i', '-',
         '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17',
         '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
         '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
         '-video_track_timescale', '15360', f'{out}.part.mp4'], stdin=subprocess.PIPE)
    for i in range(first, last):
        ffmpeg.stdin.write(shot(i / FPS))
    ffmpeg.stdin.close()
    if ffmpeg.wait():
        sys.exit('ffmpeg failed')
    os.replace(f'{out}.part.mp4', out)
