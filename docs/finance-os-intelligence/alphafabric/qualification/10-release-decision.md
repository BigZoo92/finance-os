# Décision de mise en production AlphaFabric (2026-11-06)

Ce document conclut la qualification. Il s'appuie sur :

- la [matrice de preuves](00-evidence-matrix.md) ;
- les rapports [01](01-data-path.md) à [09](09-vps-and-rollout.md) ;
- [`SETUP_REQUIRED.md`](../../../../SETUP_REQUIRED.md).

Rien n'a été déployé et aucun ordre n'a été transmis. Le trading réel n'est pas activé et n'est pas activable : il exigerait une nouvelle autorisation écrite, distincte, explicite et limitée.

## 1. Verdict

| Cible | Décision | Pourquoi |
|---|---|---|
| **Staging privé en lecture seule** (étape 1 de [09](09-vps-and-rollout.md)) | **GO** | CI complet vert. Retour arrière prouvé (image d'avant la migration 0052 sur la base migrée). Pile Compose de production saine après correctif. Sauvegarde et restauration à un instant donné prouvées. Aucune fuite. Aucune fausse promotion possible au-delà de 5 % en famille. Le conseiller s'abstient visiblement là où il ne sait pas. |
| **Production : déployer le code, fonctions AlphaFabric éteintes** | **GO conditionnel** | Les correctifs de sécurité et d'exploitation (archive WAL, réseau de `migrate`, proxy, erreurs de l'API) profitent aussi à la production. Les migrations 0047 à 0052 sont additives. **Condition :** un déploiement et un retour arrière répétés d'abord sur le staging Dokploy réel. La pile Compose locale a montré qu'un défaut de réseau peut empêcher tout démarrage, et Dokploy n'a pas été essayé. |
| **Production : activer le conseiller** (`DECISION_META_ENGINE_ENABLED`, cycle de décision, prévisions) | **NO-GO** | **Données :** couverture ETF PEA et CTO à 0/13, faute d'historique. **Foyer :** aucune position réelle n'a été lue. **Preuves :** aucune prévision résolue (registre repris le 2026-11-06). **Sauvegardes :** aucune restauration sur un hôte séparé. Les critères de sortie du staging ([09](09-vps-and-rollout.md), étape 1) ne sont pas remplis. |
| **Notifications Discord** (relais) | **NO-GO** | Webhooks par canal absents. Il faut une semaine de notifications journalisées, non envoyées et relues. |
| **Paper, live** | Hors périmètre | Paper : seulement avec la clé d'autorisation du propriétaire. Live : jamais sans nouvelle autorisation écrite. |

## 2. Défauts

### P0 : aucun

Aucun défaut ne permet de transmettre un ordre, de déplacer de l'argent, d'exposer un secret ou une donnée privée, ou de présenter une simulation comme une preuve.

### P1 corrigés pendant la qualification

| # | Défaut | Correctif | Preuve |
|---|---|---|---|
| 1 | Une prévision promue était présentée comme un **alpha démontré** | `270c500` : statut distinct (`forecastStatus`) dans le contrat, l'API, la page Performance et le rapport mensuel | Tests API, contrat et web |
| 2 | **Fausses promotions non maîtrisées en famille** : somme des α à 0,267 ; le test intermédiaire rejetait au-delà du nominal | `f69deaf` : registre d'α et e-process à bornes de perte prévisibles comme seul chemin | Étude sous H0 : catalogue à 17,1 % → 0,13 % [0,07 ; 0,26]. Registre réel : somme 0,0233 ([02](02-promotion-gates.md)) |
| 3 | Contrôle de fuite **codé en dur** à « aucune fuite » | `a017006` : sonde à chaque cycle | Cycle réel du 2026-11-06 : 160 prévisions recalculées, 0 fautif ; un challenger tricheur est rejeté |
| 4 | Seuil de décision fondé sur la seule erreur Monte Carlo : **plus de simulations suffisaient à faire agir** | Méta-moteur 2.0, règle robuste ([03](03-decision-robustness.md)) | Grille d'invariance : 0/5 → 5/5 avant, 0/5 à toute taille après |
| 5 | Indépendance des sources comptée par domaine avant promotion d'une affirmation | `b1aea3f` | Tests ; promotion toujours désactivée ([05](05-temporal-graph.md)) |
| 6 | 5 dépôts SEC sur 131 **datés publics trop tôt**, ce qui peut créer une fuite vers les prévisions | `26b52b9`, `4b40ac9` | Rejeu sur données réelles : 0 version publique anticipée |
| 7 | Archive WAL brute, sans purge : 4,5 Gio par jour sous la charge synthétique de mesure | `c102718` : compression atomique, purge après sauvegarde vérifiée | Même charge : 51 fois moins d'octets (90 Mio par jour) ; restauration à T exacte ([07](07-security-ops-audit.md)) |
| 8 | `migrate` hors du réseau de PostgreSQL : **la pile de production ne démarre pas** | `22636c9` et un test de topologie | `compose up` sain en 29 s |
| 9 | Gestionnaire d'erreurs de l'API enregistré après les routes : 500 en texte brut avec le message d'origine | `1606fac` | Pile réelle |
| 10 | Le proxy relayait le `x-forwarded-for` du visiteur, clé du limiteur de connexions (si le port web est joignable directement) | `ec8973e` ; `WEB_PORT` à publier vers la bordure seulement | Tests du proxy |

### Bloquants ouverts (pas des défauts de code)

| # | Bloquant | Qui le lève |
|---|---|---|
| B1 | Historique des ETF : M0 exige 2 ans, l'offre EODHD gratuite en donne 1 | Le propriétaire (abonnement Historian, [01](01-data-path.md)) |
| B2 | Positions réelles du foyer jamais lues : aucune décision n'est vérifiée sur de vraies données | Le staging, branché sur le ledger réel |
| B3 | Aucune résolution prospective ; le cycle doit tourner chaque jour | Le worker du staging (`FORECASTS_ENABLED=true`) |
| B4 | Restauration à un instant donné sur un hôte séparé, copie hors site | Le propriétaire (serveur, stockage) |
| B5 | Déploiement et retour arrière jamais répétés sur Dokploy | Le premier déploiement de staging |

### P2 ouverts

- **Tests sensibles à la charge. Corrigé (`c8ae4980`).** Plafond explicite de 30 s par test pour le moteur de régime, le walk-forward et les canaris de fuite. Le budget de performance du régime (2 s) se mesure en temps CPU. Sous 30 boucles actives sur 10 cœurs, les trois fichiers passent.
- **`smoke-prod.mjs`. Corrigé (`b797e2a4`).** `pnpm smoke:prod --base https://<domaine>/api` fonctionne de bout en bout, connexion admin comprise (en-tête `Origin` exigé par la garde CSRF). Prouvé sur une pile locale jetable : démo 9/9, admin 9/9. Pas encore lancé contre la production.
- **Gate de stratégie. Câblé (`25eff058`).** Le cycle quotidien du worker appelle `evaluateStrategyPromotion` pour chaque stratégie inscrite. Aucune source de preuves prospectives nettes de coûts n'existe encore : une stratégie inscrite attend sans verdict. La preuve de performance indique `NO_STRATEGY_REGISTERED`. Seul un PROMOTE prospectif dont les contrôles nets de frais, d'impôts et de coûts doublés passent vaut alpha net.
- **Puissance réduite par le contrôle en famille.** À l'horizon 30 jours, pour un avantage de 0,043, la puissance tombe de 31 % à 7 % dans l'emplacement 1. C'est le prix d'une erreur de type I maîtrisée.
- **Promotion d'affirmations désactivée.** Les nouvelles captées avant la migration 0052 ne pourront jamais compter, par conception.
- **Planificateur GraphRAG par modèle.** Il commet une erreur affirmée sur 10 questions réservées.
- **Textes et instantanés. Corrigés (`3634e8bd`, `2d535a98`).** Les explications du cœur n'ont plus de points-virgules, et un test le garantit. Les instantanés visuels sont régénérés après revue des écarts avec `main`. La page Performance entre dans la matrice.
- **E2E admin réel (`a5c32d0f`).** `e2e/admin-live.spec.ts`, sur option, se connecte vraiment et parcourt 22 routes admin. Il passe sur une pile jetable.
- **Services externes.** OpenAI répond HTTP 429 (quota). Python 3.14 tourne en local contre 3.12 épinglé, sans écart observé ; les images utilisent la version épinglée.
- **Acceptés** ([07](07-security-ops-audit.md), § 5.4) : `/ops/*` lisible en démo, sessions sans état, jeton privé d'au moins 12 caractères, coupe-circuit partagé.

## 3. Reproductibilité

Voir [06](06-reproducibility.md). Le rejeu complet du workflow CI (validate, integration, e2e-smoke) passe sur l'arbre final, sur une machine neuve. L'outillage y est aux versions épinglées et l'installation prend 32 s. Les images Docker sont construites (5/5) et la pile Compose de production démarre saine.

## 4. Données et configuration

La liste complète est dans [`SETUP_REQUIRED.md`](../../../../SETUP_REQUIRED.md). Elle donne, pour chaque élément, son utilité, son coût, la variable attendue, la procédure et le test de validation.

Au premier déploiement :

1. Sauvegarder, vérifier et copier hors site la base de production.
2. Laisser `migrate` appliquer les migrations 0047 à 0052.
3. `bun scripts/graph-projection.ts rebuild` une fois (projecteur en version 2).
4. Publier `WEB_PORT` vers la bordure seulement, par exemple `127.0.0.1:3000`.
5. Régler les drapeaux de l'étape 1 de [09](09-vps-and-rollout.md).

## 5. Budget VPS, déploiement par étapes, retour arrière

Voir [09](09-vps-and-rollout.md) : 8 Go de RAM, 4 vCPU, 80 Go de SSD. L'archive WAL corrigée pèse environ 90 Mio par jour au lieu de 4,5 Gio. Le retour arrière commence par couper les drapeaux, puis l'image précédente s'exécute sur la base migrée (prouvé : api et worker d'avant 0052 sains). Aucune migration destructive.

## 6. Tableau de bord d'acceptation

`ACCEPTANCE_DATABASE_URL=… bun scripts/qualification/acceptance-report.ts` mesure :

- couverture et fraîcheur des données ;
- calibration de M0 ;
- fuites ;
- fausses promotions ;
- alpha ;
- regret de décision ;
- performance shadow ;
- coûts.

Chaque mesure reçoit un statut OK, ATTENTE ou ÉCHEC. ATTENTE ne vaut jamais réussite.

Sur le registre de recherche, le 2026-11-06, le résultat est **OK 6 · ATTENTE 5 · ÉCHEC 5**. Les 5 échecs portent sur la couverture et la fraîcheur des ETF, et sur la profondeur d'une crypto (EURC, 414 séances).

## 7. Ce que seul le propriétaire peut faire

1. **Connecter GitHub** sur la nouvelle machine (`gh auth login`), pour que le travail soit poussé.
2. **Décider de l'abonnement EODHD Historian** (199,90 €/an). Sans lui, le conseiller s'abstient sur les ETF.
3. **Ouvrir un staging** sur le VPS, avec les drapeaux de l'étape 1, et une copie hors site des sauvegardes.
4. **Régénérer le webhook d'alertes**, partagé une fois en clair dans une conversation.
5. **Relire la page Investissements** sur les vraies positions, une fois le staging branché sur le ledger.
