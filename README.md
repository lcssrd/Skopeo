# Skopéo — Simulateur de monitorage

Simulateur de scope pour la formation en soins. Deux tablettes (ou téléphones) travaillent ensemble :

- **Pilote** (formateur) : choisit le rythme (sinusal, bradycardie, tachycardie, FA, TV) et règle la
  fréquence, la SpO₂ et la tension. Avec la **transition douce**, le Scope change progressivement :
  la fréquence rejoint sa cible en quelques secondes, les battements des deux rythmes s'entremêlent
  (ondes f qui apparaissent en FA…), la TV se déclenche une fois la fréquence cible atteinte, et la
  SpO₂ rejoint sa nouvelle valeur à 0,5–3 % par seconde ;
- **Scope** (écran patient) : affiche en direct l'ECG, la pléthysmographie, les valeurs et les alarmes
  (sonores, avec bouton **Silence** et seuils réglables dans le volet **Alarmes**, mémorisés sur
  l'appareil). L'apprenant peut débrancher les capteurs (On/Off) et lancer une mesure de pression
  (PNI) : bruit de brassard pendant le gonflage, carillon quand la valeur s'affiche.

- **Dinamap** (moniteur de tension et de saturation) : un appareil qui se manipule comme un vrai,
  repris du moniteur A100 d'Aerosgnu et redessiné aux couleurs de Skopéo. Il occupe tout l'écran de
  la tablette, en paysage comme en portrait :
  - afficheurs lumineux à 7 segments (systolique, diastolique, PAM / pression du brassard, temps
    écoulé depuis la dernière mesure, pouls, SpO₂ avec bargraphe de pouls) ;
  - touches en relief : **Silence**, **Arrêt** (stoppe la mesure et le cycle, acquitte les alarmes
    de la dernière PNI), **Menu** et **+ / −** (réglages), **PNI** (mesure unique), **Cycle**
    (mesure automatique toutes les 1 à 60 min), **SpO₂** (brancher le capteur), **Marche** (arrêt,
    puis test des afficheurs au rallumage). Les prises SpO₂ et PNI du socle se touchent aussi ;
  - SpO₂ : 3 s de recherche du pouls, puis valeurs, bip de pouls dont la hauteur suit la saturation
    (la touche **Silence** coupe les alarmes et ce bip) ; sans capteur, le pouls affiché est celui
    de la dernière PNI ;
  - alarmes : mêmes sons que le Scope, voyant d'alarme sur la tranche, case clignotante ; la
    pression n'est jugée qu'au moment de sa mesure. Seuils, intervalle du cycle et bip de pouls se
    règlent dans le **Menu** et sont mémorisés sur l'appareil ;
  - le Pilote voit, comme pour le Scope, la SpO₂ et la dernière PNI affichées. Avec plusieurs
    écrans, il montre la SpO₂ signalée en dernier et la mesure PNI la plus récente.

Le bruit du brassard vient du moniteur Dinamap d'Aerosgnu (`public/audio/`). Les alarmes
(salves de notes douces, plus rapides pour une alarme critique) et le carillon de fin de mesure
sont synthétisés (`public/js/lib/sounds.js`). Les polices sont celles d'Eidos :
Parkinsans pour les titres, Inter pour le texte (`public/fonts/`).

Les deux écrans sont reliés par un **code de synchronisation à 4 chiffres**.

Un **tutoriel** illustré (`/tutoriel`, lien en haut à gauche de l'accueil) explique la prise en
main étape par étape, captures d'écran à l'appui.

## Démarrage rapide

Prérequis : Node.js 24 ou plus (26 LTS recommandé, voir `.nvmrc`).

```sh
npm install
npm run dev          # http://127.0.0.1:3000, rechargement automatique
```

1. Sur la tablette du formateur : ouvrir l'accueil, laisser le code vide et toucher **Pilote**.
   Un code est créé et affiché en haut de l'écran.
2. Sur la tablette patient : saisir ce code sur l'accueil et toucher **Scope** ou **Dinamap**.
3. Tout réglage fait sur le Pilote apparaît immédiatement sur le Scope.

Pour reprendre une session (après fermeture de l'onglet par exemple), saisir son code puis toucher
**Pilote** depuis le même appareil.

**Un seul Pilote par code** : seul l'appareil qui a créé la séance peut la piloter (il garde un
jeton dans son navigateur). Un autre appareil qui saisit ce code et touche **Pilote** est refusé,
même si le Pilote est déconnecté, et un code qui ne correspond à aucune séance ne crée rien. Si
l'appareil du formateur perd son jeton (navigation privée fermée, données effacées), il crée une
nouvelle séance (code vide) et les écrans patients rejoignent le nouveau code.

### Tester avec de vraies tablettes sur le réseau local

```sh
HOST=0.0.0.0 npm run dev
```

Puis ouvrir `http://<adresse-du-poste>:3000` sur les tablettes. Sans HTTPS, le navigateur ne permet
pas d'empêcher la mise en veille de l'écran : en salle, préférer un déploiement HTTPS (ci-dessous).

## Scripts

| Commande           | Rôle                                             |
| ------------------ | ------------------------------------------------ |
| `npm start`        | Démarre le serveur                               |
| `npm run dev`      | Démarre en surveillant les fichiers (`.env`)     |
| `npm test`         | Tests (`node --test`)                            |
| `npm run lint`     | ESLint                                           |
| `npm run format`   | Prettier                                         |
| `npm run check`    | Lint + format + tests                            |
| `npm run captures` | Refait les captures du tutoriel (Chrome ou Edge) |

## Mise en production

```sh
NODE_ENV=production \
TRUST_PROXY=1 \
ALLOWED_ORIGINS=https://skopeo.example.org \
npm start
```

- Placer le serveur derrière un proxy inverse en **HTTPS** (nginx, Caddy…) qui transmet les
  WebSockets (`/ws`), et régler `TRUST_PROXY` sur le nombre de proxys. Sans ce réglage, tous les
  clients semblent venir de l'adresse du proxy et partagent les mêmes limites de débit.
- Ou bien utiliser le HTTPS intégré avec `TLS_CERT_FILE` et `TLS_KEY_FILE`.
- Avec Docker :

  ```sh
  docker build -t skopeo .
  docker run -p 3000:3000 -e TRUST_PROXY=1 -e ALLOWED_ORIGINS=https://skopeo.example.org skopeo
  ```

Toutes les variables sont décrites dans [`.env.example`](.env.example). `GET /healthz` répond
`{"status":"ok"}` pour la supervision.

Les sessions sont gardées **en mémoire** : un redémarrage les efface (le Pilote les recrée en se
reconnectant et les Scopes le rejoignent). Le serveur doit tourner en **une seule instance**.

## Sécurité

- **En-têtes** (Helmet) : CSP stricte sans `unsafe-inline` ni `unsafe-eval`, scripts et styles du
  même site uniquement, Trusted Types imposés, `frame-ancestors 'none'`, COOP/COEP/CORP,
  `Referrer-Policy: no-referrer`, `Permissions-Policy` restrictive, HSTS en production.
- **Aucune ressource externe** : polices et sons sont servis par l'application.
- **Surface minimale** : uniquement `GET`/`HEAD` côté HTTP, aucun corps de requête analysé, pages et
  fichiers servis depuis des dossiers dédiés (le code serveur n'est jamais exposé).
- **WebSocket** : contrôle de l'en-tête `Origin` (anti-détournement intersite), messages limités à
  2 Ko, débit limité par connexion, connexions limitées par adresse IP, déconnexion des clients
  muets, validation stricte de chaque message (types, bornes, clés autorisées).
- **Rôles** : seul le Pilote peut modifier les constantes. Il est authentifié par un jeton aléatoire
  de 256 bits, stocké côté serveur sous forme d'empreinte SHA-256 et comparé en temps constant.
  Une séance reste liée à ce jeton jusqu'à son expiration : aucun autre appareil ne peut la
  reprendre, même quand le Pilote est déconnecté. Sans jeton, un code inconnu est refusé (une
  séance disparue après un redémarrage n'est recréée que par son Pilote). Un Scope ne reçoit
  jamais de jeton.
- **Codes** : après 60 échecs en 5 minutes (code inconnu, Pilote occupé…), une adresse IP est
  bloquée temporairement, ce qui rend l'énumération des codes très lente. Les sessions vides
  expirent (`SESSION_TTL_MINUTES`) et leur nombre est plafonné (`MAX_SESSIONS`).
- **Navigateur** : aucun `innerHTML` (règle ESLint), le texte est toujours inséré avec
  `textContent`.

Limite assumée : un code à 4 chiffres reste facile à lire par-dessus l'épaule. Il protège une séance
de simulation, pas des données de santé réelles — l'application n'en stocke aucune.

## Architecture

```
src/
  main.js               point d'entrée, arrêt propre (SIGINT/SIGTERM)
  server.js             serveur HTTP(S) + temps réel
  app.js                Express : en-têtes de sécurité, pages, fichiers statiques
  config.js             variables d'environnement validées
  realtime/socket.js    protocole WebSocket Pilote → Scopes
  realtime/sessions.js  sessions, rôles et jetons (indépendant du transport)
  realtime/limits.js    limiteurs de débit
  shared/vitals.js      constantes et validation, partagées avec le navigateur
  shared/dinamap.js     réglages, menu et alarmes du moniteur Dinamap
views/                  pages HTML (Accueil, Pilote, Scope, Dinamap, Tutoriel, 404)
public/
  css/                  jetons du design « Vibrance Clear » + styles par page
  js/                   modules ES (sans étape de compilation)
    lib/waveforms.js    générateur ECG / pléthysmographie
    lib/trace.js        tracé balayé sur <canvas>
    lib/channel.js      client WebSocket avec reconnexion automatique
    lib/sounds.js       alarmes, carillon de fin de mesure, bip de pouls (Web Audio)
    lib/segments.js     afficheurs à 7 segments du Dinamap (SVG)
  audio/, fonts/        sons du Dinamap, polices d'Eidos
  img/tutoriel/         captures annotées du tutoriel
scripts/
  captures-tutoriel.js  refait ces captures : séance jouée dans Chrome sans fenêtre
test/                   tests unitaires, HTTP et WebSocket
```

Le protocole temps réel est documenté en tête de `src/realtime/socket.js`.

## Accessibilité et confort

- Pensé pour les tablettes de 9 pouces et plus (type Galaxy Tab A11), et adapté à tout écran :
  - **Scope** : occupe exactement la hauteur de l'écran comme un moniteur ; les grandes valeurs se
    dimensionnent d'après la place réelle de chaque voie (unités de conteneur CSS). Courbes et
    valeurs côte à côte en paysage, l'une sous l'autre en portrait ;
  - **Pilote** : deux colonnes en paysage, tailles qui suivent aussi la hauteur d'écran pour que
    tout tienne malgré la barre du navigateur ; en portrait, saturation et tension côte à côte ;
  - vérifié de 900×460 (tablette 8,7″ couchée dans le navigateur) à 1920×1000, en portrait, et
    sur téléphone (la page défile alors).
- Bouton **plein écran** (Scope et Pilote) pour masquer la barre du navigateur sur tablette.
- Zones tactiles de 44 px minimum ; appui long sur `+`/`−` pour faire défiler les valeurs.
- Écran maintenu allumé pendant la séance (Screen Wake Lock, en HTTPS).
- Préférence « réduire les animations » respectée : courbes figées, pas de clignotement.
- Boutons, interrupteurs (`role="switch"`) et alarmes (`role="alert"`) annoncés aux lecteurs d'écran.
