// Structure d'origine du livre, repérée une fois pour toutes AVANT la lecture :
//   - notes de bas de page et leurs appels (« l'étage noble² ») : retirés ;
//   - répliques : chacune commence son propre paragraphe, par un vrai tiret de dialogue « — ».
//
// À l'import, la mise en page du fichier (taille des caractères du PDF, balises et liens d'un EPUB
// ou d'une page web) guide ce repérage dans extract.js. Ici, on travaille sur le texte seul : c'est le
// second filet, et la seule solution pour les livres importés avant cette version.
// prepareText() garde exactement la longueur du texte (espaces à la place des notes) : la position de
// lecture enregistrée, un numéro de caractère, reste donc valable.

import { speechScore } from './grammar.js';

const NOTES_HEADING = /^(?:notes?|footnotes?|endnotes?|notes? (?:de bas de page|de fin|de l[’']auteur|de l[’']éditeur|du traducteur|de la traductrice|et références))\s*:?$/i;
export const isNotesHeading = p => NOTES_HEADING.test(p.trim());

// « (1) Texte », « [1] Texte », « 1. Texte », « 1 Texte », « ¹ Texte »
const NOTE_START = /^\s*(?:\((\d{1,3})\)|\[(?:[Nn]ote |NOTE |[Ff]ootnote |FOOTNOTE )?(\d{1,3})\s*[\]:]|(\d{1,3})(?:\s*[.)–—-])?\s+(?=[\p{Lu}«“"(]))/u;
const INNER_NOTE = /(?<=\s)\((\d{1,3})\)\s(?=[\p{Lu}«“"]|https?:)/gu;      // « (8) … (9) … » dans un même paragraphe
/** Numéros qui prolongent la suite dans le même paragraphe : après la note 8, « (9) », « (10) »… */
function innerNotes(s, after) {
    const out = [];
    for (const m of s.matchAll(INNER_NOTE)) if (Number(m[1]) === after + out.length + 1) out.push({ n: Number(m[1]), at: m.index });
    return out;
}

// Appel de note reconnu à sa mise en forme (petit chiffre en exposant, lien) : l'import l'entoure de
// ces deux caractères invisibles, retirés à la fin de l'import.
export const CALL_OPEN = '\uE000', CALL_CLOSE = '\uE001';
export const dropCalls = s => s.replace(/\uE000[^\uE001]*\uE001?/g, '');
const noteNumber = p => {
    const m = NOTE_START.exec(p);
    return m ? { n: Number(m[1] || m[2] || m[3]), sure: !!(m[1] || m[2]) } : null;
};
// Appel de note : chiffre collé à la fin d'un mot (« noble2 », « Paix»7 »), ou entre (1), [1]
const CALL = /\uE000(\d{1,3})\uE001|(?<=\p{L}{2}[»”"’)]?|[.!?…,;:»”])(?:(\d{1,3})(?![\d\p{L}%°])|\s?\[(\d{1,3})\]|\s?\((\d{1,3})\)(?=[\s.,;:!?…»”]|$))/gu;

/**
 * Passages [début, fin) à ne pas lire : notes et appels de note.
 * Une note n'est retirée que si le texte le prouve : une série numérotée dont les numéros ont leur
 * appel dans le texte qui précède. Une liste numérotée ou « (1) » isolé restent donc dans le livre.
 */
export function noteRanges(text) {
    const paras = [];
    for (let at = 0; at <= text.length;) {
        let nl = text.indexOf('\n', at);
        if (nl < 0) nl = text.length;
        paras.push({ a: at, b: nl, note: null });
        at = nl + 1;
    }
    let candidates = 0;
    for (const p of paras) {
        const head = text.slice(p.a, Math.min(p.b, p.a + 24));
        p.note = noteNumber(head);
        if (p.note) candidates++;
    }
    const ranges = [];
    if (!candidates) return ranges;

    // Appels du texte courant, dans l'ordre
    const callsIn = (from, to) => {
        const out = [];
        for (let k = from; k < to; k++) {
            if (paras[k].note && paras[k].note.sure) continue;
            const s = text.slice(paras[k].a, paras[k].b);
            for (const m of s.matchAll(CALL)) out.push({ n: Number(m[1] || m[2] || m[3] || m[4]), a: paras[k].a + m.index, b: paras[k].a + m.index + m[0].length });
        }
        return out;
    };

    let textFrom = 0;           // début du texte dont les appels n'ont pas encore trouvé leurs notes
    for (let k = 0; k < paras.length; k++) {
        const first = paras[k].note;
        if (!first) continue;
        // Bloc de notes : numéros qui se suivent ; une note peut continuer sur un paragraphe ou deux.
        const numbers = new Set();
        const read = q => {                       // numéros du paragraphe q ; renvoie le dernier
            const n = paras[q].note.n;
            const inner = innerNotes(text.slice(paras[q].a, paras[q].b), n);
            for (const x of [n, ...inner.map(y => y.n)]) numbers.add(x);
            return n + inner.length;
        };
        let expect = read(k) + 1, last = k;
        for (let q = k + 1; q < paras.length && q - last <= 3; q++) {
            const nt = paras[q].note;
            if (nt && nt.n === expect && nt.sure === first.sure) { last = q; expect = read(q) + 1; }
            else if (/^\s*[«“—–]/.test(text.slice(paras[q].a, paras[q].a + 3))) break;
        }
        // Les premières notes sont parfois collées à la fin du texte : « — Bien sûr. (1) … (2) … » / « (3) … »
        let start = paras[k].a;
        if (first.sure && first.n > 1 && k > 0) {
            const inner = innerNotes(text.slice(paras[k - 1].a, paras[k - 1].b), 0);
            if (inner.length === first.n - 1) { start = paras[k - 1].a + inner[0].at; for (const x of inner) numbers.add(x.n); }
        }
        // Appels correspondants dans le texte juste avant (croissants, une fois chacun au moins)
        const calls = callsIn(textFrom, k).filter(c => numbers.has(c.n) && c.b <= start);
        const called = new Set(calls.map(c => c.n));
        const enough = first.sure ? called.size >= Math.max(1, numbers.size * 0.5)
            : called.size === numbers.size && calls.every((c, i) => i === 0 || c.n >= calls[i - 1].n);
        if (!enough) continue;
        for (const c of calls) ranges.push([c.a, c.b]);
        ranges.push([start, paras[last].b]);
        // Titre « Notes » juste au-dessus
        if (k > 0 && isNotesHeading(text.slice(paras[k - 1].a, paras[k - 1].b))) ranges.push([paras[k - 1].a, paras[k - 1].b]);
        textFrom = last + 1;
        k = last;
    }
    return ranges.sort((x, y) => x[0] - y[0]);
}

/** À l'import : liste de paragraphes bruts → la même sans les notes ni leurs appels. */
export function stripNotes(paragraphs) {
    const text = paragraphs.map(p => p.replace(/\n/g, ' ')).join('\n');
    let out = '', at = 0;
    for (const [a, b] of noteRanges(text)) { if (a < at) continue; out += text.slice(at, a); at = b; }
    return dropCalls(out + text.slice(at)).split('\n');
}

/**
 * Marque le début des répliques, sans changer la longueur du texte :
 *   - « - Bonjour » (trait d'union au lieu d'un tiret) devient « — Bonjour » si le livre écrit ainsi ses dialogues ;
 *   - les guillemets droits "…" deviennent “…” ;
 *   - une réplique collée au milieu d'un paragraphe (« … dit-il. — Entrez ! ») commence le sien.
 */
export function markDialogues(text) {
    const hyphen = text.match(/^-(?!-)\s?(?=[\p{Lu}«“"…]).*$/gmu) || [];
    if (hyphen.length >= 3) {
        const spoken = hyphen.filter(l => /[?!…]/.test(l) || /-(?:t-)?(?:il|elle|je)\b/.test(l) || speechScore(l) > 0).length;
        if (spoken >= hyphen.length * 0.4) text = text.replace(/^-(?!-)(?=\s?[\p{Lu}«“"…])/gmu, '—');
    }
    const inner = /(?<=[.!?…»”]) (?=[—–―] ?[\p{Lu}«“…])/gu;
    return text.split('\n').map(p => {
        if (p.includes('"')) p = curlQuotes(p);
        // Long bloc où tout est fusionné (vieil import) : on ne sait plus qui répond à qui. Laissé tel
        // quel, l'analyse des dialogues le reconnaît et y reste prudente.
        const cuts = p.match(inner);
        return !cuts || (cuts.length >= 2 && p.length > 900) ? p : p.replace(inner, '\n');
    }).join('\n');
}

/** Guillemets droits "…" → “…”, pour savoir où une réplique commence et finit. Seulement s'ils vont bien par paires. */
function curlQuotes(p) {
    let open = false, ok = true;
    const out = p.replace(/"/g, (q, i) => {
        const opening = i === 0 || /[\s(\[—–-]/.test(p[i - 1]);
        if (opening === open) ok = false;         // deux ouvrants, ou un fermant sans ouvrant
        open = opening;
        return opening ? '“' : '”';
    });
    return ok ? out : p;                          // resté ouvert : discours sur plusieurs paragraphes
}

/** Livre déjà importé → texte prêt à lire, de même longueur (positions de lecture conservées). */
export function prepareText(text) {
    let out = '', at = 0;
    for (const [a, b] of noteRanges(text)) {
        if (a < at) continue;
        out += text.slice(at, a) + text.slice(a, b).replace(/[^\n]/g, ' ');
        at = b;
    }
    return markDialogues(out + text.slice(at));
}
