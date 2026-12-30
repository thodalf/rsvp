// Traitement du texte : normalisation, assemblage en paragraphes, découpage en "flashs" RSVP.
//
// Format interne d'un livre : une seule chaîne, un paragraphe par ligne ('\n' entre paragraphes),
// espaces simples, Unicode NFC. Tout le reste (mots, pauses, phrases) est recalculé à l'ouverture,
// ce qui permet de changer les réglages (longueur max…) sans perdre la position de lecture :
// la position est mémorisée en offset de caractère dans ce texte, pas en numéro de mot.

import { stripNotes, markDialogues } from './structure.js';

const COMPOUND_SUFFIXES = new Set([
    'il', 'ils', 'elle', 'elles', 'on', 'je', 'tu', 'nous', 'vous', 'le', 'la', 'les', 'lui', 'leur',
    'moi', 'toi', 'en', 'y', 'ce', 'ci', 'là', 'même', 'mêmes', 'être', 't', 'dessus', 'dessous',
    'dedans', 'dehors', 'delà', 'devant', 'derrière', 'haut', 'bas', 'unes', 'uns'
]);

/** Nettoyage caractère par caractère, sans toucher à la structure des lignes. */
export function cleanChars(s) {
    return s
        .normalize('NFC')
        .replace(/^﻿/, '')
        .replace(/\r\n?/g, '\n')
        .replace(/­/g, '')                       // césure conditionnelle invisible
        .replace(/[​-‍⁠﻿]/g, '')  // caractères de largeur nulle
        .replace(/[\u00A0    - \t\f\v]/g, ' ')
        .replace(/ﬀ/g, 'ff').replace(/ﬁ/g, 'fi').replace(/ﬂ/g, 'fl')
        .replace(/ﬃ/g, 'ffi').replace(/ﬄ/g, 'ffl')
        .replace(/[\u0000-\u0008\u000E-\u001F\u007F-\u009F]/g, '');
}

function collapse(s) {
    return s.replace(/ {2,}/g, ' ').trim();
}

/**
 * Assemble des lignes physiques en un paragraphe.
 * mode 'plain' : une coupure "mot-\nmot" garde le tiret (les .txt ne coupent pas les mots).
 * mode 'pdf'   : une coupure en fin de ligne est une césure typographique, sauf mots composés connus.
 */
export function joinLines(lines, mode = 'plain') {
    let out = '';
    for (const raw of lines) {
        const line = raw.trim();
        if (!line) continue;
        if (!out) { out = line; continue; }
        const m = /([\p{L}])-$/u.exec(out);
        if (m) {
            const next = /^[\p{L}]+/u.exec(line);
            if (next) {
                if (mode === 'pdf' && /^\p{Ll}/u.test(line) && !COMPOUND_SUFFIXES.has(next[0].toLowerCase())) {
                    out = out.slice(0, -1) + line;      // pro-\ngramme → programme
                } else {
                    out = out + line;                   // peut-\nêtre → peut-être
                }
                continue;
            }
        }
        out += ' ' + line;
    }
    return collapse(out);
}

/** Nettoyages communs appliqués à chaque paragraphe final. */
export function tidyParagraph(p) {
    p = p
        .replace(/\[(?:Illustration|Ilustración|Abbildung|Image)[^\]]*\]/gi, '')
        .replace(/(^|[\s(«"“])_([^_\n]{1,200})_(?=$|[\s.,;:!?)»"”])/g, '$1$2') // _italique_ (Gutenberg)
        .replace(/\[\d{1,3}\]/g, '')            // appels de note [12]
        .replace(/\s+([,.](?!\.))/g, '$1');     // espace parasite avant virgule/point
    return collapse(p);
}

/** Vrai si le paragraphe ne contient aucune lettre ni chiffre (séparateurs "* * *", "-----"). */
function isDecoration(p) {
    return !/[\p{L}\p{N}]/u.test(p);
}

/** Construit le texte final à partir d'une liste de paragraphes bruts. */
export function finalizeParagraphs(paragraphs) {
    const out = [];
    for (const p of stripNotes(paragraphs)) {
        const t = tidyParagraph(p);
        if (t && !isDecoration(t)) out.push(t);
    }
    return markDialogues(out.join('\n'));
}

/** Texte brut (.txt, Gutenberg…) → texte interne. */
export function textFromPlain(raw) {
    let t = cleanChars(raw);
    const gutenberg = /\*\*\*\s*START OF (THE|THIS) PROJECT GUTENBERG/i.test(t);
    if (gutenberg) t = stripGutenberg(t);

    const lines = t.split('\n');
    let paragraphs;
    if (!gutenberg && !isHardWrapped(lines)) {
        // Une ligne = un paragraphe : texte copié d'une page web, d'un traitement de texte… Les
        // répliques courtes (« — Oui. ») gardent leur propre ligne au lieu d'être collées au reste.
        paragraphs = lines;
    } else {
        // Texte coupé à largeur fixe (fichiers Gutenberg) : les lignes d'un même bloc sont recollées,
        // mais une réplique qui commence une ligne après une fin de phrase ouvre un nouveau paragraphe.
        paragraphs = [];
        for (const block of t.split(/\n[ ]*\n+/)) {
            let cur = [];
            for (const line of block.split('\n')) {
                const prev = cur.length ? cur[cur.length - 1].trim() : '';
                if (prev && /^\s*(?:[—–―]|--(?!-)|[«“])/.test(line) && /[.!?…»”:]\s*$/u.test(prev)) {
                    paragraphs.push(joinLines(cur, 'plain'));
                    cur = [];
                }
                cur.push(line);
            }
            paragraphs.push(joinLines(cur, 'plain'));
        }
    }
    return finalizeParagraphs(dropGutenbergPreamble(paragraphs));
}

/**
 * Vrai si le texte est coupé à largeur fixe (≈ 60 à 80 caractères par ligne, comme les fichiers
 * Gutenberg) : la plupart des lignes remplissent presque toute la largeur et aucune ne la dépasse
 * nettement. Sinon chaque ligne est un paragraphe.
 */
export function isHardWrapped(lines) {
    const lens = lines.map(l => l.trim().length).filter(n => n > 0).sort((x, y) => x - y);
    if (lens.length < 8) return false;
    const width = lens[Math.floor(lens.length * 0.95)];
    if (width < 45 || width > 100) return false;
    const full = lens.filter(n => n >= width * 0.7).length / lens.length;
    const over = lens.filter(n => n > width + 15).length / lens.length;
    // Coupé à largeur fixe, une ligne pleine finit rarement sur une fin de phrase ; un paragraphe par ligne, presque toujours
    const longLines = lines.map(l => l.trim()).filter(l => l.length >= width * 0.7);
    const ends = longLines.filter(l => /[.!?…»”:]$/.test(l)).length / Math.max(1, longLines.length);
    return full >= 0.5 && over < 0.03 && ends < 0.6;
}

/** Supprime l'en-tête et la licence du Project Gutenberg. */
export function stripGutenberg(t) {
    const start = t.search(/\*\*\*\s*START OF (THE|THIS) PROJECT GUTENBERG[^\n]*/i);
    if (start >= 0) {
        const nl = t.indexOf('\n', start);
        t = nl >= 0 ? t.slice(nl + 1) : '';
    }
    const end = t.search(/\*\*\*\s*END OF (THE|THIS) PROJECT GUTENBERG|^\s*End of (the )?Project Gutenberg/im);
    if (end >= 0) t = t.slice(0, end);
    return t;
}

const PREAMBLE = /^(produced by|e-?text prepared by|transcribed (from|by)|this (e-?text|e-?book) (was|is)|updated editions will replace|ce livre (électronique|numérique) a été|note du transcripteur|transcriber'?s note)/i;

function dropGutenbergPreamble(paragraphs) {
    let i = 0, removed = 0;
    while (i < paragraphs.length && removed < 6 && i < 12) {
        const p = paragraphs[i].trim();
        if (!p) { i++; continue; }
        if (PREAMBLE.test(p) || /www\.(gutenberg|pgdp)\.(org|net)/i.test(p)) {
            paragraphs[i] = '';
            removed++;
        }
        i++;
    }
    return paragraphs;
}

// ---------------------------------------------------------------------------------------------
// Découpage en tokens pour la lecture
// ---------------------------------------------------------------------------------------------

const OPENING = /^[«“‘„‹(\[{—–-]+$/u;
const CLOSING = /^[»”’›)\]}.,;:!?…]+$/u;
const ATTACH_TIGHT = /^[.,)\]}’”…]/u;   // se colle sans espace au mot précédent
const OPEN_TIGHT = /^[(\[{“‘„]+$/u;     // se colle sans espace au mot suivant

export const FLAG_SENTENCE_START = 1;
export const FLAG_PARAGRAPH_END = 2;
export const FLAG_PROPER_NOUN = 4;

/** Nom propre probable : majuscule initiale hors début de phrase (ni sigle, ni titre en capitales). */
function looksProper(word) {
    const core = word.replace(/^[^\p{L}]+/u, '').replace(/[^\p{L}'’-]+$/u, '');
    if (!/^\p{Lu}/u.test(core) || core === 'I' || core.length < 2) return false;
    return core !== core.toUpperCase();
}

/** Nombre de lettres/chiffres d'un token (sert au point de fixation et aux pauses). */
function letterCount(w) {
    const m = w.match(/[\p{L}\p{N}]/gu);
    return m ? m.length : 0;
}

// ---------------------------------------------------------------------------------------------
// Syllabes : un mot trop long est coupé entre deux syllabes (« anticonsti-tutionnellement » devient
// « anticonsti- » / « tutionnellement »… mais jamais au milieu d'une syllabe).
// Règles de coupure du français, qui conviennent aussi à l'anglais :
//   voyelle-consonne-voyelle → avant la consonne (ca-fé) ;
//   deux consonnes → entre elles (por-te), sauf groupes inséparables (ch, ph, th, gn, consonne + l/r :
//   ta-ble, é-cri-re) qui restent avec la voyelle suivante ;
//   trois consonnes ou plus → avant la dernière, ou avant le groupe inséparable (obs-ti-né, lec-tri-ce) ;
//   voyelles qui se suivent → jamais séparées ; « qu » et « gu » comptent comme une consonne.
// ---------------------------------------------------------------------------------------------

const VOWELS = new Set(Array.from('aeiouyàâäéèêëîïôöùûüÿœæ'));
const INSEPARABLE = new Set(['ch', 'ph', 'th', 'gn', 'sh', 'bl', 'cl', 'fl', 'gl', 'pl', 'br', 'cr', 'dr', 'fr', 'gr', 'pr', 'tr', 'vr', 'qu', 'gu']);

/** Positions (index de caractère) où une nouvelle syllabe commence, hors début du mot. */
export function syllableBreaks(word) {
    const chars = Array.from(word);
    const low = chars.map(c => c.toLowerCase());
    const letter = i => /\p{L}/u.test(chars[i]);
    const vowel = i => {
        if (!letter(i) || !VOWELS.has(low[i])) return false;
        if (low[i] === 'u' && i > 0 && (low[i - 1] === 'q' || (low[i - 1] === 'g' && i + 1 < low.length && VOWELS.has(low[i + 1])))) return false;
        if (low[i] === 'y' && i > 0 && i + 1 < low.length && VOWELS.has(low[i - 1]) && VOWELS.has(low[i + 1])) return false; // pa-yer
        return true;
    };
    // Noyaux vocaliques : [début, fin] des groupes de voyelles
    const nuclei = [];
    for (let i = 0; i < chars.length; i++) {
        if (!vowel(i)) continue;
        if (nuclei.length && nuclei[nuclei.length - 1][1] === i - 1) nuclei[nuclei.length - 1][1] = i;
        else nuclei.push([i, i]);
    }
    const breaks = [];
    for (let k = 1; k < nuclei.length; k++) {
        const e = nuclei[k - 1][1], st = nuclei[k][0];
        // Apostrophe ou autre signe entre deux voyelles (aujourd’hui) : coupure juste après.
        let sep = -1;
        for (let i = e + 1; i < st; i++) if (!letter(i)) sep = i;
        if (sep >= 0) { breaks.push(sep + 1); continue; }
        const between = st - e - 1;
        if (between === 0) continue;                                   // voyelles contiguës
        if (between === 1) { breaks.push(st - 1); continue; }          // ca-fé
        const pair = low[st - 2] + low[st - 1];
        breaks.push(INSEPARABLE.has(pair) ? st - 2 : st - 1);           // ta-ble, por-te, obs-ti-né
    }
    return breaks;
}

/**
 * Coupe un morceau trop long sur ses syllabes : le moins de morceaux possible, de longueurs aussi
 * égales que possible, chacun ≤ maxLen (tiret compris) et d'au moins 2 lettres.
 * Retourne null si aucune combinaison de syllabes ne convient.
 */
function splitOnSyllables(piece, maxLen) {
    const chars = Array.from(piece);
    const L = chars.length;
    const cuts = [0, ...syllableBreaks(piece), L];
    const lettersIn = (a, b) => { let n = 0; for (let i = a; i < b; i++) if (/[\p{L}\p{N}]/u.test(chars[i])) n++; return n; };
    const ideal = L / Math.ceil(L / (maxLen - 1));
    const best = new Array(cuts.length).fill(null);
    best[0] = { cost: 0, prev: -1 };
    for (let j = 1; j < cuts.length; j++) {
        for (let i = j - 1; i >= 0; i--) {
            if (!best[i]) continue;
            const last = j === cuts.length - 1;
            const len = cuts[j] - cuts[i] + (last ? 0 : 1);   // + tiret ajouté
            if (len > maxLen) break;                          // i plus petit = morceau plus long
            const letters = lettersIn(cuts[i], cuts[j]);
            if (letters < 2) continue;
            const cost = best[i].cost + 100 + (len - ideal) ** 2 + (letters < 3 ? 40 : 0);
            if (!best[j] || cost < best[j].cost) best[j] = { cost, prev: i };
        }
    }
    if (!best[cuts.length - 1]) return null;
    const bounds = [];
    for (let j = cuts.length - 1; j > 0; j = best[j].prev) bounds.unshift([cuts[best[j].prev], cuts[j]]);
    return bounds.map(([a, b], k) => {
        const seg = chars.slice(a, b).join('');
        const add = k < bounds.length - 1 && !seg.endsWith('-');
        return { t: add ? seg + '-' : seg, added: add };
    });
}

/** Découpe un mot trop long en morceaux ≤ maxLen, de préférence sur ses tirets. */
export function splitLong(word, maxLen) {
    if (word.length <= maxLen) return [word];
    const pieces = [];
    const hyphenParts = word.split(/(?<=[\p{L}\p{N}]-)(?=[\p{L}\p{N}])/u);
    let current = '';
    for (const part of hyphenParts) {
        if (current && (current + part).length <= maxLen) { current += part; continue; }
        if (current) pieces.push(current);
        current = part;
    }
    if (current) pieces.push(current);

    const result = [];   // { t: texte, added: tiret ajouté par la découpe (pas dans le mot) }
    for (const piece of pieces) {
        if (piece.length <= maxLen) { result.push({ t: piece, added: false }); continue; }
        // Coupure entre deux syllabes, pour que chaque morceau se lise d'un coup d'œil.
        const syllables = splitOnSyllables(piece, maxLen);
        if (syllables) { result.push(...syllables); continue; }
        // Sinon (longue suite de consonnes, sigle…) : morceaux de tailles égales, découpés par
        // caractère réel, sans petit reste en fin de mot.
        const chars = Array.from(piece);
        const size = maxLen - 1;                       // place pour le tiret ajouté
        const n = Math.ceil(chars.length / size);
        const base = Math.floor(chars.length / n), extra = chars.length % n;
        let pos = 0;
        for (let k = 0; k < n; k++) {
            const len = base + (k < extra ? 1 : 0);
            const seg = chars.slice(pos, pos + len).join('');
            pos += len;
            const add = k < n - 1 && !seg.endsWith('-');
            result.push({ t: add ? seg + '-' : seg, added: add });
        }
    }
    // Un morceau avec moins de 2 lettres (« t- », ponctuation seule…) est rattaché à son voisin,
    // quitte à dépasser un peu la longueur maximale : un flash d'une lettre est illisible.
    const bare = r => r.added ? r.t.slice(0, -1) : r.t;
    for (let k = 0; k < result.length && result.length > 1; k++) {
        if (letterCount(result[k].t) >= 2) continue;
        if (k > 0) {
            result[k - 1] = { t: bare(result[k - 1]) + result[k].t, added: result[k].added };
            result.splice(k, 1);
        } else {
            result[1] = { t: bare(result[0]) + result[1].t, added: result[1].added };
            result.splice(0, 1);
        }
        k--;
    }
    return result.map(r => r.t);
}

// Abréviations courantes : leur point ne termine pas la phrase (M. Dupont, p. 12, cf. …)
const ABBREVIATIONS = new Set(['m', 'mm', 'mme', 'mmes', 'mlle', 'mlles', 'dr', 'pr', 'me', 'mgr', 'st', 'ste',
    'cf', 'p', 'pp', 'vol', 'chap', 'ch', 'fig', 'env', 'av', 'apr', 'j.-c', 'mr', 'mrs', 'ms', 'jr', 'sr',
    'vs', 'no', 'n°', 'art', 'éd', 'ed', 'dir', 'trad', 'cie', 'ibid', 'op', 'cit', 'al', 'gén', 'col', 'cap', 'lt', 'sgt']);

const TRAILING_CLOSERS = /[»”’›)\]}"'\s\u00A0]+$/u;

/** Vrai si le token termine réellement une phrase (et pas une abréviation ou une initiale). */
function endsSentence(token, next) {
    const core = token.replace(TRAILING_CLOSERS, '');
    if (next && /^\p{Ll}/u.test(next)) return false;   // « Qu'en dites-vous ? demanda-t-il. »
    if (/[!?…]$/.test(core)) return true;
    if (!/\.$/.test(core)) return false;
    const word = core.replace(/^[«“‘„‹(\[{—–\u00A0-]+/u, '').slice(0, -1).toLowerCase();
    if (ABBREVIATIONS.has(word)) return false;
    if (/^\p{L}$/u.test(word) && next && /^\p{Lu}/u.test(next)) return false;   // initiale : J. K. Rowling
    return true;
}

/** Poids relatif d'affichage d'un token (1 = durée de base). */
function weightOf(token, paragraphEnd, isPiece, sentenceEnd) {
    const core = token.replace(TRAILING_CLOSERS, '');
    let w = 1;
    // Fin de phrase : nette pause (3× un mot), pour que l'œil « respire » entre deux phrases.
    if (sentenceEnd) w = 3;
    else if (/[,;:—–!?…]$/.test(core)) w = 1.5;
    if (paragraphEnd) w = Math.max(w, 3.6);
    const letters = letterCount(token);
    if (letters > 7) w *= Math.min(1.6, 1 + (letters - 7) * 0.05);
    if (/\d/.test(token)) w *= 1.3;
    if (isPiece) w *= 1.1;
    return w;
}

/**
 * Découpe le texte interne en tokens affichables.
 * Retourne { words, offsets, weights, flags } (tableaux parallèles).
 */
export function tokenize(text, maxLen = 13) {
    const words = [];
    const offsets = [];
    const weights = [];
    const flags = [];

    const raw = [];   // { w, off, paraEnd }
    const re = /\S+/g;
    let m;
    let prevEnd = 0;
    let pendingOpen = null;

    while ((m = re.exec(text)) !== null) {
        const gap = text.slice(prevEnd, m.index);
        if (gap.includes('\n') && raw.length) raw[raw.length - 1].paraEnd = true;
        prevEnd = m.index + m[0].length;
        let w = m[0];

        if (CLOSING.test(w) && raw.length && !raw[raw.length - 1].paraEnd && !pendingOpen) {
            const prev = raw[raw.length - 1];
            prev.w += (ATTACH_TIGHT.test(w) ? '' : '\u00A0') + w;
            continue;
        }
        if (OPENING.test(w)) {
            pendingOpen = pendingOpen
                ? { w: pendingOpen.w + '\u00A0' + w, off: pendingOpen.off }
                : { w, off: m.index };
            continue;
        }
        let off = m.index;
        if (pendingOpen) {
            w = pendingOpen.w + (OPEN_TIGHT.test(pendingOpen.w) ? '' : '\u00A0') + w;
            off = pendingOpen.off;
            pendingOpen = null;
        }
        raw.push({ w, off, paraEnd: false });
    }
    if (pendingOpen) raw.push({ w: pendingOpen.w, off: pendingOpen.off, paraEnd: false });
    if (raw.length) raw[raw.length - 1].paraEnd = true;

    let sentenceStart = true;
    for (let r = 0; r < raw.length; r++) {
        const t = raw[r];
        const next = r + 1 < raw.length ? raw[r + 1].w : '';
        const ends = endsSentence(t.w, next);
        const pieces = splitLong(t.w, maxLen);
        for (let i = 0; i < pieces.length; i++) {
            const last = i === pieces.length - 1;
            const paraEnd = last && t.paraEnd;
            words.push(pieces[i]);
            offsets.push(t.off);
            weights.push(weightOf(pieces[i], paraEnd, !last, last && ends));
            let f = 0;
            if (sentenceStart && i === 0) f |= FLAG_SENTENCE_START;
            else if (i === 0 && looksProper(t.w)) f |= FLAG_PROPER_NOUN;
            if (paraEnd) f |= FLAG_PARAGRAPH_END;
            flags.push(f);
        }
        sentenceStart = t.paraEnd || ends;
    }

    return {
        words,
        offsets: Int32Array.from(offsets),
        weights: Float32Array.from(weights),
        flags: Uint8Array.from(flags)
    };
}

/** Index du token qui contient (ou suit) l'offset de caractère donné. Recherche dichotomique. */
export function indexAtOffset(offsets, charOffset) {
    let lo = 0, hi = offsets.length - 1, ans = 0;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (offsets[mid] <= charOffset) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    // Plusieurs morceaux d'un même mot partagent le même offset : revenir au premier.
    while (ans > 0 && offsets[ans - 1] === offsets[ans]) ans--;
    return ans;
}

/**
 * Point de fixation (ORP) : légèrement à gauche du centre, compté en lettres
 * (la ponctuation d'ouverture « — ( est ignorée).
 */
export function pivotIndex(word) {
    const chars = Array.from(word);
    let first = chars.findIndex(c => /[\p{L}\p{N}]/u.test(c));
    if (first < 0) first = 0;
    let letters = 0;
    for (let i = first; i < chars.length && /[\p{L}\p{N}'’-]/u.test(chars[i]); i++) letters++;
    const orp = letters <= 1 ? 0 : letters <= 5 ? 1 : letters <= 9 ? 2 : letters <= 13 ? 3 : 4;
    return Math.min(first + orp, chars.length - 1);
}
