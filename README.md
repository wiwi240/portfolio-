# Portfolio William Mahi

## Objectif du projet

Ce dépôt contient un portfolio personnel construit comme une petite application web complète, pas comme une simple page statique.

Le vrai besoin résolu est double :

- présenter clairement le profil, la stack et les projets ;
- offrir un point de contact via une API dédiée ;
- permettre au propriétaire de suivre les demandes, rendez-vous et statistiques depuis une zone d'administration privée (`/admin`).

Le scope reste volontairement simple. C'est un bon choix pour un portfolio : l'objectif n'est pas de démontrer une architecture complexe, mais une base lisible, maintenable et crédible.

## Ce que contient réellement le projet

Le projet est organisé comme un workspace `pnpm` avec deux responsabilités séparées :

- un front-end React + TypeScript + Vite ;
- un back-end Node.js + Express pour les routes API.

Cette séparation est pertinente. Pour un portfolio avec formulaire de contact, mélanger toute la logique dans le front aurait été plus rapide à court terme, mais moins propre dès qu'il faut gérer validation, stockage, sécurité minimale et déploiement.

## Stack technique observée

### Front-end

- React 19 (avec React Compiler via `babel-plugin-react-compiler`), TypeScript 6, Vite 8
- Pas de bibliothèque de routage : le routage est maison, dans `src/App.tsx` et `src/site.ts`
- Tailwind CSS v4 (plugin `@tailwindcss/vite`), `clsx` et `tailwind-merge` pour les classes
- Composants UI maison, `@radix-ui/react-checkbox` pour l'accessibilité des cases à cocher
- Animation et défilement : `motion`, `lenis` (défilement fluide)
- Icônes : `lucide-react`, `react-icons`
- Qualité : ESLint 10 (`typescript-eslint`, `react-hooks`, `react-refresh`)

### Back-end

- Node.js 24.x, Express 5 (CommonJS)
- PostgreSQL via `pg` (hébergé sur Neon, région Francfort)
- `google-auth-library` : vérification du jeton Google pour la connexion admin
- `pdfkit` : génération du PDF de synthèse d'une demande
- `dotenv` : variables d'environnement en local
- Email de notification via l'API Resend (appel HTTP direct, sans SDK, facultatif)
- Tests : runner natif `node --test`, `node-mocks-http`

### Outillage et déploiement

- Gestionnaire de paquets : `pnpm` 10 (workspace avec le dossier `backend`)
- Local : `concurrently` lance Vite et `nodemon` ensemble (`pnpm dev`)
- Déploiement : Vercel (front statique + fonctions serverless dans `api/`, région `fra1`)

Point important : le projet déclare Node `24.x`. C'est cohérent si ton environnement et ton hébergeur suivent cette version. Sinon, c'est un point de compatibilité à surveiller.

## Architecture

### 1. Front-end

Le front vit dans `src/`.

Responsabilités principales :

- `src/App.tsx` : routage côté client (FR `/projets`, `/a-propos` (À propos et expertises ; `/expertises` y redirige vers `#expertises`), `/contact`, `/configurateur`, `/faq` et pages légales ; EN sous `/en/...`), métadonnées par page, thème clair/sombre ;
- `src/site.ts` : table des chemins FR/EN. Toute nouvelle page doit aussi être ajoutée dans `vercel.json` (rewrites) et `public/sitemap.xml` ;
- `src/data/` : contenus (`portfolio-content.ts`), parcours et services (`services.ts`, `home-guide.ts`), options du configurateur (`project-configurator.ts`) et envoi d'une demande (`project-submit.ts`) ;
- `src/components/` : pages et sections (accueil, guide de projet, configurateur, timeline, pages légales) ;
- `src/components/ui/` : composants de présentation et effets visuels ;
- `src/lib/` : utilitaires front (défilement fluide, effets de page) ;
- `src/assets/` : ressources statiques.

Le front utilise un alias `@` qui pointe vers `src`. C'est un bon compromis : il simplifie les imports sans introduire de couche d'abstraction inutile.

### 2. Back-end

Le back vit dans `backend/src/index.js`.

Responsabilités observées :

- initialisation Express ;
- chargement des variables d'environnement ;
- configuration CORS avec liste d'origines autorisées ;
- validation du payload du formulaire de contact ;
- limitation simple du nombre de requêtes ;
- stockage des messages ;
- route de santé ;
- gestion des erreurs et des routes inconnues.

Le back expose principalement :

Routes publiques :

- `GET /api/health` : état de l'API et de la base
- `POST /api/contact` : formulaire de contact et demandes du guide
- `GET /api/slots` et `POST /api/appointments` : prise de rendez-vous (page `/rendez-vous`, sans connexion), avec choix du type de rendez-vous
- `POST /api/appointments/manage` : déplacer ou annuler un rendez-vous depuis le lien signé reçu par email (page `/rendez-vous/gerer#<jeton>`)
- `GET /api/cron/reminders` : rappel la veille, appelé une fois par jour par Vercel Cron avec `Authorization: Bearer <CRON_SECRET>`
- `POST /api/events` : évènements anonymes d'entonnoir (statistiques internes)

Routes d'authentification (`/api/auth/*`) : `config`, `me`, `google`, `logout`. Même chose pour les clients sous `/api/client/auth/*`.

Routes de l'espace client (`/api/client/*`, session client obligatoire) : vue d'ensemble, actions sur ses rendez-vous (voir, déplacer, annuler, fichier `.ics`), téléchargement de ses documents et du PDF de ses demandes, messagerie.

Routes d'administration (`/api/admin/*`, session propriétaire obligatoire) : demandes (liste, export CSV, modification, suppression, brouillon, PDF de synthèse), purge, rendez-vous (création, déplacement, annulation, suppression, lien vers une demande, lien visio), échanges avec les clients (messages, documents, effacement des données d'une adresse), paramètres, statistiques et santé.

Le code est réparti entre `backend/src/index.js` (contact, authentification, demandes), `backend/src/admin-extras.js` (évènements, paramètres, statistiques, santé), `backend/src/appointments.js` (rendez-vous, lien de gestion, rappels), `backend/src/client-area.js` (espace client, documents, messages), `backend/src/calendar.js` (créneaux, fuseau de Paris, fichiers `.ics`), `backend/src/mailer.js` (emails Resend), `backend/src/request-insights.js` et `backend/src/project-pdf.js`.

Le guide de projet de l’accueil (voir `docs/guide-projet.md`) utilise `POST /api/contact` avec `kind: "project"`. L’API valide les réponses structurées, construit elle-même une synthèse lisible, puis enregistre la synthèse dans `contact_messages.message` et les réponses dans `contact_messages.project_data`. Les demandes se récupèrent depuis cette table. Si `RESEND_API_KEY` et `CONTACT_NOTIFY_TO` sont définies, un email est envoyé à chaque demande (réponse directe possible vers le client) ; un échec d’envoi ne bloque jamais la demande.

### 3. Zone d'administration

La page `/admin` (`src/components/admin-*.tsx`) est réservée au propriétaire. Sections : demandes, pipeline, contacts, messages, rendez-vous, statistiques, paramètres.

- Connexion Google : le jeton d'identité est vérifié côté serveur avec un nonce serveur lié au jeton, et seul `ADMIN_EMAIL` obtient une session ;
- session par cookie signé `SameSite=Strict` ; les écritures marquées `cross-site` par le navigateur sont refusées ;
- un lien « Admin » flottant n'apparaît sur le site public que si le serveur confirme la session (`/api/auth/me`) ; un indice local évite toute requête supplémentaire pour les visiteurs ordinaires ;
- les statistiques sont des compteurs internes anonymes (table `site_events`, sans cookie ni IP), sans service d'analytics externe ;
- le brouillon de proposition laisse les prix « à compléter » : il n'y a pas de tarification automatique ;
- l'édition des contenus du site depuis l'admin n'existe pas volontairement.

### 4. Rendez-vous et espace client

- Tarif (interne pour l'instant, la page publique n'affiche que « 1er devis gratuit ») : premier rendez-vous offert par adresse email (s'il est annulé, le suivant redevient offert), puis prix au prorata du TJM (380 € par jour de 7 h par défaut, soit 27 € les 30 min), arrondi à l'euro et figé à la réservation. TJM, heures par jour et offre réglables dans l'admin ; le prix d'un rendez-vous reste modifiable à la main. Aucun paiement en ligne : la facturation se fait à part.
- Les disponibilités se règlent dans l'admin : jours et horaires, types de rendez-vous (durée propre à chacun), battement entre deux rendez-vous, jours bloqués, créneaux bloqués sur une partie de journée, confirmation automatique ou manuelle, lien de visio par défaut.
- Les écritures de rendez-vous passent par un verrou Postgres (`pg_advisory_xact_lock`) : deux réservations simultanées ne peuvent pas se chevaucher.
- Le client reçoit un email à la réservation, à la confirmation, au déplacement, à l'annulation et la veille, avec l'invitation d'agenda `.ics` et un lien pour déplacer ou annuler. Ce lien est signé (HMAC avec `SESSION_SECRET`) : rien de secret n'est stocké en base, et le jeton reste dans le fragment d'URL (`#`), donc hors des journaux serveur.
- L'espace client (`/espace-client`) utilise la même mise en page que l'admin. Connexion Google (n'importe quel compte à l'adresse vérifiée) ; le client ne voit que ce qui est lié à cette adresse : demandes et leur avancement (sans notes ni montants), rendez-vous, documents, messages. Le cookie `wm_client` est distinct du cookie admin, et la portée inscrite dans la charge signée empêche de les échanger.
- Les documents (3 Mo maximum, PDF, images, TXT, DOCX, XLSX, ZIP, avec vérification des premiers octets) sont stockés en base (`client_documents`, `BYTEA`).

### 5. Adaptation Vercel

Le dossier `api/` sert de point d'entrée pour Vercel et redirige vers l'application Express existante. `vercel.json` réécrit `/api/(.*)` vers cette fonction (sans cette règle, les chemins imbriqués comme `/api/admin/*` renvoient une 404 Vercel). Les fonctions s'exécutent en `fra1`, près de la base Neon.

L'idée est saine : tu gardes une seule logique métier dans le backend, et tu exposes cette logique via Vercel sans dupliquer les routes.

## Fonctionnement du stockage

Le comportement du back dépend de la présence de `DATABASE_URL`.

En local, si la base n'est pas configurée :

- le serveur continue à fonctionner ;
- les messages de contact sont stockés en mémoire ;
- les données sont donc temporaires.

En production :

- les fonctions API initialisent la base avant de traiter une demande ;
- sans `DATABASE_URL` ou si la base est indisponible, l’API répond avec une erreur et n’annonce pas de réception ;
- les demandes ne sont jamais stockées uniquement en mémoire.

C'est une bonne décision produit. Un portfolio peut tolérer un fallback mémoire en développement, mais pas en production si le formulaire de contact a une vraie valeur.

## Sécurité et robustesse déjà présentes

Le backend inclut plusieurs garde-fous utiles :

- validation stricte du nom et de l'email (pas d'injection `mailto` ni d'en-têtes) ;
- champ piège (honeypot) caché sur les formulaires ;
- limite de taille sur le JSON entrant, JSON mal formé refusé en 400 ;
- rate limiting partagé via la base (table `rate_limits`), y compris pour les connexions refusées journalisées ;
- au plus 2 rendez-vous à venir par adresse email ;
- restriction des origines autorisées ;
- désactivation du header `x-powered-by` ;
- route de health check ;
- tests backend ciblés sur les fonctions critiques ;
- en-têtes de sécurité Vercel : HSTS, `nosniff`, `Referrer-Policy`, et sur `/admin` anti-framing, `noindex` et `no-store`.

La Content-Security-Policy est encore en mode `Report-Only` : elle passera en mode bloquant une fois la console confirmée sans violation.

Ce n'est pas une sécurité "complète", mais pour un MVP de portfolio c'est un niveau raisonnable. Vouloir beaucoup plus sans besoin réel serait du sur-engineering.

## Structure du dépôt

### Racine du projet utile

- `package.json` : scripts du front principal et orchestration locale ;
- `pnpm-workspace.yaml` : déclare le package `backend` dans le workspace ;
- `vercel.json` : build, région, rewrites, en-têtes de sécurité (installation avec `--frozen-lockfile`) ;
- `vite.config.ts` : config Vite, alias `@`, proxy `/api` vers le backend local.

### Dossiers importants

- `src/` : application front
- `backend/` : API Express
- `api/` : points d'entrée serveur pour Vercel (`index.js` et `[...route].js`)
- `public/` : assets publics
- `maquette/` : éléments de maquette / exploration visuelle
- `docs/` : offres (`offres-parcours.md`), guide de projet (`guide-projet.md`), design system et notes de travail
- `verification/` : captures de contrôle visuel

## Lancement en local

Le script principal `pnpm dev` démarre :

- le front Vite ;
- le backend Express.

Le front tourne sur `localhost:5173` et le proxy Vite redirige les appels `/api` vers `localhost:4000`.

Autrement dit :

- en développement, le navigateur parle au front Vite ;
- Vite relaie les appels API au backend ;
- en production Vercel, l'entrée passe par les fonctions du dossier `api/`.

Cette séparation est claire et adaptée au projet.

## Variables d'environnement à connaître

Celles visibles dans le code sont :

- `NODE_ENV`
- `PORT`
- `CLIENT_ORIGIN`
- `VERCEL_URL`
- `VERCEL_PROJECT_PRODUCTION_URL`
- `DATABASE_URL`
- `PGSSLMODE` (`require` en production)
- `ADMIN_EMAIL` : seule adresse autorisée à ouvrir une session admin
- `GOOGLE_CLIENT_ID` : identifiant OAuth pour la connexion Google
- `SESSION_SECRET` : secret de signature des sessions (32 caractères minimum)
- `CONTACT_RATE_LIMIT_WINDOW_MS`
- `CONTACT_RATE_LIMIT_MAX`
- `RESEND_API_KEY`, `CONTACT_NOTIFY_TO`, `CONTACT_NOTIFY_FROM` (facultatives : email de notification à chaque demande via Resend ; sans les deux premières, aucun email n’est envoyé). Les emails aux clients exigent en plus `CONTACT_NOTIFY_FROM` sur un domaine vérifié dans Resend : l'expéditeur de test ne délivre qu'au titulaire du compte.
- `SITE_URL` : adresse publique utilisée dans les liens des emails (ex. `https://www.williammahi.dev`) ; à défaut, `VERCEL_PROJECT_PRODUCTION_URL`
- `CRON_SECRET` : active le rappel de la veille ; Vercel l'envoie automatiquement à `/api/cron/reminders` (planifié dans `vercel.json`, tous les jours à 16 h UTC)

Pour l'admin, `ADMIN_EMAIL`, `GOOGLE_CLIENT_ID` et `SESSION_SECRET` sont tous nécessaires ; s'il en manque un, la connexion est désactivée. L'espace client utilise `GOOGLE_CLIENT_ID` et `SESSION_SECRET` ; l'écran de consentement OAuth doit être publié (« En production ») dans Google Cloud, sinon seuls les comptes de test peuvent se connecter. Les variables d'environnement Vercel ne s'appliquent qu'aux nouveaux déploiements : redéployer après chaque changement, puis vérifier que `/api/health` renvoie `"database":"connected"`.

Point de rigueur : si tu ajoutes un jour un fichier d'exemple d'environnement, il devra refléter exactement cette liste, pas une version partielle ou théorique.

## Tests

Le backend contient `backend/src/index.test.js` et `backend/src/project-request.test.js` et `backend/src/admin-extras.test.js` (93 tests au total), plus `api/index.test.mjs` pour la fonction Vercel et `src/components/admin-api.test.mjs` pour le client admin. Lancer avec `node --test --test-force-exit` depuis `backend/`, car une connexion à la base reste ouverte après les tests.

Les tests de données du guide se lancent avec `node --test src/data/project-configurator.test.mjs`.

Leur rôle actuel est pertinent :

- vérifier la normalisation des entrées ;
- valider les règles du formulaire ;
- tester la logique de rate limiting ;
- contrôler une partie du comportement HTTP.

Pour ce type de projet, c'est le bon niveau de test à prioriser. Tester agressivement les animations du front aurait moins de valeur que sécuriser les règles du formulaire et de l'API.

## Limites actuelles à garder en tête

- Une partie du rendu des pages reste concentrée dans `src/App.tsx` ; les données ont déjà été extraites dans `src/data/`.
- La CSP reste en `Report-Only`.
- Le projet déclare Node 24.x : vérifier que le réglage Vercel correspond.
- Le fallback mémoire du backend ne doit pas être considéré comme une solution de production.
- La présence de deux points d'entrée dans `api/` mérite de rester cohérente avec la stratégie de déploiement, sinon cela devient vite du bruit structurel.

## Priorités raisonnables pour la suite

Si tu veux faire évoluer ce projet proprement, les priorités les plus rationnelles sont :

1. stabiliser la documentation d'environnement et de déploiement ;
2. isoler les contenus du portfolio si `App.tsx` continue à grossir ;
3. vérifier le flux complet du formulaire de contact en conditions de production ;
4. éviter d'ajouter de la complexité visuelle ou technique sans bénéfice clair pour l'utilisateur.

## Résumé

Ce projet est une base de portfolio full-stack légère mais sérieuse :

- front moderne et lisible ;
- backend simple avec de vrais garde-fous ;
- adaptation propre au déploiement Vercel ;
- scope global encore maîtrisé.

Le point positif principal n'est pas l'originalité technique. C'est la cohérence de l'ensemble. Pour un portfolio, c'est plus important.
