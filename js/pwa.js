// Tout ce qui fait du site une webapp : installation, service worker et mises à jour, ouverture
// de fichiers depuis le système, réception des partages, raccourcis, état hors ligne.

const $ = id => document.getElementById(id);

export const isStandalone = () =>
    matchMedia('(display-mode: standalone)').matches ||
    matchMedia('(display-mode: minimal-ui)').matches ||
    navigator.standalone === true;

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/**
 * @param {object} hooks
 *   onFile(file)          un fichier à importer (ouvert depuis le système ou partagé)
 *   onAction(name)        'resume' | 'classics' | 'paste'
 *   onShared({title,text,url})
 *   isReading()           vrai pendant une lecture (on ne recharge pas la page à ce moment-là)
 *   toast(msg, opts)
 */
export function initPwa(hooks) {
    setupInstall(hooks);
    setupServiceWorker(hooks);
    setupLaunch(hooks);
    setupConnectivity(hooks);
}

// ---------------------------------------------------------------------------------------------
// Installation
// ---------------------------------------------------------------------------------------------

function setupInstall({ toast }) {
    const btn = $('btnInstall');
    let deferred = null;

    const refresh = () => {
        const canPrompt = !!deferred;
        const iosManual = isIos() && !isStandalone();
        btn.hidden = isStandalone() || (!canPrompt && !iosManual);
        document.documentElement.classList.toggle('standalone', isStandalone());
    };

    window.addEventListener('beforeinstallprompt', e => {
        e.preventDefault();          // on garde l'invite pour notre propre bouton
        deferred = e;
        refresh();
    });
    window.addEventListener('appinstalled', () => {
        deferred = null;
        refresh();
        toast('Application installée : retrouvez « Lecture » sur votre écran d’accueil.');
    });
    matchMedia('(display-mode: standalone)').addEventListener?.('change', refresh);

    btn.addEventListener('click', async () => {
        if (deferred) {
            deferred.prompt();
            const { outcome } = await deferred.userChoice;
            if (outcome === 'accepted') deferred = null;
            refresh();
        } else {
            $('dlgInstall').showModal();
        }
    });
    refresh();
}

// ---------------------------------------------------------------------------------------------
// Service worker et mises à jour
// ---------------------------------------------------------------------------------------------

/**
 * Vide tous les caches de l'app, désinscrit le service worker et recharge depuis le réseau :
 * garantit la dernière version publiée. Les livres et la progression (IndexedDB, localStorage)
 * ne sont pas touchés.
 */
export async function hardRefresh() {
    try {
        if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map(r => r.unregister()));
        }
        if (window.caches) {
            const keys = await caches.keys();
            await Promise.all(keys.filter(k => k !== 'share-inbox').map(k => caches.delete(k)));
        }
    } catch (e) { console.warn('Nettoyage incomplet :', e); }
    const url = new URL(location.href);
    url.searchParams.set('maj', Date.now());
    location.replace(url.href);
}

/** Date de la version installée (le service worker la connaît), ou null. */
function askVersion(worker) {
    return new Promise(resolve => {
        if (!worker) return resolve(null);
        const ch = new MessageChannel();
        const t = setTimeout(() => resolve(null), 1500);
        ch.port1.onmessage = e => { clearTimeout(t); resolve(e.data); };
        worker.postMessage('VERSION', [ch.port2]);
    });
}

const formatVersion = v => {
    const n = Number(v);
    if (!n) return v || 'inconnue';
    return new Date(n).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

function setupServiceWorker({ isReading }) {
    // Après un nettoyage : retirer le paramètre ajouté pour contourner les caches
    if (new URL(location.href).searchParams.has('maj')) {
        const url = new URL(location.href);
        url.searchParams.delete('maj');
        history.replaceState(history.state, '', url.href);
    }
    const btnRefresh = $('btnHardRefresh');
    if (btnRefresh) btnRefresh.addEventListener('click', () => { btnRefresh.disabled = true; btnRefresh.textContent = 'Mise à jour…'; hardRefresh(); });
    const bar = $('updateBar');
    if (bar) $('btnUpdateNow').addEventListener('click', () => { $('btnUpdateNow').disabled = true; hardRefresh(); });
    if (bar) $('btnUpdateLater').addEventListener('click', () => { bar.hidden = true; });

    if (!('serviceWorker' in navigator)) return;
    const secure = location.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    if (!secure) return;

    let available = false;
    const showUpdate = () => {
        available = true;
        if (bar && !isReading()) bar.hidden = false;
        const v = $('appVersion');
        if (v && !v.dataset.updated) { v.dataset.updated = '1'; v.textContent += ' — une nouvelle version est disponible'; }
    };
    window.addEventListener('rsvp:library', () => { if (available && bar) bar.hidden = false; });

    navigator.serviceWorker.register('sw.js').then(reg => {
        navigator.serviceWorker.ready.then(r => askVersion(r.active)).then(v => {
            const el = $('appVersion');
            if (el && v) el.textContent = 'Version installée : ' + formatVersion(v) + (el.dataset.updated ? ' — une nouvelle version est disponible' : '');
        });
        if (reg.waiting && navigator.serviceWorker.controller) showUpdate();
        reg.addEventListener('updatefound', () => {
            const w = reg.installing;
            w && w.addEventListener('statechange', () => {
                if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdate();
            });
        });
        // Vérifie les mises à jour au lancement, au retour sur l'app et toutes les 30 min
        const check = () => reg.update().catch(() => {});
        check();
        document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
        setInterval(check, 30 * 60 * 1000);
    }).catch(e => console.warn('Service worker non enregistré :', e));
}

// ---------------------------------------------------------------------------------------------
// Lancement : raccourcis, fichiers ouverts avec l'app, partages
// ---------------------------------------------------------------------------------------------

async function takeSharedFile() {
    try {
        const cache = await caches.open('share-inbox');
        const res = await cache.match('./share-inbox/file');
        if (!res) return null;
        await cache.delete('./share-inbox/file');
        const name = decodeURIComponent(res.headers.get('x-file-name') || 'fichier');
        const blob = await res.blob();
        return new File([blob], name, { type: res.headers.get('content-type') || blob.type });
    } catch {
        return null;
    }
}

function setupLaunch({ onFile, onAction, onShared }) {
    // Fichiers ouverts depuis le système (« Ouvrir avec › Lecture » sur ordinateur)
    if ('launchQueue' in window) {
        window.launchQueue.setConsumer(async params => {
            if (!params.files || !params.files.length) return;
            const file = await params.files[0].getFile();
            onFile(file);
        });
    }

    const q = new URLSearchParams(location.search);
    const action = q.get('action');
    const shared = { title: q.get('title') || '', text: q.get('text') || '', url: q.get('url') || '' };
    if (q.toString()) history.replaceState(null, '', location.pathname);

    if (action === 'shared-file') {
        takeSharedFile().then(f => { if (f) onFile(f); });
    } else if (action === 'resume' || action === 'classics' || action === 'paste') {
        onAction(action);
    } else if (shared.url || shared.text) {
        onShared(shared);
    }
}

// ---------------------------------------------------------------------------------------------
// Hors ligne
// ---------------------------------------------------------------------------------------------

function setupConnectivity({ toast }) {
    const pill = $('offlinePill');
    const update = () => { pill.hidden = navigator.onLine; };
    window.addEventListener('online', () => { update(); toast('Connexion rétablie.'); });
    window.addEventListener('offline', () => { update(); toast('Hors ligne : vos livres restent lisibles, l’import en ligne reprendra avec la connexion.'); });
    update();
}
