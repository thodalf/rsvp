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
  const t = new EventTarget(); t.released = false; __wl.last = t;
  t.release = async () => { if (t.released) return; t.released = true; __wl.held--; t.dispatchEvent(new Event('release')); }; return t; } } });"""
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

        print('Notes et collage mis en forme')
        pg = b.new_page(viewport={'width': 390, 'height': 800})
        open_text(pg, 'Il habitait l’étage noble1 de la maison grise. ' * 1 + 'Le soir tombait sur la ville. ' * 10 + '\n(1) Premier étage.\nII\nLa nuit vint.')
        pg.click('#btnClose'); pg.wait_for_timeout(300)
        # Collage réel : le presse-papiers fournit la version mise en forme
        pg.click('#btnPaste')
        pg.evaluate("""() => { const dt = new DataTransfer();
            const html = '<p>Il entra dans la salle<sup>1</sup> et salua.</p><p>Personne ne répondit, car tous regardaient la neige tomber sur la ville endormie.</p><p>— Bonjour.</p><p>— Entrez donc.</p><p>1. Une salle basse.</p>';
            dt.setData('text/html', html); dt.setData('text/plain', 'x');
            const el = document.getElementById('pText'); el.focus();
            el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
            el.value = 'Il entra dans la salle1 et salua. Personne ne répondit, car tous regardaient la neige tomber sur la ville endormie. — Bonjour. — Entrez donc. 1. Une salle basse.'; }""")
        pg.wait_for_timeout(100); pg.click('#pForm button[type=submit]'); pg.wait_for_timeout(500)
        txt = pg.evaluate("""() => new Promise(r => { const q = indexedDB.databases().then(async l => { const out = [];
            for (const d of l) await new Promise(ok => { const o = indexedDB.open(d.name); o.onsuccess = () => { const db = o.result; let n = db.objectStoreNames.length; if (!n) ok();
                for (const s of db.objectStoreNames) { const g = db.transaction(s).objectStore(s).getAll(); g.onsuccess = () => { for (const x of g.result) if (x && x.text) out.push(x.text); if (!--n) ok(); }; } }; });
            r(out); }); })""")
        check(any(t == 'Il entra dans la salle et salua.\nPersonne ne répondit, car tous regardaient la neige tomber sur la ville endormie.\n— Bonjour.\n— Entrez donc.' for t in txt), f'collage : paragraphes d’origine gardés, note retirée {txt[-1:]}')
        check(any('noble de la' in t and 'Premier' not in t for t in txt), 'texte brut : note et appel retirés')
        pg.close()

        print('Écran allumé')
        pg = b.new_page(viewport={'width': 390, 'height': 800})
        pg.add_init_script(SPY)
        open_text(pg, 'Un texte assez long pour lire quelques mots. ' * 40)
        pg.keyboard.press('Space'); pg.wait_for_timeout(500)
        check(pg.evaluate('__wl.held') == 1, 'verrou d’écran pris pendant la lecture')
        check('verrou d’écran actif' in pg.evaluate("document.getElementById('awakeStatus').textContent"), 'état affiché dans les réglages')
        # Le système retire le verrou sans prévenir (aucun événement) : repris au contrôle suivant
        pg.evaluate('__wl.last.released = true; __wl.held--')
        pg.wait_for_timeout(5600)
        check(pg.evaluate('__wl.held') == 1 and pg.evaluate('__wl.req') >= 2, 'verrou perdu sans prévenir : redemandé pendant la lecture')
        st = pg.evaluate("document.getElementById('awakeStatus').textContent")
        check('obtenu 2 fois' in st and 'retiré par le système 1 fois' in st, f'historique affiché : {st}')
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
        # Android : vidéo de secours en plus du verrou, placée dans l'écran (Chrome suspend les vidéos hors écran)
        ctx = b.new_context(viewport={'width': 390, 'height': 800}, user_agent='Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36')
        pg = ctx.new_page(); pg.add_init_script(SPY)
        open_text(pg, 'Un texte assez long pour lire quelques mots. ' * 40)
        pg.keyboard.press('Space'); pg.wait_for_timeout(500)
        r = pg.evaluate("""() => { const v = document.querySelector('video'); if (!v) return null; const b = v.getBoundingClientRect();
            return { playing: !v.paused, inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight }; }""")
        check(pg.evaluate('__wl.held') == 1 and r and r['playing'] and r['inside'], f'Android : verrou + vidéo dans l’écran {r}')
        ctx.close()
        # Android refuse le verrou (NotAllowedError) : la vidéo plein écran prend le relais, cause affichée
        pg = b.new_page(viewport={'width': 390, 'height': 800})
        pg.add_init_script("Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { throw new DOMException('refus', 'NotAllowedError'); } } });")
        open_text(pg, 'Un texte assez long pour lire quelques mots. ' * 40)
        pg.keyboard.press('Space'); pg.wait_for_timeout(1500)
        r = pg.evaluate("""() => { const v = document.querySelector('video'); const b = v.getBoundingClientRect();
            return { playing: !v.paused, big: b.width >= innerWidth * 0.9 && b.height >= innerHeight * 0.9, audio: v.mozHasAudio || v.webkitAudioDecodedByteCount >= 0 }; }""")
        st = pg.evaluate("document.getElementById('awakeStatus').textContent")
        check(r['playing'] and r['big'], f'verrou refusé : vidéo plein écran en lecture {r}')
        check('économie d’énergie' in st, f'cause affichée : {st}')
        pg.close()
        # Ni verrou ni vidéo possibles : le lecteur est prévenu
        pg = b.new_page(viewport={'width': 390, 'height': 800})
        pg.add_init_script(NOAPI + " HTMLMediaElement.prototype.play = function () { return Promise.reject(new DOMException('x', 'NotAllowedError')); };")
        open_text(pg, 'Un texte assez long pour lire quelques mots. ' * 40)
        pg.keyboard.press('Space'); pg.wait_for_timeout(3200)
        msg = pg.evaluate("document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent")
        check('veille' in msg, f'écran non protégé : message affiché « {msg} »')
        pg.close()
        print('Résumé avant un chapitre')
        pg = b.new_page(viewport={'width': 390, 'height': 800})
        para = ' '.join(f'Marius regardait Cosette dans le jardin. Le soir, Marius revint à Paris, numéro {k}.' for k in range(14))
        open_text(pg, 'Chapitre I\n' + para + '\nChapitre II\n' + para + '\n' + para, '{"wpm": 300, "rampUp": false}')
        # Se placer juste avant « Chapitre II » (phrase par phrase), puis lancer la lecture
        for _ in range(40):
            ctx = pg.inner_text('#context')
            if 'Chapitre II' in ctx: break
            pg.keyboard.press('ArrowRight'); pg.wait_for_timeout(30)
        pg.keyboard.press('ArrowLeft'); pg.wait_for_timeout(50)
        pg.keyboard.press('Space')
        pg.wait_for_selector('#recap:not([hidden])', timeout=8000)
        check(True, 'carte affichée en arrivant au chapitre II')
        check('Marius' in pg.inner_text('#recapMeta') and 'Paris' in pg.inner_text('#recapMeta'), 'lieu et personnages : ' + pg.inner_text('#recapMeta'))
        check(pg.inner_text('#recapText').startswith('Jusqu’ici'), 'phrase de contexte présente')
        check(pg.evaluate("document.getElementById('word').getBoundingClientRect().width > 0 && getComputedStyle(document.getElementById('word')).visibility === 'hidden'"), 'le mot est masqué sous la carte')
        check(not pg.evaluate("document.getElementById('reader').classList.contains('playing')"), 'la lecture est en pause')
        pg.wait_for_timeout(2500)
        check(not pg.evaluate("document.getElementById('recap').hidden"), 'la carte attend le lecteur (pas de reprise automatique)')
        pg.mouse.click(195, 300); pg.wait_for_timeout(150)
        check(pg.evaluate("document.getElementById('recap').hidden"), 'toucher l’écran ferme la carte')
        check(pg.evaluate("document.getElementById('reader').classList.contains('playing')"), '… et la lecture reprend')
        pg.keyboard.press('Space'); pg.wait_for_timeout(100)
        # Le bouton « Continuer la lecture » fait de même
        for _ in range(10):
            pg.keyboard.press('ArrowLeft'); pg.wait_for_timeout(30)
            if 'Chapitre II' not in pg.inner_text('#context'): break
        pg.keyboard.press('Space')
        pg.wait_for_selector('#recap:not([hidden])', timeout=8000)
        pg.click('#recapContinue'); pg.wait_for_timeout(150)
        check(pg.evaluate("document.getElementById('recap').hidden && document.getElementById('reader').classList.contains('playing')"), 'le bouton « Continuer la lecture » reprend la lecture')
        pg.keyboard.press('Space'); pg.wait_for_timeout(100)
        pg.close()
        print('Dialogues : une couleur par personnage')
        pg = b.new_page(viewport={'width': 390, 'height': 800}, device_scale_factor=2, color_scheme='dark')
        intro = ' '.join(['Marius et Cosette marchaient.'] * 3)
        open_text(pg, intro + '\n\n« Bonjour, dit Marius, comment allez-vous ? »\n\n— Très bien, répondit Cosette.\n\n— Tant mieux.\n\nIls se turent.', '{"rampUp": false}')
        pg.wait_for_timeout(600)   # analyse des dialogues en tâche de fond
        seen, shot = {}, False
        for _ in range(40):
            w = pg.evaluate("['wLeft','wPivot','wRight'].map(i => document.getElementById(i).textContent).join('')").replace('\u00a0', ' ')
            seen[w] = pg.evaluate("[getComputedStyle(document.getElementById('wRight')).color, getComputedStyle(document.getElementById('wPivot')).color]")
            if w == '« Bonjour,' and os.environ.get('SHOTS') and not shot:
                pg.evaluate("document.getElementById('reader').classList.add('playing')"); pg.wait_for_timeout(300)
                pg.screenshot(path=os.path.join(os.environ['SHOTS'], 'couleur-dialogue.png')); shot = True
                pg.evaluate("document.getElementById('reader').classList.remove('playing')")
            pg.keyboard.press('Shift+ArrowRight'); pg.wait_for_timeout(30)
        narration = seen.get('Ils')[0]
        marius, cosette = seen.get('« Bonjour,')[0], seen.get('— Très')[0]
        check(marius != narration and cosette != narration and marius != cosette, f'répliques colorées, une couleur par personne ({marius} / {cosette} / narration {narration})')
        check(seen.get('— Tant')[0] == marius, 'même personnage → même couleur')
        check(seen.get('dit')[0] == narration, 'incise « dit Marius » : couleur normale')
        check(seen.get('« Bonjour,')[1] == seen.get('Ils')[1], 'la lettre rouge ne change pas')
        check(pg.evaluate("!document.getElementById('speaker')"), 'plus de nom affiché')
        check(pg.evaluate("performance.getEntriesByType('resource').some(r => r.name.includes('speakers-worker.js'))"), 'analyse des dialogues dans un Web Worker')
        pg.close()
        b.close()
    check(not errors, f'aucune erreur JavaScript {errors}')
finally:
    server.terminate()

print('\nÉCHECS : %d' % len(failures) if failures else '\nTout est OK')
sys.exit(1 if failures else 0)
