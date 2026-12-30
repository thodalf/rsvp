// Tests de la chaîne texte : node tests/run.mjs  (après `npm install` dans tests/)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser } from 'linkedom';
import JSZip from 'jszip';
import pdfjsDefault from 'pdfjs-dist/legacy/build/pdf.js';
const pdfjsLib = pdfjsDefault.getDocument ? pdfjsDefault : pdfjsDefault.default;

globalThis.DOMParser = DOMParser;
globalThis.JSZip = JSZip;
globalThis.pdfjsLib = pdfjsLib;

const { FLAG_PROPER_NOUN, tokenize, textFromPlain, splitLong, pivotIndex, indexAtOffset, joinLines, FLAG_SENTENCE_START, FLAG_PARAGRAPH_END } = await import('../js/text.js');
const { extractAny, extractHtmlString, decodeBytes, sniffFormat, pdfItemsToLines } = await import('../js/extract.js');

let passed = 0;
const test = async (name, fn) => {
    try { await fn(); passed++; console.log('  ✓', name); }
    catch (e) { console.error('  ✗', name, '\n', e); process.exitCode = 1; }
};

console.log('Découpage');
await test('ponctuation française rattachée aux mots', () => {
    const { words } = tokenize('« Bonjour » , dit-il . — Vraiment ? Oui ; non : peut-être !');
    assert.deepEqual(words, ['«\u00A0Bonjour\u00A0»,', 'dit-il.', '—\u00A0Vraiment\u00A0?', 'Oui\u00A0;', 'non\u00A0:', 'peut-être\u00A0!']);
});
await test('mots composés courts non coupés, longs coupés proprement', () => {
    assert.deepEqual(splitLong('dit-il', 12), ['dit-il']);
    assert.deepEqual(splitLong('Charles-François-Bienvenu', 13), ['Charles-', 'François-', 'Bienvenu']);
    const parts = splitLong('anticonstitutionnellement', 13);
    assert.ok(parts.every(p => p.length <= 13), parts.join('|'));
    assert.equal(parts.map(p => p.replace(/-$/, '')).join(''), 'anticonstitutionnellement');
});
await test('découpe : jamais de reste d’une lettre, longueur max respectée', () => {
    const letters = w => (w.match(/[\p{L}\p{N}]/gu) || []).length;
    const alpha = 'abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz';
    for (let len = 9; len <= 45; len++) for (let maxLen = 8; maxLen <= 20; maxLen++) {
        const word = alpha.slice(0, len);
        const parts = splitLong(word, maxLen);
        assert.equal(parts.map(x => x.replace(/-$/, '')).join(''), word, `${word} / ${maxLen}`);
        assert.ok(parts.every(x => letters(x) >= 2 && x.length <= maxLen), `${maxLen}: ${parts.join('|')}`);
    }
    // Sans voyelle (sigle, suite de consonnes) : repli sur des morceaux égaux
    assert.deepEqual(splitLong('BCDFGHJKLMNPQRSTVWXZBCDFGHJKLMN', 13), ['BCDFGHJKLMN-', 'PQRSTVWXZB-', 'CDFGHJKLMN']);
});
await test('découpe sur les syllabes', async () => {
    const { syllableBreaks } = await import('../js/text.js');
    const sy = w => { const b = syllableBreaks(w); return Array.from(w).map((c, i) => (b.includes(i) ? '·' : '') + c).join(''); };
    assert.equal(sy('anticonstitutionnellement'), 'an·ti·cons·ti·tu·tion·nel·le·ment');
    assert.equal(sy('électroencéphalographiquement'), 'é·lec·troen·cé·pha·lo·gra·phi·que·ment');
    assert.equal(sy('obstinément'), 'obs·ti·né·ment');
    assert.equal(sy('quelquefois'), 'quel·que·fois');
    assert.equal(sy('développement'), 'dé·ve·lop·pe·ment');
    assert.equal(sy('aujourd’hui'), 'au·jourd’·hui');
    assert.deepEqual(splitLong('anticonstitutionnellement', 13), ['anticonstitu-', 'tionnellement']);
    assert.deepEqual(splitLong('anticonstitutionnellement', 10), ['anticons-', 'titution-', 'nellement']);
    assert.deepEqual(splitLong('développement,', 10), ['dévelop-', 'pement,']);
    assert.deepEqual(splitLong('« incompréhensiblement »,', 13), ['« incom-', 'préhensi-', 'blement »,']);
});
await test('découpe : ponctuation et lettres isolées rattachées, accents intacts', () => {
    const letters = w => (w.match(/[\p{L}\p{N}]/gu) || []).length;
    for (const w of ['«\u00A0électroencéphalographiquement\u00A0»,', 'va-t-elle-même-là-dessus', 'arc-en-ciel-extraordinaire']) {
        for (let maxLen = 8; maxLen <= 20; maxLen++) {
            const parts = splitLong(w, maxLen);
            assert.ok(parts.every(x => letters(x) >= 2), `${maxLen}: ${parts.join('|')}`);
            assert.equal(parts.join('').replace(/-/g, ''), w.replace(/-/g, ''), `${maxLen}: ${parts.join('|')}`);
        }
    }
});
await test('PDF : ligatures ff/ffi/fi recollées au mot, vrais espaces gardés', () => {
    const item = (str, x, w) => ({ str, transform: [10, 0, 0, 10, x, 700], width: w, height: 10, hasEOL: false });
    const line = items => pdfItemsToLines(items).map(l => l.text).join(' / ');
    // pdf.js sort la ligature comme fragment séparé, décalé de 2 à 4 % de la hauteur de ligne… ou plus
    assert.equal(line([item('un e', 0, 22), item('ff', 24.5, 6), item('et', 32.5, 9)]), 'un effet');
    assert.equal(line([item('a', 0, 5), item('ﬃ', 8, 8), item('rmer', 18, 20)]), 'affirmer');
    assert.equal(line([item('dé', 0, 10), item('fi', 11, 5), item('nir', 17, 12)]), 'définir');
    assert.equal(line([item('e ﬀ et', 0, 30)]), 'effet');
    // « faire fi de » : vrais espaces (≈ 0,3 em) conservés ; texte ordinaire inchangé
    assert.equal(line([item('faire', 0, 25), item('fi', 28, 5), item('de', 36, 10)]), 'faire fi de');
    assert.equal(line([item('le', 0, 10), item('chat', 13, 20)]), 'le chat');
});
await test('aucun mot perdu ni modifié', () => {
    const text = 'Il était une fois, en 1815, un évêque.\nLe deuxième paragraphe commence ici et finit là.';
    const { words } = tokenize(text, 30);
    assert.equal(words.join(' ').replace(/\u00A0/g, ' '), text.replace('\n', ' '));
});
await test('drapeaux phrase / paragraphe et poids', () => {
    const t = tokenize('Un deux. Trois quatre\nCinq.');
    assert.ok(t.flags[0] & FLAG_SENTENCE_START);
    assert.ok(t.flags[2] & FLAG_SENTENCE_START);
    assert.ok(t.flags[3] & FLAG_PARAGRAPH_END);
    assert.ok(t.weights[1] > t.weights[0]);
});
await test('position par offset stable même après découpage', () => {
    const text = 'aaa anticonstitutionnellement bbb';
    const t = tokenize(text, 10);
    const i = indexAtOffset(t.offsets, text.indexOf('anti'));
    assert.equal(t.words[i].startsWith('anti'), true);
    assert.equal(t.words[indexAtOffset(t.offsets, text.indexOf('bbb'))], 'bbb');
});
await test('abréviations et initiales ne coupent pas la phrase', () => {
    const t = tokenize('En 1815, M. Myriel vit J. K. Rowling. Puis il partit. — Vraiment ? demanda-t-il. Oui.');
    const starts = t.words.filter((w, i) => t.flags[i] & FLAG_SENTENCE_START);
    assert.deepEqual(starts.map(w => w.replace(/\u00A0/g, ' ')), ['En', 'Puis', '— Vraiment ?', 'Oui.']);
});
await test('point de fixation', () => {
    assert.equal(pivotIndex('a'), 0);
    assert.equal(pivotIndex('chat'), 1);
    assert.equal(pivotIndex('«\u00A0Bonjour'), 4);
    assert.equal(pivotIndex('évêque'), 2);
});

console.log('Texte brut / Gutenberg');
await test('en-tête et licence Gutenberg supprimés, paragraphes reconstruits', () => {
    const raw = `The Project Gutenberg eBook of Test\r\n\r\n*** START OF THE PROJECT GUTENBERG EBOOK TEST ***\r\n\r\nProduced by Someone\r\n\r\nCHAPITRE PREMIER\r\n\r\nEn 1815, M. Myriel était\r\névêque de Digne. Il avait 75\r\nans. _Vraiment._ [Illustration: portrait]\r\n\r\n* * *\r\n\r\nFin.\r\n\r\n*** END OF THE PROJECT GUTENBERG EBOOK TEST ***\r\nLicense blah`;
    const t = textFromPlain(raw);
    assert.equal(t, 'CHAPITRE PREMIER\nEn 1815, M. Myriel était évêque de Digne. Il avait 75 ans. Vraiment.\nFin.');
});
await test('fichier Windows-1252 décodé sans caractères cassés', () => {
    const bytes = Uint8Array.from([0x45, 0x74, 0xE9, 0x20, 0xE0, 0x20, 0x4E, 0x6F, 0xEB, 0x6C]);
    assert.equal(decodeBytes(bytes), 'Eté à Noël');
});
await test('césure de fin de ligne', () => {
    assert.equal(joinLines(['le pro-', 'gramme et peut-', 'être dit-', 'il'], 'pdf'), 'le programme et peut-être dit-il');
    assert.equal(joinLines(['peut-', 'être'], 'plain'), 'peut-être');
});

console.log('HTML');
await test('article : contenu principal, sans menus ni notes', () => {
    const html = `<html><head><title>Titre page</title><meta property="og:title" content="Mon article"></head><body>
      <nav><a>Accueil</a><a>Contact</a></nav><header>Menu du site</header>
      <article><h1>Mon article</h1><p>Premier paragraphe assez long pour compter dans le score du contenu principal.</p>
      <p>Second paragraphe<sup><a href="#n1">1</a></sup> lui aussi suffisamment long pour être retenu ici.</p></article>
      <footer>© 2026 Mentions légales</footer><script>alert(1)</script></body></html>`;
    const r = extractHtmlString(html, { article: true });
    assert.equal(r.title, 'Mon article');
    assert.equal(r.text, 'Mon article\nPremier paragraphe assez long pour compter dans le score du contenu principal.\nSecond paragraphe lui aussi suffisamment long pour être retenu ici.');
});

console.log('EPUB');
await test('EPUB : ordre du spine, métadonnées, numéros de page ignorés', async () => {
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file('META-INF/container.xml', `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
    zip.file('OEBPS/content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Mon Livre</dc:title><dc:creator>Jeanne Autrice</dc:creator></metadata>
      <manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c2" href="text/ch%202.xhtml" media-type="application/xhtml+xml"/><item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
      <spine><itemref idref="nav"/><itemref idref="c1"/><itemref idref="c2"/></spine></package>`);
    const x = b => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>x</title></head><body>${b}</body></html>`;
    zip.file('OEBPS/nav.xhtml', x('<nav><ol><li>Sommaire</li></ol></nav>'));
    zip.file('OEBPS/text/ch1.xhtml', x('<h2>Chapitre 1</h2><p>Il était une fois<a epub:type="noteref" href="#n">1</a> un roi.</p><span class="pagenum">12</span>'));
    zip.file('OEBPS/text/ch 2.xhtml', x('<p>La suite&#160;: une reine.</p>'));
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    assert.equal(sniffFormat(bytes), 'epub');
    const r = await extractAny(bytes, { name: 'livre.epub' });
    assert.equal(r.title, 'Mon Livre');
    assert.equal(r.author, 'Jeanne Autrice');
    assert.equal(r.text, 'Chapitre 1\nIl était une fois un roi.\nLa suite : une reine.');
});

console.log('PDF');
await test('PDF : en-têtes/numéros retirés, chiffres du texte conservés, césures réparées', async () => {
    const bytes = new Uint8Array(readFileSync(new URL('./sample.pdf', import.meta.url)));
    const r = await extractAny(bytes, { name: 'sample.pdf' });
    assert.equal(r.title, 'Les Misérables (extrait)');
    assert.equal(r.author, 'Victor Hugo');
    assert.ok(!r.text.includes('TOME I'), 'en-tête répété supprimé');
    assert.ok(r.text.includes('En 1815, M. Charles-François-Bienvenu Myriel'), 'nombres conservés');
    assert.ok(r.text.includes('de Digne depuis 1806. Le programme de la page 3 comptait 42 points et peut-être davantage.'), r.text.slice(0, 400));
    assert.ok(r.text.includes('— Qu’en dites-vous ? demanda-t-il.'));
    const paras = r.text.split('\n');
    assert.ok(paras.includes('— Qu’en dites-vous ? demanda-t-il.'), 'dialogue = paragraphe');
    assert.ok(paras.some(p => /sans ponctuation finale et donc reprend ici\.$/.test(p)), 'paragraphe continué entre pages');
    assert.ok(r.text.includes('« Rien du tout », répondit-elle à Gavroche, et elle sortit.'), 'aucune ligne perdue');
    assert.ok(!/(^|\s)[1-6](\s|$)/.test(paras.join(' ').replace(/page \d/g, '')), 'numéros de page isolés supprimés');
});


console.log('Noms propres, accélération, ambiance');
await test('noms propres repérés hors début de phrase', () => {
    const t = tokenize('Puis Javert regarda Paris. Le CHAPITRE suivant parle de Cosette.');
    const proper = t.words.filter((w, i) => t.flags[i] & FLAG_PROPER_NOUN);
    assert.deepEqual(proper, ['Javert', 'Paris.', 'Cosette.']);
});
await test('accélération : douce (+1 mot/min tous les 25 mots), plafonnée, remise à zéro après une pause', async () => {
    const { RsvpEngine } = await import('../js/engine.js');
    const e = new RsvpEngine({});
    e.autoSpeed = true; e.autoSpeedMax = 1.1; e.setWpm(300);
    e.load(tokenize(Array(2000).fill('mot').join(' ')));
    e.playing = true;
    const seen = [];
    e.onBoost = v => seen.push(v);
    for (let k = 0; k < 250; k++) { e._tick(); clearTimeout(e._timer); }
    assert.equal(e.effectiveWpm, 310);
    assert.ok(seen.every((v, k) => k === 0 || v - seen[k - 1] === 1), 'monte d’un mot/min à la fois : ' + seen.join(','));
    for (let k = 0; k < 1000; k++) { e._tick(); clearTimeout(e._timer); }
    assert.equal(e.effectiveWpm, 330, 'plafond à +10 %');
    e.playing = false;
    e.play(); clearTimeout(e._timer);
    assert.equal(e.effectiveWpm, 300, 'reprise après une pause : vitesse d’avant l’accélération');
    e.pause();
    e.boost = 12; e.setWpm(400);
    assert.equal(e.effectiveWpm, 400, 'changer la vitesse remet à zéro');
});
await test('pause sur les noms propres allonge leur durée sans changer la vitesse moyenne', async () => {
    const { RsvpEngine } = await import('../js/engine.js');
    const e = new RsvpEngine({});
    e.pauses = 0; e.properMult = 2; e.setWpm(600);
    const t = tokenize('le chat de Victor mange une pomme verte');
    e.load(t);
    const w = i => e._weight(i) * e._unit();
    assert.ok(Math.abs(w(3) / w(0) - 2) < 1e-9);
    const total = t.words.reduce((a, _, i) => a + w(i), 0);
    assert.ok(Math.abs(total - t.words.length * 100) < 1e-6, 'moyenne = 100 ms à 600 mots/min');
});
await test('reprise lissée après une pause ou un mot long, vitesse moyenne conservée', async () => {
    const { RsvpEngine, RELEASE } = await import('../js/engine.js');
    const e = new RsvpEngine({});
    e.setWpm(300); e.smallWords = false;
    const t = tokenize('Le chat dort sur le tapis rouge. Ensuite il mange tranquillement une bonne pâtée dans la cuisine bleue avec appétit');
    e.load(t);
    const d = t.words.map((_, i) => e._weight(i) * e._unit());
    const end = t.words.indexOf('rouge.');
    for (let k = 1; k < 5; k++) assert.ok(d[end + k] < d[end + k - 1], 'ralentit de moins en moins');
    for (let i = 1; i < d.length; i++) assert.ok(d[i - 1] / d[i] < 1 / RELEASE, `pas de saut brusque : ${t.words[i - 1]} → ${t.words[i]}`);
    const long = t.words.indexOf('tranquillement');
    if (long >= 0) assert.ok(e._weight(long + 1) > 1, 'aussi après un mot long');
    assert.ok(Math.abs(d.reduce((a, b) => a + b, 0) - d.length * 200) < 1e-6, 'moyenne = 200 ms à 300 mots/min');
    e.setSettle(false);
    assert.equal(e._weight(end + 1), 1);
});
await test('petits mots enchaînés : plus lents, de plus en plus selon leur nombre', async () => {
    const { RsvpEngine } = await import('../js/engine.js');
    const e = new RsvpEngine({}); e.settle = false;
    const t = tokenize('maison verte il y a de la soupe chaude avec du pain maison et je ne marchais');
    e.load(t);
    const w = x => e._weight(t.words.indexOf(x));
    assert.equal(w('verte'), 1);
    assert.equal(w('y'), 1.5);
    assert.equal(w('du'), 1, 'un petit mot seul n’est pas ralenti');
    assert.equal(w('je'), 1.25);
    e.setSmallWords(false);
    assert.equal(w('y'), 1);
});
await test('notes de bas de page : retirées avec leurs appels, sans décaler la position', async () => {
    const { prepareText, noteRanges } = await import('../js/structure.js');
    const old = 'Il habitait l’étage noble1 de la maison.\n— Merci2, dit Paul. (1) Premier étage.\n(2) En français dans le texte.\nII\nLe soir tombait.';
    const now = prepareText(old);
    assert.equal(now.length, old.length);
    assert.equal(now.replace(/ +/g, ' ').split('\n').map(x => x.trim()).filter(Boolean).join('|'), 'Il habitait l’étage noble de la maison.|— Merci , dit Paul.|II|Le soir tombait.');
    assert.equal(tokenize(now).words.some(w => w.endsWith('Merci,')), true);
    assert.equal(prepareText(now), now, 'sans effet la deuxième fois');
    // listes, dates et parenthèses ne sont pas des notes
    for (const t of ['Il faut :\n1. Ouvrir la porte.\n2. Entrer.\n3. Sortir.', 'Le journal\n2 janvier. Il neige.\n3 janvier. Il pleut.', '(1) Seul exemple sans appel.', 'En 1899 le CO2 et la rue 7 existaient.'])
        assert.deepEqual(noteRanges(t), [], t);
    // Fichier texte à la façon de Gutenberg
    assert.equal(textFromPlain('Il vit la verste[1] et partit.\n\nPuis il revint.\n\n[1] Un kilomètre environ.\n\nFin du voyage.'), 'Il vit la verste et partit.\nPuis il revint.\nFin du voyage.');
    // Page web : exposants, liens, section « Notes » ; un sommaire numéroté reste intact
    const html = '<html><body><p><a href="#c1">1</a></p><h2 id="c1">Chapitre</h2><p>Il monta à l’étage noble<sup><a href="#n1" id="r1">1</a></sup>, puis s’arrêta longtemps sur le palier.</p><p>Il attendit là encore une bonne heure<a href="#n2">[2]</a> avant de sonner.</p><h3>Notes</h3><ol><li id="n1">Premier étage.</li><li><a id="n2"></a>Soit soixante minutes.</li></ol></body></html>';
    const text = extractHtmlString(html).text;
    assert.ok(text.includes('noble, puis') && text.includes('heure avant') && text.includes('Chapitre'), text);
    assert.ok(!/Premier|soixante|Notes/.test(text), text);
});
await test('EPUB : notes rangées dans un autre fichier retirées', async () => {
    const z = new JSZip();
    const page = b => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${b}</body></html>`;
    z.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="OPS/c.opf"/></rootfiles></container>');
    z.file('OPS/c.opf', '<package><metadata><title>Essai</title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="n" href="n.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="n"/></spine></package>');
    z.file('OPS/a.xhtml', page('<p>Il monta lentement jusqu’à l’étage noble<a href="n.xhtml#x1">1</a> de la maison.</p><p>— Entrez.</p>'));
    z.file('OPS/n.xhtml', page('<h2>Notes</h2><p id="x1"><a href="a.xhtml">1</a>. Premier étage.</p>'));
    const r = await extractAny(await z.generateAsync({ type: 'uint8array' }), { name: 'e.epub' });
    assert.equal(r.text, 'Il monta lentement jusqu’à l’étage noble de la maison.\n— Entrez.');
});
await test('PDF : notes en petits caractères et appels en exposant retirés', async () => {
    const { assemblePdfPages } = await import('../js/extract.js');
    const it = (str, x, y, h, w = str.length * h * 0.5, hasEOL = false) => ({ str, transform: [h, 0, 0, h, x, y], width: w, height: h, hasEOL });
    const line = (s, y, h = 12) => it(s, 50, y, h, s.length * h * 0.5, true);
    const page = pdfItemsToLines([
        line('Le chien monta jusqu’à la porte de son maître inconnu', 700), it('à l’étage noble', 50, 685, 12, 90), it('1', 140, 689, 7, 4), it('. Il attendit ensuite longtemps.', 144, 685, 12, 190, true),
        line('— La surface est de 12 m² et 30 km, dit le gardien du lieu.', 670),
        line('1 Premier étage, en russe, avec une longue explication qui', 100, 9), line('continue sur la ligne suivante.', 89, 9)
    ]);
    const text = assemblePdfPages([page]);
    assert.ok(text.includes('noble. Il attendit'), text);
    assert.ok(!/Premier|continue/.test(text) && text.includes('12 m²'), text);
});
await test('répliques marquées dès l’import', async () => {
    const { markDialogues } = await import('../js/structure.js');
    assert.equal(markDialogues('- Tu viens ?\n- Oui, dit-il.\n- Alors partons !\nIl sortit.'), '— Tu viens ?\n— Oui, dit-il.\n— Alors partons !\nIl sortit.');
    assert.equal(markDialogues('- Farine\n- Sucre\n- Beurre\n- Sel'), '- Farine\n- Sucre\n- Beurre\n- Sel');
    assert.equal(markDialogues('Il entra. — Bonjour ! — Entrez.'), 'Il entra.\n— Bonjour !\n— Entrez.');
    assert.equal(markDialogues('Paul — un ami — entra.'), 'Paul — un ami — entra.');
    const { extractPasted } = await import('../js/extract.js');
    const r = extractPasted('Il entra. — Bonjour. Oui. Il sourit encore longtemps.', '<html><body><p>Il entra.</p><p>— Bonjour.</p><p>Oui.</p><p>Il sourit encore longtemps.</p></body></html>');
    assert.equal(r.text.split('\n').length, 4, 'la mise en forme du collage est utilisée');
});
await test('conjugaison : parole ou récit', async () => {
    const { isNarration, isSpeech, speakerGender } = await import('../js/grammar.js');
    for (const s of ['Il cligna des yeux, compta les billets et partit.', 'La porte du couloir s’ouvrit.', 'Les flacons tintèrent dans le placard.']) assert.ok(isNarration(s) && !isSpeech(s), s);
    for (const s of ['Venez, je vous attends.', 'Tu ne comprends rien !', 'Je vous ai déjà répondu hier.']) assert.ok(isSpeech(s) && !isNarration(s), s);
    assert.ok(!isNarration('Zina est ici.'));
    assert.equal(speakerGender('Je suis très contente.'), 'f');
    assert.equal(speakerGender('Mais je suis fatigué.'), 'm');
    assert.equal(speakerGender('Je suis ici.'), '');
    const { buildSpeakers } = await import('../js/dialogue.js');
    const color = text => { const t = tokenize(text, 13); const { names, ids } = buildSpeakers(t, text); return w => { const i = t.words.findIndex(x => x.includes(w)); assert.ok(i >= 0, w); return ids[i] < 0 ? null : names[ids[i]]; }; };
    const intro = 'Marius et Cosette et Marius et Cosette et Marius et Cosette parlaient.\n';
    // après l'incise, le récit reprend
    const c = color(intro + '— Un instant ! dit Marius. Il cligna des yeux, compta les billets. — Tenez !');
    assert.deepEqual([c('instant'), c('cligna'), c('billets')], ['Marius', null, null]);
    // livre qui a perdu ses tirets
    const bare = Array.from({ length: 20 }, (_, k) => `Le jardin numéro ${k} dormait sous la neige et personne ne passait.`).join('\n');
    const d = color(intro + bare + '\nVous êtes en retard, dit Marius.\nJe vous demande pardon, répondit Cosette.\nVenez vite, dit Marius.\nTu crois ? demanda Cosette.\nJe le crois, dit Marius.\nMarius regarda la grille.');
    assert.deepEqual([d('retard'), d('pardon'), d('crois'), d('grille')], ['Marius', 'Cosette', 'Cosette', null]);
    // théâtre
    const th = color(Array(3).fill('HARPAGON. — Au voleur !\nLA FLÈCHE, à part. Quel avare !\nCLÉANTE (bas) : Mon père arrive.').join('\n'));
    assert.deepEqual([th('voleur'), th('avare'), th('part'), th('père')], ['Harpagon', 'La Flèche', null, 'Cléante']);
});
await test('résumés : passages par chapitre et par changement de scène, jamais dans un dialogue', async () => {
    const { buildSegments, recapFor } = await import('../js/recap.js');
    const para = n => Array.from({ length: n }, (_, k) =>
        `Marius regardait Cosette dans le jardin. Le soir, Marius revint à Paris, numéro ${k}.`).join('\n');
    const dialogue = n => Array.from({ length: n }, (_, k) =>
        k % 2 ? `— Oui, répondit Cosette, encore ${k}.` : `— Vraiment ? demanda Marius, fois ${k}.`).join('\n');
    const toc = 'TABLE\nChapitre I\nChapitre II\nChapitre III\n';
    // Chapitre II : long, avec un changement de scène (« Le lendemain ») et de longs dialogues
    const ch2 = para(60) + '\n' + dialogue(80) + '\nLe lendemain, Marius partit très tôt pour la campagne avec Cosette.\n' + para(60) + '\n' + dialogue(80) + '\n' + para(40);
    const text = toc + 'Chapitre I\n' + para(40) + '\nChapitre II\n' + ch2 + '\nChapitre III\n' + para(10);
    const t = tokenize(text, 13);
    const segs = buildSegments(t);
    const chapters = segs.filter(s => s.chapter).map(s => s.label);
    assert.deepEqual(chapters.slice(0, 2), ['Chapitre I', 'Chapitre II'], chapters.join(' | '));   // table des matières ignorée
    const scenes = segs.filter(s => !s.chapter && s.start > 0);
    assert.ok(scenes.some(s => t.words[s.start] === 'Le'), 'coupure sur « Le lendemain »');
    for (const s of scenes) {
        // ni le paragraphe qui commence ni celui d'avant ne sont des répliques
        assert.ok(!/^[—«]/.test(t.words[s.start]), 'coupure dans un dialogue : ' + t.words.slice(s.start, s.start + 5).join(' '));
        // juste après une réplique : seulement sur un changement de scène
        let p = s.start - 1;
        while (p > 0 && !(t.flags[p - 1] & FLAG_PARAGRAPH_END)) p--;
        assert.ok(!/^[—«]/.test(t.words[p]) || t.words[s.start] === 'Le', 'coupure juste après une réplique');
        assert.ok(s.end - s.start >= 150);
    }
    const k = segs.findIndex(s => s.label === 'Chapitre II');
    const r = recapFor(t, text, segs, k);
    assert.deepEqual(r.characters.slice(0, 2), ['Marius', 'Cosette']);
    assert.equal(r.place, 'Paris');
    assert.ok(r.context.includes('Marius'), r.context);
});
await test('dialogues : qui parle (cas corrigés)', async () => {
    const { buildSpeakers } = await import('../js/dialogue.js');
    // Renvoie, pour chaque réplique repérée par un mot qu'elle contient, la personne attribuée
    const who = (text, probes) => {
        const t = tokenize(text, 13);
        const { names, ids } = buildSpeakers(t, text);
        return probes.map(p => {
            const i = t.words.findIndex(w => w.includes(p));
            assert.ok(i >= 0, 'mot introuvable : ' + p);
            return ids[i] >= 0 ? names[ids[i]] : null;
        });
    };
    const intro = n => Array.from({ length: n }, (_, k) => `Athos et Porthos et Aramis et Holmes et Wilson et Marius et Cosette ${k}.`).join(' ');

    // Tirets doubles « -- » des éditions Gutenberg : reconnus, et l'alternance fonctionne
    assert.deepEqual(who(intro(3) + '\n\n--Bonjour, dit Marius.\n\n--Bonsoir, répondit Cosette.\n\n--Encore?\n\n--Toujours.',
        ['Bonjour', 'Bonsoir', 'Encore', 'Toujours']), ['Marius', 'Cosette', 'Marius', 'Cosette']);

    // Mrs. Bennet et Mr. Bennet : deux personnes
    const bennet = 'Mr. Bennet and Mrs. Bennet and Mr. Bennet and Mrs. Bennet sat.\n\n“Alpha,” said Mrs. Bennet.\n\n“Beta,” said Mr. Bennet.';
    const [mrs, mr] = who(bennet, ['Alpha', 'Beta']);
    assert.ok(mrs && mr && mrs !== mr, `${mrs} / ${mr}`);

    // Trois personnes dans la scène : pas d'alternance devinée
    assert.deepEqual(who(intro(3) + '\n\n— Un, dit Athos.\n\n— Deux, dit Porthos.\n\n— Trois, dit Aramis.\n\n— Quatre.',
        ['Un,', 'Quatre']), ['Athos', null]);

    // « Holmes sat up. “…,” said he. » : la narration du même paragraphe l'emporte sur le genre connu de Wilson
    assert.deepEqual(who(intro(3) + '\n\n“Hello,” said Mr. Wilson.\n\n“Morning,” said Holmes.\n\n“Yes indeed,” said Mr. Wilson.\n\nHolmes sat up in his chair. “I thought as much,” said he.',
        ['thought']), ['Holmes']);

    // Une pensée (« se dit Milady ») ne compte pas comme un tour de parole
    const milady = 'Milady et Felton et Milady et Felton et Milady et Felton.\n\n— Parlez, dit Felton.\n\n— Oui, dit Milady.\n\n«Enfin, il m’interroge», se dit Milady.\n\n— Le connaissez-vous?\n\n— Hélas!';
    assert.deepEqual(who(milady, ['Enfin', 'connaissez', 'Hélas']), ['Milady', 'Felton', 'Milady']);

    // Des guillemets restés ouverts ne colorent pas la narration qui suit
    assert.deepEqual(who(intro(3) + '\n\n«Bonjour, dit Marius.\n\nLe soir tombait sur la ville et personne ne parlait.', ['tombait']), [null]);

    // Un lieu n'est jamais un personnage ; « d’Athos » = « Athos »
    const athos = 'Athos et Athos et Athos et Athos.\n\nLe rouge monta à la figure d’Athos, qui dit:\n\n«Assez.»\n\n— Un, dit Athos.';
    const [a1, a2] = who(athos, ['Assez', 'Un,']);
    assert.equal(a1, a2);
    assert.deepEqual(who('Baker Street et Baker Street et Baker Street.\n\n“Go,” said Baker Street.', ['Go']), [null]);

    // « Zina » finit comme un passé simple mais c'est un nom (majuscule) : jamais pris pour un verbe d'incise
    const zina = 'Zina et Fiodor et Zina et Fiodor et Zina et Fiodor.\n\n— Bonsoir, dit Zina.\n\n— Le dîner, dit Fiodor.\n\n— Merci, Zina.\n\n— Voilà.';
    assert.deepEqual(who(zina, ['dîner', 'Merci', 'Voilà']), ['Fiodor', 'Fiodor', 'Zina']);

    // « le docteur Bormenthal » répété : « dit le docteur » désigne Bormenthal
    const appo = Array(4).fill('Le docteur Bormenthal entra. Le docteur Bormenthal sourit. Philippe regardait.').join(' ')
        + '\n\n— Asseyez-vous, dit Philippe.\n\n— Volontiers, dit le docteur.';
    assert.deepEqual(who(appo, ['Volontiers']), ['Bormenthal']);
});
await test('collage : une ligne = un paragraphe, sauf texte coupé à largeur fixe', () => {
    const pasted = Array.from({ length: 12 }, (_, k) => k % 2 ? `— Réplique ${k}.` : `Narration numéro ${k} assez longue pour ressembler à un vrai paragraphe de roman.`).join('\n');
    assert.equal(textFromPlain(pasted).split('\n').filter(Boolean).length, 12);
    const words = 'le soir tombait doucement sur la ville et les passants rentraient chez eux sans hâte'.split(' ');
    let line = '', lines = [];
    for (let k = 0; k < 160; k++) { const w = words[k % words.length]; if ((line + ' ' + w).length > 68) { lines.push(line); line = w; } else line = line ? line + ' ' + w : w; }
    lines.push(line);
    assert.equal(textFromPlain(lines.join('\n')).split('\n').filter(Boolean).length, 1);
});
await test('pause plus marquée en fin de phrase', () => {
    const t = tokenize('Il marchait, lentement. Puis il partit\nEnsuite rien');
    const w = word => t.weights[t.words.indexOf(word)];
    assert.ok(w('lentement.') >= 3 && w('marchait,') < 2 && w('partit') > 3.59, `${w('marchait,')} ${w('lentement.')} ${w('partit')}`);
});
await test('dialogues : texte à la mise en forme abîmée', async () => {
    const { buildSpeakers } = await import('../js/dialogue.js');
    const colored = text => { const t = tokenize(text, 13); const r = buildSpeakers(t, text); return t.words.filter((_, i) => r.ids[i] >= 0).join(' '); };
    const names = 'Edmond et Morrel et Danglars et Edmond et Morrel et Danglars.\n\n';
    // Paragraphes fusionnés (PDF) : la narration après « … », dit Edmond. » n'est pas colorée
    const merged = Array.from({ length: 6 }, (_, k) => `«Bonjour ${k}, dit Edmond. --Bonsoir, répondit Morrel.» Il partit vers le port et regarda longtemps la mer grise ${k}. Danglars réfléchit un instant sans rien dire ${k}.`).join(' ');
    const c = colored(names + merged);
    assert.ok(!/partit|réfléchit|regarda/.test(c), c.slice(0, 200));
    assert.ok(/Bonjour/.test(c) && /Bonsoir/.test(c));
    // Guillemets jamais refermés : seule la première phrase est colorée
    const orphan = colored(names + '«Venez vite, dit Morrel. ' + 'La nuit tombait sur le port de Marseille et les navires dormaient. '.repeat(60));
    assert.ok(!/nuit/.test(orphan), orphan.slice(0, 120));
    // Citation courte dans la narration : pas une réplique
    assert.equal(colored(names + 'Il parlait du «trésor» de la cathédrale depuis le matin.'), '');
});
await test('dialogues : une couleur par personnage, jamais la même entre deux interlocuteurs', async () => {
    const { assignColors } = await import('../js/dialogue.js');
    // 10 personnages, 8 couleurs : les 8 plus bavards ont chacun la leur
    const names = Array.from({ length: 10 }, (_, k) => 'P' + k);
    const ids = [];
    for (let k = 0; k < 10; k++) for (let r = 0; r < 100 - k * 5; r++) ids.push(k);
    // P9 (secondaire) répond à P1 puis P8 : il ne doit prendre la couleur d'aucun des deux
    ids.push(1, 9, 8, 9);
    const c = assignColors(names, Int16Array.from(ids));
    assert.equal(new Set(c.slice(0, 8)).size, 8);
    assert.ok(c[9] !== c[1] && c[9] !== c[8], c.join(','));
});
await test('carte des ambiances', async () => {
    const { buildMoodMap, moodOfWord } = await import('../js/mood.js');
    assert.equal(moodOfWord('dans'), null);
    assert.equal(moodOfWord('mystérieusement'), 'mysterious');
    const calm = Array(300).fill('il marchait vers la maison').join(' ');
    const fight = Array(60).fill('la bataille et la victoire des soldats dans la guerre').join(' ');
    const map = buildMoodMap(tokenize(calm + ' ' + fight).words);
    assert.equal(map[0], 'calm');
    assert.equal(map[map.length - 1], 'epic');
});

console.log(`\n${passed} tests réussis`);
