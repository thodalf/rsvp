// Extraction du texte depuis les différents formats : PDF, EPUB, TXT, HTML.
// Chaque fonction renvoie { text, title, author } avec `text` au format interne (cf. text.js).

import { cleanChars, finalizeParagraphs, joinLines, textFromPlain } from './text.js';
import { CALL_OPEN, CALL_CLOSE, dropCalls, isNotesHeading } from './structure.js';

const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const JSZIP_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';

const scriptPromises = new Map();
function loadScript(url, globalName) {
    if (globalThis[globalName]) return Promise.resolve(globalThis[globalName]);
    if (!scriptPromises.has(url)) {
        scriptPromises.set(url, new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = url;
            s.async = true;
            s.onload = () => globalThis[globalName] ? resolve(globalThis[globalName]) : reject(new Error(`${globalName} indisponible`));
            s.onerror = () => { scriptPromises.delete(url); reject(new Error('Impossible de charger le module de lecture (connexion ?)')); };
            document.head.appendChild(s);
        }));
    }
    return scriptPromises.get(url);
}

async function getPdfJs() {
    const lib = await loadScript(PDFJS_URL, 'pdfjsLib');
    if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc && typeof document !== 'undefined') {
        lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    }
    return lib;
}

export class ExtractError extends Error {}

// ---------------------------------------------------------------------------------------------
// Détection et décodage
// ---------------------------------------------------------------------------------------------

/** Devine le format d'après les premiers octets (fiable même sans extension ni type MIME). */
export function sniffFormat(bytes, nameOrType = '') {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf';   // %PDF
    if (b[0] === 0x50 && b[1] === 0x4B) return 'epub';                                    // PK (zip)
    const hint = nameOrType.toLowerCase();
    const head = decodeBytes(b.subarray(0, 2048)).toLowerCase();
    if (/\.acsm$/.test(hint) || head.includes('<fulfillmenttoken')) return 'acsm';
    if (/\.x?html?$|html/.test(hint) || /<!doctype html|<html[\s>]|<body[\s>]/.test(head)) return 'html';
    return 'txt';
}

/** Décode des octets en texte : UTF-8 strict, sinon UTF-16 (BOM), sinon Windows-1252. */
export function decodeBytes(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b);
    if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b);
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(b);
    } catch {
        // Fichier tronqué au milieu d'un caractère multi-octets : on tolère la fin
        try {
            return new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(0, Math.max(0, b.length - 3)));
        } catch {
            return new TextDecoder('windows-1252').decode(b);
        }
    }
}

/** Point d'entrée : n'importe quel fichier → { text, title, author }. */
export async function extractAny(bytes, { name = '', type = '', onProgress } = {}) {
    const format = sniffFormat(bytes, name || type);
    if (format === 'acsm') {
        throw new ExtractError('Ce fichier .acsm n’est pas le livre : c’est un jeton de téléchargement Adobe pour un livre protégé (DRM), dont le texte ne peut pas être lu ici. Seuls les livres que Google ou l’éditeur proposent sans DRM (téléchargement direct en EPUB ou PDF) peuvent être importés.');
    }
    let result;
    if (format === 'pdf') result = await extractPdf(bytes, onProgress);
    else if (format === 'epub') result = await extractEpub(bytes, onProgress);
    else if (format === 'html') result = extractHtmlString(decodeBytes(bytes), { article: true });
    else result = { text: textFromPlain(decodeBytes(bytes)), title: '', author: '' };

    if (!result.title && name) result.title = prettifyFileName(name);
    if (!result.text || result.text.replace(/\s/g, '').length < 20) {
        throw new ExtractError(format === 'pdf'
            ? 'Ce PDF ne contient pas de texte lisible (probablement un scan d’images). Essayez une version EPUB ou texte du livre.'
            : 'Aucun texte lisible n’a été trouvé dans ce fichier.');
    }
    return result;
}

export function prettifyFileName(name) {
    return name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------------------------

export async function extractPdf(bytes, onProgress) {
    const pdfjs = await getPdfJs();
    const data = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
    let pdf;
    try {
        pdf = await pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true }).promise;
    } catch (e) {
        console.warn('pdf.js:', e);
        if (e && e.name === 'PasswordException') throw new ExtractError('Ce PDF est protégé par un mot de passe.');
        throw new ExtractError('Ce fichier PDF est illisible ou endommagé.');
    }

    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        pages.push(pdfItemsToLines(content.items));
        page.cleanup();
        if (onProgress) onProgress(i / pdf.numPages);
    }

    let title = '', author = '';
    try {
        const meta = await pdf.getMetadata();
        title = (meta.info && meta.info.Title || '').trim();
        author = (meta.info && meta.info.Author || '').trim();
    } catch { /* métadonnées facultatives */ }
    pdf.destroy();
    if (/^(untitled|sans titre|microsoft word|document\d*)\b/i.test(title) || title.length > 200) title = '';

    return { text: assemblePdfPages(pages), title, author };
}

/**
 * Reconstruit les lignes d'une page à partir des fragments pdf.js.
 * L'ordre du flux est conservé (il respecte les colonnes) ; un changement de ligne est
 * détecté par hasEOL ou par un saut vertical. Les espaces manquants entre fragments sont
 * recréés d'après la distance horizontale : c'est ce qui évite les mots collés ou coupés.
 */
// Ligatures typographiques (ﬀ ﬁ ﬂ ﬃ ﬄ ﬅ ﬆ) : beaucoup de PDF les placent comme un glyphe à part,
// avec un léger décalage. Sans précaution, « effet » devenait « e ff et » et « affirmer » « a ffi rmer ».
// « ff », « ffi », « ffl » ne sont jamais des mots : recollés même avec un décalage net.
// « fi », « fl » peuvent l'être (« faire fi de ») : recollés seulement si l'écart est très faible.
const LIGATURE_PIECE = /^(?:[\uFB00-\uFB06]+|ff|ffi|ffl)$/;
const WEAK_LIGATURE_PIECE = /^(?:fi|fl)$/;
const startsWithLigature = s => /^[\uFB00-\uFB06]/.test(s);
const endsWithLigature = s => /[\uFB00-\uFB06]$/.test(s);

export function pdfItemsToLines(items) {
    const lines = [];
    let cur = null;
    let breakNext = false;

    for (const it of items) {
        if (typeof it.str !== 'string') continue;
        const tr = it.transform || [1, 0, 0, 1, 0, 0];
        const x = tr[4], y = tr[5];
        const h = Math.abs(it.height || tr[3] || tr[0] || 10) || 10;
        const w = it.width || 0;

        if (!it.str.length) { if (it.hasEOL) breakNext = true; continue; }

        // Appel de note : petit chiffre en exposant, collé à la fin d'un mot (« l'étage noble² »).
        // Pas après un chiffre, une lettre seule ou une unité (« 10³ », « x² », « 12 km² »).
        if (cur && !breakNext && /^\s*\d{1,3}\s*$/.test(it.str) && h <= cur.h * 0.78 && y > cur.y - 1 && y - cur.y < cur.h * 0.8 &&
            x > cur.xEnd - cur.h * 0.3 && x - cur.xEnd < cur.h * 0.5 &&
            /[\p{L}.!?…,;:»”)]\s*$/u.test(cur.text) && !/(?:^|[\s(\d])(?:\p{L}|[kcdmh]m)$/u.test(cur.text)) {
            cur.text = cur.text.trimEnd() + CALL_OPEN + it.str.trim() + CALL_CLOSE;
            cur.xEnd = x + w;
            cur.last = it.str;
            breakNext = !!it.hasEOL;
            continue;
        }

        const newLine = !cur || breakNext ||
            Math.abs(y - cur.y) > Math.max(1.5, Math.min(h, cur.h) * 0.5) ||
            x < cur.xEnd - Math.max(cur.h, h) * 4;     // retour très à gauche = nouvelle ligne/colonne

        if (newLine) {
            if (cur) lines.push(cur);
            cur = { text: it.str, x, y, h, xEnd: x + w, last: it.str };
        } else {
            const gap = x - cur.xEnd;
            const ligature = LIGATURE_PIECE.test(it.str) || LIGATURE_PIECE.test(cur.last) ||
                startsWithLigature(it.str) || endsWithLigature(cur.last);
            const weak = WEAK_LIGATURE_PIECE.test(it.str) || WEAK_LIGATURE_PIECE.test(cur.last);
            const limit = ligature ? 0.45 : weak ? 0.2 : 0.12;
            const needsSpace = gap > h * limit && !/\s$/.test(cur.text) && !/^\s/.test(it.str);
            cur.text += (needsSpace ? ' ' : '') + it.str;
            cur.last = it.str;
            cur.xEnd = Math.max(cur.xEnd, x + w);
            cur.h = Math.max(cur.h, h);
        }
        breakNext = !!it.hasEOL;
    }
    if (cur) lines.push(cur);

    for (const l of lines) {
        // Ligature entourée d'espaces dans un même fragment (« e ﬀ et ») : recollée au mot.
        l.text = l.text.replace(/(\p{L}) ([\uFB00-\uFB06])/gu, '$1$2').replace(/([\uFB00-\uFB06]) (?=\p{Ll})/gu, '$1');
        l.text = cleanChars(l.text).replace(/\s+/g, ' ').trim();
    }
    return lines.filter(l => l.text.length > 0);
}

function median(arr) {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return s[s.length >> 1];
}

const lineKey = t => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
const PAGE_NUMBER = /^[-–—\s]*(page|p\.)?\s*([#]|[ivxlcdm]+)(\s*(\/|sur|of|de)\s*#)?[-–—\s]*$/i;

/**
 * Notes de bas de page (ou de fin de chapitre), reconnues à leur mise en page : lignes en plus petits
 * caractères que le texte, dont la première porte un numéro, « (1) … », ou « 1 … » si l'exposant 1 a été
 * vu dans le texte. Une note peut se poursuivre en haut de la page suivante.
 */
function dropPdfNotes(pages) {
    const sizes = new Map();
    for (const lines of pages) for (const l of lines) {
        const k = Math.round((l.h || 0) * 2) / 2;
        sizes.set(k, (sizes.get(k) || 0) + l.text.length);
    }
    const body = [...sizes].sort((x, y) => y[1] - x[1])[0]?.[0] || 0;
    if (!body) return pages;
    const small = l => l.h > 0 && l.h <= body * 0.93;
    const called = new Set();
    let inNote = false;
    return pages.map(lines => lines.filter((l, i) => {
        if (!small(l)) {
            // En-tête ou numéro de page entre deux morceaux d'une même note : on n'interrompt rien
            if (l.text.length > 6) inNote = false;
            for (const m of l.text.matchAll(/\uE000(\d+)\uE001/g)) called.add(m[1]);
            return true;
        }
        const m = /^\s*(?:\((\d{1,3})\)|\[(\d{1,3})\]|\uE000?(\d{1,3})\uE001?[\s.)–-]*(?=[\p{Lu}«“"(])|(\d{1,3})\s*[.)–-]?\s*(?=[\p{Lu}«“"(])|(\*{1,3}|[†‡])\s*(?=\p{L}|«))/u.exec(l.text);
        if (m && (m[1] || m[2] || m[5] || called.has(m[3] || m[4]))) inNote = true;
        return !inNote;
    }));
}

/** Pages de lignes → texte interne (en-têtes/pieds supprimés, paragraphes reconstitués). */
export function assemblePdfPages(pages) {
    // 1. En-têtes et pieds de page répétés + numéros de page
    const counts = new Map();
    for (const lines of pages) {
        const seen = new Set();
        const edge = [...lines.slice(0, 2), ...lines.slice(-2)];
        for (const l of edge) {
            const k = lineKey(l.text);
            if (!seen.has(k)) { seen.add(k); counts.set(k, (counts.get(k) || 0) + 1); }
        }
    }
    const threshold = Math.max(3, Math.ceil(pages.length * 0.3));
    const cleanPages = dropPdfNotes(pages.map(lines => lines.filter((l, i) => {
        const atEdge = i < 2 || i >= lines.length - 2;
        if (!atEdge) return true;
        const k = lineKey(l.text);
        if (PAGE_NUMBER.test(k)) return false;
        return !(pages.length >= 3 && (counts.get(k) || 0) >= threshold);
    })));

    // 2. Statistiques de mise en page
    const gaps = [], widths = [], lefts = [];
    for (const lines of cleanPages) {
        for (let i = 0; i < lines.length; i++) {
            widths.push(lines[i].xEnd - lines[i].x);
            lefts.push(lines[i].x);
            if (i > 0) {
                const g = lines[i - 1].y - lines[i].y;
                if (g > 0) gaps.push(g);
            }
        }
    }
    const medGap = median(gaps) || 14;
    const medWidth = median(widths) || 400;
    const medLeft = median(lefts) || 0;

    // 3. Paragraphes
    const paragraphs = [];
    let buf = [];
    const flush = () => { if (buf.length) paragraphs.push(joinLines(buf, 'pdf')); buf = []; };
    const endsSentence = t => /[.!?…:»”"]$/.test(dropCalls(t).trimEnd());

    let prev = null;
    for (const lines of cleanPages) {
        for (let i = 0; i < lines.length; i++) {
            const l = lines[i];
            if (prev) {
                const samePage = i > 0;
                const gap = samePage ? prev.y - l.y : 0;
                const prevShort = (prev.xEnd - prev.x) < medWidth * 0.8;
                const indented = l.x > medLeft + l.h * 0.8;
                const dialog = /^(?:[—–]|-\s)/.test(l.text) || /^[«“]/.test(l.text);
                let br = false;
                if (samePage && gap > medGap * 1.6) br = true;
                else if (samePage && gap < 0 && endsSentence(prev.text)) br = true;   // changement de colonne
                else if (endsSentence(prev.text) && (prevShort || indented || dialog)) br = true;
                else if (!samePage && endsSentence(prev.text) && prevShort) br = true;
                if (br) flush();
            }
            buf.push(l.text);
            prev = l;
        }
    }
    flush();
    return finalizeParagraphs(paragraphs);
}

// ---------------------------------------------------------------------------------------------
// HTML (pages web, chapitres EPUB, Gutenberg HTML)
// ---------------------------------------------------------------------------------------------

const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'blockquote', 'li', 'ul', 'ol', 'dd', 'dt',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'tr', 'table', 'figure', 'figcaption', 'header', 'footer',
    'aside', 'br', 'hr', 'body', 'center', 'address', 'td', 'th']);
const SKIP = new Set(['script', 'style', 'noscript', 'svg', 'math', 'head', 'title', 'template', 'iframe',
    'object', 'video', 'audio', 'canvas', 'rt', 'rp', 'button', 'select', 'form', 'input', 'nav']);

function shouldSkip(el) {
    const tag = el.localName;
    if (SKIP.has(tag)) return true;
    const type = (el.getAttribute('epub:type') || el.getAttribute('role') || '').toLowerCase();
    if (/noteref|footnote|endnote|rearnote|pagebreak|doc-pagebreak/.test(type)) return true;
    const cls = (el.getAttribute('class') || '').toLowerCase();
    if (/\b(pagenum|page-?num|footnote-?ref|noteref|calibre_pb|sr-only|visually-hidden)\b/.test(cls)) return true;
    if (el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('hidden')) return true;
    return false;
}

const NOTE_CALL = /^[\s[(]*(?:\d{1,3}|[*†‡]{1,3}|[a-z]|note\s*\d{1,3})[\s\])]*$/i;
const NOTE_BLOCK = new Set(['p', 'li', 'div', 'aside', 'dd', 'td', 'section', 'blockquote']);

/**
 * Appels de note (« ¹ », « [12] » en lien) d'un document, et cibles de ces liens. Un lien numéroté
 * n'est un appel que s'il est en exposant, ou posé dans une phrase : pas dans un sommaire.
 * Renvoie { calls : éléments à ne pas lire, targets : « fichier#ancre » des notes }.
 */
function findNoteCalls(root, path = '') {
    const calls = new Set(), targets = new Set();
    for (const a of Array.from(root.getElementsByTagName('a'))) {
        const href = a.getAttribute('href') || '';
        const hash = href.indexOf('#');
        if (hash < 0 || !NOTE_CALL.test(a.textContent || '')) continue;
        const parent = a.parentElement;
        const sup = !!(parent && parent.localName === 'sup') || !!Array.from(a.getElementsByTagName('sup')).length;
        let block = parent;
        while (block && !BLOCK.has(block.localName)) block = block.parentElement;
        const around = block ? (block.textContent || '').trim() : '';
        const atStart = around.startsWith((a.textContent || '').trim());       // « ¹ Texte de la note » : le lien de retour
        if (atStart || !(sup || around.length > 40)) continue;
        calls.add(a);
        const file = href.slice(0, hash).split('/').pop();
        try { targets.add((file || path) + '#' + decodeURIComponent(href.slice(hash + 1))); } catch { /* ancre illisible */ }
    }
    return { calls, targets };
}

/** Blocs qui contiennent les notes visées par les appels. Jamais un chapitre : ni titre, ni long passage. */
function findNoteBlocks(root, targets, path = '') {
    const blocks = new Set();
    if (!targets.size) return blocks;
    for (const el of root.querySelectorAll('[id], a[name]')) {
        const id = el.getAttribute('id') || (el.localName === 'a' && el.getAttribute('name'));
        if (!id || !targets.has(path + '#' + id)) continue;
        let b = el;
        while (b && b !== root && !NOTE_BLOCK.has(b.localName)) b = b.parentElement;
        if (!b || b === root) continue;
        if (b.querySelector('h1, h2, h3, h4, h5, h6')) continue;
        if ((b.textContent || '').length < 3000) blocks.add(b);
    }
    return blocks;
}

/** Texte d'un élément DOM, avec un paragraphe par bloc. `skip` : éléments à ne pas lire (notes). */
export function domToParagraphs(root, skip = null) {
    let hadNotes = false;
    if (!skip) {
        const { calls, targets } = findNoteCalls(root);
        const blocks = findNoteBlocks(root, targets);
        hadNotes = blocks.size > 0;
        skip = new Set([...calls, ...blocks]);
    }
    const paragraphs = [];
    let buf = '';
    const flush = () => { if (buf.trim()) paragraphs.push(buf); buf = ''; };

    const walk = node => {
        for (let n = node.firstChild; n; n = n.nextSibling) {
            if (n.nodeType === 3) { buf += n.nodeValue.replace(/\s+/g, ' '); continue; }
            if (n.nodeType !== 1) continue;
            if (skip.has(n) || shouldSkip(n)) continue;
            const tag = n.localName;
            // Chiffre en exposant : un appel de note, marqué pour retrouver sa note plus bas (cf. structure.js)
            if (tag === 'sup') {
                const m = /^[\s[(]*(?:(\d{1,3})|[*†‡]+)[\s\])]*$/.exec(n.textContent || '');
                if (m) { if (m[1]) buf += CALL_OPEN + m[1] + CALL_CLOSE; continue; }
            }
            if (tag === 'img') { const alt = n.getAttribute('alt'); if (alt && alt.length > 30) buf += ' ' + alt + ' '; continue; }
            const block = BLOCK.has(tag);
            if (block) flush();
            walk(n);
            if (block) flush();
        }
    };
    walk(root);
    flush();
    const out = paragraphs.map(p => cleanChars(p).replace(/\s+/g, ' ').trim());
    return hadNotes ? out.filter(p => !isNotesHeading(p)) : out;
}

function parseHtml(str) {
    return new DOMParser().parseFromString(str, 'text/html');
}

function metaContent(doc, selectors) {
    for (const sel of selectors) {
        const el = doc.querySelector(sel);
        const v = el && (el.getAttribute('content') || el.textContent);
        if (v && v.trim()) return v.trim();
    }
    return '';
}

/** Trouve le bloc principal d'une page web (là où se concentrent les paragraphes). */
function findMainContent(doc) {
    const explicit = doc.querySelector('article, [role="main"], main, #content, .entry-content, .post-content');
    const scores = new Map();
    for (const p of doc.querySelectorAll('p')) {
        const len = (p.textContent || '').trim().length;
        if (len < 40) continue;
        let el = p.parentElement, bonus = 1;
        for (let depth = 0; el && depth < 3; depth++, el = el.parentElement, bonus /= 2) {
            scores.set(el, (scores.get(el) || 0) + len * bonus);
        }
    }
    let best = null, bestScore = 0;
    for (const [el, s] of scores) if (s > bestScore) { best = el; bestScore = s; }
    if (explicit && (explicit.textContent || '').trim().length > bestScore * 0.6) return explicit;
    return best || doc.body || doc.documentElement;
}

/** Chaîne HTML → { text, title, author }. `article` : extraire seulement le contenu principal. */
export function extractHtmlString(html, { article = false } = {}) {
    const doc = parseHtml(html);
    const isGutenberg = /project gutenberg/i.test(doc.title || '') || !!doc.querySelector('#pg-header, .pg-boilerplate');
    if (isGutenberg) doc.querySelectorAll('#pg-header, #pg-footer, .pg-boilerplate, section.pg-boilerplate').forEach(e => e.remove());

    const title = metaContent(doc, ['meta[property="og:title"]', 'meta[name="dc.title"]', 'h1', 'title']);
    const author = metaContent(doc, ['meta[name="author"]', 'meta[property="article:author"]', 'meta[name="dc.creator"]']);
    const root = article && !isGutenberg ? findMainContent(doc) : (doc.body || doc.documentElement);
    return { text: finalizeParagraphs(domToParagraphs(root)), title: title.slice(0, 200), author: author.slice(0, 120) };
}

// ---------------------------------------------------------------------------------------------
// EPUB
// ---------------------------------------------------------------------------------------------

function parseXml(str) {
    return new DOMParser().parseFromString(str, 'application/xml');
}

function byTag(doc, name) {
    let found = Array.from(doc.getElementsByTagNameNS('*', name));
    if (!found.length) found = Array.from(doc.getElementsByTagName(name));
    if (!found.length) found = Array.from(doc.getElementsByTagName('dc:' + name));
    if (!found.length) found = Array.from(doc.getElementsByTagName('opf:' + name));
    return found;
}

function resolvePath(base, href) {
    const clean = decodeURIComponent(href.split('#')[0]);
    if (clean.startsWith('/')) return clean.slice(1);
    const parts = (base ? base.split('/') : []);
    for (const seg of clean.split('/')) {
        if (seg === '..') parts.pop();
        else if (seg !== '.' && seg !== '') parts.push(seg);
    }
    return parts.join('/');
}

function zipFile(zip, path) {
    return zip.file(path) || zip.file(Object.keys(zip.files).find(k => k.toLowerCase() === path.toLowerCase()) || '\0');
}

export async function extractEpub(bytes, onProgress) {
    const JSZip = await loadScript(JSZIP_URL, 'JSZip');
    let zip;
    try { zip = await JSZip.loadAsync(bytes); } catch { throw new ExtractError('Ce fichier EPUB est illisible ou endommagé.'); }

    const containerFile = zipFile(zip, 'META-INF/container.xml');
    let opfPath = '';
    if (containerFile) {
        const container = parseXml(await containerFile.async('string'));
        const rf = byTag(container, 'rootfile')[0];
        opfPath = rf ? rf.getAttribute('full-path') : '';
    }
    if (!opfPath) opfPath = Object.keys(zip.files).find(k => /\.opf$/i.test(k)) || '';
    const opfFile = opfPath && zipFile(zip, opfPath);
    if (!opfFile) throw new ExtractError('EPUB invalide : sommaire introuvable.');

    if (zip.file('META-INF/encryption.xml')) {
        const enc = await zip.file('META-INF/encryption.xml').async('string');
        if (/EncryptedData/i.test(enc) && !/obfuscation|font/i.test(enc)) {
            throw new ExtractError('Cet EPUB est protégé par des DRM (Adobe, Kindle…) : son texte ne peut pas être lu. Importez une version sans DRM du livre.');
        }
    }

    const opf = parseXml(await opfFile.async('string'));
    const baseDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
    const manifest = new Map();
    for (const item of byTag(opf, 'item')) {
        manifest.set(item.getAttribute('id'), { href: item.getAttribute('href'), type: item.getAttribute('media-type') || '', props: item.getAttribute('properties') || '' });
    }
    let spine = byTag(opf, 'itemref')
        .filter(r => r.getAttribute('linear') !== 'no')
        .map(r => manifest.get(r.getAttribute('idref')))
        .filter(it => it && /html|xml/.test(it.type) && !/\bnav\b/.test(it.props));
    if (!spine.length) spine = [...manifest.values()].filter(it => /x?html/.test(it.type));

    const title = (byTag(opf, 'title')[0]?.textContent || '').trim();
    const author = byTag(opf, 'creator').map(c => c.textContent.trim()).filter(Boolean).join(', ');

    // Les notes sont souvent dans un autre fichier que leurs appels : on lit d'abord tout le livre.
    const chapters = [], targets = new Set(), skip = new Set();
    for (let i = 0; i < spine.length; i++) {
        const file = zipFile(zip, resolvePath(baseDir, spine[i].href));
        if (onProgress) onProgress((i + 1) / spine.length);
        if (!file) continue;
        const src = await file.async('string');
        let doc = new DOMParser().parseFromString(src, 'application/xhtml+xml');
        if (doc.getElementsByTagName('parsererror').length) doc = parseHtml(src);
        const body = byTag(doc, 'body')[0] || doc.documentElement;
        const path = resolvePath(baseDir, spine[i].href).split('/').pop();
        const found = findNoteCalls(body, path);
        for (const c of found.calls) skip.add(c);
        for (const t of found.targets) targets.add(t);
        chapters.push({ body, path });
    }
    const paragraphs = [];
    for (const { body, path } of chapters) {
        for (const b of findNoteBlocks(body, targets, path)) skip.add(b);
        const part = domToParagraphs(body, skip);
        // Fichier réduit à son titre « Notes » une fois les notes retirées
        if (part.filter(Boolean).every(isNotesHeading)) continue;
        paragraphs.push(...part);
    }
    return { text: finalizeParagraphs(paragraphs), title, author };
}

/**
 * Texte collé par l'utilisateur. `html` : la version mise en forme que le presse-papiers fournit quand
 * on copie depuis une page web ou un traitement de texte. Elle garde les vrais paragraphes (donc le
 * début de chaque réplique) et l'exposant des appels de note, perdus dans le texte brut.
 */
export function extractPasted(str, html = '') {
    let text = textFromPlain(str);
    if (html) {
        try {
            const rich = extractHtmlString(html).text;
            const size = s => s.replace(/\s/g, '').length;
            // Seulement si elle contient bien tout le texte, et au moins autant de paragraphes
            if (size(rich) >= size(text) * 0.75 && rich.split('\n').length >= text.split('\n').length * 0.8) text = rich;
        } catch (e) { console.warn('Collage mis en forme illisible :', e); }
    }
    const first = text.split('\n')[0] || '';
    const title = first.length <= 80 ? first : first.split(/\s+/).slice(0, 8).join(' ') + '…';
    return { text, title, author: '' };
}

export { joinLines };
