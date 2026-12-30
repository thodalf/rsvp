// La conjugaison trahit le dialogue. Dans un roman, la narration raconte à la 3e personne, au passé
// simple et à l'imparfait (« il cligna des yeux, compta les billets ») ; on parle à la 1re et à la 2e
// personne, au présent, au futur, au passé composé, à l'impératif (« Venez, je vous attends »).

const WORD = /\p{L}+(?:['-]\p{L}+)*'?/gu;
const set = s => new Set(s.split(/\s+/));

const SECOND = set(`tu te toi ton ta tes vous votre vos vôtre you your yours`);
const FIRST = set(`je me moi mon ma mes nous notre nos i me my mine we our us i'm i'll i've i'd`);
const ELIDED_FIRST = /^(?:j|m)'/, ELIDED_SECOND = /^t'/;
const INVERTED = /-(?:t-)?(je|tu|vous|nous)$/;
// Présent, futur : formes sans ambiguïté avec le récit
const PRESENT = set(`est c'est n'est s'est sont suis es sommes êtes ai as avons avez ont va vais vas vont fait fais font
    peut peux peuvent veut veux veulent faut doit dois doivent sait sais savent voit vois vient viens semble
    is are am don't can't won't it's that's isn't let's what's there's shall`);
const FUTURE = /\p{L}{2,}(?:rai|ras|rez|rons|ront)$/u;
const INTERJECTIONS = set(`oui non si merci bonjour bonsoir pardon adieu allons voyons tiens tenez ah oh eh hé hein bah bravo hélas
    yes no thanks hello goodbye oh ah well`);
// Passé simple et imparfait de la 3e personne
const PAST_3 = /^(?:fut|furent|eut|eurent|fit|firent|prit|mit|vit|dit|était|étaient|avait|avaient|was|were|had|did|went|came|took|looked|turned|\p{L}{2,}(?:èrent|irent|urent|inrent|aient|ait)|\p{L}{3,}(?:it|ut|int))$/u;
const PAST_A = /^\p{L}{2,}a$/u;
const NOT_PAST = set(`la ma ta sa cela ça déjà voilà va opéra papa fera sera aura caméra panorama agenda visa cinéma tralala
    petit lit nuit bruit fruit esprit appétit crédit profit produit circuit droit huit suit fait lait trait parfait souhait
    tout partout début but salut statut institut bout peut veut faut saint point maint loint tribut debout surtout
    portrait extrait attrait retrait soit doit voit endroit finit suffit écrit édit récit habit conflit délit débit it bit fit sit but put cut out
    espèrent préfèrent vénèrent considèrent suggèrent gèrent digèrent tolèrent révèrent adhèrent génèrent
    about wait quit rabbit limit`);
// Passé simple sans ambiguïté : le temps du récit, qu'on n'emploie presque jamais en parlant.
// (« choisit », « finit » sont aussi des présents : ils ne comptent pas ici.)
const SIMPLE = /^(?:fut|furent|eut|eurent|fit|firent|prit|mit|vit|put|sut|dut|voulut|courut|parut|reçut|crut|vint|tint|\p{L}+(?:èrent|irent|urent|inrent)|\p{L}*(?:end|and|ond|ord|erd|ouvr|ffr|uiv|ort|ent|art|erv|orm|pr|rem|prom|perm)it|(?:de|re|par|sur|inter)vint|(?:re|sou|main|ob|re)tint|(?:ap|dis|re)parut|\p{L}+(?:courut|çut|stit))$/u;
const THIRD = set(`il elle ils elles he she they`);

/** Indices d'une phrase : { simple (passé simple sûr), past, second, first, present, third, marks }. */
export function clues(sentence) {
    const raw = sentence.replace(/’/g, "'").match(WORD) || [];
    const ws = raw.map(w => w.toLowerCase());
    const c = { simple: 0, second: 0, first: 0, present: 0, past: 0, third: 0, marks: /[?!]/.test(sentence) ? 1 : 0, n: ws.length };
    for (let i = 0; i < ws.length; i++) {
        const w = ws[i];
        if (SECOND.has(w) || ELIDED_SECOND.test(w)) c.second++;
        else if (FIRST.has(w) || ELIDED_FIRST.test(w)) c.first++;
        const inv = INVERTED.exec(w);
        if (inv) (inv[1] === 'je' || inv[1] === 'nous') ? c.first++ : c.second++;
        // « Venez », « Attends » en tête : impératif (« chez », « assez », « nez » n'en sont pas)
        if (/\p{L}{2,}ez$/u.test(w) && !/^(?:chez|assez|nez|rez)$/.test(w)) c.second++;
        if (i === 0 && INTERJECTIONS.has(w)) c.present++;
        if (PRESENT.has(w) || FUTURE.test(w)) c.present++;
        if (THIRD.has(w)) c.third++;
        const v = w.replace(/^(?:l|s|m|t|n|y)'/, '');
        const prev = i ? ws[i - 1] : '';
        const afterArticle = /^(?:le|la|les|un|une|des|du|de|mon|ma|son|sa|ce|cet|cette|au|the|a|my|his|her)$/.test(prev) && !/^(?:la)$/.test(prev);
        // « Zina », « Spada » : un nom propre, pas un passé simple en -a
        if (!NOT_PAST.has(v) && !afterArticle && !/^\p{Lu}/u.test(raw[i]) && (PAST_3.test(v) || (PAST_A.test(v) && !FUTURE.test(v + 'i')))) {
            // « je disais », « vous fit » : la 1re/2e personne sujet n'est pas du récit
            if (!/^(?:je|j'|tu)$/.test(prev)) {
                c.past++;
                if (SIMPLE.test(v) || (PAST_A.test(v) && prev !== 'en')) c.simple++;
            }
        }
    }
    return c;
}

/**
 * > 0 : la phrase ressemble à une parole ; < 0 : à du récit ; 0 : on ne peut pas trancher.
 * firstPersonBook : le narrateur dit « je », la 1re personne ne prouve donc plus rien.
 */
export function speechScore(sentence, firstPersonBook = false) {
    const c = clues(sentence);
    const spoken = 2 * c.second + (firstPersonBook ? 0 : 2 * c.first) + c.present + c.marks;
    const told = 1.5 * c.past + (c.past && c.third ? 0.5 : 0);
    return spoken - told;
}

/** Récit sans aucun doute : un verbe au passé simple, et rien qui sorte d'une bouche. */
export function isNarration(sentence, firstPersonBook = false) {
    const c = clues(sentence);
    return c.simple > 0 && !c.second && !c.marks && !(c.first && !firstPersonBook) && c.present <= (c.past > 1 ? 1 : 0);
}

/** Parole sans aucun doute : 2e personne (ou 1re, si le narrateur n'est pas « je »), sans récit dominant. */
export function isSpeech(sentence, firstPersonBook = false) {
    const c = clues(sentence);
    const person = c.second + (firstPersonBook ? 0 : c.first);
    return person > 0 && speechScore(sentence, firstPersonBook) >= 2;
}

/** « je suis contente », « je me suis trompé » : genre de la personne qui parle, ou ''. */
export function speakerGender(s) {
    const m = /\bje (?:me |m['’]|ne |n['’])?suis (?:pas |si |très |trop |bien |tout |toute |déjà |vraiment |assez |encore |plus )*(\p{L}+)/iu.exec(s);
    if (!m) return '';
    const w = m[1].toLowerCase();
    if (/(?:ée|euse|ente|ante|ète|ête|aite|ise|ive|ue|ère|ienne|lle|olle|ouce|sûre)$/.test(w) && !/^(?:capable|responsable|malade|seule?ment)$/.test(w)) return 'f';
    if (/(?:é|eux|ent|ant|êt|ait|is|if|u|er|ien|ou|sûr|content)$/.test(w) && !/^(?:devant|avant|maintenant|souvent|comment|venant|ici|dans|chez|pendant|vraiment|\p{L}+ment|peu|u|du|vers|là|où|sous|hier|mis)$/u.test(w)) return 'm';
    return '';
}
