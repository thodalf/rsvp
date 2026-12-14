// Écran maintenu allumé pendant la lecture.
//
// 1. API Screen Wake Lock (Chrome/Android, Safari 16.4+, Firefox 126+). Le système peut la
//    libérer à tout moment (volet de notifications, économie d'énergie, application installée
//    remise au premier plan…), parfois sans prévenir : tant que la lecture continue, on vérifie
//    toutes les 5 s qu'elle tient et on la redemande sinon.
// 2. En plus sur Android et sur iPhone/iPad installés, et en secours partout : une vidéo noire
//    muette, en boucle (2 s, avec une piste son silencieuse). Chrome ne garde l'écran allumé pour
//    une vidéo que si elle est en lecture, visible et assez grande dans la page : elle couvre donc
//    tout l'écran, derrière le contenu et quasi transparente. Une vidéo minuscule ou hors écran
//    (versions précédentes) ne comptait pas. Indispensable quand Android refuse le verrou
//    (NotAllowedError, typiquement en mode économie d'énergie).

const BLANK_MP4 = 'data:video/mp4;base64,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bWFfbWU9MSB0cmVsbGlzPTAgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9MCB0aHJlYWRzPTIgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIHN0aXRjaGFibGU9MSBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MCB3ZWlnaHRwPTAga2V5aW50PTI1MCBrZXlpbnRfbWluPTEgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD0xMCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjIwAIAAAAAbZYiEBrOf//8PRQABV58nJyddddddddddddeAARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcAAAAHQZogGs5wjAEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAH';

const UA = navigator.userAgent;
const isIOS = /iP(hone|ad|od)/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/i.test(UA);
const standalone = navigator.standalone === true ||
    !!(window.matchMedia && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches));
const videoAlways = (isIOS && standalone) || isAndroid;

const hasApi = () => !!(navigator.wakeLock && typeof navigator.wakeLock.request === 'function');
const CHECK_EVERY = 5000;

export class KeepAwake {
    constructor() {
        this.wanted = false;
        this.sentinel = null;
        this.pending = null;
        this.video = null;
        this.timer = null;
        this.error = '';
        this.onChange = null;
        this.onProblem = null;      // appelé une fois si l'écran n'est pas protégé pendant la lecture
        this.warned = false;
        this.history = { obtained: 0, lost: 0 };
        const again = () => { if (this.wanted && document.visibilityState === 'visible') this._refresh(); };
        document.addEventListener('visibilitychange', again);
        window.addEventListener('focus', again);
        window.addEventListener('pageshow', again);
        document.addEventListener('fullscreenchange', again);
    }

    /** Vrai si l'écran est effectivement maintenu allumé (pour les tests et le diagnostic). */
    get active() { return this._apiHeld() || this._videoPlaying(); }

    /** Diagnostic lisible, affiché dans les réglages. */
    get status() {
        if (!this.wanted) return 'inactif (lecture à l’arrêt)';
        const parts = [];
        if (this._apiHeld()) parts.push('verrou d’écran actif');
        else if (!hasApi()) parts.push('verrou d’écran non pris en charge');
        else if (this.error === 'NotAllowedError') parts.push('verrou d’écran refusé par Android (économie d’énergie activée ?)');
        else if (this.error) parts.push('verrou d’écran refusé (' + this.error + ')');
        else parts.push('verrou d’écran en attente');
        if (this.video) parts.push(this._videoPlaying() ? 'vidéo de secours en lecture' : 'vidéo de secours bloquée');
        const h = this.history;
        if (h.obtained || h.lost) parts.push(`obtenu ${h.obtained} fois, retiré par le système ${h.lost} fois`);
        return parts.join(' · ');
    }

    /** À appeler pendant un geste de l'utilisateur (toucher, clic, touche) : nécessaire pour la vidéo. */
    enable() {
        if (!this.wanted) this.history = { obtained: 0, lost: 0 };
        this.wanted = true;
        if (videoAlways || !hasApi()) this._startVideo();
        this._acquire();
        clearInterval(this.timer);
        this.timer = setInterval(() => this._refresh(), CHECK_EVERY);
        clearTimeout(this.checkTimer);
        this.checkTimer = setTimeout(() => this._checkProtected(), 2500);
        this._changed();
    }

    /** Quelques secondes après le début de la lecture : ni verrou ni vidéo → on prévient (une fois). */
    _checkProtected() {
        if (!this.wanted || this.warned || this.active || document.visibilityState !== 'visible') return;
        this.warned = true;
        if (this.onProblem) this.onProblem(this.status);
    }

    disable() {
        this.wanted = false;
        clearInterval(this.timer);
        clearTimeout(this.checkTimer);
        this.timer = null;
        const s = this.sentinel;
        this.sentinel = null;
        if (s && !s.released) s.release().catch(() => {});
        this._stopVideo();
        this._changed();
    }

    _apiHeld() { return !!(this.sentinel && !this.sentinel.released); }
    _videoPlaying() { return !!(this.video && !this.video.paused && !this.video.ended); }

    /** Contrôle périodique : redemande le verrou perdu, relance la vidéo mise en pause par le système. */
    _refresh() {
        if (!this.wanted || document.visibilityState !== 'visible') return;
        if (this.sentinel && this.sentinel.released) { this.sentinel = null; this.history.lost++; }
        if (!this.sentinel) this._acquire();
        if (this.video && this.video.paused) this._startVideo();
    }

    async _acquire() {
        if (!hasApi() || this._apiHeld() || this.pending || document.visibilityState !== 'visible') return;
        try {
            this.pending = navigator.wakeLock.request('screen');
            const s = await this.pending;
            if (!this.wanted) { s.release().catch(() => {}); return; }   // pause entre-temps
            this.sentinel = s;
            this.error = '';
            this.history.obtained++;
            s.addEventListener('release', () => {
                if (this.sentinel === s) this.sentinel = null;
                if (this.wanted) this.history.lost++;
                if (this.wanted && document.visibilityState === 'visible') setTimeout(() => this._refresh(), 300);
                this._changed();
            });
        } catch (e) {
            this.error = (e && (e.name || e.message)) || 'erreur';
            if (this.wanted) this._startVideo();
        } finally {
            this.pending = null;
            this._changed();
        }
    }

    _startVideo() {
        if (!this.video) {
            const v = document.createElement('video');
            v.setAttribute('playsinline', '');
            v.setAttribute('muted', '');
            v.setAttribute('aria-hidden', 'true');
            v.muted = true;
            v.loop = true;
            v.disableRemotePlayback = true;
            v.src = BLANK_MP4;
            // Plein écran, derrière tout le contenu, quasi transparente
            v.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;object-fit:cover;opacity:0.01;pointer-events:none;z-index:-1;background:transparent';
            v.addEventListener('pause', () => { if (this.wanted) setTimeout(() => this._refresh(), 300); });
            v.addEventListener('playing', () => this._changed());
            document.body.append(v);
            this.video = v;
        }
        const p = this.video.play();
        if (p && p.catch) p.catch(e => { if (!this.error) this.error = 'vidéo : ' + (e && e.name || 'refusée'); this._changed(); });
    }

    _stopVideo() {
        if (this.video) this.video.pause();
    }

    _changed() { if (this.onChange) try { this.onChange(this.status); } catch { /* diagnostic seulement */ } }
}
