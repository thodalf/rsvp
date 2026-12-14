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
await test('reprise progressive après une fin de phrase, vitesse moyenne conservée', async () => {
    const { RsvpEngine } = await import('../js/engine.js');
    const e = new RsvpEngine({});
    e.pauses = 1; e.properMult = 1; e.setWpm(300);
    const t = tokenize('le chat dort sur le tapis rouge. Il se lève puis il mange sa pâtée tranquillement dans la cuisine');
    e.load(t);
    const w = i => e._weight(i) * e._unit();
    const end = t.words.indexOf('rouge.');
    // les 3 mots après le point ralentissent de moins en moins, puis retour à la normale
    assert.ok(w(end + 1) > w(end + 2) && w(end + 2) > w(end + 3) && w(end + 3) > w(end + 4), [1, 2, 3, 4].map(k => w(end + k).toFixed(1)).join(' '));
    assert.ok(Math.abs(w(end + 5) - w(end + 6)) < 1e-9 || e._settleFactor(end + 5) === 1);
    const total = t.words.reduce((a, _, i) => a + w(i), 0);
    assert.ok(Math.abs(total - t.words.length * 200) < 1e-6, 'moyenne = 200 ms à 300 mots/min');
    // désactivable, et sans effet en vitesse constante (pauses = 0)
    e.setSettle(false);
    assert.equal(e._weight(end + 1), e._pause(end + 1));
    e.setSettle(true); e.setPauses(0);
    assert.equal(e._settleFactor(end + 1), 1);
    // un paragraphe ralentit davantage qu'une phrase
    const t2 = tokenize('un deux trois quatre.\nCinq six sept huit. Neuf dix onze douze');
    const e2 = new RsvpEngine({}); e2.load(t2);
    assert.ok(e2._settleFactor(4) > e2._settleFactor(8), `${e2._settleFactor(4)} > ${e2._settleFactor(8)}`);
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
