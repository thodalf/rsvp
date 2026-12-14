// Écran maintenu allumé pendant la lecture.
//
// 1. API Screen Wake Lock (Chrome/Android, Safari 16.4+, Firefox 126+). Le système peut la
//    libérer à tout moment (volet de notifications, économie d'énergie, application installée
//    remise au premier plan…), parfois sans prévenir : tant que la lecture continue, on vérifie
//    toutes les 5 s qu'elle tient et on la redemande sinon.
// 2. En plus sur Android et sur iPhone/iPad installés, et en secours partout : une vidéo noire
//    muette, en boucle. Elle doit rester DANS l'écran : Chrome met en pause les vidéos muettes
//    hors de l'écran, ce qui annulait le secours.

const BLANK_MP4 = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMpbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAlN0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAAAAABAAAAAAHLbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAgABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABdm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAATZzdGJsAAAAtnN0c2QAAAAAAAAAAQAAAKZhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALGF2Y0MBQsAK/+EAFWdCwAraewEQAAADABAAAAMAIPEiagEABGjOPIAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAAKdAAACnQAAAAYc3R0cwAAAAAAAAABAAAAAgAAQAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAAgAAAAEAAAAcc3RzegAAAAAAAAAAAAAAAgAAApMAAAAKAAAAFHN0Y28AAAAAAAAAAQAAA1kAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYwLjE2LjEwMAAAAAhmcmVlAAACpW1kYXQAAAJ8BgX//3jcRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTA4IDMxZTE5ZjkgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDIzIC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MCByZWY9MSBkZWJsb2NrPTE6LTM6LTMgYW5hbHlzZT0weDE6MHgxIG1lPWhleCBzdWJtZT0yIHBzeT0xIHBzeV9yZD0yLjAwOjAuNzAgbWl4ZWRfcmVmPTAgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0wIDh4OGRjdD0wIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PTAgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBzdGl0Y2hhYmxlPTEgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTAgd2VpZ2h0cD0wIGtleWludD0yNTAga2V5aW50X21pbj0xIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9MTAgcmM9Y3JmIG1idHJlZT0xIGNyZj0yMy4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTE6MS4yMACAAAAAD2WIhAazn///D0UAAVefgAAAAAZBmiAaznU=';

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
            // Dans l'écran (coin inférieur gauche), quasi invisible, au-dessus du contenu
            v.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:2147483647';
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
