// Qui parle ? Pendant un dialogue, le nom de la personne qui parle s'affiche sous la lettre rouge.
//
// Calculé une fois à l'ouverture du livre, sur l'appareil :
// 1. Les répliques : texte entre « … » ou “ … ”, ou paragraphe ouvert par un tiret (— Bonjour).
//    Les incises (« dit-il », « répondit Cosette ») sont de la narration, pas de la réplique.
// 2. Le nom vient de l'incise : verbe de parole + nom (« dit Marius », « said Elizabeth »,
//    « Elizabeth said »), ou un groupe nominal (« dit l'évêque »).
// 3. Sans nom (« dit-il », ou pas d'incise) : alternance des deux derniers interlocuteurs, tant que
//    les répliques se suivent. Si rien n'est sûr, aucun nom n'est affiché plutôt qu'un mauvais.

import { FLAG_PARAGRAPH_END } from './text.js';
import { bookNames } from './recap.js';

const SPEECH_VERBS = new Set(`dit disait dis répondit répondait répliqua reprit reprenait demanda demandait
    s’écria s'écria écria cria criait murmura murmurait chuchota ajouta ajoutait fit faisait continua poursuivit
    interrompit balbutia bégaya soupira gronda grommela lança hurla souffla observa objecta déclara expliqua
    conclut insista protesta s’exclama s'exclama exclama riposta rétorqua avoua appela ordonna supplia
    dirent répondirent reprirent demandèrent s’écrièrent s'écrièrent crièrent murmurèrent ajoutèrent firent
    said says asked asks replied replies cried answered whispered continued added exclaimed returned observed
    shouted muttered remarked repeated called interrupted resumed rejoined began`.split(/\s+/));

const TITLES = new Set(`m mme mlle mr mrs ms miss monsieur madame mademoiselle sir lady lord dr
    docteur maître capitaine colonel général abbé père mère frère sœur`.split(/\s+/));
const FEMALE_TITLES = new Set('mme mlle mrs ms miss madame mademoiselle lady mère sœur'.split(' '));
const MALE_TITLES = new Set('m mr monsieur sir lord abbé père frère'.split(' '));
const FEMALE_PRONOUNS = /^(elle|elles|she)$/i, MALE_PRONOUNS = /^(il|ils|he)$/i;
const ARTICLES = new Set(['le', 'la', 'l’', "l'", 'les', 'the', 'son', 'sa', 'his', 'her', 'notre', 'votre']);
const PRONOUN_SUFFIX = /-(?:t-)?(?:il|elle|ils|elles|on|je|tu|nous|vous)$/i;
const EN_PRONOUNS = new Set(['he', 'she', 'they', 'i', 'we']);

const core = w => w.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}'’.-]+$/u, '').replace(/\.$/, '');
const endsClause = w => /[,;:.!?…—–»”"]\s*$/u.test(w.replace(/\u00A0/g, ' '));
const titleOf = w => core(w).toLowerCase().replace(/\.$/, '');
const genderOfTitle = t => FEMALE_TITLES.has(t) ? 'f' : MALE_TITLES.has(t) ? 'm' : '';

/**
 * Retourne { names: string[], ids: Int16Array } : ids[i] = index dans names de la personne qui
 * prononce le token i, ou -1 (narration, ou interlocuteur inconnu).
 */
export function buildSpeakers(tokens, text) {
    const { words, flags } = tokens;
    const n = words.length;
    const ids = new Int16Array(n).fill(-1);
    const names = [];
    const nameId = new Map();
    const gender = new Map();     // nom affiché → 'f' | 'm' (d'après le titre, l'article ou un pronom)
    const idOf = name => {
        if (!nameId.has(name)) { nameId.set(name, names.length); names.push(name); }
        return nameId.get(name);
    };
    const known = bookNames(tokens, text, 3);
    const isName = w => {
        const c = core(w);
        return c.length >= 2 && (known.has(c) || /^[dl][’']\p{Lu}/u.test(c) && known.has(c));
    };

    let inQuote = false;          // « … » ou “ … ” ouverts (peuvent couvrir plusieurs paragraphes)
    let history = [];             // derniers interlocuteurs, le plus récent en premier
    let lastWasDialogue = false;

    for (let a = 0; a < n;) {
        // Un « tour de parole » : le paragraphe, ou moins si un tiret de dialogue suit une fin de
        // phrase au milieu du paragraphe (« — Bonjour. — Bonjour. » collés dans le même paragraphe).
        let b = a;
        while (b < n && !(flags[b] & FLAG_PARAGRAPH_END)) {
            if (b + 1 < n && /^[—–―]/.test(words[b + 1]) && /[.!?…»”]\s*$/u.test(words[b].replace(/\u00A0/g, ' '))) break;
            b++;
        }
        b = Math.min(n, b + 1);

        // 1. Répliques du paragraphe
        const speech = new Uint8Array(b - a);
        const dash = /^[—–―]/.test(words[a]);
        let any = false;
        for (let i = a; i < b; i++) {
            const w = words[i];
            const opens = /[«“]/.test(w), closes = /[»”]/.test(w);
            if (opens) inQuote = true;
            if (inQuote || dash) { speech[i - a] = 1; any = true; }
            if (closes && (!opens || w.lastIndexOf('»') > w.lastIndexOf('«') || w.lastIndexOf('”') > w.lastIndexOf('“'))) inQuote = false;
        }
        // Paragraphe anglais sans guillemets typographiques ("…") : rien à faire, c'est rare dans les livres.

        if (!any) {
            if (b - a > 40) { history = []; lastWasDialogue = false; }
            a = b;
            continue;
        }

        // 2. Incises (narration à l'intérieur ou à côté d'une réplique) et nom de la personne
        let speaker = null, pronoun = '', speakerGender = '';
        for (let i = a; i < b; i++) {
            const c = core(words[i]);
            const verb = c.replace(PRONOUN_SUFFIX, '').toLowerCase();
            if (!SPEECH_VERBS.has(verb)) continue;
            const prev = i > a ? words[i - 1] : '';
            const afterSpeech = i === a || endsClause(prev);
            // « Marius dit » / « Elizabeth said » (nom avant le verbe, hors réplique)
            let nameBefore = i > a && !speech[i - 1 - a] && isName(prev) ? core(prev) : null;
            if (nameBefore && i - 2 >= a && TITLES.has(titleOf(words[i - 2]))) {
                speakerGender = genderOfTitle(titleOf(words[i - 2]));
                nameBefore = words[i - 2].replace(/^[^\p{L}]+/u, '') + ' ' + nameBefore;      // « Mrs. Bennet said »
            }
            // « she added », « he said » : pronom avant le verbe, juste après une réplique
            const pronounBefore = i > a && !speech[i - 1 - a] && EN_PRONOUNS.has(core(prev).toLowerCase()) &&
                (i - 1 === a || endsClause(words[i - 2])) ? core(prev).toLowerCase() : '';
            if (!afterSpeech && !nameBefore && !pronounBefore) continue;
            // L'incise va jusqu'à la prochaine ponctuation : ce n'est pas de la réplique.
            let j = i;
            while (j < b - 1 && !endsClause(words[j])) j++;
            for (let k = i; k <= j; k++) speech[k - a] = 0;
            if (nameBefore) speech[i - 1 - a] = 0;
            if (speaker) continue;
            const suffix = PRONOUN_SUFFIX.exec(c);
            if (suffix) { pronoun = suffix[0].replace(/^-(t-)?/, ''); continue; }
            if (nameBefore) { speaker = nameBefore; continue; }
            if (pronounBefore) { pronoun = pronounBefore; continue; }
            // Nom après le verbe, éventuellement précédé d'un titre (« dit M. Myriel », « said Mrs. Bennet »)
            let k = i + 1;
            const titles = [];
            while (k < b && titles.length < 2 && TITLES.has(titleOf(words[k]))) titles.push(words[k++].replace(/[,;»”]+$/u, ''));
            if (k < b && isName(words[k])) {
                speaker = [...titles, core(words[k])].join(' ');
                if (titles.length) speakerGender = genderOfTitle(titleOf(titles[0]));
                continue;
            }
            const next = i + 1 < b ? core(words[i + 1]).toLowerCase() : '';
            if (EN_PRONOUNS.has(next)) { pronoun = next; continue; }
            // « dit l'évêque », « répondit le baron », « répondirent les trois amis »
            if (ARTICLES.has(next) && i + 2 < b && /^\p{Ll}/u.test(core(words[i + 2]))) {
                const group = [words[i + 1]];
                for (let g = i + 2; g < b && group.length < 4; g++) {
                    if (/(?:ly|ment)[,;.]?$/u.test(core(words[g])) && group.length > 1) break;   // adverbe : « impatiently »
                    group.push(words[g]);
                    if (endsClause(words[g])) break;
                }
                speaker = group.join(' ').replace(/[,;:.!?»”\u00A0]+$/u, '').replace(/^(l[’'])\s/, '$1');
                if (/^(la|sa)$/i.test(next)) speakerGender = 'f';
                else if (/^(le|son)$/i.test(next)) speakerGender = 'm';
                continue;
            }
            if (/^[’']?\p{Ll}/u.test(core(words[i + 1] || ''))) continue;
        }

        if (speaker && speakerGender) gender.set(speaker, speakerGender);

        // 3. Sans nom : « dit-elle » désigne l'interlocuteur récent du bon genre ; sinon alternance
        //    des deux derniers interlocuteurs, tant que les répliques s'enchaînent.
        if (!speaker && lastWasDialogue && history.length) {
            const want = FEMALE_PRONOUNS.test(pronoun) ? 'f' : MALE_PRONOUNS.test(pronoun) ? 'm' : '';
            if (want) {
                const matching = history.filter(h => gender.get(h) === want);
                const unknown = history.filter(h => !gender.has(h));
                if (matching.length === 1) speaker = matching[0];
                else if (!matching.length && unknown.length === 1 && history.length === 2) speaker = unknown[0];
                else if (!matching.length && unknown.length === 2) speaker = history[1];
            } else if (history.length >= 2 && history[0] !== history[1]) {
                speaker = history[1];
            }
        }
        // « dit-il / dit-elle » après un nom apprend son genre pour la suite
        if (speaker && pronoun && !gender.has(speaker)) {
            if (FEMALE_PRONOUNS.test(pronoun)) gender.set(speaker, 'f');
            else if (MALE_PRONOUNS.test(pronoun)) gender.set(speaker, 'm');
        }

        if (speaker) {
            const id = idOf(speaker);
            for (let i = a; i < b; i++) if (speech[i - a]) ids[i] = id;
            if (history[0] !== speaker) history = [speaker, ...history.filter(s => s !== speaker)].slice(0, 2);
        } else {
            history = [];   // interlocuteur inconnu : l'alternance n'est plus fiable
        }
        lastWasDialogue = true;
        a = b;
    }
    return { names, ids, colors: assignColors(names, ids) };
}

/**
 * Une couleur (0…count-1) par personnage : les plus bavards ont chacun la leur ; les autres
 * partagent, mais jamais avec la personne à qui ils répondent.
 */
export function assignColors(names, ids, count = 8) {
    const spoken = new Array(names.length).fill(0);
    for (const id of ids) if (id >= 0) spoken[id]++;
    const order = names.map((_, k) => k).sort((x, y) => spoken[y] - spoken[x]);
    const colors = new Array(names.length).fill(-1);
    order.slice(0, count).forEach((id, rank) => { colors[id] = rank; });
    // Interlocuteurs de chaque personnage secondaire (répliques qui se suivent)
    const partners = names.map(() => new Set());
    let prev = -1;
    for (const id of ids) {
        if (id < 0 || id === prev) continue;
        if (prev >= 0) { partners[id].add(prev); partners[prev].add(id); }
        prev = id;
    }
    for (const id of order.slice(count)) {
        const taken = new Set([...partners[id]].map(p => colors[p]).filter(c => c >= 0));
        let c = id % count;
        for (let k = 0; k < count && taken.has(c); k++) c = (c + 1) % count;
        colors[id] = c;
    }
    return colors;
}
