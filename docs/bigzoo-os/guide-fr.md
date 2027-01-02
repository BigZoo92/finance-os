# BigZoo-OS : guide opérateur (FR)

Guide pas à pas pour le propriétaire. Toutes les commandes partent de la racine du dépôt (`finance-os/`), sauf mention `cwd`. Chaque commande citée existe dans `package.json`, un `moon.yml` ou un README du dépôt au 2026-12-07 (branche `feat/bigzoo-os-grand-transformation`, après cbdf877d, vérifié contre le code intégré le 2026-12-10). Les pages officielles citées ont été relues le 2026-12-07.

Règles qui valent pour tout le guide :

- ne jamais coller un secret (token, clé, mot de passe, webhook) dans un ticket, un commit, un prompt, une capture ou un chat ; on le saisit uniquement dans `.env` local (jamais commité) ou dans les variables Dokploy ;
- ne jamais lancer `cat .env` ni afficher la configuration résolue ; `pnpm env:check` valide sans rien afficher ;
- aucun service payant n'est activé par défaut, et aucune action ci-dessous n'en active un sans le dire.

## 1. Lancement local

### 1.1 Infrastructure et applications

Prérequis : Docker Compose v2, Node 24 (`.nvmrc`), pnpm 11 (`packageManager`), Bun 1.4 (`.bun-version`). Go et Rust seulement pour le collecteur et chess-core (§5).

```sh
pnpm install --frozen-lockfile
test -f .env || cp .env.example .env     # ne jamais écraser un .env existant
pnpm env:check                            # valide sans afficher de valeur
pnpm infra:up                             # PostgreSQL, Redis, Neo4j, Qdrant, services Python
pnpm db:migrate                           # applique le journal jusqu'à 0058
pnpm db:seed:intelligence                 # idempotent, nécessaire au système de décision Finance
pnpm dev:apps                             # API :3001, worker, web :3000
```

Résultat attendu : `pnpm db:migrate` se termine sans erreur ; `pnpm dev:apps` affiche les trois processus. Les adresses de `.env` doivent viser l'hôte (`localhost:54322` pour PostgreSQL), voir [Local development](../local-dev.md).

Vérification : `pnpm infra:ps` (conteneurs `healthy`), puis `http://localhost:3000/healthz`.

Retour arrière : `pnpm infra:down` (garde les volumes).

### 1.2 Où ouvrir quoi

Toujours `http://localhost:3000` (pas `127.0.0.1` : le cookie de session est lié à l'hôte).

| URL | Visiteur sans session | Propriétaire connecté |
|---|---|---|
| `/` | hub BigZoo-OS, quatre domaines | idem avec les signaux propriétaire |
| `/finance` et les routes Finance | démo déterministe, badges `Mode démo` et `Données fictives` | données réelles |
| `/maison` | démo déterministe, mêmes badges | données Enedis, ou `Non configuré` sans token |
| `/rift` | vitrine synthétique (`Showcase#BZOO`) ou données publiées, étiquetées | idem plus `/rift/reglages` |
| `/chess` | vitrine synthétique (`ivoire_lab`) ou données publiées, étiquetées | idem plus `/chess/reglages`, journal privé |
| `/login` | connexion propriétaire | |

### 1.3 Connexion propriétaire

```sh
pnpm auth:hash-b64        # saisir le mot de passe à l'invite, jamais en argument
```

Copier la ligne `AUTH_ADMIN_PASSWORD_HASH_B64=…` dans `.env` (avec `AUTH_ADMIN_EMAIL`), relancer `pnpm dev:apps`, se connecter sur `/login`. Vérification : le badge `Mode démo` disparaît de `/finance`. Sécurité : le hash seul est stocké ; ne jamais committer `.env`.

### 1.4 Jeu de démonstration

Il n'existe pas de sélecteur de jeu de démo. Finance et Maison servent un jeu fixe et déterministe à tout visiteur. Rift et Chess servent la vitrine synthétique tant que la publication propriétaire est coupée. Aucun paramètre d'URL, en-tête ou stockage navigateur ne change la portée (choisie par le serveur, [ADR 002](adr/002-server-derived-access-scopes.md)).

### 1.5 Vitrine publique en sécurité

1. Laisser la publication coupée (défaut). Les visiteurs voient la vitrine synthétique, étiquetée `Données de démonstration`.
2. Avant d'activer : en propriétaire, prévisualiser ce qu'un visiteur verrait (`GET /api/rift/owner/publication/preview`, page `/rift/reglages`).
3. RIFT//OS : ne publier que des données collectées avec une clé Riot **production** approuvée. Une clé développement ou personnelle ne peut pas servir un produit public ([portail Riot](https://developer.riotgames.com/docs/portal)). Le code l'impose : `PUT /api/rift/owner/publication` avec `enabled: true` répond 409 `RIFT_PRODUCTION_KEY_REQUIRED` tant que la dernière collecte Riot n'a pas utilisé une clé `production` (`RIOT_API_KEY_TYPE=production`). L'activation enregistre une fois `rift_owner_settings.production_key_since` (début de cette collecte) : les visiteurs ne voient que les données récupérées à partir de cette date, avec des horodatages réduits au jour UTC, des durées en minutes entières et des identifiants de match opaques ([Operations](../operations.md#rift-publication-rules)).
4. CHESS LAB : publier depuis `/chess/reglages` ; le journal privé et les réglages ne sont jamais publiés.
5. Couper : même bascule ; les visiteurs retombent sur la vitrine.

## 2. Renommer le dépôt GitHub en `bigzoo-os`

Référence : [rename-plan.md](rename-plan.md). Doc GitHub relue le 2026-12-07 : https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository

Déjà fait dans la branche : rebrand visible (titre, manifest, shell, login, README, `DESIGN.md`) et défaut `VITE_APP_TITLE` à BigZoo-OS dans `release.yml` et `docker-compose.prod.yml` (f95e7a9a). Rien n'a été renommé hors du dépôt.

Avant :

- [ ] dernier `CI gate` vert sur `main`, release taguée connue (pour rollback) ;
- [ ] noter `GHCR_IMAGE_NAME`, `DOKPLOY_COMPOSE_ID`, l'URL publique, `POWENS_REDIRECT_URI_PROD` (sans les afficher en clair ailleurs) ;
- [ ] ne jamais recréer ensuite un dépôt sous l'ancien nom : les redirections cesseraient.

Étapes :

1. GitHub, Settings, General : renommer en `bigzoo-os`. GitHub redirige le web et `git clone/fetch/push` de l'ancienne URL.
2. Sur chaque clone : `git remote set-url origin <nouvelle URL>` puis `git fetch`. Attendu : aucune erreur.
3. Variable de dépôt `VITE_APP_TITLE` : la mettre à `BigZoo-OS` ou la supprimer.
4. Secrets et variables Actions : ils restent attachés au dépôt renommé, rien à faire. Workflows : aucun n'utilise `github.repository`, rien à changer.
5. Images GHCR (`<GHCR_IMAGE_NAME>-web`, `-api`, `-worker`, `-knowledge-service`, `-quant-service`, `-ops-alerts`, `-collector`) : les garder. La doc GitHub ne dit pas qu'un paquet suit le renommage (non vérifié) ; le nom vient de `GHCR_IMAGE_NAME`, pas du nom du dépôt. Renommer seulement plus tard : nouvelle valeur `GHCR_IMAGE_NAME`, une release, puis la liste de `.github/workflows/ghcr-cleanup.yml` (qui n'inclut pas encore `-collector`).
6. Dokploy : ne jamais changer le nom de projet Compose (`finance-os-prod`) ni `DOKPLOY_COMPOSE_ID` : les volumes sont préfixés par ce nom, un nouveau nom démarre sur une base vide. Seul le nom affiché peut changer.
7. Hôte public et callbacks (optionnel) : nouvel enregistrement DNS et hôte proxy, puis `environment.url` de `release.yml`, `SMOKE_BASE_URL`, `APP_URL`, `WEB_URL`, `WEB_ORIGIN`. Powens : enregistrer la nouvelle redirect URI dans la console Powens **avant** de changer `POWENS_REDIRECT_URI_PROD` ; garder l'ancienne jusqu'à un callback réussi.

Après :

- [ ] CI suivante verte ; `git fetch` OK sur chaque clone ;
- [ ] si hôte changé : login, callback Powens, `pnpm smoke:prod --base https://<nouvel hôte>/api`, alertes ops reçues.

Retour arrière : renommer à nouveau (redirections conservées) ; remettre les anciennes valeurs de variables ; `GHCR_IMAGE_NAME` d'origine et redéploiement du tag précédent.

## 3. Enedis et Linky avec Conso API (Maison)

Sources relues le 2026-12-07 : https://conso.boris.sh/ , https://conso.boris.sh/documentation/ , https://conso.boris.sh/migration-2026 , https://conso.boris.sh/blocage-ip . Détails techniques : [PROVIDERS.md](../../packages/home/PROVIDERS.md).

1. **Compte** : un compte particulier Enedis sur lequel le compteur Linky est rattaché.
2. **Consentement** : sur https://conso.boris.sh/ , suivre « donner votre accord » : connexion à l'espace Enedis, accord de partage des données. Le site remet un token personnel. Si l'accord échoue, révoquer l'ancien accès Conso API sur la page Enedis « partage de mes données avec des tiers », puis recommencer.
3. **Token et PRM** : le token est un JWT valable environ 3 ans (1094 jours selon le code de Conso API ; la page d'accueil ne donne pas de durée). Le PRM (14 chiffres) figure sur la facture ou l'espace Enedis. Les deux sont des secrets serveur.
4. **Où les mettre** : en local, dans `.env` (`HOME_CONSO_API_TOKEN`, `HOME_CONSO_API_PRM`) ; en production, dans les variables Dokploy du service worker. Jamais dans un ticket, un chat ou le navigateur. L'API web ne reçoit ni l'un ni l'autre.
5. **Test** : relancer le worker (`pnpm dev:apps`), se connecter, ouvrir `/maison`. Attendu : état `Configuré`, puis consommation de la veille après le prochain passage (la donnée du jour J arrive vers 08:00 à J+1). Le bouton d'actualisation manuelle respecte un délai de 1 h (`HOME_MANUAL_REFRESH_COOLDOWN_SECONDS`).
6. **Historique** : le premier passage récupère 730 jours (`HOME_BACKFILL_DAYS`, max 1095) en tranches de 180 jours espacées de 1,5 s, environ cinq appels, une seule fois.
7. **Courbe de charge** (optionnel) : activer la collecte horaire dans l'espace Enedis, puis `HOME_LOAD_CURVE_ENABLED=true`. Sans activation côté Enedis : `no_data_found`. Aucune page Enedis officielle sur ce réglage n'a pu être lue le 2026-12-07 (l'espace client ne s'affiche qu'avec JavaScript).
8. **Expiration et révocation** : un token expiré ou un accord révoqué met Maison en `auth_required` et arrête la planification jusqu'à action du propriétaire. Renouveler l'accord, remplacer le token, relancer le worker.
9. **Tarifs** : saisis par le propriétaire (`POST /api/home/tariffs`) ; les coûts affichés sont des estimations, jamais une facture.
10. **Surveillance** : `/maison` (état et fraîcheur), `/sante` quand `RELIABILITY_ENABLED=true`. Budget de fraîcheur Enedis : 54 h.

Quotas : partagés entre tous les utilisateurs de Conso API (5 requêtes/s, 10 000/h). Un usage abusif (boucles, relances quand la donnée n'est pas publiée) bloque l'IP sous 12 h, parfois pour des mois, sans déblocage manuel. Ne jamais lancer de boucle de test ; une actualisation manuelle par jour suffit.

Sécurité : pas de scraping, pas de contournement du consentement. Retour arrière : `HOME_ENERGY_SYNC_ENABLED=false` ou retirer le token ; révoquer l'accord côté Enedis si besoin.

## 4. Riot (RIFT//OS)

Sources relues le 2026-12-07 : https://developer.riotgames.com/docs/portal , https://developer.riotgames.com/policies/general (mise à jour du 29 mai 2025), https://developer.riotgames.com/docs/lol , https://developer.riotgames.com/apis .

1. **Compte développeur** : se connecter sur https://developer.riotgames.com avec un compte Riot. Une clé de développement est créée automatiquement ; elle se désactive toutes les 24 h et n'est pas faite pour un usage public.
2. **Types de clés** :
   - développement : tests seulement, 24 h ;
   - personnelle : enregistrement d'un produit avec une description détaillée, sans vérification ; 20 requêtes/s et 100 par 2 min par région ; interdit pour un produit public, alpha ou bêta ouverte comprises ;
   - production : enregistrement, vérification, revue par Developer Relations, en général un prototype fonctionnel ; départ à 500 requêtes par 10 s et 30 000 par 10 min par région ; une clé par produit.
3. **Enregistrement du produit** : décrire RIFT//OS (analyse post-partie personnelle, vitrine publique). La page portail ne mentionne ni politique de confidentialité, ni conditions d'utilisation, ni fichier de vérification : vérifier ce que le formulaire demande au moment de l'envoi.
4. **Mentions légales** : la phrase « isn't endorsed by Riot Games » doit être visible des joueurs ; elle figure sur `/rift` et `/rift/legal`. Interdits : calculateurs de MMR ou d'ELO, désanonymisation, avantage en jeu, analyse de joueurs masqués par le jeu.
5. **Clé dans le collecteur seulement** : `RIOT_API_KEY` et `RIOT_API_KEY_TYPE` (`development`, `personal` ou `production`) dans `.env` local ou les variables Dokploy du service `collector`. Jamais côté API, worker ou web.
6. **Riot ID** : en propriétaire, `/rift/reglages` (route `PUT /api/rift/owner/target`) : `gameName`, `tagLine`, plateforme (`EUW1`, `NA1`, `KR`…), `enabled`. La région de routage (`europe`, `americas`, `asia`, `sea`) se déduit de la plateforme.
7. **Activer** : `COLLECTOR_ENABLED=true` (et `COLLECTOR_RIOT_ENABLED` laissé à `true`), puis `RIFT_NORMALIZER_ENABLED=true` sur le worker.
8. **Limites** : le collecteur suit les en-têtes `X-App-Rate-Limit` et `Retry-After`, part des limites d'une clé personnelle, budget de 250 requêtes par passage toutes les 6 h. Un 401/403 arrête le passage (clé expirée).
9. **Public avant approbation** : uniquement la vitrine synthétique. Les données collectées avec une clé développement ou personnelle restent privées ; l'API refuse d'activer la publication RIFT//OS avant une collecte avec une clé production.

Non vérifié : les chemins exacts des endpoints utilisés par le collecteur ont été écrits de mémoire (la page de référence est rendue en JavaScript) ; les contrôler sur https://developer.riotgames.com/apis avant le premier passage réel.

Retour arrière : `COLLECTOR_RIOT_ENABLED=false`, retirer la clé, redémarrer le collecteur ; couper la publication.

## 5. Chess.com (CHESS LAB)

Sources relues le 2026-12-07 : https://www.chess.com/news/view/published-data-api , https://support.chess.com/en/articles/9650547-what-is-the-pubapi-and-how-do-i-use-it , https://www.chess.com/legal/fair-play (mise à jour du 25 mars 2026), https://stockfishchess.org/download/ .

1. **Nom d'utilisateur** : en propriétaire, `/chess/reglages` (route `PUT /api/chess/owner/settings`) : `chesscomUsername`, `syncEnabled: true`, fuseau horaire.
2. **Collecteur** : `CHESSCOM_CONTACT` (adresse opérateur, mise dans le User-Agent comme le demande Chess.com) et `COLLECTOR_ENABLED=true`. Sans `CHESSCOM_CONTACT`, Chess.com reste inactif.
3. **Étiquette PubAPI** : requêtes en série seulement (le parallèle peut recevoir 429), User-Agent identifiable avec contact, revalidation `If-None-Match`/`If-Modified-Since`. Données rafraîchies au plus toutes les 12 à 24 h : jamais présentées comme du temps réel. Mention obligatoire : produit non affilié à Chess.com.
4. **Essai local du collecteur** (cwd `apps/collector`, base locale migrée) :

   ```sh
   DATABASE_URL=postgres://<user>:<password>@localhost:54322/<db> COLLECTOR_ENABLED=true CHESSCOM_CONTACT=<adresse> go run ./cmd/collector run --once --provider chesscom
   ```

   Attendu : code de sortie 0 et une ligne `collector run finished` avec `status` `ok`. Taper la commande soi-même : ne pas coller l'URL avec mot de passe dans un ticket.
5. **Moteur** : chess-core (cwd `crates/chess-core`) se construit avec `cargo build --release --locked`. Stockfish 19 se télécharge sur https://stockfishchess.org/download/ (binaires Linux `universal`). Puis `CHESS_CORE_BIN=<chemin>/target/release/chess-core` et `CHESS_ENGINE_PATH=<chemin>/stockfish` pour le worker.
6. **Image worker** : elle contient chess-core et Stockfish 19 (`infra/docker/Dockerfile`, `infra/docker/chess/`) sous `/opt/chess/bin/chess-core` et `/opt/chess/stockfish/stockfish` ; le Compose y pointe par défaut (`CHESS_CORE_BIN`, `CHESS_ENGINE_PATH`). Aucune construction locale n'est nécessaire en production.
7. **`CHESS_ANALYSIS_ENABLED`** : interrupteur de l'analyse moteur, `false` par défaut (`packages/env/src/chess.ts`, transmis au worker par le Compose). Il faut `true` et les deux chemins pour que le pipeline démarre. Pour couper : `false` puis redémarrer le worker.
8. **Budget CPU** : un thread moteur, 16 Mo de hash, au plus 60 s d'analyse toutes les 5 min, délai de 5 min par tâche. Mesurer le worker après activation avant d'augmenter quoi que ce soit.
9. **Publication** : `/chess/reglages`. Le journal privé (`/api/chess/owner/journal`) et l'entraînement restent propriétaires.
10. **Fair play** : pas de moteur, d'outil d'analyse ou de table de finales pendant une partie en direct ou en différé ; pas d'analyse automatique d'une partie en cours. CHESS LAB n'analyse que des parties terminées et n'accepte aucune position arbitraire d'un visiteur. La politique Chess.com ne parle pas explicitement de l'analyse de parties terminées.
11. **Sans moteur ou sans données** : sans binaires, le pipeline est désactivé (journal du worker : `chess scheduler disabled`), les parties importées restent sans analyse ; sans nom d'utilisateur, rien n'est collecté ; les visiteurs voient la vitrine.

Licence : Stockfish est GPL-3.0, exécuté comme processus séparé. L'image worker inclut `Copying.txt` et `SOURCE.txt`, qui renvoie aux sources du tag `sf_19` ([notices](../third-party-notices.md)).

Retour arrière : `COLLECTOR_CHESSCOM_ENABLED=false`, retirer les chemins moteur, couper la publication.

## 6. Discord et Codex

### 6.1 Discord

Le webhook existant `#finance-system` (`DISCORD_WEBHOOK_SYSTEM_URL`) est réutilisé ; aucun nouveau webhook. Détails : [reliability.md](reliability.md#discord).

1. **Essai à blanc** (sans base, sans réseau) :

   ```sh
   bun infra/repair/dry-run.ts
   bun test packages/integrations/src/e2e.test.ts
   ```

   Attendu (vérifié le 2026-12-07) : quatre notices `dry_run` et un fichier `infra/repair/outbox/discord.jsonl` (ignoré par git) ; 8 tests passés.
2. **Dry run réel** : `RELIABILITY_ENABLED=true` sur l'API et le worker, `RELIABILITY_DISCORD_MODE` non défini. Les notices sont enregistrées (`delivery = dry_run`) et visibles sur `/sante`, rien n'est envoyé.
3. **Passage en direct** : `RELIABILITY_DISCORD_MODE=live` et `NOTIFICATION_RELAY_ENABLED=true` (relais existant, avec ses limites et son filtre de confidentialité).
4. **Bruit** : P2 enregistré sans annonce ; au plus 4 notices par fournisseur et par heure (`RELIABILITY_NOTICE_CAP_PER_HOUR`) ; réouverture silencieuse sous 6 h. Discord renvoie 429 avec `retry_after` quand on dépasse ses limites (https://docs.discord.com/developers/topics/rate-limits).
5. Retour arrière : retirer `RELIABILITY_DISCORD_MODE` (retour au dry run) ou `NOTIFICATION_RELAY_ENABLED=false`.

### 6.2 Codex

| Mode | Ce qui se passe | Coût | Automatique |
|---|---|---|---|
| A (défaut) | tâche Markdown et JSON prête à coller dans Codex (`GET /api/ops/reliability/repairs/<id>/task`) | aucun | préparation automatique, exécution manuelle |
| B | `codex exec` local sur la machine du propriétaire, `REPAIR_MODE_B_ENABLED=true`, refusé en CI et en conteneur | inclus dans l'abonnement ChatGPT, dans ses limites | lancé à la main |
| C | API payante, `REPAIR_MODE_C_ENABLED=true` plus clé et budgets explicites | facturé au token | jamais par défaut |

Sources relues le 2026-12-07 : https://learn.chatgpt.com/docs/pricing (« API-key sessions use separate API pricing, not your ChatGPT allowance »), https://learn.chatgpt.com/docs/auth/ci-cd-auth (clé API recommandée en CI ; `auth.json` ChatGPT seulement sur un runner privé de confiance, jamais pour un dépôt public), https://learn.chatgpt.com/docs/non-interactive-mode (`codex exec`, `--sandbox workspace-write`, `--json`, `--output-last-message`, prompt sur stdin avec `-`).

Jamais automatique : merge, push, déploiement. Au mieux une tentative devient `merge_eligible`. Coupe-circuit : `REPAIR_KILL_SWITCH=true`, « Tout arrêter » sur `/sante`, ou `POST /api/ops/reliability/kill-switch` ; mode C seul : portée `mode:C`. Test de réparation synthétique : `bun infra/repair/dry-run.ts` ; contrôle d'un diff : `bun infra/repair/gate.ts <diff> <provider>`.

## 7. Déploiement en production

À faire par le propriétaire. Rien n'a été poussé ni déployé par les agents.

1. **Sauvegarde vérifiée** (sur l'hôte, voir [Operations](../operations.md#backup-and-verified-restore)) :

   ```sh
   bun scripts/db-backup.ts backup --container=<conteneur postgres> --database=finance_os --user=finance_os --out=<dossier hors dépôt> --record
   bun scripts/db-backup.ts verify --container=<conteneur postgres> --user=finance_os --dump=<fichier>.dump --record
   ```

   Attendu : `verify` réussi. Ne pas continuer sans.
2. **Contrôles avant release** (local) :

   ```sh
   pnpm check:ci
   pnpm env:check:parity
   pnpm docker:check
   pnpm docker:build:smoke
   node docs/bigzoo-os/graphs/generate.mjs --check
   ```

   `pnpm check:bundle-budget` (après un build web) applique des budgets par route (`apps/web/bundle-budget.json` : shell, core, finance, maison, rift, chess).
3. **CI et release** : merge sur `main` ; le `CI gate` exige `validate`, `integration`, `e2e-smoke`, `docker-build-smoke`, `ops-alerts-go`, `collector-go`, `chess-core`. La release publie sept images et met à jour `APP_IMAGE_TAG` dans Dokploy.
4. **Migrations** : le service `migrate` applique 0054 → 0055 → 0056 → 0057 → 0058 en une fois, avant l'API : 0054 à 0058 créent des tables ; 0059 ajoute `rift_owner_settings.public_id_salt` et 0060 `production_key_since` (colonnes nullables).
5. **Variables Dokploy** : Dokploy écrit les variables dans un `.env` à côté du Compose, référencé par `${VAR}` (https://docs.dokploy.com/docs/core/docker-compose). Ajouter les nouvelles variables nécessaires (§3 à §6) ; laisser tous les interrupteurs à leur défaut pour ce premier déploiement. Le Compose transmet déjà au worker `RIFT_NORMALIZER_ENABLED`, `CHESS_ANALYSIS_ENABLED`, `CHESS_CORE_BIN` et `CHESS_ENGINE_PATH` (valeurs par défaut sûres) ; `COLLECTOR_DATABASE_URL` (rôle PostgreSQL à privilèges réduits, [Deployment](../deployment.md)) est facultatif et retombe sur `DATABASE_URL`.
6. **Vérification visiteur** (navigation privée) : `/`, `/finance` et `/maison` avec badges démo, `/rift` et `/chess` avec la vitrine étiquetée, aucune donnée privée.
7. **Vérification propriétaire** : login, `/finance` sans badge démo, `/maison` (`Non configuré` ou données), `/rift/reglages`, `/chess/reglages`, `/sante`.
8. **Smoke** :

   ```sh
   pnpm smoke:prod --base https://<hôte>/api
   ```

   Identifiants via l'environnement (`SMOKE_ADMIN_EMAIL`, `SMOKE_ADMIN_PASSWORD` ou `SMOKE_SESSION_COOKIE`), jamais en argument. Le smoke ne couvre pas encore Maison, Rift ni Chess : les vérifier à la main (étapes 6 et 7).
9. **Activation contrôlée**, une étape par jour, en surveillant `/sante` et les journaux :
   1. `COLLECTOR_ENABLED=true` avec Data Dragon seul (`COLLECTOR_CHESSCOM_ENABLED=false`, `COLLECTOR_RIOT_ENABLED=false`) ; attendu `/readyz` et `run:last` `ok` ;
   2. Chess.com (`CHESSCOM_CONTACT`, nom d'utilisateur), puis Riot (clé, Riot ID) ;
   3. `RIFT_NORMALIZER_ENABLED=true` ;
   4. `CHESS_ANALYSIS_ENABLED=true` (les binaires sont déjà dans l'image worker) ;
   5. `RELIABILITY_ENABLED=true` en dry run, puis Discord en direct ;
   6. **publication Rift** : seulement avec une clé Riot production, `RIOT_API_KEY_TYPE=production` et une collecte réussie. Après la migration 0060, une publication activée avant elle n'a plus de borne et sert la vitrine : la réactiver en propriétaire (bascule de `/rift/reglages`, ou `PUT /api/rift/owner/publication` avec `{"enabled": true}`), puis contrôler `/rift` en navigation privée.
10. **Retour arrière** : couper les interrupteurs, remettre l'ancien `APP_IMAGE_TAG` dans Dokploy et redéployer ; garder les nouvelles tables (l'ancienne release les ignore). Restaurer la sauvegarde seulement si l'intégrité est en doute, en acceptant de perdre les écritures depuis.

## 8. Reste à faire, risques, état

### Actions manuelles et blocages externes

- Approbation d'une clé Riot production (bloquant pour toute donnée Riot publique).
- Consentement Enedis et token Conso API ; activation de la collecte horaire si la courbe de charge est voulue.
- Variables des nouveaux domaines dans `.env.example` : non vérifié (lecture refusée dans cette session).
- Chemins Riot à contrôler avant le premier appel réel.
- Renommage GitHub et éventuel nouvel hôte : §2.

### Coûts possibles (aucun activé)

- Codex mode C (API au token) : désactivé, budgets à zéro.
- Codex mode B : inclus dans un abonnement ChatGPT existant, local seulement.
- Conso API, Chess.com PubAPI, Data Dragon : gratuits ; Riot : gratuit, soumis à approbation.
- Ressources VPS : collecteur limité à 0,25 CPU et 192 Mio ; analyse moteur à mesurer.

### Risques résiduels

- La barrière de publication Rift se fie à `RIOT_API_KEY_TYPE`, déclaré par l'opérateur et non vérifié auprès de Riot.
- Blocage IP Conso API en cas d'abus : aucun retour arrière possible côté fournisseur.
- Migrations jamais appliquées à un vrai PostgreSQL dans cette session (le job CI `integration` le fait).
- La revue sécurité indépendante (Q-06) n'a pas encore validé les portées d'accès (P-07).

### État par niveau

| Niveau | État au 2026-12-07 |
|---|---|
| Local, démo et vitrines | tests unitaires et e2e des domaines passés par les agents ; vérification visuelle CHESS LAB à 390 px (Playwright) |
| Synthétique | vitrines Rift et Chess, essai à blanc fiabilité (`bun infra/repair/dry-run.ts`, vérifié) |
| Avec identifiants | non vérifié : aucun appel réel à Conso API, Riot ou Chess.com |
| Staging | non vérifié : pas de Docker ni de PostgreSQL sur la machine des agents |
| Production | non déployé ; rien n'a été poussé |

Non vérifié par l'auteur de ce guide : lancement complet `pnpm dev:apps` avec infrastructure Docker, collecteur contre une vraie base, construction des images, déploiement Dokploy.
