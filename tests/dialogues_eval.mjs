// Mesure de l'attribution des répliques (qui parle) sur de vrais romans, pour régler js/dialogue.js.
//   node tests/dialogues_eval.mjs livre1.txt livre2.txt …      (textes Gutenberg en .txt, UTF-8)
//   node tests/dialogues_eval.mjs -v livre.txt                 (avec des exemples d'erreurs)
//
// Méthode : pour chaque réplique dont le livre donne l'auteur (« dit Athos »), on regarde ce que
// l'appli aurait deviné sans ce nom. Attention, la mesure est pessimiste : un auteur nomme justement
// le personnage quand l'alternance ne suffit pas (un tiers intervient). Compléter par la lecture
// d'un échantillon de répliques devinées (option -s N : N répliques au hasard, avec leur contexte).
import { readFileSync } from 'node:fs';
import { textFromPlain, tokenize } from '../js/text.js';
import { buildSpeakers } from '../js/dialogue.js';

const args = process.argv.slice(2);
const verbose = args.includes('-v');
const sIdx = args.indexOf('-s');
const sample = sIdx >= 0 ? +args[sIdx + 1] : 0;
const files = args.filter((a, k) => !a.startsWith('-') && !(sIdx >= 0 && k === sIdx + 1));
const proper = s => /^(Mme |Mlle )?\p{Lu}|^[dl][’']\p{Lu}/u.test(s);
const total = {};
for (const f of files) {
    const text = textFromPlain(readFileSync(f, 'utf8'));
    const t = tokenize(text, 13);
    const audit = [];
    const t0 = performance.now();
    const { ids } = buildSpeakers(t, text, audit);
    const ms = Math.round(performance.now() - t0);
    const res = {};
    for (const r of audit) {
        if (!r.guess || !proper(r.truth) || !proper(r.guess)) continue;   // descriptions (« le jeune homme ») exclues
        for (const m of [res, total]) { m[r.rule] ||= [0, 0]; m[r.rule][1]++; if (r.guess === r.truth) m[r.rule][0]++; }
    }
    const colored = ids.reduce((a, x) => a + (x >= 0), 0);
    console.log(f.split('/').pop().padEnd(28), `${ms} ms`, Object.entries(res).map(([k, [o, n]]) => `${k} ${o}/${n} (${Math.round(100 * o / n)} %)`).join('  '),
        `| ${(100 * colored / ids.length).toFixed(0)} % des mots colorés`);
    if (verbose) for (const r of audit.filter(r => r.guess && r.guess !== r.truth && proper(r.truth)).slice(0, 8))
        console.log(`    ✗ ${r.rule} : ${r.guess} au lieu de ${r.truth} | ${t.words.slice(r.at, r.at + 14).join(' ').replace(/ /g, ' ')}`);
    if (sample && audit.inferred) {
        const list = audit.inferred;
        for (let k = 0; k < sample && list.length; k++) {
            const r = list[Math.floor(Math.random() * list.length)];
            console.log(`    ? ${r.rule} → ${r.guess} | …${t.words.slice(Math.max(0, r.at - 30), r.at).join(' ').replace(/ /g, ' ')} ▶ ${t.words.slice(r.at, r.at + 25).join(' ').replace(/ /g, ' ')}`);
        }
    }
}
console.log('TOTAL', Object.entries(total).map(([k, [o, n]]) => `${k} ${o}/${n} (${Math.round(100 * o / n)} %)`).join('  '));
