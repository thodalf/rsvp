// Qui parle ? Pendant un dialogue, les mots d'une réplique prennent la couleur du personnage.
//
// Calculé une fois à l'ouverture du livre, sur l'appareil, en privilégiant la justesse : une
// réplique dont l'auteur n'est pas sûr reste dans la couleur normale plutôt qu'une fausse.
// 1. Les répliques : texte entre « … » ou “ … ”, ou paragraphe ouvert par un tiret (— Bonjour).
//    Les incises (« dit-il », « répondit Cosette ») sont de la narration, pas de la réplique.
// 2. Le nom vient de l'incise : verbe de parole + nom (« dit Marius », « said Sherlock Holmes »,
//    « Elizabeth said »), ou un groupe nominal court (« dit le vieillard »). Un même personnage
//    garde une seule identité : « Sherlock Holmes », « Holmes » ; « Léon », « M. Léon ».
//    Mais « Mrs. Bennet » et « Mr. Bennet » restent deux personnes.
// 3. Sans nom, dans l'ordre :
//    - long discours sur plusieurs paragraphes (chacun rouvre « sans fermer le précédent) → même personne ;
//    - la narration l'annonce : « Mr. Darcy immediately said,— », ou la phrase juste avant, dans le
//      même paragraphe (« Holmes sat up. “I thought as much,” said he. ») ;
//    - « dit Danglars à Caderousse » → Caderousse répond ;
//    - « dit-elle » / « she said » → la seule personne de ce genre, si l'on connaît le genre de tous ;
//    - « Porthos, vous… » : la personne nommée écoute, l'autre parle ;
//    - alternance, seulement si exactement deux personnes se parlent (aucun tiers nommé dans les
//      6 dernières répliques) et pas plus de 3 répliques devinées d'affilée.
//    Une pensée (« se dit Milady ») garde sa couleur sans compter comme un tour de parole.
//    Mesures et réglages : tests/dialogues_eval.mjs sur des romans du projet Gutenberg.

import { FLAG_PARAGRAPH_END } from './text.js';
import { bookNames } from './recap.js';

// Tiret de dialogue : « — », « – », ou « -- » (éditions Gutenberg en texte brut)
const DIALOGUE_DASH = /^(?:[—–―]|--(?!-))/;

const SPEECH_VERBS = new Set(`dit disait dis répondit répondait répliqua reprit reprenait demanda demandait
    s’écria s'écria écria cria criait murmura murmurait chuchota ajouta ajoutait fit faisait continua poursuivit
    interrompit balbutia bégaya soupira gronda grommela lança hurla souffla observa objecta déclara expliqua
    conclut insista protesta s’exclama s'exclama exclama riposta rétorqua avoua appela ordonna supplia
    dirent répondirent reprirent demandèrent s’écrièrent s'écrièrent crièrent murmurèrent ajoutèrent firent
    said says asked asks replied replies cried answered whispered continued added exclaimed returned observed
    shouted muttered remarked repeated called interrupted resumed rejoined began`.split(/\s+/));

// Verbes qui, dans la narration, annoncent la réplique qui suit (« Elizabeth soon observed, »)
const ANNOUNCE_VERBS = new Set(`dit répondit demanda reprit ajouta murmura cria fit s’écria s'écria lança observa
    disant répondant ajoutant criant s’écriant s'écriant murmurant demandant reprenant
    said answered replied observed cried exclaimed added began continued asked inquired remarked whispered
    saying answering replying crying exclaiming adding asking`.split(/\s+/));

// Pensées : la réplique est intérieure (« pensa le chien »)
const THOUGHT_VERBS = new Set(`pensa pensait songea songeait réfléchit réfléchissait rêva rêvait thought wondered mused`.split(/\s+/));
// Mots qui ont la forme d'un verbe au passé simple / imparfait mais n'en sont pas
const NOT_VERBS = new Set(`tout petit nuit bruit fruit lit esprit appétit crédit profit salut début statut but institut
    cela déjà voilà celle-là celui-là ainsi aussi lui-même elle-même fait soit était avait toujours jamais endroit
    instead indeed need feed seed speed bed red`.split(/\s+/));
// Ce qui « parle » dans une incise sans être une personne : « lui traversa l'esprit », « tonna un ordre »
const NON_PERSON = new Set(`esprit voix ordre pensée idée cri bruit mot phrase question réponse porte téléphone sonnette
    horloge pendule radio haut-parleur écho silence chose cœur coeur tête regard visage sourire yeux main mind voice thought idea door bell`.split(/\s+/));
const CLITIC = /^(lui|leur|l[’']|m[’']|t[’']|s[’']|me|te|se|nous|vous|y|en)$/i;

/** Verbe d'incise : liste connue, ou forme de passé simple / imparfait (« sifflota », « bafouilla »). */
function inciseVerb(c) {
    let v = c.replace(PRONOUN_SUFFIX, '').toLowerCase().replace(/^[lmts][’'](?=\p{L})/u, '');   // « l’invita » → invita
    if (SPEECH_VERBS.has(v)) return 'speech';
    if (THOUGHT_VERBS.has(v)) return 'thought';
    if (!/^(?:[lmts][’'])?\p{Ll}/u.test(c)) return '';      // « Zina » n'est pas un verbe en -a
    if (NOT_VERBS.has(v) || v.length < 3) return '';
    if (/^\p{Ll}{2,}(?:a|it|ut|int|ait|aient|èrent|irent|urent)$/u.test(v)) return 'speech';   // français
    if (/^\p{Ll}{3,}ed$/u.test(v)) return 'speech';                                             // anglais
    return '';
}

// Compléments entre le verbe et le sujet : « fit avec réticence Philippe », « dit d'un ton sec le
// monsieur », « gémit plaintivement le chien », « reprit en souriant Athos »
const MODIFIER_LEAD = /^(avec|sans|d[’']un|d[’']une|en|à|au|tout|très|puis|alors|encore|aussitôt|enfin|soudain|doucement|with|in|at|then|quite)$/i;

const TITLES = new Set(`m mme mlle mr mrs ms miss monsieur madame mademoiselle sir lady lord dr
    docteur maître capitaine colonel général abbé père mère frère sœur`.split(/\s+/));
const MARRIED_F = new Set('mme mrs ms madame lady mère'.split(' '));
const UNMARRIED_F = new Set('mlle miss mademoiselle sœur'.split(' '));
const MALE_TITLES = new Set('m mr monsieur sir lord abbé père frère'.split(' '));
const FEMALE_PRONOUNS = /^(elle|elles|she)$/i, MALE_PRONOUNS = /^(il|ils|he)$/i;
const ARTICLES = new Set(['le', 'la', 'l’', "l'", 'les', 'the', 'son', 'sa', 'his', 'her', 'their', 'notre', 'votre', 'leur']);
// Fin d'un groupe nominal (« le vieillard | essayant de… », « the poor little man | throwing… »)
const GROUP_STOP = new Set(`en de d’ d' du des à au aux avec sans dans sur sous par pour qui que qu’ qu' et ou mais
    tandis lorsque quand comme puis alors encore toujours aussi très tout
    with in as to at on for from who that and but while into upon of by`.split(/\s+/));
const stopsGroup = w => GROUP_STOP.has(w) || /^(d|qu|l)[’']/.test(w) || /(?:ant|ing|ly|ment)$/u.test(w) && w.length > 4;
const PRONOUN_SUFFIX = /-(?:t-)?(?:il|elle|ils|elles|on|je|tu|nous|vous)$/i;
const EN_PRONOUNS = new Set(['he', 'she', 'they', 'i', 'we']);
const NUMERAL = /^[IVXLC]+$/;
// Dernier mot d'un lieu, jamais d'une personne (« Fenchurch Street », « rue Saint-Honoré »)
const PLACE_WORDS = new Set(`Street Road Square Lane Avenue Place Park Hall House Court Inn Bridge Station Hill
    Rue Boulevard Quai Pont Hôtel Château Église Palais Faubourg Porte`.split(/\s+/));

const core = w => w.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}'’.-]+$/u, '').replace(/\.$/, '');
const endsClause = w => /[,;:.!?…—–»”"]\s*$/u.test(w.replace(/\u00A0/g, ' '));
const titleOf = w => core(w).toLowerCase().replace(/\.$/, '');
const capitalized = c => /^\p{Lu}/u.test(c) || /^[dl][’']\p{Lu}/u.test(c);

/**
 * Mots d'origine du livre (les morceaux d'un mot coupé à l'affichage sont réunis) :
 * { w: texte, t0, t1 : tokens [t0, t1), paraEnd }.
 */
function sourceWords(tokens, text) {
    const { words, flags, offsets } = tokens;
    const out = [];
    for (let i = 0; i < words.length;) {
        let j = i + 1;
        while (j < words.length && offsets[j] === offsets[i]) j++;
        const w = j - i === 1 ? words[i] : text.slice(offsets[i], j < offsets.length ? offsets[j] : text.length).trim();
        out.push({ w, c: core(w), nm: false, t0: i, t1: j, paraEnd: !!(flags[j - 1] & FLAG_PARAGRAPH_END) });
        i = j;
    }
    return out;
}

function isKnownName(c, known) {
    if (c.length < 2) return false;
    if (known.has(c)) return true;
    const m = /^[dl][’'](\p{Lu}.*)$/u.exec(c);
    return !!(m && known.has(m[1]));
}

/**
 * « le docteur Bormenthal » : une description presque toujours suivie du même nom désigne ce
 * personnage (au moins 3 fois et 75 % de ses appositions). « le professeur » suivi de noms
 * différents reste une description à part.
 */
function appositionAliases(sw, alias) {
    const counts = new Map();
    for (let i = 0; i + 2 < sw.length; i++) {
        const art = sw[i].c.toLowerCase();
        if (!/^(le|la|the)$/.test(art) || endsClause(sw[i].w) || endsClause(sw[i + 1].w)) continue;
        const noun = sw[i + 1].c.toLowerCase();
        if (!/^\p{Ll}{3,}$/u.test(noun) || NON_PERSON.has(noun)) continue;
        if (!sw[i + 2].nm) continue;
        const key = art + ' ' + noun;
        const c = sw[i + 2].c;
        const who = alias.get(c) || c;
        const m = counts.get(key) || new Map();
        m.set(who, (m.get(who) || 0) + 1);
        counts.set(key, m);
    }
    const out = new Map();
    for (const [key, m] of counts) {
        const total = [...m.values()].reduce((x, y) => x + y, 0);
        const [who, k] = [...m].sort((x, y) => y[1] - x[1])[0];
        if (k >= 3 && k >= 0.75 * total) out.set(key, who);
    }
    return out;
}

/**
 * Genre des personnages d'après la narration : une phrase dont le sujet est un nom, suivie d'une
 * phrase qui commence par « Il » ou « Elle » (« Zina déboucla le collier. Elle s'approcha… »).
 * Gardé seulement si les indices concordent nettement.
 */
function genderFromNarration(sw, alias) {
    const votes = new Map();
    let subject = null;
    for (let i = 0; i < sw.length; i++) {
        const prevEnds = i === 0 || /[.!?…]["»”]?\s*$/u.test(sw[i - 1].w) || sw[i - 1].paraEnd;
        if (!prevEnds) continue;
        const c = sw[i].c;
        if (subject && /^(Elle|She)$/.test(c)) { const v = votes.get(subject) || [0, 0]; v[0]++; votes.set(subject, v); }
        if (subject && /^(Il|He)$/.test(c)) { const v = votes.get(subject) || [0, 0]; v[1]++; votes.set(subject, v); }
        subject = sw[i].nm && !sw[i].paraEnd ? (alias.get(c) || c) : null;
    }
    const out = new Map();
    for (const [who, [f, m]] of votes) {
        if (f >= 3 && f >= 4 * m) out.set(who, 'f');
        else if (m >= 3 && m >= 4 * f) out.set(who, 'm');
    }
    return out;
}

/** Prénoms presque toujours suivis d'un nom (« Sherlock » → « Holmes ») : même personnage. */
function firstNameAliases(sw, known) {
    const pairs = new Map(), totals = new Map();
    for (let i = 0; i + 1 < sw.length; i++) {
        const c = sw[i].c;
        if (!known.has(c)) continue;
        totals.set(c, (totals.get(c) || 0) + 1);
        if (endsClause(sw[i].w)) continue;
        const d = sw[i + 1].c;
        if (!known.has(d) || NUMERAL.test(d)) continue;
        const m = pairs.get(c) || new Map();
        m.set(d, (m.get(d) || 0) + 1);
        pairs.set(c, m);
    }
    // Noms portés avec un titre (« Mr. Bennet », « M. Morrel ») : désignent souvent un autre membre
    // de la famille que le prénom (« Elizabeth Bennet ») ; on ne les fusionne pas.
    const titled = new Map();
    for (let i = 0; i + 1 < sw.length; i++) if (TITLES.has(sw[i].c.toLowerCase().replace(/\.$/, ''))) titled.set(sw[i + 1].c, (titled.get(sw[i + 1].c) || 0) + 1);
    const alias = new Map();
    for (const [c, m] of pairs) {
        const [d, k] = [...m].sort((x, y) => y[1] - x[1])[0];
        if (d === c) continue;
        if (k >= 3 && k >= 0.6 * totals.get(c)) alias.set(c, d);                    // « Sherlock » → Holmes
        else if (k >= 2 && (titled.get(d) || 0) <= 1 && (known.get(d) || 0) >= 5) alias.set(c, d); // « Edmond » → Dantès
    }
    return alias;
}

/**
 * Retourne { names, ids, colors } : ids[i] = index dans names de la personne qui prononce le
 * token i, ou -1 (narration, ou interlocuteur incertain). `audit` (tests) : reçoit, pour chaque
 * réplique nommée par le livre, ce qui aurait été deviné sans ce nom.
 */
export function buildSpeakers(tokens, text, audit = null) {
    // Passe 1 : qui parle explicitement dans le livre (« dit Athos »). Seuls ces personnages
    // pourront ensuite être devinés : pas de « Paris » ni de personnage qui ne parle jamais.
    const sw = sourceWords(tokens, text);
    const known = bookNames(tokens, text, 3);
    const alias = firstNameAliases(sw, known);
    for (const x of sw) x.nm = isKnownName(x.c, known);     // calculé une fois pour les deux passes
    const shared = { sw, known, alias, genderHints: genderFromNarration(sw, alias), appositions: appositionAliases(sw, alias) };
    const first = attribute(tokens, shared, null, null);
    // Personnages qui parlent : nommés par une incise, ou interpellés par leur nom au moins deux fois
    // (« — Bonjour, Fiodor. ») — on ne parle pas à un lieu.
    const speakers = new Set(first.names.filter((_, k) => first.explicitCount[k] > 0));
    for (const [who, k] of first.addressedBy) if (k >= 2 && !PLACE_WORDS.has(who)) speakers.add(who);
    const result = attribute(tokens, shared, audit, speakers);
    return { names: result.names, ids: result.ids, colors: assignColors(result.names, result.ids) };
}

function attribute(tokens, { sw, known, alias, genderHints, appositions }, audit, speakers) {
    const n = tokens.words.length;
    const ids = new Int16Array(n).fill(-1);
    const names = [];
    const nameId = new Map();
    const gender = new Map(genderHints);   // personnage → 'f' | 'm' (narration, titre, article, pronom)
    const explicitBy = new Map(); // personnage → nombre de répliques où le livre le nomme
    const addressedBy = new Map(); // personnage → nombre de répliques où on l'interpelle par son nom
    const canSpeak = key => !speakers || speakers.has(key);
    const idOf = key => {
        if (!nameId.has(key)) { nameId.set(key, names.length); names.push(key); }
        return nameId.get(key);
    };
    const isName = w => isKnownName(core(w), known);

    /** Identité d'un personnage à partir de ses titres et de ses noms (« Mrs. », « Jabez Wilson »). */
    const identity = (titles, nameWords) => {
        // « d’Athos » (la figure d’Athos) = « Athos » ; mais « d’Artagnan » reste entier.
        const stripElided = c => {
            const m = /^[dl][’'](\p{Lu}.*)$/u.exec(c);
            return m && (known.get(m[1]) || 0) >= (known.get(c) || 0) ? m[1] : c;
        };
        let parts = nameWords.map(core).map(stripElided).filter(c => !NUMERAL.test(c));
        if (!parts.length) parts = nameWords.map(core);
        let last = parts[parts.length - 1];
        if (parts.length === 1 && alias.has(last)) last = alias.get(last);
        const t = titles.length ? titleOf(titles[titles.length - 1]) : '';
        const prefix = MARRIED_F.has(t) ? 'Mme ' : UNMARRIED_F.has(t) ? 'Mlle ' : '';
        const key = prefix + last;
        if (prefix) gender.set(key, 'f');
        else if (MALE_TITLES.has(t) && !gender.has(key)) gender.set(key, 'm');
        return key;
    };
    /** Saute les compléments après un verbe d'incise ; renvoie l'index du sujet probable. */
    const skipModifiers = (k, lim) => {
        for (let n = 0; n < 3 && k < lim; n++) {
            const w = sw[k].c.toLowerCase();
            if (endsClause(sw[k].w)) {
                // « d’une voix sévère, le monsieur » : un complément peut finir par une virgule
                if (/(?:ment|ly)$/.test(w) || n > 0) return k + 1;
                return k;
            }
            if (/(?:ment|ly)$/u.test(w) && w.length > 4) { k++; continue; }
            if (MODIFIER_LEAD.test(w)) {
                k++;
                // le complément : quelques mots en minuscules (« réticence », « ton significatif »)
                for (let m = 0; m < 3 && k < lim && /^\p{Ll}/u.test(sw[k].c) && !ARTICLES.has(sw[k].c.toLowerCase()) && !/^l[’']/.test(sw[k].c); m++) {
                    const stop = endsClause(sw[k].w);
                    k++;
                    if (stop) return k;
                }
                continue;
            }
            break;
        }
        return k;
    };

    /** Nom (avec titres) qui commence au mot k, borné par lim : [identité, mots lus] ou null. */
    const nameAt = (k, lim) => {
        const titles = [];
        while (k < lim && titles.length < 2 && TITLES.has(titleOf(sw[k].w))) titles.push(sw[k++].w);
        const parts = [];
        while (k < lim && parts.length < 3 && capitalized(sw[k].c)) {
            parts.push(sw[k].w);
            if (endsClause(sw[k].w)) break;
            k++;
        }
        if (!parts.some(isName) || PLACE_WORDS.has(core(parts[parts.length - 1]))) return null;   // pas un lieu
        return identity(titles, parts);
    };

    let inQuote = false;          // « … » ou “ … ” ouverts (peuvent couvrir plusieurs paragraphes)
    let recent = [];              // personnes des dernières répliques attribuées de l'échange
    let named = [];               // auteurs des dernières répliques nommées par le livre (scène en cours)
    let heard = [];               // personnes interpellées par leur nom dans les dernières répliques
    let prevSpeaker = null;       // auteur de la réplique précédente (null : inconnu)
    let prevWasDialogue = false;
    let streak = 0;               // répliques devinées d'affilée depuis le dernier nom donné
    let lastNarration = null;     // [début, fin) du paragraphe de narration juste avant, s'il y en a un
    // Une même personne nommée ou décrite (« d’Artagnan » / « le jeune homme ») : même couleur.
    let run = 0;                  // numéro de la scène (échange de répliques) en cours
    const localAlias = new Map(); // « scène|le jeune homme » → « d’Artagnan » (un vote par scène)
    const votes = new Map();      // « le jeune homme » → Map(« d’Artagnan » → nombre de scènes)
    const isDescription = key => /^\p{Ll}/u.test(key);
    let nextAddressee = null;     // « dit Danglars à Caderousse » : Caderousse répond probablement
    let prevAddressed = null;     // personne interpellée par son nom dans la réplique précédente

    /**
     * Personnage annoncé par la narration juste avant la réplique : sujet de la dernière phrase
     * (« Mrs. Bennet instantly answered,— », « Bonacieux s'approcha. »). strong : la phrase annonce
     * une parole (verbe de parole, ou se termine par « : », « , » ou un tiret).
     */
    /** « Et d’ajouter à l’adresse de ce dernier : », « Puis il continua : » : même personne qu'avant. */
    const continues = (from, to) => {
        if (to <= from || to - from > 30) return false;
        if (!/[:,]\s*$|(?:—|--)\s*$/u.test(sw[to - 1].w.replace(/\u00A0/g, ' '))) return false;
        let hasVerb = false;
        for (let k = from; k < to; k++) {
            const v = sw[k].c.toLowerCase().replace(/^d[’']/, '').replace(PRONOUN_SUFFIX, '');
            if (/^(ajouter|ajouta|ajoutait|continuer|continua|continuait|poursuivit|poursuivre|reprit|enchaîna|added|continued|resumed)$/.test(v)) hasVerb = true;
            if (sw[k].nm) return false;                    // un nom : c'est une annonce, pas une suite
        }
        return hasVerb;
    };

    /** La phrase annonce une réplique (verbe + « : »), mais on ne sait pas de qui. */
    const announcesSomeone = (from, to) => {
        if (to <= from) return false;
        if (!/[:]\s*$|(?:—|--)\s*$/u.test(sw[to - 1].w.replace(/\u00A0/g, ' '))) return false;
        let s0 = to - 1;
        while (s0 > from && !/[.!?…]["»”]?\s*$/u.test(sw[s0 - 1].w)) s0--;
        for (let k = s0; k < to; k++) if (ANNOUNCE_VERBS.has(sw[k].c.toLowerCase().replace(PRONOUN_SUFFIX, '')) || inciseVerb(sw[k].c)) return true;
        return false;
    };

    const announced = (from, to) => {
        if (to <= from) return null;
        // Dernière phrase (un titre abrégé comme « Mrs. » ou « M. » ne termine pas une phrase)
        const endsSentence = w => /[.!?…]["»”]?\s*$/u.test(w) && !TITLES.has(titleOf(w));
        let s0 = to - 1;
        while (s0 > from && !endsSentence(sw[s0 - 1].w)) s0--;
        const last = sw[to - 1].w.replace(/ /g, ' ');
        const announcing = /[:,]\s*$|(?:—|--)\s*$/u.test(last);
        // Verbe de parole de la phrase (le dernier)
        let verbAt = -1;
        for (let k = s0; k < to; k++) if (ANNOUNCE_VERBS.has(sw[k].c.replace(PRONOUN_SUFFIX, '').toLowerCase()) || (announcing && inciseVerb(sw[k].c))) verbAt = k;
        // Sujet : le nom le plus proche avant le verbe (ou avant la fin de la phrase s'il n'y en a pas),
        // jamais un complément (« à d’Artagnan », « of Mrs. Bennet »), sans relatif entre les deux
        // (« le duc, lequel vint à lui et lui dit: »).
        const end = verbAt >= 0 ? verbAt : to;
        let who = null, whoAt = -1;
        for (let k = end - 1; k >= s0 && end - k <= 15 && !who; k--) {
            const lw = sw[k].c.toLowerCase();
            if (/^(lequel|laquelle|lesquels|lesquelles|dont|whom|which)$/.test(lw)) break;
            if (!sw[k].nm) continue;
            let t0 = k;
            while (t0 > s0 && (capitalized(sw[t0 - 1].c) && sw[t0 - 1].nm || TITLES.has(titleOf(sw[t0 - 1].w))) && !endsClause(sw[t0 - 1].w)) t0--;
            const before = t0 > s0 ? sw[t0 - 1].c.toLowerCase() : '';
            if (/^(à|au|aux|de|du|des|d’|d'|vers|chez|avec|par|pour|sur|contre|to|at|with|by|for|of|from|on|upon|towards)$/.test(before)) { k = t0; continue; }
            if (/^(son|sa|ses|leur|his|her|their)$/.test(before) || /[’']s$/.test(sw[k].c)) { k = t0; continue; }
            const parts = [], titles = [];
            for (let q = t0; q <= k; q++) (TITLES.has(titleOf(sw[q].w)) && !parts.length ? titles : parts).push(sw[q].w);
            who = identity(titles, parts);
            whoAt = t0;
        }
        // Sujet décrit en tête de phrase : « Le portier, en bas, leva la tête… et confirma : »
        if (!who && s0 < to && (ARTICLES.has(sw[s0].c.toLowerCase()) || /^l[’']\p{Ll}/u.test(sw[s0].c))) {
            const group = [sw[s0].c.toLowerCase()];
            for (let g = s0 + 1; g < to && group.length < 3; g++) {
                const cw = sw[g].c.toLowerCase();
                if (!/^\p{Ll}/u.test(cw) || stopsGroup(cw) || inciseVerb(cw)) break;
                group.push(cw);
                if (endsClause(sw[g].w)) break;
            }
            const key = group.join(' ').replace(/^(l[’'])\s/, '$1');
            if (group.length > 1 || /^l[’']/.test(key)) { who = localAlias.get(run + '|' + key) || appositions.get(key) || key; whoAt = s0; }
        }
        if (!who || !canSpeak(who)) return null;
        let strong = announcing && verbAt >= 0;
        if (strong) {
            // « …; he replied, » : un pronom sujet juste avant le verbe doit correspondre au personnage.
            const pre = [sw[verbAt - 1], sw[verbAt - 2]].filter((x, q) => x && verbAt - 1 - q > whoAt).map(x => core(x.w).toLowerCase());
            const pr = pre.find(x => FEMALE_PRONOUNS.test(x) || MALE_PRONOUNS.test(x));
            const suf = PRONOUN_SUFFIX.exec(sw[verbAt].c);
            const pron = pr || (suf ? suf[0].replace(/^-(t-)?/, '') : '');
            if (pron && gender.get(who) !== (FEMALE_PRONOUNS.test(pron) ? 'f' : 'm')) strong = false;
        }
        return { who, strong };
    };

    // --- Mise en forme abîmée (PDF, ancien import) -------------------------------------------------
    // Sans retours à la ligne entre les répliques, on ne sait plus où une réplique s'arrête ni qui
    // répond à qui. Un paragraphe long qui contient plusieurs répliques est « fusionné » : on y coupe
    // chaque réplique à la fin de sa phrase, et seules les répliques dont le livre nomme l'auteur sont
    // colorées. Si beaucoup de paragraphes sont fusionnés, le livre entier passe dans ce mode prudent.
    const sentenceEndAt = i => /[.!?…]["»”]?\s*$/u.test(sw[i].w.replace(/\u00A0/g, ' ')) && !TITLES.has(titleOf(sw[i].w)) &&
        (i + 1 >= sw.length || /^[«“"—–―-]|^\p{Lu}/u.test(sw[i + 1].w));
    const mergedPara = new Uint8Array(sw.length);   // 1 pour chaque mot d'un paragraphe fusionné
    let dialogueParas = 0, mergedParas = 0;
    for (let a = 0; a < sw.length;) {
        let b = a;
        while (b < sw.length && !sw[b].paraEnd) b++;
        b = Math.min(sw.length, b + 1);
        let markers = DIALOGUE_DASH.test(sw[a].w) ? 1 : 0;
        for (let i = a; i < b; i++) {
            if (/[«“]/.test(sw[i].w)) markers++;
            else if (i > a && DIALOGUE_DASH.test(sw[i].w) && sentenceEndAt(i - 1)) markers++;
        }
        if (markers) {
            dialogueParas++;
            if (b - a > 150 && markers >= 3) { mergedParas++; mergedPara.fill(1, a, b); }
        }
        a = b;
    }
    const strictBook = dialogueParas >= 10 && mergedParas / dialogueParas > 0.15;
    // Livre où les répliques commencent par un tiret et où les guillemets servent surtout aux pensées
    // ou aux citations (« pensa le chien ») : un « … » sans incise n'est pas une réplique de l'échange.
    let dashTurns = 0, quoteTurns = 0;
    for (let i = 0; i < sw.length; i++) {
        if (i > 0 && !sw[i - 1].paraEnd) continue;
        if (DIALOGUE_DASH.test(sw[i].w)) dashTurns++;
        else if (/^[«“]/.test(sw[i].w) && !/^[«“]\s*(?:[—–―]|--)/u.test(sw[i].w)) quoteTurns++;
    }
    const dashStyle = dashTurns >= 20 && dashTurns >= 3 * quoteTurns;
    if (audit) audit.strict = { strictBook, dialogueParas, mergedParas };
    // Guillemets jamais refermés (dans les 400 mots) : la réplique s'arrête à la fin de sa phrase.
    // Citation courte au milieu d'une phrase (« le «trésor» de la cathédrale », « appelé “le Roi” ») :
    // ce n'est pas une réplique.
    const quotation = new Uint8Array(sw.length);
    const orphanOpen = new Uint8Array(sw.length);
    for (let i = 0; i < sw.length; i++) {
        const w = sw[i].w;
        if (!/[«“]/.test(w)) continue;
        const openAt = Math.max(w.lastIndexOf('«'), w.lastIndexOf('“'));
        const closesHere = /[»”]/.test(w.slice(openAt + 1));         // « «Fromage» » en un seul mot
        let j = i + 1;
        while (!closesHere && j < sw.length && j - i < 400 && !/[»”]/.test(sw[j].w)) j++;
        if (!closesHere && (j >= sw.length || j - i >= 400)) orphanOpen[i] = 1;
        const prevw = i > 0 && !sw[i - 1].paraEnd ? sw[i - 1].w.replace(/\u00A0/g, ' ') : '';
        const midSentence = prevw && !/[:,;.!?…—–\-]\s*$/u.test(prevw) && !/^[—–―]/.test(prevw) && openAt === 0;
        const length = closesHere ? 1 : j - i + 1;
        const last = sw[Math.min(closesHere ? i : j, sw.length - 1)].w;
        if (midSentence && length <= 6 && !/[.!?…]\s*[»”]/u.test(last)) quotation.fill(1, i, Math.min(sw.length, i + length));
    }

    for (let a = 0; a < sw.length;) {
        // Un « tour de parole » : le paragraphe, ou moins si un tiret de dialogue suit une fin de
        // phrase au milieu du paragraphe (« — Bonjour. — Bonjour. » collés dans le même paragraphe).
        // Dans un paragraphe fusionné, des guillemets ouverts après une fin de phrase commencent aussi
        // un nouveau tour.
        const merged = mergedPara[a] === 1;
        let b = a;
        while (b < sw.length && !sw[b].paraEnd) {
            if (b + 1 < sw.length && DIALOGUE_DASH.test(sw[b + 1].w) && /[.!?…»”]\s*$/u.test(sw[b].w.replace(/\u00A0/g, ' '))) break;
            if (merged && b + 1 < sw.length && /^[«“]/.test(sw[b + 1].w) && !inQuote && sentenceEndAt(b)) break;
            b++;
        }
        b = Math.min(sw.length, b + 1);
        const strict = strictBook || merged;

        // 1. Répliques du tour de parole
        // Un paragraphe qui ne commence ni par des guillemets ni par un tiret n'est pas la suite d'une
        // réplique : des guillemets restés ouverts (oubli, préface…) ne contaminent pas la suite.
        if (inQuote && (a === 0 || sw[a - 1].paraEnd || strict && merged) && !/^[«“"]/u.test(sw[a].w) && !DIALOGUE_DASH.test(sw[a].w)) inQuote = false;
        const continued = inQuote;               // guillemets restés ouverts depuis le paragraphe précédent
        // Long discours sur plusieurs paragraphes : chacun rouvre « sans que le précédent l'ait fermé.
        const reopened = continued && /^[«“]/.test(sw[a].w) && !/^[«“]\s*(?:[—–―]|--)/u.test(sw[a].w);
        const speech = new Uint8Array(b - a);
        const dash = DIALOGUE_DASH.test(sw[a].w);
        let any = false;
        // Réplique à tiret dans un paragraphe fusionné, ou guillemets jamais refermés : on ne sait pas
        // où la réplique finit ; elle s'arrête à la fin de sa première phrase (incise comprise).
        let dashOn = dash, untilSentenceEnd = (dash || inQuote) && strict && merged;
        for (let i = a; i < b; i++) {
            const w = sw[i].w;
            const opens = /[«“]/.test(w), closes = /[»”]/.test(w);
            if (quotation[i]) continue;          // citation dans la narration
            if (opens) { inQuote = true; if (orphanOpen[i] || strict && merged) untilSentenceEnd = true; }
            if (inQuote || dashOn) { speech[i - a] = 1; any = true; }
            // « --J'y vais», dit Edmond. Il embrassa son père » : le guillemet fermant termine la réplique,
            // même commencée par un tiret ; la suite est de la narration.
            if (closes && (!opens || w.lastIndexOf('»') > w.lastIndexOf('«') || w.lastIndexOf('”') > w.lastIndexOf('“'))) { inQuote = false; dashOn = false; untilSentenceEnd = false; }
            if (untilSentenceEnd && (inQuote || dashOn) && sentenceEndAt(i)) { inQuote = false; dashOn = false; untilSentenceEnd = false; }
        }
        if (!any) {
            // Longue narration, ou encart (« [Illustration: … ] ») : la scène est finie.
            // Narration de plus de 40 mots : l'alternance s'interrompt (on ne sait plus qui a parlé en
            // dernier). Mais la scène — qui est là — ne change qu'après un long passage (150 mots) ou un
            // encart (« [Illustration: … ] »).
            const len = sw[b - 1].t1 - sw[a].t0;
            if (len > 40 || /^\[/.test(sw[a].w)) { recent = []; named = []; prevSpeaker = null; prevWasDialogue = false; streak = 0; prevAddressed = null; run++; }
            if (len > 40 || /^\[/.test(sw[a].w)) heard = [];
            lastNarration = [a, b];
            nextAddressee = null;
            a = b;
            continue;
        }
        // Narration au début du même paragraphe, avant la réplique (« Mrs. Bennet said only, “…” »)
        let firstSpeech = a;
        while (firstSpeech < b && !speech[firstSpeech - a]) firstSpeech++;
        // Narration qui précède : dans le même paragraphe (« Jane looked at her doubtingly. “Oh…” »), ou le
        // paragraphe d'avant ; ce dernier ne compte que s'il annonce vraiment la réplique (« said, »).
        const sameParagraph = firstSpeech > a;
        let intro = sameParagraph ? announced(a, firstSpeech) : lastNarration ? announced(lastNarration[0], lastNarration[1]) : null;
        if (intro && !sameParagraph && !intro.strong) intro = null;
        const addresseeHere = nextAddressee;
        nextAddressee = null;

        // 2. Incises (narration à l'intérieur ou à côté d'une réplique) et nom de la personne
        let speaker = null, pronoun = '', taggedUnknown = false, thought = false;
        for (let i = a; i < b; i++) {
            const c = sw[i].c;
            const kind = inciseVerb(c);
            if (!kind) continue;
            const known = SPEECH_VERBS.has(c.replace(PRONOUN_SUFFIX, '').toLowerCase()) || kind === 'thought';
            const prev = i > a ? sw[i - 1].w : '';
            // « », se dit Milady » : pronom réfléchi entre la réplique et le verbe (une pensée)
            const reflexive = i > a && /^(se|s’|s')$/i.test(sw[i - 1].c) && (i - 1 === a || endsClause(sw[i - 2].w));
            // « lui demanda le monsieur » : pronom complément entre la réplique et le verbe
            const clitic = i > a && CLITIC.test(sw[i - 1].c) && !reflexive && (i - 1 === a || endsClause(sw[i - 2].w));
            const afterSpeech = i === a || endsClause(prev) || reflexive || clitic;
            // « Elizabeth said », « Mrs. Bennet said », « Sherlock Holmes said » (nom avant le verbe)
            let before = null, bStart = i;
            if (i > a && !speech[i - 1 - a] && isName(prev)) {
                bStart = i - 1;
                while (bStart - 1 >= a && !speech[bStart - 1 - a] && !endsClause(sw[bStart - 1].w) &&
                    (capitalized(sw[bStart - 1].c) || TITLES.has(titleOf(sw[bStart - 1].w))) && i - bStart < 4) bStart--;
                before = sw.slice(bStart, i).map(x => x.w);
            }
            // « she added », « he said » : pronom avant le verbe, juste après une réplique
            const pronounBefore = i > a && !speech[i - 1 - a] && EN_PRONOUNS.has(core(prev).toLowerCase()) &&
                (i - 1 === a || endsClause(sw[i - 2].w)) ? core(prev).toLowerCase() : '';
            if (!afterSpeech && !before && !pronounBefore) continue;
            // Verbe reconnu à sa seule forme : il faut un sujet derrière (nom, « le … », « -t-il »)
            if (!known && !before && !pronounBefore && !PRONOUN_SUFFIX.test(c)) {
                const k0 = skipModifiers(i + 1, b);
                const nx = k0 < b ? sw[k0].c.toLowerCase() : '';
                if (!(k0 < b && (sw[k0].nm || ARTICLES.has(nx) || /^l[’']\p{Ll}/u.test(nx) || TITLES.has(titleOf(sw[k0].w)) || EN_PRONOUNS.has(nx)))) continue;
                if (!speech[i - 1 - a] && i > a && !clitic) continue;     // l'incise suit une réplique
            }
            // L'incise va jusqu'à la prochaine ponctuation : ce n'est pas de la réplique.
            let j = i;
            while (j < b - 1 && !endsClause(sw[j].w)) j++;
            for (let k = i; k <= j; k++) speech[k - a] = 0;
            for (let k = bStart; k < i; k++) speech[k - a] = 0;
            if (reflexive || clitic) speech[i - 1 - a] = 0;
            if (kind === 'thought') thought = true;
            // « se dit en elle-même Milady », « said he to himself » : une pensée, pas une réplique
            if (reflexive || /^(himself|herself)$/i.test(sw[Math.min(j, i + 3)]?.c || '') ||
                sw.slice(i, j + 1).some(x => /^(himself|herself|lui-même|elle-même)$/i.test(x.c))) thought = true;
            if (speaker || pronoun) continue;
            taggedUnknown = true;          // une incise existe ; levé si on y trouve un nom ou un pronom
            const suffix = PRONOUN_SUFFIX.exec(c);
            if (suffix) { pronoun = suffix[0].replace(/^-(t-)?/, ''); continue; }
            // « dit Danglars à Caderousse », « said Holmes to the inspector » : à qui l'on parle
            for (let k = i + 1; k < j + 1 && k + 1 < b; k++) {
                if (!/^(à|au|to)$/.test(sw[k].c.toLowerCase())) continue;
                const to = nameAt(k + 1, Math.min(b, j + 3));
                if (to) nextAddressee = to;
                break;
            }
            if (before) {
                const titles = before.filter(w => TITLES.has(titleOf(w)));
                const parts = before.filter(w => !TITLES.has(titleOf(w)));
                speaker = identity(titles, parts);
                continue;
            }
            if (pronounBefore) { pronoun = pronounBefore; continue; }
            const named = nameAt(i + 1, Math.min(b, j + 2));
            if (named) { speaker = named; continue; }
            // Compléments entre le verbe et le sujet : « interrompit vivement le jeune homme »,
            // « fit avec réticence Philippe », « dit d'un ton sec le monsieur »
            let v = skipModifiers(i + 1, b);
            if (v > i + 1) {
                const later = nameAt(v, Math.min(b, v + 4));
                if (later) { speaker = later; continue; }
            }
            const next = v < b ? sw[v].c.toLowerCase() : '';
            if (EN_PRONOUNS.has(next)) { pronoun = next; continue; }
            const elided = /^l[’'](\p{Ll}[\p{L}-]*)$/u.exec(next);
            if (elided && !/(?:ant|ment)$/.test(elided[1])) {
                const group = [next];
                if (!endsClause(sw[v].w)) for (let g = v + 1; g < b && group.length < 3; g++) {
                    const cw = sw[g].c.toLowerCase();
                    if (!/^\p{Ll}/u.test(cw) || stopsGroup(cw)) break;
                    group.push(cw);
                    if (endsClause(sw[g].w)) break;
                }
                if (!NON_PERSON.has(group[group.length - 1].replace(/^l[’']/, ''))) speaker = group.join(' ');
                continue;
            }
            // « dit le vieillard », « répondirent les deux mousquetaires », « cried her husband »
            if (ARTICLES.has(next) && v + 1 < b && /^\p{Ll}/u.test(sw[v + 1].c)) {
                const group = [sw[v].c.toLowerCase()];
                for (let g = v + 1; g < b && group.length < 4; g++) {
                    const cw = sw[g].c.toLowerCase();
                    if (stopsGroup(cw)) break;
                    group.push(cw);
                    if (endsClause(sw[g].w)) break;
                }
                if (group.length > 1 && !NON_PERSON.has(group[group.length - 1])) {
                    speaker = group.join(' ').replace(/^(l[’'])\s/, '$1');
                    if (/^(la|sa)$/.test(group[0]) && !gender.has(speaker)) gender.set(speaker, 'f');
                    else if (/^(le|son)$/.test(group[0]) && !gender.has(speaker)) gender.set(speaker, 'm');
                }
                continue;
            }
        }

        // Personnes nommées en apostrophe dans la réplique (« Porthos, vous… ») : elles écoutent.
        // Le nom peut tenir en plusieurs mots (« — Mes respects, Philippe Philippovitch. »).
        const addressed = new Set();
        for (let i = a; i < b; i++) {
            if (!speech[i - a] || !sw[i].nm) continue;
            // début et fin du nom (titres compris)
            let s0 = i, e = i;
            while (s0 > a && speech[s0 - 1 - a] && (sw[s0 - 1].nm || TITLES.has(titleOf(sw[s0 - 1].w))) && !endsClause(sw[s0 - 1].w)) s0--;
            while (e + 1 < b && speech[e + 1 - a] && sw[e + 1].nm && !endsClause(sw[e].w)) e++;
            const first = sw[s0].w.replace(/\u00A0/g, ' '), last = sw[e].w.replace(/\u00A0/g, ' ');
            const before = s0 > a ? sw[s0 - 1].w.replace(/\u00A0/g, ' ') : '';
            const startOfSpeech = s0 === a || /[«“—–]\s*$/u.test(before) || /^[«“—–]|^--/u.test(first);
            const afterComma = /,\s*$/.test(before) || /^(ô|oh|o|cher|chère|mon|ma|my|dear)$/i.test(core(before));
            const endsName = /[,.!?…;]\s*[»”]?\s*$/u.test(last);
            if ((startOfSpeech && /[,!?]/u.test(last)) || (afterComma && endsName)) {
                const parts = sw.slice(s0, e + 1).map(x => x.w);
                addressed.add(identity(parts.filter(x => TITLES.has(titleOf(x))), parts.filter(x => !TITLES.has(titleOf(x)))));
            }
            i = e;
        }
        for (const x of addressed) addressedBy.set(x, (addressedBy.get(x) || 0) + 1);

        // 3. Sans nom : déduction prudente
        const want = FEMALE_PRONOUNS.test(pronoun) ? 'f' : MALE_PRONOUNS.test(pronoun) ? 'm' : '';
        const introOk = intro && !(taggedUnknown && !pronoun) && !(want && gender.get(intro.who) && gender.get(intro.who) !== want);
        // Le livre dit que quelqu'un parle sans qu'on sache qui (« demanda une agréable voix masculine »,
        // « une voix féminine fit remarquer : ») : on ne devine pas.
        const someoneUnknown = (taggedUnknown && !pronoun && !speaker) || (!speaker && !intro && (sameParagraph ? announcesSomeone(a, firstSpeech) :
            lastNarration ? announcesSomeone(lastNarration[0], lastNarration[1]) && !continues(lastNarration[0], lastNarration[1]) : false));
        const quotedAside = dashStyle && !dash && /^[«“]/.test(sw[a].w);
        const infer = () => {
            if (someoneUnknown) return [null, 'inconnu annoncé'];
            if (quotedAside) return introOk && (intro.strong || sameParagraph) ? [intro.who, 'annonce'] : [null, 'pensée sans incise'];
            if (reopened && prevSpeaker) return [prevSpeaker, 'suite de discours'];
            if (prevSpeaker && !sameParagraph && lastNarration && continues(lastNarration[0], lastNarration[1])) return [prevSpeaker, 'suite annoncée'];
            if (introOk && intro.strong) return [intro.who, 'annonce'];
            // « Holmes sat up in his chair. “I thought as much,” said he. » : narration du même paragraphe
            if (introOk && sameParagraph) return [intro.who, 'annonce (même paragraphe)'];
            if (addresseeHere && addresseeHere !== prevSpeaker && canSpeak(addresseeHere)) return [addresseeHere, 'destinataire'];
            if (!prevWasDialogue) return [null, 'aucune'];
            // Deux personnes seulement : les 6 dernières répliques nommées de la scène n'en citent
            // que deux. Dès qu'un troisième parle, l'alternance n'est plus fiable.
            // Qui est dans la scène : les auteurs nommés des dernières répliques et les personnes qu'on y
            // interpelle (« — Mes respects, Philippe Philippovitch. — Bonjour, Fiodor. »).
            const scene = [...new Set([...named.slice(-6), ...heard.slice(-6), ...[...addressed].filter(canSpeak)])];
            const pair = scene.length === 2 && recent.every(p => scene.includes(p)) ? scene : null;
            if (want) {
                // Seulement si l'on connaît le genre de tous ceux qui parlent dans la scène
                const people = [...new Set([...recent, ...scene])];
                const pool = people.filter(p => gender.get(p) === want);
                if (people.length >= 2 && pool.length === 1 && people.every(p => gender.has(p))) return [pool[0], 'pronom+genre'];
                if (pair && pool.length === 0 && gender.get(pair.find(p => p !== prevSpeaker)) === undefined && prevSpeaker && gender.get(prevSpeaker) && gender.get(prevSpeaker) !== want)
                    return [pair.find(p => p !== prevSpeaker), 'pronom+alternance'];
                return [null, 'pronom ambigu'];
            }
            if (pair && addressed.size) {
                const listener = pair.find(p => addressed.has(p));
                if (listener) return [pair.find(p => p !== listener), 'apostrophe'];
            }
            // Alternance d'abord sans « réplique précédente » connue n'a pas de sens

            // « d’Artagnan » et « le jeune homme » peuvent être la même personne : pas d'alternance.
            const doubtful = pair && pair.some(isDescription) && gender.get(pair[0]) && gender.get(pair[0]) === gender.get(pair[1]);
            if (pair && !doubtful && prevSpeaker && pair.includes(prevSpeaker) && streak < 3)
                return [pair.find(p => p !== prevSpeaker), 'alternance'];
            return [null, 'aucune'];
        };
        if (speaker && appositions.has(speaker) && canSpeak(appositions.get(speaker))) speaker = appositions.get(speaker);
        if (speaker || pronoun) taggedUnknown = false;
        let explicit = !!speaker;
        // « dit le jeune homme » : si la scène montre sans ambiguïté qui c'est, on garde sa couleur.
        // Une seule scène ne suffit pas (un troisième personnage peut entrer) : on note seulement qui
        // la scène désigne, et la description ne prend la couleur du personnage qu'à la fin, si
        // plusieurs scènes s'accordent.
        if (explicit && isDescription(speaker) && !/^(les|the|leur|their)\s/.test(speaker)) {
            // « — Où avez-vous trouvé ça, Philippe Philippovitch ? demanda la femme. — Tu dis des bêtises,
            // lui demanda le monsieur » : la personne interpellée répond ; dans cette scène, « le
            // monsieur » est Philippe Philippovitch (et sa couleur est la sienne).
            const local = localAlias.get(run + '|' + speaker);
            if (local && canSpeak(local)) speaker = local;
            else if (prevAddressed && prevAddressed !== prevSpeaker && canSpeak(prevAddressed) && !isDescription(prevAddressed)) {
                localAlias.set(run + '|' + speaker, prevAddressed);
                const v = votes.get(speaker) || new Map();
                v.set(prevAddressed, (v.get(prevAddressed) || 0) + 2);
                votes.set(speaker, v);
                speaker = prevAddressed;
            }
        }
        if (explicit && isDescription(speaker) && !/^(les|the|leur|their)\s/.test(speaker)) {
            const [guess, rule] = infer();
            const g1 = gender.get(speaker), g2 = guess && gender.get(guess);
            // Genre de la description inconnu (« l'abbé ») : accepté, le seuil de 3 scènes à 80 % protège.
            if (guess && !isDescription(guess) && (!g1 || !g2 || g1 === g2) &&
                /^(alternance|annonce|destinataire|apostrophe|pronom\+genre)$/.test(rule)) {
                const key = run + '|' + speaker;
                if (!localAlias.has(key)) {           // une voix par scène
                    localAlias.set(key, guess);
                    const v = votes.get(speaker) || new Map();
                    v.set(guess, (v.get(guess) || 0) + 1);
                    votes.set(speaker, v);
                }
            }
        }
        if (explicit) explicitBy.set(speaker, (explicitBy.get(speaker) || 0) + 1);
        if (audit && speaker) {
            const [guess, rule] = infer();
            audit.push({ at: sw[a].t0, truth: speaker, guess, rule });
        }
        if (audit && audit.trace) audit.trace.push({ at: sw[a].t0, explicit: speaker, pronoun, named: named.slice(-6), heard: heard.slice(-6), recent: recent.slice(), prevSpeaker, addressed: [...addressed], intro: intro && intro.who, introStrong: intro && intro.strong });
        let strongGuess = false;
        if (!speaker && !strict) {
            let rule;
            [speaker, rule] = infer();
            strongGuess = !!speaker && rule !== 'alternance';
            if (audit && speaker) (audit.inferred ||= []).push({ at: sw[a].t0, guess: speaker, rule });
        }
        // Une personne nommée en apostrophe n'est pas celle qui parle
        if (speaker && !explicit && addressed.has(speaker)) speaker = null;

        prevAddressed = addressed.size === 1 ? [...addressed][0] : null;
        for (const x of addressed) if (canSpeak(x)) heard.push(x);
        // Une pensée garde sa couleur mais ne compte pas comme un tour de parole.
        if (speaker && thought) {
            const id = idOf(speaker);
            for (let i = a; i < b; i++) if (speech[i - a]) for (let t = sw[i].t0; t < sw[i].t1; t++) ids[t] = id;
            a = b;
            continue;
        }
        if (speaker) {
            const id = idOf(speaker);
            for (let i = a; i < b; i++) if (speech[i - a]) for (let t = sw[i].t0; t < sw[i].t1; t++) ids[t] = id;
            recent = [speaker, ...recent.filter(p => p !== speaker)].slice(0, 2);
            if (explicit) named.push(speaker);
            streak = explicit || strongGuess ? 0 : streak + 1;
        } else {
            streak = 0;
        }
        prevSpeaker = speaker;
        prevWasDialogue = true;
        lastNarration = null;
        a = b;
    }
    // Désignations reliées au même personnage dans au moins 2 scènes, et presque toujours au même :
    // appliquées aussi aux scènes où rien ne permettait de trancher.
    const global = new Map();
    for (const [desc, v] of votes) {
        const total = [...v.values()].reduce((x, y) => x + y, 0);
        const [who, k] = [...v].sort((x, y) => y[1] - x[1])[0];
        if (desc.split(/[\s’']+/).some(w => NON_PERSON.has(w.toLowerCase()))) continue;   // « la voix enrouée », « le regard »
        if (k >= 3 && k >= 0.8 * total) global.set(desc, who);
        else if (k >= 2 && k === total && canSpeak(who)) global.set(desc, who);   // une interpellation, aucune contradiction
    }
    // Un « personnage » qui est un lieu (« Baker Street ») : pas de couleur
    for (let t = 0; t < n; t++) if (ids[t] >= 0 && PLACE_WORDS.has(names[ids[t]])) ids[t] = -1;
    if (audit) audit.links = { votes: [...votes].map(([d, v]) => [d, [...v]]), global: [...global] };
    if (global.size) {
        const remap = names.map(key => global.has(key) ? idOf(global.get(key)) : -1);
        for (let t = 0; t < n; t++) if (ids[t] >= 0 && remap[ids[t]] >= 0) ids[t] = remap[ids[t]];
    }
    const explicitCount = names.map(k => explicitBy.get(k) || 0);
    return { names, ids, explicitCount, addressedBy };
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
