// Écran maintenu allumé pendant la lecture.
//
// 1. API Screen Wake Lock (Chrome/Android, Safari 16.4+, Firefox 126+). Le système la libère
//    quand l'onglet passe en arrière-plan ou en mode économie d'énergie : on la redemande dès
//    que c'est possible tant que la lecture continue.
// 2. Secours : une vidéo noire de 16 px, muette et en boucle, lue hors écran. Les téléphones ne
//    mettent pas l'écran en veille pendant une vidéo. Utilisée quand l'API manque ou échoue, et
//    toujours en plus sur iPhone/iPad installé sur l'écran d'accueil (l'API y était inopérante
//    jusqu'à iOS 18.4 sans signaler d'erreur).

const BLANK_MP4 = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMpbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAlN0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAAAAABAAAAAAHLbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAgABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABdm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAATZzdGJsAAAAtnN0c2QAAAAAAAAAAQAAAKZhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALGF2Y0MBQsAK/+EAFWdCwAraewEQAAADABAAAAMAIPEiagEABGjOPIAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAAKdAAACnQAAAAYc3R0cwAAAAAAAAABAAAAAgAAQAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAAgAAAAEAAAAcc3RzegAAAAAAAAAAAAAAAgAAApMAAAAKAAAAFHN0Y28AAAAAAAAAAQAAA1kAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYwLjE2LjEwMAAAAAhmcmVlAAACpW1kYXQAAAJ8BgX//3jcRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTA4IDMxZTE5ZjkgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDIzIC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MCByZWY9MSBkZWJsb2NrPTE6LTM6LTMgYW5hbHlzZT0weDE6MHgxIG1lPWhleCBzdWJtZT0yIHBzeT0xIHBzeV9yZD0yLjAwOjAuNzAgbWl4ZWRfcmVmPTAgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0wIDh4OGRjdD0wIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PTAgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBzdGl0Y2hhYmxlPTEgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTAgd2VpZ2h0cD0wIGtleWludD0yNTAga2V5aW50X21pbj0xIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9MTAgcmM9Y3JmIG1idHJlZT0xIGNyZj0yMy4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTE6MS4yMACAAAAAD2WIhAazn///D0UAAVefgAAAAAZBmiAaznU=';

const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const iosStandalone = isIOS && (navigator.standalone === true ||
    (window.matchMedia && matchMedia('(display-mode: standalone)').matches));

const hasApi = () => !!(navigator.wakeLock && typeof navigator.wakeLock.request === 'function');

export class KeepAwake {
    constructor() {
        this.wanted = false;
        this.sentinel = null;
        this.pending = null;
        this.video = null;
        document.addEventListener('visibilitychange', () => {
            if (this.wanted && document.visibilityState === 'visible') this._acquire();
        });
    }

    /** Vrai si l'écran est effectivement maintenu allumé (pour les tests et le diagnostic). */
    get active() { return !!this.sentinel || !!(this.video && !this.video.paused); }

    /** À appeler pendant un geste de l'utilisateur (toucher, clic, touche) : nécessaire pour la vidéo. */
    enable() {
        this.wanted = true;
        if (iosStandalone || !hasApi()) this._startVideo();
        this._acquire();
    }

    disable() {
        this.wanted = false;
        const s = this.sentinel;
        this.sentinel = null;
        if (s) s.release().catch(() => {});
        this._stopVideo();
    }

    async _acquire() {
        if (!hasApi() || this.sentinel || this.pending || document.visibilityState !== 'visible') return;
        try {
            this.pending = navigator.wakeLock.request('screen');
            const s = await this.pending;
            if (!this.wanted) { s.release().catch(() => {}); return; }   // pause entre-temps
            this.sentinel = s;
            s.addEventListener('release', () => {
                if (this.sentinel === s) this.sentinel = null;
                // Libérée par le système (économie d'énergie…) : on redemande si la lecture continue.
                if (this.wanted && document.visibilityState === 'visible') setTimeout(() => this._acquire(), 500);
            });
        } catch {
            if (this.wanted) this._startVideo();
        } finally {
            this.pending = null;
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
            v.style.cssText = 'position:fixed;left:-20px;top:-20px;width:1px;height:1px;opacity:0.01;pointer-events:none';
            document.body.append(v);
            this.video = v;
        }
        const p = this.video.play();
        if (p && p.catch) p.catch(() => {});
    }

    _stopVideo() {
        if (this.video) this.video.pause();
    }
}
