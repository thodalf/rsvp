# Lecture rapide (RSVP)

Liseuse de lecture rapide : les mots s'affichent un par un au centre de l'écran, alignés sur leur
point de fixation (la lettre rouge), pour lire sans déplacer les yeux.

## Ce qu'on peut lire

| Source | Détails |
|---|---|
| **Fichier** | PDF (avec texte), EPUB (sans DRM), TXT, HTML. Glisser-déposer accepté. |
| **Classiques** | Recherche par titre/auteur et langue dans le Project Gutenberg (70 000 livres) et dans Google Livres (ouvrages en accès libre et intégral, téléchargés en EPUB ou PDF). |
| **Lien web** | Article de presse ou de blog (le contenu principal est isolé), page Gutenberg, lien direct vers un PDF/EPUB/TXT. |
| **Coller** | N'importe quel texte copié. Sur Android, « Partager → Lecture rapide » depuis une autre app. |

## Récupération des mots

Tout le texte passe par la même chaîne de nettoyage (`js/text.js`, `js/extract.js`) :

- **PDF** : lignes reconstruites à partir de la position des fragments (plus de mots collés ou
  coupés), en-têtes et pieds de page répétés et numéros de page retirés, **chiffres du texte
  conservés** (l'ancienne version supprimait tous les nombres), césures de fin de ligne réparées
  (`pro-/gramme` → `programme`, mais `peut-/être` → `peut-être`), paragraphes reconstitués.
- **EPUB** : chapitres dans l'ordre du livre, appels de note et numéros de page ignorés.
- **Gutenberg** : licence et en-tête retirés correctement, `_italique_` et `[Illustration]` nettoyés.
- **Encodage** : UTF-8, UTF-16 et Windows-1252 détectés automatiquement (plus d'accents cassés).
- **Ponctuation française** : `« Bonjour » ,` s'affiche en un seul flash, les tirets de dialogue
  restent attachés au mot, `M.` ou `J. K.` ne sont pas pris pour des fins de phrase.
- Les mots trop longs sont coupés **entre deux syllabes** (`anticonstitu-` / `tionnellement`,
  `dévelop-` / `pement`), de préférence sur leurs tirets, en morceaux aussi égaux que possible
  (jamais de reste d’une lettre ; « t- » reste attaché). Repli en parts égales s’il n’y a pas de voyelle.
- **Ligatures des PDF** (ﬀ ﬁ ﬂ ﬃ) recollées au mot : plus de « e ff et » ni de « a ffi rmer ».
- Un mot trop large pour l’écran (téléphone, grande police) est affiché un peu plus petit au lieu
  d’avoir ses lettres coupées par le bord ; la lettre rouge reste au centre.

## Livres achetés (Google Play, Kindle)

- **Google Play Livres** : play.google.com › Bibliothèque › Livres › *Plus › Exporter › EPUB*. Un
  fichier .epub ou .pdf s'importe directement. Un fichier .acsm signifie que l'éditeur a protégé le
  livre (DRM) : l'application l'explique au lieu d'échouer en silence.
- **Kindle** : les livres sont chiffrés par Amazon, qui ne permet plus de les télécharger depuis
  février 2025. L'application ne contourne pas ces protections (illégal en France, loi DADVSI) ;
  un lien Amazon affiche une explication et oriente vers les classiques ou une version EPUB sans DRM.
- Un lien de livre Google (books.google… ou play.google…) collé dans « Lien web » est importé s'il
  est en accès libre.

## Accès aux livres en ligne

Les navigateurs bloquent souvent les téléchargements directs (CORS). Chaque requête essaie
dans l'ordre :

1. le proxy du site lui-même (`/proxy/gutenberg/…`, `/proxy/gutendex/…`, `/proxy/googlebooks/…`, déclarés dans `netlify.toml`) ;
2. le site d'origine ;
3. trois proxys publics de secours.

Pour un livre Gutenberg, plusieurs formats sont tentés (texte UTF-8, EPUB, HTML) jusqu'au premier
qui fonctionne. Si le catalogue gutendex.com ne répond pas, la recherche bascule sur le catalogue
officiel de Gutenberg.

## Lecture

- Pendant la lecture, **seul le mot est affiché** : commandes, titre et compteurs disparaissent.
  Un filet de progression de 3 px (désactivable) reste en bas.
- En pause : phrase en cours (cliquer un mot pour s'y placer), curseur de position, pourcentage
  et temps restant.
- Pauses naturelles sur la ponctuation et les fins de paragraphe ; la vitesse affichée reste la
  vitesse réelle (la durée de base est compensée).
- Pauses de ponctuation : virgule ×1,5, **fin de phrase ×3**, fin de paragraphe ×3,6 (réglables : aucune,
  normales, marquées). La vitesse affichée reste la vitesse réelle : les autres mots compensent.
- Démarrage en douceur après chaque pause, pause automatique si l'onglet est quitté.
- **Écran maintenu allumé** pendant la lecture et 3 min après une pause (API Wake Lock, vérifiée
  toutes les 5 s et redemandée si le système la retire, même sans prévenir). En plus sur Android et
  iPhone installé, et seule solution quand Android refuse le verrou (NotAllowedError, mode économie
  d’énergie) : une vidéo noire muette en boucle, avec piste son silencieuse, plein écran derrière le
  contenu et quasi transparente — Chrome ne garde l’écran allumé que pour une vidéo visible et assez
  grande. L’état réel s’affiche dans Réglages › Lecture ; un message prévient si rien ne tient.
- **Reprise progressive** après tout mot resté plus longtemps (pause de phrase, mot long, nom propre,
  petits mots) : le ralentissement se dissipe mot après mot, sans jamais accélérer de plus de ×1,67
  d'un mot au suivant. Le temps est compensé ailleurs : la vitesse affichée reste la vitesse réelle.
- **Petits mots enchaînés** (« il y a de la ») : à partir de 3 mots de 3 lettres ou moins, ralentis de
  25 à 50 % selon la longueur de la suite. Désactivable.
- **Notes de bas de page** et leurs appels retirés : repérés à l'import par la mise en forme (exposant et
  petits caractères d'un PDF, liens et balises d'un EPUB ou d'une page web), sinon par la numérotation.
  Les livres déjà importés en profitent aussi, sans perdre la position de lecture.
- **Résumé avant chaque chapitre**, ou à un changement de scène quand il n’y a pas de chapitres
  (paragraphe qui change de moment : « Le lendemain », « Pendant ce temps », « The next morning »…, sinon
  entre deux paragraphes de narration ; jamais au milieu d’un dialogue, au moins ~600 mots entre deux).
  La lecture se met en pause sur une carte : lieu, personnages du passage qui commence et phrase-clé de
  ce qui précède (« Jusqu’ici : … »). Elle reprend quand on touche l’écran ou « Continuer la lecture ».
  Calculé sur l’appareil, sans IA : la phrase est une vraie phrase du livre, choisie (pas reformulée).
- **Dialogues** : chaque personnage a sa couleur (pastel sur fond sombre, teinte plus soutenue sur
  fond clair pour rester lisible) ; la narration garde la couleur normale et la lettre rouge ne change
  pas. Les 8 personnages qui parlent le plus ont chacun la leur ; deux interlocuteurs n’ont jamais la
  même. Priorité à la justesse : une réplique dont l’auteur n’est pas sûr reste sans couleur.
  Qui parle vient de l’incise (« dit Marius », « said Mrs. Bennet », « demanda vivement l’armateur ») ;
  sinon, dans l’ordre : long discours sur plusieurs paragraphes, narration qui annonce la réplique
  (« Mr. Darcy immediately said,— »), « dit Danglars à Caderousse » (Caderousse répond), pronom
  (« dit-elle ») si le genre de chacun est connu, personne interpellée par son nom, puis alternance
  — seulement quand exactement deux personnes se parlent. Un même personnage garde une couleur :
  « Sherlock Holmes » = « Holmes », « Edmond » = « Dantès », « d’Athos » = « Athos » ; une description
  (« le jeune homme ») prend la couleur du personnage quand plusieurs scènes l’établissent, ou quand le
  livre l’accole au nom (« le docteur Bormenthal » → « dit le docteur ») ; une interpellation (« Merci,
  professeur ») compte double. « la voix », « le regard » ne sont jamais des personnages. Tirets
  « -- » des éditions Gutenberg reconnus. Calculé dans un Web Worker (0,1 à 0,7 s selon le livre).
  Texte à la mise en forme abîmée (PDF, ancien import : répliques collées dans de longs paragraphes,
  guillemets jamais refermés) : chaque réplique s’arrête à la fin de sa phrase et seules celles dont le
  livre nomme l’auteur sont colorées ; une citation courte (« le «trésor» ») reste de la narration.
  Mise en forme d'origine : les répliques sont marquées dès l'import (tiret, paragraphe à elles, guillemets
  courbes) ; un texte collé garde les paragraphes de la page copiée ; au théâtre, le nom écrit devant la
  réplique suffit. Conjugaison (`js/grammar.js`) : le passé simple à la 3e personne signale le retour au
  récit ; « je », « vous », présent et impératif retrouvent les répliques d'un livre sans tirets ; accord
  (« je suis contente ») et tutoiement départagent deux interlocuteurs.
  Texte collé brut : une ligne = un paragraphe, sauf texte coupé à largeur fixe (Gutenberg, mails).
  Réglages : `node tests/dialogues_eval.mjs roman.txt` mesure chaque règle sur de vrais romans.
  Sur un roman annoté à la main (98 répliques, deux extraits dont un jamais vu pendant les réglages) :
  98 % des répliques colorées le sont correctement, la moitié des répliques sont colorées, aucune
  ligne de narration colorée.
- **Pause sur les noms propres** (aucune / légère / marquée) : un mot à majuscule hors début de
  phrase reste affiché plus longtemps.
- **Accélération progressive** : très douce, un peu à chaque mot (+1 mot/min tous les 25 mots, soit
  ~2 min 30 pour +10 % à 300 mots/min), jusqu'à +25 %, +50 % ou +100 %. Après chaque pause, la lecture
  repart de la vitesse choisie, sans l'accélération accumulée. Changer la vitesse à la main repart
  aussi de la nouvelle valeur.
- **Musique d'ambiance** : générée en direct par l'appareil (aucun fichier, fonctionne hors ligne).
  Le livre est analysé à l'ouverture pour repérer l'ambiance de chaque passage (calme, tension,
  aventure, romance, mystère, mélancolie, épique, joyeux, sombre) ; la musique change en fondu.
  Ambiance fixe possible, volume réglable, coupée à chaque pause.
- Raccourcis : `Espace` lire/pause, `←` `→` phrase, `Maj`+`←` `→` mot, `↑` `↓` vitesse, `F` plein
  écran, `Échap` retour. Mobile : toucher pour lire/pause, glisser pour changer de phrase.

## Webapp

L'application s'installe comme une app native et s'ouvre en plein écran, sans barre de navigateur :

- **Android / ordinateur (Chrome, Edge)** : bouton **Installer** en haut de la bibliothèque.
- **iPhone / iPad** : le bouton **Installer** affiche la marche à suivre (Safari › Partager › Sur
  l'écran d'accueil), Apple ne permettant pas d'installation en un clic.

Une fois installée :

- **Hors ligne** : l'application, les livres importés et l'import de PDF/EPUB (pdf.js et JSZip mis
  en cache dès l'installation) fonctionnent sans connexion ; un badge « Hors ligne » l'indique.
- **Partager vers Lecture** (Android) : un PDF, un EPUB, un texte ou un lien partagé depuis une autre
  app s'ouvre directement dans le lecteur.
- **Ouvrir avec Lecture** (ordinateur) : les fichiers PDF, EPUB, TXT et HTML peuvent s'ouvrir
  directement avec l'app.
- **Raccourcis** (appui long sur l'icône) : Reprendre la lecture, Classiques gratuits, Coller un texte.
- **Mises à jour** : téléchargées en arrière-plan et appliquées au retour à la bibliothèque, jamais
  au milieu d'une lecture.

Icônes : `tests/make_icons.py` ; captures d'écran de la fiche d'installation : `tests/make_screens.py`.

## Stockage et synchronisation

- Les livres sont stockés dans **IndexedDB** (aucune limite pratique, contrairement au
  localStorage de 5 Mo de l'ancienne version). Les livres de l'ancienne version sont repris
  automatiquement au premier lancement.
- La position est mémorisée en caractère dans le texte : changer un réglage ne la décale jamais.
- Synchronisation facultative entre appareils via Firebase : voir [FIREBASE_SETUP.md](FIREBASE_SETUP.md).
  Les livres déjà dans le cloud sous l'ancien format (PDF) restent récupérables.
- Fonctionne hors ligne une fois installé (PWA) pour les livres déjà importés.
- **Mises à jour** : vérifiées au lancement, au retour sur l'app et toutes les 30 min. Une barre
  « Nouvelle version disponible › Mettre à jour » vide les caches, désinscrit le service worker et
  recharge depuis le réseau (livres, progression et réglages conservés). Réglages › Application :
  date de la version installée et bouton « Vider le cache et charger la dernière version ».

## Structure

```
index.html        page unique
css/app.css       styles (thèmes auto / sombre / clair / sépia)
js/app.js         interface
js/engine.js      moteur RSVP (cadence, navigation, accélération, temps restant)
js/mood.js        détection de l'ambiance des passages
js/ambience.js    musique d'ambiance synthétisée (Web Audio)
js/text.js        normalisation et découpage du texte
js/extract.js     extraction PDF / EPUB / HTML / TXT
js/sources.js     Gutenberg, Google Livres et import par lien
js/store.js       IndexedDB, réglages, reprise de l'ancienne version
js/cloud.js       synchronisation Firebase (facultative)
js/pwa.js         installation, mises à jour, partage, ouverture de fichiers, hors ligne
js/wakelock.js    écran maintenu allumé pendant la lecture (Wake Lock + vidéo de secours)
js/recap.js       résumés avant chaque chapitre (passages, lieu, personnages, phrase-clé)
js/dialogue.js    dialogues : qui parle, couleur de chaque personnage
js/grammar.js     conjugaison : parole ou récit
js/structure.js   notes de bas de page, début des répliques
js/speakers-worker.js  même analyse, hors du fil d'affichage
js/config.js      configuration Firebase (remplie par build.js)
sw.js             service worker (hors ligne, partage, mises à jour)
screens/          captures affichées lors de l'installation
build.js          build Netlify → dist/
tests/            tests de la chaîne texte (Node) et de bout en bout (Chromium)
```

Aucune dépendance à installer : pdf.js et JSZip sont chargés depuis cdnjs uniquement quand un PDF
ou un EPUB est ouvert.

## Déploiement

Netlify relié au dépôt (recommandé) : `netlify.toml` lance `node build.js` et publie `dist/`. Les
proxys `/proxy/…` ne fonctionnent que sur Netlify ; ailleurs (GitHub Pages, serveur local),
l'application passe automatiquement aux autres routes.

En local : `node build.js && npx serve dist`.

Variable facultative `GOOGLE_BOOKS_API_KEY` (clé d'API Google Books) : sans elle, la recherche
Google Livres utilise le quota anonyme de Google, suffisant pour un usage personnel.

## Tests

```bash
cd tests && npm install
node run.mjs          # extraction et découpage (PDF, EPUB, HTML, Gutenberg, encodages)
python3 make_pdf.py sample.pdf && python3 ui_test.py   # parcours complet dans Chromium (Playwright)
python3 mobile_test.py   # téléphone : mots jamais coupés, écran allumé, résumés, couleurs des dialogues
python3 pwa_test.py   # webapp : manifeste, hors ligne, partage de fichiers, raccourcis, installation iPhone
```
