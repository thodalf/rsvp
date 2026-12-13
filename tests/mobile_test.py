# Téléphone : mots jamais coupés par le bord de l'écran, écran maintenu allumé pendant la lecture.
#   cd tests && python3 mobile_test.py   (après `node ../build.js`)
import os, sys, subprocess, time, pathlib
os.environ.setdefault('PLAYWRIGHT_BROWSERS_PATH', '/opt/pw-browsers')
from playwright.sync_api import sync_playwright

DIST = pathlib.Path(__file__).parent.parent / 'dist'
server = subprocess.Popen([sys.executable, '-m', 'http.server', '8768', '-d', str(DIST)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
failures, errors = [], []

def check(cond, msg):
    print(('  ✓ ' if cond else '  ✗ ') + msg)
    if not cond: failures.append(msg)

WORDS = '« Wellingtonienne », anticonstitutionnellement Charles-François-Bienvenu électroencéphalographiquement MMMMMMMMMMMM'
SPY = """window.__wl = {req:0, held:0};
Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { __wl.req++; __wl.held++;
  const t = new EventTarget(); t.release = async () => { __wl.held--; t.dispatchEvent(new Event('release')); }; return t; } } });"""
NOAPI = "Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: undefined });"

def open_text(pg, text, settings='{}'):
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/*', lambda r: r.abort() if not r.request.url.startswith('http://localhost') else r.continue_())
    pg.goto('http://localhost:8768/')
    pg.evaluate(f"localStorage.setItem('rsvp2_settings', JSON.stringify({settings}))")
    pg.reload(); pg.wait_for_timeout(300)
    pg.click('#btnPaste'); pg.fill('#pText', text); pg.click('#pForm button[type=submit]')
    pg.wait_for_timeout(500)

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        print('Mots longs sur téléphone')
        for width in (320, 375):
            pg = b.new_page(viewport={'width': width, 'height': 700})
            open_text(pg, WORDS, '{"fontScale": 1.5, "maxLen": 16, "rampUp": false}')
            bad = []
            for _ in range(10):
                r = pg.evaluate("""() => { const g = id => document.getElementById(id).getBoundingClientRect();
                    const l = g('wLeft'), v = g('wPivot'), r = g('wRight');
                    return { w: ['wLeft','wPivot','wRight'].map(i => document.getElementById(i).textContent).join(''),
                             ok: l.left >= 0 && r.right <= innerWidth && Math.abs((v.left + v.right) / 2 - innerWidth / 2) < 2 }; }""")
                if not r['ok']: bad.append(r['w'])
                pg.keyboard.press('Shift+ArrowRight'); pg.wait_for_timeout(50)
            check(not bad, f'{width} px, très grande police : aucun mot coupé, lettre rouge au centre {bad}')
            pg.close()

        print('Écran allumé')
        pg = b.new_page(viewport={'width': 390, 'height': 800})
        pg.add_init_script(SPY)
        open_text(pg, 'Un texte assez long pour lire quelques mots. ' * 40)
        pg.keyboard.press('Space'); pg.wait_for_timeout(500)
        check(pg.evaluate('__wl.held') == 1, 'verrou d’écran pris pendant la lecture')
        pg.keyboard.press('Space'); pg.wait_for_timeout(200)
        check(pg.evaluate('__wl.held') == 1, 'gardé juste après une pause')
        pg.click('#btnClose'); pg.wait_for_timeout(300)
        check(pg.evaluate('__wl.held') == 0, 'libéré en quittant le livre')
        pg.close()

        pg = b.new_page(viewport={'width': 390, 'height': 800})
        pg.add_init_script(NOAPI)
        open_text(pg, 'Un texte assez long pour lire quelques mots. ' * 40)
        pg.keyboard.press('Space'); pg.wait_for_timeout(500)
        check(pg.evaluate("!!document.querySelector('video') && !document.querySelector('video').paused"), 'sans API : vidéo de secours lancée')
        pg.keyboard.press('Space'); pg.wait_for_timeout(200)
        pg.click('#btnClose'); pg.wait_for_timeout(300)
        check(pg.evaluate("document.querySelector('video').paused"), 'sans API : vidéo arrêtée en quittant')
        pg.close()
        b.close()
    check(not errors, f'aucune erreur JavaScript {errors}')
finally:
    server.terminate()

print('\nÉCHECS : %d' % len(failures) if failures else '\nTout est OK')
sys.exit(1 if failures else 0)
