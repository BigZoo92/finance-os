# Audit sécurité et exploitation (2026-11-06)

Qualification opérationnelle de `alphafabric/v1` (`fa7d331`, migration 0052) : archive WAL, restauration à un instant donné, retour arrière, pile Docker de production et sécurité vérifiée sur des serveurs réels.

- **Environnement.** Uniquement des conteneurs jetables `finance-os-test-*` et des bases `finance_os_ops_*`. Aucune production, aucun push, aucun ordre.
- **Secrets.** Ceux des tests sont générés localement, jamais affichés.
- **Historique.** Une première passe a eu lieu sur une machine aujourd'hui perdue. Tout ce qui suit a été **refait sur la nouvelle machine**, sauf mention contraire.

## 1. Synthèse

| Gravité | Constat | Statut |
|---|---|---|
| **P1** | Archive WAL : segments bruts de 16 Mo et purge manuelle, qui peuvent saturer un petit VPS | **Corrigé** (`c102718`), restauration à T prouvée |
| **P1** | `migrate` hors du réseau de PostgreSQL : la pile Compose de production ne démarre pas | **Corrigé** (`22636c9`) |
| **P1** | Gestionnaire d'erreurs de l'API enregistré après les routes : 500 en texte brut avec le message d'origine, sans en-têtes ni journal | **Corrigé** (`1606fac`) |
| **P1** (conditionnel) | Le proxy `/api` relaie le `x-forwarded-for` du visiteur, clé du limiteur de connexions | **Corrigé** (`ec8973e`) |
| P2 | `/db/health` public : un visiteur démo atteint PostgreSQL | **Corrigé** (`1606fac`) |
| P2 | Rapport mensuel en démo, `?month=2026-13` : 500 | **Corrigé** (`30a8128`) : 400 |
| P2 | `attention/rebuild` : faux 200 en démo ou avec un mauvais jeton | **Corrigé** (`30a8128`) : 403 et 401 |
| P2 | Jeton de `__routes` comparé par `===` | **Corrigé** (`1606fac`) : temps constant |
| P2 | Garde de confidentialité Discord : chiffres non latins, ponctuation (`€:900`) | **Corrigé** (`9c65ea4`) |
| P2 | Hôte IBKR public avec point final (`api.ibkr.com.`) accepté | **Corrigé** (`d4ca592`) |
| P2 | Webhook ops-alerts sans délai d'expiration ; en-têtes JSON invalides recopiés dans l'erreur | **Corrigé** (`c662440`) |
| P2 | `/assets/*` et fichiers de `public/` sans en-têtes de sécurité | **Corrigé** (`ec8973e`) |
| P2 | `x-request-id` du visiteur sans borne | **Corrigé** (`ec8973e`) |
| P2 | `smoke-api.mjs` attend `/debug/ping`, supprimé : échec permanent | **Corrigé** (`1606fac`) |
| P2 | `smoke-prod.mjs` attend des routes d'API à la racine du web | **Corrigé** (`b797e2a4`) : base `https://<domaine>/api` |
| P2 | `x-request-id` de la réponse web ≠ celui transmis à l'API quand le navigateur n'en envoie pas | **Corrigé** (`87890f7`) |
| P2 | Tests sensibles à la charge (délai de 5 s de `bun test`) | **Corrigé** (`c8ae4980`) |
| P2 | `/ops/scheduler/status`, `/ops/refresh/jobs` lisibles en démo ; sessions sans état ; `PRIVATE_ACCESS_TOKEN` d'au moins 12 caractères ; coupe-circuit partagé | Acceptés (§ 5.4) |

**Aucun P0.** La frontière simulation/papier tient, et la démo n'ouvre aucune connexion à la base sur 118 routes GET.

## 2. Archive WAL (P1)

### 2.1 Correctif

**Avant.** `archive_command=test ! -f …/%f && cp %p …/%f` avec `archive_timeout=300` : une copie brute de 16 Mo à chaque bascule forcée, au plus 288 par jour (4,5 Gio), et une purge manuelle.

**Après** (`c102718`) :

1. **Compression atomique.** `f=…/%f.gz; if [ -f $$f ]; then gzip -dc $$f | cmp -s - %p; else gzip -c %p > $$f.tmp && mv $$f.tmp $$f; fi`.
   - Jamais d'écrasement.
   - Un réarchivage réussit seulement si le contenu est identique.
   - Vérifié dans l'image `postgres:16-alpine` : nouveau segment, code 0 ; reprise identique, 0 ; contenu différent, 1, archive intacte.
2. **Rétention automatique et bornée** (`bun scripts/db-backup.ts basebackup --retain=2`) :
   - vérification de la nouvelle sauvegarde de base : empreinte, décompression complète, `backup_label`, `global/pg_control`, premier segment WAL ;
   - conservation des `--retain` plus récentes ;
   - `pg_archivecleanup -x .gz` contre le segment de départ de la plus ancienne conservée (segments bruts compris) ;
   - si un label conservé est illisible, rien n'est supprimé.

   Sept tests unitaires, 11 au total dans `scripts/db-backup.test.ts`.
3. **`archive_timeout=300` conservé** : RPO de 5 minutes.
4. **`docs/operations.md`** : `restore_command` avec `gzip -dc` et repli `cp`, et contrat de rétention.

### 2.2 Mesures sous la même charge

Deux piles jetables lancent le service `postgres` de `docker-compose.prod.yml`, l'une avec l'ancienne commande, l'autre avec la nouvelle. Elles tournent côte à côte, chacune avec son volume d'archive.

Charge synthétique identique, minute par minute pendant 60 minutes (`.tmp/opsq/walbench/load2.sh`) :
- une insertion de type battement chaque minute ;
- 100 mises à jour toutes les 5 minutes ;
- un lot de 5 000 lignes toutes les 15 minutes.

| Mesure | Avant (copie brute) | Après (gzip) |
|---|---|---|
| Archive au départ (initdb, première bascule) | 2 segments, 33 554 432 octets | 2 segments, 2 474 407 octets |
| Croissance pendant la mesure (60 min de charge + 5 min pour la dernière bascule, 3 910 s) | 218 103 808 octets : 13 segments de 16 Mio | 4 270 476 octets : 13 segments, 328 Ko en moyenne (**÷ 51**) |
| Débit horaire | 191,5 Mio/h | 3,75 Mio/h |
| Projection sur 24 h à ce rythme | 4,5 Gio | 90 Mio |
| Échecs d'archivage (`pg_stat_archiver`) | 0 | 0 |
| Taille de l'archive | sans borne | WAL depuis la plus ancienne des 2 sauvegardes de base gardées |

Première passe (machine perdue), base au repos : un segment fermé par `archive_timeout` faisait 16 777 216 octets en copie brute, contre 25 901 et 16 459 octets compressé.

### 2.3 Restauration réelle à un instant T depuis l'archive compressée

Le test s'est déroulé dans la pile jetable `finance-os-test-walpitr` (Compose de production, nouvelle commande).

| Étape | Résultat |
|---|---|
| Lot A (1 000 lignes), sauvegarde n° 1 | 4 219 235 octets, vérifiée, départ au segment `…03` ; 2 segments d'avant initdb purgés |
| Lot B (2 000 lignes), sauvegarde n° 2 | 4 238 970 octets, départ au segment `…05` |
| Lot C (3 000 lignes) | **T = 2026-11-06 13:29:31.401511+00** |
| Après T | Lot D (4 000 lignes), suppression du lot A, ajout d'un segment brut de l'ancien format. Source : B=2000, C=3000, D=4000 |
| Sauvegarde n° 3 (`--retain=2`) | La n° 1 est supprimée ; 3 fichiers sont purgés (`…03` brut, `…03.gz`, `…04.gz`) ; `…05.gz` et la suite restent |
| Restauration de la n° 2 vers T | Archive montée en lecture seule, `restore_command` de la documentation. Rejoue `…05` et `…06` depuis les `.gz`, s'arrête avant la transaction 736 (13:29:34.52), se met en pause |

**État restauré : A=1000, B=2000, C=3000.** C'est exactement l'état de T : ni le lot D ni la suppression de A ne sont rejoués, et `max(at) ≤ T`. La rétention a gardé tout le WAL dont la plus ancienne sauvegarde conservée avait besoin.

## 3. Retour arrière avec migrations additives

La base `finance_os_ops_rollback` est migrée par le code de la branche : 53 migrations (0000 à 0052), 160 tables. Les images de `aae2a1c`, qui ne connaissent que 0051, tournent ensuite dessus.

| Image | Résultat |
|---|---|
| api `aae2a1c` | Saine. Smoke **24/25** : santé, version, 8 lectures démo, 2 lectures avec jeton qui restent en démo, 403 sur `kill-switch` avec jeton, connexion admin, `/auth/me`, 8 lectures admin réelles. Le **cycle de décision quotidien** avec jeton écrit un épisode dans le schéma 0052. Seul échec : 500 sur un mauvais jeton, c'est le défaut du § 5.1, corrigé en tête. |
| worker `aae2a1c` | Tourne. Battement de 14 s, contrôle de santé de l'image à 0, aucune erreur en 75 s. |
| Écriture de l'ancienne image | `graph_episode` : 1 ligne, `independence` NULL. La colonne 0052 est nullable et ignorée par l'ancien code. |
| api et worker de la branche (correctifs inclus) | Smoke 25/25, `smoke-api.mjs` 6/6, contrôle de santé du worker à 0. |

**Première passe (machine perdue, non refaite ici)** : les images de `main` (`b89dfdd`, journal 0038) servaient la base 0052, smoke 11/11. Une base créée par `main` puis migrée par la tête conservait ses données (39 → 53 migrations).

## 4. Images et pile Docker de production

| Image (`finance-os-test:*`) | Durée |
|---|---|
| api, worker `-aae2a1c` | 22 s, 11 s |
| knowledge-service, quant-service `-head` | 17 s, 64 s |
| api, worker, web `-head` (correctifs inclus) | 7 s, 5 s, 42 s |
| `pnpm docker:build:smoke` (CI, 5 cibles : web, api, worker, knowledge-service, quant-service) | réussi, 5/5, 304 s (dépendances réinstallées, `package.json` ayant changé) |

### Pile Compose de production

Pile `finance-os-test-smoke`, avec un `.env` factice (`.tmp/opsq/stack/mkstackenv.sh`).

1. **Premier essai : échec.**
   - `migrate` a échoué (`Failed query: CREATE SCHEMA IF NOT EXISTS "drizzle"`) : le service n'avait pas de réseau et ne résolvait pas `postgres`, qui n'est que sur `finance_os_internal`.
   - api, worker, web et ops-alerts sont restés à l'état `created` : la pile de production ne peut pas démarrer telle quelle.
   - Correctif `22636c9` : le service rejoint le réseau, plus `scripts/compose-topology.test.mjs`, qui échoue sur l'ancien fichier avec exactement `migrate -> postgres`.
2. **Après correctif** : `compose up --wait` code 0 en 29 s.
   - **10 services sains ou démarrés** : api, worker, web, knowledge-service, quant-service, neo4j, postgres et redis en *healthy* ; qdrant et ops-alerts *running*, sans sonde.
   - **3 services ponctuels terminés à 0** : `migrate`, `postgres-wal-archive-init`, `knowledge-service-storage-init`.

| Sonde | Résultat |
|---|---|
| web `/healthz`, `/api/health` | 200, 200 |
| `/api/db/health` sans jeton | 401 |
| `/assets/*.js` | 200, `nosniff`, `x-frame-options: DENY`, `referrer-policy`, CSP de base, `public, immutable` |
| SSR, 16 chemins | 14 pages en 200, CSP stricte, **nonce sur toutes les balises `<script>`** (8 à 10 par page), `no-store`, `vary: cookie`, aucun jeton ni nom de secret ; 16 nonces distincts ; 2 redirections 301 historiques sans contenu |
| Battement du worker | contrôle de santé à 0 |
| ops-alerts | désactivé par défaut (« monitor is idling »), 0 erreur |
| Drapeaux de la pile | `NOTIFICATION_RELAY_ENABLED`, `DECISION_CYCLE_ENABLED`, `GRAPH_PROJECTION_ENABLED`, `MARKET_LLM_CHALLENGER_ENABLED`, `AI_DECISION_NARRATIVE_ENABLED` à `false` ; `BROKER_ENVIRONMENT=simulation` |
| `smoke-api.mjs`, depuis le réseau interne | 6/6 |
| `smoke-prod.mjs`, base = web | **8/13** : 5 contrôles appellent l'API à la racine du web (`/auth/me`, `/dashboard/summary`, `/integrations/powens/*`, `/__routes`) et reçoivent 404 ; leurs versions `/api/*` réussissent. En mode admin, la connexion se fait à `/auth/login` à la racine, donc 404. |

Défaut P2, corrigé ensuite (`b797e2a4`) : `smoke-prod.mjs` supposait une bordure qui route ces chemins vers l'API, alors que la topologie documentée ne publie que le web. Sa base est désormais `https://<domaine>/api`.

## 5. Sécurité vérifiée sur serveurs réels

### 5.1 Gestion des erreurs de l'API (P1, corrigé)

- **Défaut.** Elysia n'applique un hook local qu'aux routes enregistrées après lui. Or `onError` suivait `.use(registerAppRoutes(...))`, donc aucune route applicative n'était normalisée.
- **Correctif.** Le gestionnaire est placé avant les routes. `composition-root.test.ts` épingle cet ordre, `/db/health` derrière le jeton et la comparaison à temps constant.

Même sonde sur les deux images, contre la même base :

| Sonde | `aae2a1c` | branche corrigée |
|---|---|---|
| Cycle avec un mauvais jeton | 500 texte « Invalid credentials », sans en-têtes | 401 JSON `INVALID_CREDENTIALS` |
| `report?month=2026-13` (démo) | 500 texte « Invalid Date » | 400 `INVALID_INPUT` |
| `/db/health` et `/api/db/health` sans jeton | 200, requête SQL exécutée | 401 |
| `attention/rebuild`, démo puis mauvais jeton | 200 `ok: true` | 403, puis 401 |
| `kill-switch` avec un corps invalide | 422 sans en-têtes de sécurité | 400 avec en-têtes |
| Jeton en paramètre d'URL (3 noms) | ignoré, mode démo | ignoré, mode démo |
| Bilan | **6/13** | **13/13** |

### 5.2 Proxy `/api` et identifiants de requête

Sondes réelles : image web de la branche, API factice qui affiche les en-têtes reçus.

- **En-têtes forgés.** `x-real-ip`, `forwarded` et `authorization` n'atteignent pas l'API.
- **`x-forwarded-for`.** Il est remplacé par l'adresse résolue :
  - le pair Docker `172.17.0.1`, privé, fait confiance à la dernière entrée ;
  - un pair public garde sa propre adresse, ce que couvrent les tests unitaires.
- **Identifiants de requête.** Un `x-request-id` de 200 caractères est remplacé, un identifiant simple est conservé.
- **Risque résiduel.** Un port publié et atteint par le proxy userland de Docker paraît privé. `docs/deployment.md` demande de publier `WEB_PORT` vers la bordure seulement.
- **P2, corrigé (`87890f7`).** Quand le navigateur n'envoyait pas d'identifiant, le middleware et le proxy tiraient chacun le leur : l'API journalisait l'un, la réponse portait l'autre. Le proxy reprend désormais l'identifiant du middleware. Sur l'image reconstruite, l'en-tête de la réponse égale l'identifiant reçu par l'API, avec ou sans identifiant du navigateur.

### 5.3 Isolation de la démo et frontières d'autorisation

- **Démo.**
  - L'API de la branche tourne avec `DATABASE_URL` pointé vers un écouteur TCP qui compte les connexions.
  - Les **118 routes GET** de `/__routes` sont appelées anonymement : 99 en 200, 5 en 400, 4 en 401, 7 en 403, 3 en 404.
  - Bilan : **0 connexion PostgreSQL**.
  - Contrôle positif : `/db/health` avec jeton déclenche les connexions (2 487 tentatives du pilote en 35 s) et renvoie un 500 normalisé, journalisé côté serveur.
- **Jeton privé.**
  - Il n'est accepté qu'en en-tête ; en paramètre d'URL, il est ignoré.
  - Il ne rend jamais une lecture du tableau de bord admin, et `kill-switch` avec jeton répond 403.
  - Le mode admin ne vient que du cookie de session signé.
- **Routes AlphaFabric.** Intelligence, graphe, simulation, exécution papier, santé de production et rapport ont été vérifiés par le smoke du § 3 : lectures démo, lectures admin réelles après connexion, 403 pour les mutations sans session.

### 5.4 Constats acceptés

- **`/ops/scheduler/status` et `/ops/refresh/jobs`.** Crons, drapeaux et noms de verrous, sans donnée financière, sans secret, sans entrée/sortie. La page ops de la démo les lit.
- **Sessions sans état.** La déconnexion efface seulement le cookie.
- **`PRIVATE_ACCESS_TOKEN`.** Au moins 12 caractères ; 32 sont recommandés.
- **Coupe-circuit.** Partagé entre simulation et papier, réarmable par l'admin.
- **Branches `triggerSource: 'internal'`.** Mortes dans `valuation.ts` et `derived-recompute.ts`, sans effet.

### 5.5 Courtier : frontière simulation/papier

84 tests du paquet et des tentatives de contournement : elles ont toutes échoué.

| Tentative | Pourquoi elle échoue |
|---|---|
| `BROKER_ENVIRONMENT=live` ou `real`, en majuscules ou non | Ramené à `simulation` ; la pile tourne en `simulation` |
| Compte réel `U…` | Seul `^DU\d+$` est accepté, revérifié avant chaque appel |
| Transtypage vers `environment: 'live'` | Refusé par la garde, l'exécuteur et l'intention |
| Garde imitée | Refusée (`WeakSet`) |
| Ligne modifiée en base | Contrainte `CHECK` et empreinte recalculée |
| Champs ajoutés à la requête | L'autorisation doit avoir exactement les clés attendues |
| Visiteur démo ou jeton seul | 403 |
| Confirmation automatique des invites IBKR | Liste de réponses autorisées vide |
| Hôte public avec point final | Refusé depuis `d4ca592` |

**Aucun adaptateur réel n'existe** (`LIVE_ADAPTER_EXISTS = false`) et aucune route ne soumet d'ordre.

### 5.6 Discord et relais de notifications

- **Relais.** Désactivé par défaut, comme vérifié dans la pile. La garde s'applique avant chaque envoi.
- **Garde.** Les dix contournements trouvés sont maintenant refusés (`٩٠٠ €`, `۹۰۰ EUR`, `€ ९००`, `১২০k`, `€:900`, `EUR: 900`, `900 *€*`, `**900** €`, `900   €`, `900 · EUR`). Tous les gabarits passent toujours.
- **Ops-alerts.** Le webhook expire désormais après `ALERTS_HTTP_TIMEOUT_MS`, et une valeur d'en-têtes invalide n'est plus recopiée.
- **Analyse des secrets.** `node scripts/check-secrets.mjs` : 0 constat.

## 6. Tests sensibles à la charge (P2, corrigé en `c8ae4980`)

Plusieurs tests lourds en calcul tournent près du délai de 5 s de `bun test` :
- performance du moteur de régime ;
- walk-forward des prévisions : de 1,1 à 1,6 s au repos ;
- canaris de fuite.

| Contexte | Résultat |
|---|---|
| Au repos | Tous réussis : les 574 tests du moteur en 15 s ; les suites de cette branche (§ 7) |
| Construction d'image en parallèle (`aae2a1c`) | 571/574 : 3 délais dépassés (7,8 s, 10,9 s et 5,7 s) |
| Charge forte (`moon ci` en 18 min 32 s, 4 agents) | Délais dépassés dans finance-engine (24), api (45), worker (5) et web (4 fichiers) |
| Suite web sous charge, deux passes | 4, puis 7 échecs ; 744/744 seule |

**Recommandation.** Donner un `--timeout` explicite aux fichiers lourds, ou séparer les tests de performance. Ce sont de faux échecs de CI, pas des régressions.

## 7. Commandes et résultats (cette machine)

Suites des paquets touchés, avec un délai de 30 s par test, sur la branche corrigée :

| Commande | Résultat |
|---|---|
| `bun test --timeout 30000` (apps/api) | 939 réussis, 30 ignorés (sans base), 0 échec |
| `bun test --timeout 30000` (apps/worker) | 352 réussis, 31 ignorés, 0 échec |
| `bun test --timeout 30000` (packages/broker) | 84 réussis |
| `vitest run --testTimeout 30000` (apps/web) | 750/750 |
| `node --test infra/docker/ops-alerts/monitor.test.mjs` | 12/12 |
| `bun test scripts/db-backup.test.ts` | 11/11 |
| `pnpm test` (outillage racine, avec `compose-topology`) | 40/40 |
| `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm env:check:parity`, `pnpm docs:check`, `pnpm docker:check` | réussis |
| `pnpm ci:gate security`, `ssr-privacy`, `operations` | réussis |
| `node scripts/check-secrets.mjs` | 0 constat |

**Scripts de qualification** (non versionnés, sous `.tmp/opsq/`) :
- WAL : `walbench/load2.sh`, `walbench/pitr.sh`, `walbench/archive-semantics.sh` ;
- retour arrière : `rollback/mkenv.sh`, `run-api.sh`, `run-worker.sh`, `smoke-routes.mjs` ;
- pile : `stack/stack-smoke.sh`, `stack/smoke-in-network.sh` ;
- sondes : `fix-probe.mjs`, `demo-isolation.mjs` avec `db-sink.mjs`, `proxy-probe.mjs` avec `echo-api.mjs`, `ssr-audit.mjs`.

## 8. Non exécuté, ou laissé en place

- **E2E admin Playwright.** Fait ensuite (`a5c32d0f`) : `e2e/admin-live.spec.ts` passe sur une pile jetable.
- **Dérive de `smoke-prod.mjs`** (§ 4) : corrigée ensuite (`b797e2a4`), prouvée sur une pile locale, pas encore contre la production.
- **Objets jetables à supprimer à la main.** Le hook de cette session interdit `docker rm` et `docker network rm` :
  - le conteneur arrêté `finance-os-test-walpitr-restore` ;
  - les volumes `finance-os-test-walpitr-restore-data` et `finance-os-test-walpitr_postgres_wal_archive` ;
  - le réseau `finance-os-test-ops-net`.
  - cinq images sans étiquette laissées par `pnpm docker:build:smoke` : la suppression (`docker rmi`) a été refusée par le classifieur de cette session.

  Les piles Compose ont été arrêtées avec `down -v`.
