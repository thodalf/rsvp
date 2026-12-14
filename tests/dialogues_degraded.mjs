// Usage : node tests/dialogues_degraded.mjs roman.txt …  (textes Gutenberg)
// Texte « abîmé » comme un PDF ou un vieil import : paragraphes fusionnés, guillemets droits, guillemets
// fermants perdus. On mesure : part des mots colorés qui sont en réalité de la narration, et accord
// des noms avec le texte bien mis en forme.
import { readFileSync } from 'node:fs';
const { textFromPlain, tokenize, FLAG_PARAGRAPH_END } = await import('../js/text.js');
const { buildSpeakers } = await import('../js/dialogue.js');
const D = '';
let seed = 5; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// Vérité : mots dans des guillemets ou dans un paragraphe qui commence par un tiret (texte d'origine)
function truthSpeech(t) {
  const n = t.words.length, m = new Uint8Array(n); let q = false, dash = false, start = true;
  for (let i = 0; i < n; i++) {
    const w = t.words[i];
    if (start) { dash = /^(?:[—–―]|--)/.test(w); if (!/^[«“"]/.test(w) && !dash) q = false; }
    if (/[«“]/.test(w)) q = true;
    m[i] = q || dash ? 1 : 0;
    if (/[»”]/.test(w)) q = false;
    start = !!(t.flags[i] & FLAG_PARAGRAPH_END);
  }
  return m;
}
const modes = {
  'intact': p => p.join('\n'),
  'paragraphes fusionnés par 8': p => { const out = []; for (let k = 0; k < p.length; k += 8) out.push(p.slice(k, k + 8).join(' ')); return out.join('\n'); },
  'tout en un bloc / 40': p => { const out = []; for (let k = 0; k < p.length; k += 40) out.push(p.slice(k, k + 40).join(' ')); return out.join('\n'); },
  'guillemets fermants perdus (10 %)': p => p.map(x => x.replace(/[»”]/g, c => rand() < 0.1 ? '' : c)).join('\n'),
  'guillemets droits "': p => p.map(x => x.replace(/[«»“”]/g, '"').replace(/"\s/g, '" ').replace(/\s"/g, ' "')).join('\n'),
};
for (const f of process.argv.slice(2)) {
  const base = textFromPlain(readFileSync(D + f, 'utf8'));
  const paras = base.split('\n');
  const t0 = tokenize(base, 13);
  const truth = truthSpeech(t0);
  const ref = buildSpeakers(t0, base);
  for (const [mode, fn] of Object.entries(modes)) {
    const tx = fn(paras);
    const t = tokenize(tx, 13);
    if (t.words.length !== t0.words.length) { console.log(f, mode, 'tokens différents', t.words.length, t0.words.length); continue; }
    const r = buildSpeakers(t, tx);
    let colored = 0, falseCol = 0, both = 0, agree = 0;
    for (let i = 0; i < t.words.length; i++) {
      if (r.ids[i] < 0) continue;
      colored++;
      if (!truth[i]) falseCol++;
      if (ref.ids[i] >= 0) { both++; if (r.names[r.ids[i]] === ref.names[ref.ids[i]]) agree++; }
    }
    console.log(`${f.padEnd(24)} ${mode.padEnd(34)} colorés ${(100 * colored / t.words.length).toFixed(1).padStart(5)} %  dont narration ${(100 * falseCol / Math.max(1, colored)).toFixed(1).padStart(5)} %  | même nom que l'original ${(100 * agree / Math.max(1, both)).toFixed(0)} %`);
  }
}
