// Résumés de repère : avant chaque chapitre (ou tous les ~1000 mots s'il n'y a pas de chapitres),
// une carte rappelle où l'on est, avec qui, et ce qui vient de se passer.
//
// Tout est calculé sur l'appareil, sans IA ni réseau, à partir du texte :
// - personnages : noms propres les plus fréquents du passage qui commence (un mot à majuscule hors
//   début de phrase, qui n'apparaît pas aussi en minuscule — « Rue » ou « Monsieur » sont écartés) ;
// - lieu : nom propre introduit par « à, en, dans, vers… », sinon un lieu commun (« dans le jardin ») ;
// - contexte : la phrase la plus représentative du passage précédent (mots les plus présents,
//   personnages cités), recopiée telle quelle. C'est un résumé « extractif » : une vraie phrase du
//   livre, pas une reformulation.

import { FLAG_SENTENCE_START, FLAG_PARAGRAPH_END, FLAG_PROPER_NOUN } from './text.js';

export const BLOCK_WORDS = 1000;
const MIN_SEGMENT = 150;     // pas de résumé pour un bout de chapitre de quelques lignes

const HEADING = /^(chapitre|chapter|livre|partie|part|book|tome|prologue|épilogue|epilogue|acte|scène|capítulo|kapitel)\b/i;
const NUMERAL = /^([IVXLC]{1,7}|\d{1,3})[.:)]?$/;

const NOT_NAMES = new Set(`il elle ils elles on je tu nous vous le la les un une des mais et ou donc or ni car
    oh ah eh hé oui non si ce cet cette ces mon ma mes ton ta tes son sa ses notre votre leur leurs qui que quoi
    quand comment pourquoi où dieu monsieur madame mademoiselle messieurs mesdames mme mlle mm m. mr mrs ms sir
    lady lord dr saint sainte miss sire majesté altesse excellence éminence seigneur monseigneur madame
    messire maître capitaine colonel général docteur professeur abbé père mère frère sœur oncle tante
    chapitre chapter livre partie tome lundi mardi mercredi jeudi vendredi samedi
    dimanche janvier février mars avril mai juin juillet août septembre octobre novembre décembre the he she it
    they we you i but and or so yes no my his her their our this that what when where why how god mister
    monday tuesday wednesday thursday friday saturday sunday january february march april june july august
    september october november december voilà voici allons adieu ainsi alors puis enfin hélas bah bon tiens
    quoi well now then there here`.split(/\s+/));

// « à » et « to » introduisent aussi une personne (« il écrivit à Fantine ») : ils comptent moins.
const PLACE_PREPS = new Map(Object.entries({ en: 1, dans: 1, vers: 1, depuis: 1, près: 1, in: 1, at: 1, into: 1, near: 1,
    towards: 1, à: 0.5, au: 0.5, aux: 0.5, 'jusqu’à': 1, "jusqu'à": 1 }));
// Pays et grandes villes : toujours des lieux, jamais des personnages (« le roi de France »).
const KNOWN_PLACES = new Set(`France Paris Angleterre Londres Espagne Italie Allemagne Rome Venise Madrid Lyon
    Marseille Bordeaux Versailles Normandie Bretagne Provence Gascogne Flandre Hollande Russie Amérique Europe
    Afrique Asie Égypte Grèce Suisse Belgique England London Scotland Ireland France Spain Italy Germany Rome
    America Europe Africa Asia India China Egypt Greece Russia Netherlands Holland Wales Bath Brighton
    Derbyshire Hertfordshire Kent Oxford Cambridge`.split(/\s+/));

const PLACE_NOUNS = new Set(`maison château forêt bois salon chambre rue ville village jardin église cathédrale
    mer bateau navire cour palais prison auberge taverne route campagne montagne cuisine bibliothèque grenier
    cave cellier couvent école hôpital gare port plage désert île caverne grotte bureau atelier boutique
    cabane ferme prairie champ marché place pont quai théâtre salle hôtel manoir tour vallée fleuve rivière
    house castle forest wood woods room street town city village garden church sea ship court palace prison
    inn tavern road countryside mountain kitchen library cellar school hospital station harbour harbor port
    beach desert island cave office shop farm field market square bridge theatre theater hall hotel manor
    tower valley river`.split(/\s+/));

const STOP = new Set(`alors aussi autre autres avait avaient avais avant avec avoir bien c’est cela celle celui
    cependant chaque comme comment dans depuis devant donc dont elle elles encore était étaient étais être fait
    faire fois leur leurs lors lorsque même mêmes mais moins nous parce pendant peut plus point pour pourquoi
    quand quelque quelques sans sera serait seulement sont sous tous tout toute toutes très trop vers voici
    voilà vous avez avons votre cette ceux deux entre ainsi après aussi encore jamais rien personne celui
    about after again also been before being could does down each from have having here into just like made
    more most much must only other over said same shall should some such than that their them then there these
    they this those through under very were what when where which while will with would your`.split(/\s+/));

const lettersOnly = w => w.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}'’-]+$/u, '').replace(/['’]s$/u, '');
const lower = w => lettersOnly(w).toLowerCase();

/** Vrai si le paragraphe [a, b) ressemble à un titre de chapitre. */
function isHeading(words, a, b) {
    const n = b - a;
    if (n < 1 || n > 10) return false;
    const first = lettersOnly(words[a]);
    if (HEADING.test(first)) return true;
    if (n <= 2 && NUMERAL.test(words[a].replace(/\u00A0/g, ''))) return true;
    // Titre court entièrement en capitales (« LIVRE PREMIER--UN JUSTE »)
    const joined = words.slice(a, b).join(' ');
    const letters = joined.match(/\p{L}/gu) || [];
    return n <= 8 && letters.length >= 4 && letters.every(c => c === c.toUpperCase() && c !== c.toLowerCase());
}

/** Libellé d'un titre de chapitre, tel qu'il est écrit dans le livre (raccourci). */
function headingLabel(words, a, b) {
    const t = words.slice(a, Math.min(b, a + 8)).join(' ').replace(/\u00A0/g, ' ').replace(/[\s.:—–-]+$/u, '');
    return t.length > 60 ? t.slice(0, 57) + '…' : t;
}

/** Titres de chapitre du livre, hors tables des matières (3 titres ou plus collés les uns aux autres). */
function findHeadings(tokens) {
    const { words, flags } = tokens;
    const n = words.length;
    const found = [];
    for (let a = 0; a < n;) {
        let b = a;
        while (b < n && !(flags[b] & FLAG_PARAGRAPH_END)) b++;
        b = Math.min(n, b + 1);
        if (isHeading(words, a, b)) found.push({ start: a, label: headingLabel(words, a, b) });
        a = b;
    }
    const kept = [];
    for (let k = 0; k < found.length;) {
        let e = k + 1;
        while (e < found.length && found[e].start - found[e - 1].start < 30) e++;
        if (e - k <= 2) {
            // Un titre seul, ou deux titres consécutifs (« LIVRE PREMIER » puis « Chapitre I ») : fusionnés.
            kept.push({ start: found[k].start, label: found.slice(k, e).map(h => h.label).join(' · ') });
        } else {
            // Table des matières : ignorée, sauf son dernier titre, souvent le vrai début du chapitre 1.
            kept.push(found[e - 1]);
        }
        k = e;
    }
    return kept;
}

/** Début de phrase le plus proche à partir de i (borné par limit). */
function nextSentenceStart(flags, i, limit) {
    while (i < limit && !(flags[i] & FLAG_SENTENCE_START)) i++;
    return i;
}

/**
 * Découpe le livre en passages : un passage commence à chaque titre de chapitre, et un passage
 * trop long est recoupé tous les ~1000 mots, au début de la phrase suivante.
 * Retourne [{ start, end, label, chapter }], le premier passage commençant à 0.
 */
export function buildSegments(tokens, blockWords = BLOCK_WORDS) {
    const n = tokens.words.length;
    const { flags } = tokens;
    const segs = [{ start: 0, label: '', chapter: false }];
    const fillBlocks = until => {
        let last = segs[segs.length - 1];
        while (until - last.start > blockWords * 1.3) {
            const cut = nextSentenceStart(flags, last.start + blockWords, until);
            if (until - cut < MIN_SEGMENT) break;
            last = { start: cut, label: '', chapter: false };
            segs.push(last);
        }
    };
    for (const h of findHeadings(tokens)) {
        fillBlocks(h.start);
        const last = segs[segs.length - 1];
        if (h.start - last.start < MIN_SEGMENT) {
            // Titre au tout début du livre, ou chapitre minuscule : pas de passage à part.
            if (last.start === 0 && h.start < 40) { last.label = h.label; last.chapter = true; }
            continue;
        }
        segs.push({ start: h.start, label: h.label, chapter: true });
    }
    fillBlocks(n);
    segs.forEach((s, k) => { s.end = k + 1 < segs.length ? segs[k + 1].start : n; });
    return segs;
}

/**
 * Mots d'origine du passage [a, b) : les morceaux d'un mot coupé (« Croix-de- » + « Berny »)
 * sont réunis à partir du texte. Retourne [{ w, i }] (i = premier token du mot).
 */
function sourceWords(tokens, text, a, b) {
    const { words, offsets } = tokens;
    const out = [];
    for (let i = a; i < b;) {
        let j = i + 1;
        while (j < b && offsets[j] === offsets[i]) j++;
        const w = j - i === 1 || !text ? words[i]
            : text.slice(offsets[i], j < offsets.length ? offsets[j] : text.length).trim();
        out.push({ w, i });
        i = j;
    }
    return out;
}

/** Noms propres et lieux candidats du passage. */
function properNouns(tokens, text, a, b) {
    const { flags } = tokens;
    const upper = new Map(), atStart = new Map(), low = new Map(), places = new Map(), commonPlaces = new Map();
    const src = sourceWords(tokens, text, a, b);
    for (let k = 0; k < src.length; k++) {
        const core = lettersOnly(src[k].w);
        if (!core) continue;
        const key = core.toLowerCase();
        const prev = k > 0 ? lower(src[k - 1].w) : '';
        // « d’Artagnan », « l’Arlésienne » : nom à particule élidée, gardé entier
        const elided = /^[dl][’']\p{Lu}/u.test(core);
        if (/^\p{Ll}/u.test(core) && !elided) {
            low.set(key, (low.get(key) || 0) + 1);
            const prev2 = k > 1 ? lower(src[k - 2].w) : '';
            let label = '';
            if (PLACE_NOUNS.has(key) && /^(le|la|l’|l'|les|du|the|this|ce|cette)$/.test(prev) && PLACE_PREPS.has(prev2)) {
                label = prev2 + ' ' + prev + (/[’']$/.test(prev) ? '' : ' ') + key;   // « dans le jardin »
            } else if (PLACE_NOUNS.has(key) && /^(au|aux)$/.test(prev)) {
                label = prev + ' ' + key;                                            // « au salon »
            }
            if (label) commonPlaces.set(label, (commonPlaces.get(label) || 0) + 1);
            continue;
        }
        if (NOT_NAMES.has(key) || core.length < 2 || /-$/.test(core)) continue;
        if (!elided && !(flags[src[k].i] & FLAG_PROPER_NOUN)) {
            // Majuscule en début de phrase : compté seulement si le mot est aussi un nom ailleurs.
            if ((flags[src[k].i] & FLAG_SENTENCE_START) && core !== core.toUpperCase()) atStart.set(core, (atStart.get(core) || 0) + 1);
            continue;
        }
        upper.set(core, (upper.get(core) || 0) + 1);
        const weight = PLACE_PREPS.get(prev) || 0;
        if (weight) places.set(core, (places.get(core) || 0) + weight);
    }
    // Un mot aussi fréquent en minuscule n'est pas un nom (« Rue », « Bon », un mot en début de réplique…)
    const names = [...upper]
        .map(([w, c]) => [w, c + (atStart.get(w) || 0)])
        .filter(([w, c]) => (low.get(w.toLowerCase()) || 0) < c / 2);
    return { names, places, commonPlaces };
}

/** Noms de personnages probables dans tout le livre (cités au moins `min` fois) : Map nom → nombre. */
export function bookNames(tokens, text, min = 3) {
    const { names } = properNouns(tokens, text, 0, tokens.words.length);
    return new Map(names.filter(([, c]) => c >= min));
}

/** Personnages et lieu du passage [a, b). */
export function whoAndWhere(tokens, text, a, b) {
    const { names, places, commonPlaces } = properNouns(tokens, text, a, b);
    // Un nom surtout introduit par « en / dans / à… » est un lieu, pas un personnage.
    const placeScore = new Map();
    for (const [w, c] of names) {
        const p = places.get(w) || 0;
        if (KNOWN_PLACES.has(w)) placeScore.set(w, p + 0.5);
        else if (p >= 1 && p >= c / 2) placeScore.set(w, p);
    }
    const characters = names
        .filter(([w, c]) => !placeScore.has(w) && c >= 2)
        .sort((x, y) => y[1] - x[1])
        .slice(0, 3)
        .map(([w]) => w);
    const bestProper = [...placeScore].filter(([, p]) => p >= 1).sort((x, y) => y[1] - x[1])[0];
    const bestCommon = [...commonPlaces].sort((x, y) => y[1] - x[1])[0];
    let place = '';
    if (bestProper && (!bestCommon || bestProper[1] >= bestCommon[1] / 2)) place = bestProper[0];
    else if (bestCommon && bestCommon[1] >= 2) place = bestCommon[0];
    return { characters, place };
}

/** Phrase la plus représentative du passage [a, b) (copiée du livre, raccourcie si besoin). */
export function keySentence(tokens, text, a, b, characters = []) {
    const { flags } = tokens;
    const src = sourceWords(tokens, text, a, b);
    const freq = new Map();
    for (const { w } of src) {
        const l = lower(w);
        if (l.length >= 4 && !STOP.has(l)) freq.set(l, (freq.get(l) || 0) + 1);
    }
    const names = new Set(characters.map(c => c.toLowerCase()));
    let best = null;
    for (let s = 0; s < src.length;) {
        let e = s + 1;
        while (e < src.length && !(flags[src[e].i] & FLAG_SENTENCE_START)) e++;
        const len = e - s;
        if (len >= 7 && len <= 45) {
            let score = 0;
            const seen = new Set();
            for (let k = s; k < e; k++) {
                const l = lower(src[k].w);
                if (seen.has(l)) continue;
                seen.add(l);
                const f = freq.get(l);
                if (f > 1) score += Math.log(f);
                if (names.has(l)) score += 1.5;
            }
            score /= Math.sqrt(len);
            if (/^[«“"—–-]/u.test(src[s].w)) score *= 0.6;            // réplique : moins informative
            score *= 0.85 + 0.3 * (s / Math.max(1, src.length));     // plutôt la fin : là où l'on en est
            if (!best || score > best.score) best = { score, s, e };
        }
        s = e;
    }
    if (!best) return '';
    const cut = Math.min(best.e, best.s + 35);
    let out = src.slice(best.s, cut).map(x => x.w).join(' ').replace(/\u00A0/g, ' ');
    if (cut < best.e) out = out.replace(/[\s,;:]+$/u, '') + '…';
    return out;
}

/**
 * Carte de résumé affichée en entrant dans le passage `k` :
 * { label, chapter, place, characters, context } — context = phrase-clé du passage précédent.
 */
export function recapFor(tokens, text, segments, k) {
    const seg = segments[k];
    const { characters, place } = whoAndWhere(tokens, text, seg.start, seg.end);
    const prev = k > 0 ? segments[k - 1] : null;
    let context = '';
    if (prev) {
        const prevWho = whoAndWhere(tokens, text, prev.start, prev.end).characters;
        context = keySentence(tokens, text, prev.start, prev.end, prevWho);
    }
    return { label: seg.label, chapter: seg.chapter, characters, place, context };
}
