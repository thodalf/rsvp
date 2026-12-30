// Moteur RSVP : cadence d'affichage des mots, navigation, temps restant.
//
// - Minuterie à correction de dérive : chaque échéance est calculée depuis la précédente,
//   pas depuis "maintenant", donc la vitesse réelle reste exacte même si le navigateur traîne.
// - La durée de base est normalisée par le poids moyen du livre : avec les pauses naturelles,
//   la vitesse affichée (mots/min) reste la vitesse réellement obtenue.

import { FLAG_SENTENCE_START, FLAG_PARAGRAPH_END, FLAG_PROPER_NOUN, indexAtOffset } from './text.js';

const RAMP = [1.8, 1.5, 1.3, 1.15, 1.05];
// Accélération progressive : un peu à chaque mot (+1 mot/min tous les 25 mots), sans paliers visibles.
// À 300 mots/min, +10 % prend ~2 min 30 de lecture continue, +50 % ~12 min.
export const AUTO_PER_WORD = 0.04;

// Reprise progressive : dès qu'un mot est resté plus longtemps que la normale (pause de fin de phrase,
// mot long, nom propre, suite de petits mots), le ralentissement se dissipe mot après mot au lieu de
// disparaître d'un coup. À chaque mot, il en reste au moins cette part.
export const RELEASE = 0.6;

// Petits mots qui s'enchaînent (« il y a de la », « et je ne le ») : chacun se lit en un éclair, mais
// leur suite défile trop vite pour être comprise. Ralentis selon la longueur de la suite.
const SMALL = 3;                                  // lettres au plus
export const smallRunFactor = n => n < 3 ? 1 : n === 3 ? 1.25 : n === 4 ? 1.4 : 1.5;
const letters = w => (w.match(/[\p{L}\p{N}]/gu) || []).length;

export class RsvpEngine {
    constructor({ onWord, onState, onEnd }) {
        this.onWord = onWord || (() => {});
        this.onState = onState || (() => {});
        this.onEnd = onEnd || (() => {});
        this.tokens = null;
        this.index = 0;
        this.playing = false;
        this.wpm = 300;
        this.pauses = 1;
        this.rampUp = true;
        this.properMult = 1;        // 1 = pas de pause sur les noms propres
        this.autoSpeed = false;     // accélération progressive pendant la lecture
        this.autoSpeedMax = 1.5;    // plafond : 1.5 = jusqu'à +50 % de la vitesse choisie
        this.settle = true;         // reprise progressive après un mot long ou une pause
        this.smallWords = true;     // ralentir les suites de petits mots
        this.boost = 0;             // mots/min gagnés par l'accélération
        this._streak = 0;           // mots lus d'affilée depuis le dernier palier
        this.onBoost = () => {};
        this._timer = null;
        this._due = 0;
        this._ramp = 0;
        this._cum = null;
    }

    load(tokens, index = 0) {
        this.pause();
        this.tokens = tokens;
        const n = tokens.words.length;
        this._weights = this._computeWeights();
        this._cum = new Float64Array(n + 1);
        for (let i = 0; i < n; i++) this._cum[i + 1] = this._cum[i] + this._weights[i];
        this.index = Math.max(0, Math.min(index, n - 1));
        this.onWord(this.index);
    }

    get length() { return this.tokens ? this.tokens.words.length : 0; }
    get word() { return this.tokens ? this.tokens.words[this.index] : ''; }
    get offset() { return this.tokens ? this.tokens.offsets[this.index] : 0; }

    /** Durée de pause propre au mot i (ponctuation, paragraphe), selon le réglage des pauses. */
    _pause(i) { return 1 + (this.tokens.weights[i] - 1) * this.pauses; }

    /** Durée relative du mot i, tout compris (1 = mot ordinaire). */
    _weight(i) { return this._weights[i]; }

    _computeWeights() {
        const { words, flags } = this.tokens;
        const n = words.length;
        const out = new Float64Array(n);
        for (let i = 0; i < n; i++) {
            out[i] = this._pause(i);
            if (flags[i] & FLAG_PROPER_NOUN) out[i] *= this.properMult;
        }
        if (this.smallWords) {
            for (let a = 0; a < n;) {
                if (letters(words[a]) > SMALL) { a++; continue; }
                let b = a + 1;
                // la suite s'arrête après une ponctuation, qui marque déjà une pause
                while (b < n && letters(words[b]) <= SMALL && !/[.,;:!?…»”)]$/.test(words[b - 1])) b++;
                const f = smallRunFactor(b - a);
                for (let i = a; i < b; i++) out[i] = Math.max(out[i], f);
                a = b;
            }
        }
        if (this.settle) for (let i = 1; i < n; i++) out[i] = Math.max(out[i], 1 + (out[i - 1] - 1) * RELEASE);
        return out;
    }

    setSmallWords(on) {
        if (on === this.smallWords) return;
        this.smallWords = on;
        if (this.tokens) this.load(this.tokens, this.index);
    }

    setSettle(on) {
        if (on === this.settle) return;
        this.settle = on;
        if (this.tokens) this.load(this.tokens, this.index);
    }

    /** Vitesse affichée (arrondie) ; le moteur utilise la valeur exacte. */
    get effectiveWpm() { return Math.round(this.wpm + this.boost); }

    /** Durée de base (ms) d'un mot de poids 1, ajustée pour que la moyenne corresponde aux mots/min. */
    _unit() {
        const n = this.length;
        const mean = n ? this._cum[n] / n : 1;
        return 60000 / (this.wpm + this.boost) / (mean || 1);
    }

    /** Changer la vitesse à la main remet l'accélération à zéro. */
    setWpm(wpm) {
        if (wpm !== this.wpm) { this.boost = 0; this._streak = 0; }
        this.wpm = wpm;
    }

    setProperMult(m) {
        if (m === this.properMult) return;
        this.properMult = m;
        if (this.tokens) this.load(this.tokens, this.index);
    }

    resetBoost() { this.boost = 0; this._streak = 0; }

    setPauses(p) {
        this.pauses = p;
        if (this.tokens) this.load(this.tokens, this.index);
    }

    play() {
        if (!this.tokens || this.playing) return;
        if (this.index >= this.length - 1) this.index = 0;
        this.playing = true;
        // Après une pause, on repart de la vitesse choisie : l'accélération recommence de zéro.
        if (this.boost) { this.resetBoost(); this.onBoost(this.effectiveWpm); }
        this._ramp = this.rampUp ? 0 : RAMP.length;
        this.onState(true);
        this.onWord(this.index);
        this._due = performance.now() + this._delay(this.index);
        this._schedule();
    }

    pause() {
        if (!this.playing) return;
        this.playing = false;
        clearTimeout(this._timer);
        this._timer = null;
        this.onState(false);
    }

    toggle() { this.playing ? this.pause() : this.play(); }

    _delay(i) {
        let d = this._weight(i) * this._unit();
        if (this._ramp < RAMP.length) d *= RAMP[this._ramp++];
        return d;
    }

    _schedule() {
        const wait = Math.max(0, this._due - performance.now());
        this._timer = setTimeout(() => this._tick(), wait);
    }

    _tick() {
        if (!this.playing) return;
        if (this.index >= this.length - 1) {
            this.pause();
            this.onEnd();
            return;
        }
        this.index++;
        if (this.autoSpeed) {
            const ceiling = this.wpm * this.autoSpeedMax;
            if (this.wpm + this.boost < ceiling) {
                const shown = this.effectiveWpm;
                this.boost = Math.min(this.boost + AUTO_PER_WORD, ceiling - this.wpm);
                if (this.effectiveWpm !== shown) this.onBoost(this.effectiveWpm);
            }
        }
        this.onWord(this.index);
        if (!this.playing) return;   // mis en pause pendant l'affichage (résumé de chapitre)
        const now = performance.now();
        // Si l'onglet a été gelé (veille), on repart proprement au lieu d'enchaîner les mots en rafale.
        if (now - this._due > 1000) this._due = now;
        this._due += this._delay(this.index);
        this._schedule();
    }

    seek(index) {
        if (!this.tokens) return;
        this.index = Math.max(0, Math.min(index, this.length - 1));
        if (this.playing) {
            this._ramp = this.rampUp ? 1 : RAMP.length;
            this._due = performance.now() + this._delay(this.index);
            clearTimeout(this._timer);
            this._schedule();
        }
        this.onWord(this.index);
    }

    seekOffset(charOffset) {
        if (this.tokens) this.seek(indexAtOffset(this.tokens.offsets, charOffset));
    }

    seekRatio(r) { this.seek(Math.round(r * (this.length - 1))); }

    stepWord(delta) { this.seek(this.index + delta); }

    sentenceStart(i) {
        const f = this.tokens.flags;
        while (i > 0 && !(f[i] & FLAG_SENTENCE_START)) i--;
        return i;
    }

    /** Phrase précédente / suivante. Reculer depuis le début d'une phrase va à la précédente. */
    stepSentence(delta) {
        if (!this.tokens) return;
        const f = this.tokens.flags;
        let i = this.index;
        if (delta < 0) {
            const start = this.sentenceStart(i);
            i = (i - start <= 1) ? this.sentenceStart(Math.max(0, start - 1)) : start;
        } else {
            i++;
            while (i < this.length - 1 && !(f[i] & FLAG_SENTENCE_START)) i++;
        }
        this.seek(i);
    }

    /** Bornes [début, fin) de la phrase contenant i, pour l'aperçu en pause. */
    sentenceBounds(i) {
        const f = this.tokens.flags;
        const start = this.sentenceStart(i);
        let end = i + 1;
        while (end < this.length && !(f[end] & FLAG_SENTENCE_START)) end++;
        return [start, end];
    }

    isParagraphEnd(i) { return !!(this.tokens.flags[i] & FLAG_PARAGRAPH_END); }

    /** Temps de lecture restant en ms à la vitesse actuelle. */
    remainingMs() {
        if (!this.tokens) return 0;
        return (this._cum[this.length] - this._cum[this.index]) * this._unit();
    }

    get ratio() { return this.length > 1 ? this.index / (this.length - 1) : 0; }
}
