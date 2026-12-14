// Analyse des dialogues (qui parle) hors du fil d'affichage : sur un long roman, elle prend
// plusieurs centaines de millisecondes, assez pour figer l'écran d'un téléphone.
import { buildSpeakers } from './dialogue.js';

self.onmessage = e => {
    const { id, tokens, text } = e.data;
    try {
        const { names, ids, colors } = buildSpeakers(tokens, text);
        self.postMessage({ id, names, ids, colors }, [ids.buffer]);
    } catch (err) {
        self.postMessage({ id, error: String(err) });
    }
};
