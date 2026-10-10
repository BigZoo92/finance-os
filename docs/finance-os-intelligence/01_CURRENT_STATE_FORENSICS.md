# 01 — Forensique de l'état actuel

> **Étude Finance-OS Intelligence** · rédigée le 2026-10-10 · base de code : branche `modernization/v1`, commit `8dc6ebe` (avant le correctif de sécurité de cette étude) · statut : **étude — proposition, pas un contrat durable**. Les guides maintenus (`docs/architecture.md`, `docs/advisor.md`…) restent la référence opérationnelle.

## 0. Méthode, conventions et limites

**Étiquettes.**
- **[VERIFIED]** : observé directement dans le code, la configuration, un test ou une exécution. Chaque constat porte un chemin, un symbole et, quand c'est utile, une ligne au commit `8dc6ebe`.
- **[INFERRED]** : déduction forte à partir du code, sans exécution qui la démontre.
- **[PROPOSED]** : n'existe pas ; proposition de cette étude (rares dans ce document).

**Ce qui a été fait.**
- Lecture du code par l'auteur et par trois agents d'exploration en lecture seule (sous-systèmes IA, données et ingestion, produit/API/tests), avec citations fichier:ligne. Un échantillon d'une trentaine de constats à fort impact a été re-vérifié par l'auteur ; ils sont signalés « re-vérifié ».
- Exécutions non destructives : reproduction en mémoire des routes d'API avec de faux cas d'usage (fuite SSR), matrice d'autorisation avec la vraie couche d'authentification, script d'évals (`scripts/run-evals.ts`), tests ciblés web/API/env, benchmark local de moteurs de graphe (voir `04` et `02`).
- Recherche externe : neuf agents de recherche (sources datées, registre dans `02`).

**Ce qui n'a pas été fait.** Aucun accès aux données de production (`.env` illisible par le sandbox, aucun identifiant de base) : les volumes réels, les taux de remplissage et la qualité effective des données ne sont **pas mesurés**. Pas de Docker ni de port local : ni PostgreSQL, ni Neo4j, ni l'application complète n'ont tourné. Les suites Python n'ont pas pu être lancées (interpréteur des environnements virtuels dans un chemin interdit). Les numéros de ligne renvoient au commit `8dc6ebe`.

## 1. Synthèse : ce qu'est Finance-OS aujourd'hui

Finance-OS est un **cockpit financier personnel bien outillé** (agrégation bancaire Powens, IBKR Flex et Binance en lecture seule, valorisation, dépenses, objectifs, Radar de marché, chat), doté d'un « Advisor » qui est **essentiellement un moteur de règles fixes habillé de narration LLM**. Il ne produit **aucune prévision mesurable**, ne garde **pas d'historique point-in-time** de la plupart de ses données, n'a **pas de référentiel d'instruments**, **pas de lots fiscaux**, **pas de sauvegarde**, et sa boucle « d'apprentissage » **n'apprend rien** : elle écrit des artefacts que rien ne relit.

Douze constats structurants :

1. **Toute la recommandation est déterministe** : six règles fixes avec des confiances codées en dur (0,66 à 0,84) — `packages/finance-engine/src/recommendations/generate-advisor-recommendations.ts:53,102,140,182,223,263` [VERIFIED, re-vérifié]. Les LLM ne font que narrer le brief, ajuster une confiance (−0,5…+0,2), reclasser des transactions et répondre au chat.
2. **Deux systèmes de recommandation disjoints** (`ai_recommendation` et `advisor_investment_recommendation`) et **trois concepts « d'hypothèse »** sans lien entre eux [VERIFIED].
3. **Les achats du plan d'investissement sont toujours bloqués** : la table de prix lue par le moteur (`asset_price_snapshot`) n'a aucun écrivain — `createPriceSnapshotRepository` (`apps/api/src/routes/dashboard/repositories/valuation-repositories.ts:5`) n'est jamais appelé [VERIFIED, re-vérifié].
4. **La notation des résultats est défectueuse** : horizon `long_term` converti en `1d` (`investment-strategy-engine.ts:1608`), revues J7/J30 bloquées par un filtre `status = 'open'` (`investment-strategy-repository.ts:314`), prix de benchmark codé à `null` (`investment-strategy-use-cases.ts:2159,2169`) [VERIFIED, re-vérifié].
5. **La « probabilité » calibrée n'en est pas une** : c'est un score de qualité des données borné à [0,5 ; 0,9] ; le Brier calculé dessus ne mesure rien de prédictif [VERIFIED].
6. **Le post-mortem LLM ne peut jamais s'exécuter** : il sélectionne `ai_recommendation.expires_at <= now`, champ que le seul écrivain ne renseigne jamais (`create-dashboard-advisor-use-cases.ts:315`, `expiresAt: null`) [VERIFIED, re-vérifié].
7. **La macro affichée a des décennies** : FRED est interrogé avec `sort_order=asc&limit=80` sans date de début (`apps/api/src/routes/dashboard/services/fetch-live-market-data.ts:296-301`), ce qui renvoie les 80 plus anciennes observations (UNRATE 1948→1954) [VERIFIED, re-vérifié ; comportement confirmé par la documentation FRED, `02` PIT-11].
8. **L'historique est majoritairement écrasé** (transactions, positions, macro, barres OHLCV, cotations) : impossible de reconstituer « ce que le système savait à T » [VERIFIED].
9. **Le graphe de connaissances est un prototype en mémoire** (BM25 + vecteurs de hachage à 256 dimensions) avec des miroirs Neo4j/Qdrant, désactivé par défaut en production [VERIFIED].
10. **« Flash » est un placeholder d'interface** (`ADVISOR_FLASH_SUPPORTED = false`) ; aucune alerte d'investissement n'existe ; les seules notifications sont des alertes d'infrastructure au format Discord [VERIFIED].
11. **Fuite de données privées vers les visiteurs anonymes** (stratégie et dernier plan sérialisés dans le HTML de `/ia`) : confirmée puis **corrigée dans cette étude** (section 13) [VERIFIED].
12. **En production par défaut, presque rien ne tourne automatiquement** : seule l'ingestion de news toutes les 4 h est active ; advisor quotidien, intelligence quotidienne et post-mortem sont désactivés, et l'API n'appelle ni le knowledge-service ni le quant-service dans `docker-compose.prod.yml` [VERIFIED, re-vérifié]. Leurs conteneurs, ainsi que Neo4j et Qdrant, démarrent pourtant, et le knowledge-service se reconstruit au démarrage [VERIFIED par la relecture des preuves].

## 2. Architecture d'exécution

```mermaid
flowchart LR
  B["Navigateur"] --> W["apps/web<br/>TanStack Start SSR + proxy /api"]
  W -->|"API_INTERNAL_URL"| A["apps/api<br/>Elysia, routes dashboard/ops"]
  A --> P[("PostgreSQL 16<br/>89 tables")]
  A --> R[("Redis 7<br/>files, verrous, compteurs")]
  K["apps/worker<br/>1 consommateur BLPOP + planificateurs"] -->|"POST internes"| A
  K --> P
  K --> R
  A -.->|"désactivé par défaut"| G["knowledge-service (Python)<br/>BM25 + vecteurs de hachage"]
  A -.->|"désactivé par défaut"| Q["quant-service (Python)<br/>backtests"]
  G -.-> N[("Neo4j 5 Community<br/>miroir")]
  G -.-> V[("Qdrant<br/>miroir")]
  K --> X["Fournisseurs en lecture seule<br/>Powens, IBKR Flex, Binance, EODHD,<br/>Twelve Data, FRED, BCE, GDELT, SEC, X"]
  A --> X
  A --> L["OpenAI / Anthropic"]
  O["ops-alerts"] -->|"webhook format Discord"| D["Discord"]
```

| Service | Rôle réel | État par défaut en production | Preuve |
|---|---|---|---|
| `apps/web` | SSR, proxy `/api`, interface | actif | `docker-compose.prod.yml` (service `web`) [VERIFIED] |
| `apps/api` | toutes les routes, cas d'usage, appels LLM, ingestion news/marchés déclenchée | actif | `apps/api/src/index.ts`, `routes/dashboard/router.ts:398-577` [VERIFIED] |
| `apps/worker` | un consommateur Redis pour Powens et investissements externes ; planificateurs qui POSTent vers l'API | actif, mais presque tous les planificateurs coupés | `apps/worker/src/index.ts:1596-1654`, compose L500-581 [VERIFIED] |
| `knowledge-service` | graphe dérivé en mémoire + miroirs | `KNOWLEDGE_SERVICE_ENABLED=false` côté API | compose (service `api`) [VERIFIED, re-vérifié] |
| `quant-service` | 5 stratégies techniques, walk-forward sans optimisation | `QUANT_SERVICE_ENABLED=false` | compose (service `api`) [VERIFIED, re-vérifié] |
| `neo4j`, `qdrant` | miroirs en écriture du knowledge-service | démarrés (2 Go et 768 Mo de limite) | compose L14-112 [VERIFIED] |
| `ops-alerts` | sondes 5xx, santé, heartbeat, disque ; webhook | `ALERTS_ENABLED=false` par défaut | `infra/docker/ops-alerts/monitor.mjs` [VERIFIED] |

**Budget mémoire du VPS (~7,6 Go)** — limites Compose [VERIFIED] : web 256 Mo, api 1 280 Mo, worker 1 024 Mo, ops-alerts 256 Mo, knowledge 512 Mo, quant 512 Mo, **neo4j 2 048 Mo**, qdrant 768 Mo, postgres 1 024 Mo, redis 256 Mo. **La somme des limites atteint 7 936 Mo, au-delà de la RAM de l'hôte**, avant même Dokploy, Traefik et le système [VERIFIED, somme des limites ; consommation réelle non mesurée]. Neo4j est sous le minimum de production documenté par l'éditeur (8 Go sur site, `02` KG-09) alors qu'il ne sert que de miroir.

## 3. Données : schéma, sémantique d'écriture, vérité point-in-time

### 3.1 Inventaire

39 migrations (`packages/db/drizzle/0000` → `0038`), 89 tables [VERIFIED]. 13 migrations n'ont pas de snapshot drizzle et les horodatages du journal ne sont pas monotones (0010 > 0011) : risque faible mais réel de migration sautée sur une base arrêtée entre les deux [VERIFIED, `packages/db/drizzle/meta/_journal.json`]. Les clés primaires sont des `integer` (plafond 2³¹) [VERIFIED].

| Domaine | Tables principales | Sémantique d'écriture |
|---|---|---|
| Banque (Powens) | `powens_connection`, `financial_account`, `transaction`, `provider_raw_import` | **upsert** : solde écrasé, montant/date/libellé des transactions écrasés, payload brut écrasé [VERIFIED, worker `index.ts:675-834`] |
| Actifs unifiés | `asset`, `investment_position` | **upsert** ; actifs manuels supprimés physiquement [VERIFIED] |
| Investissements externes | `external_investment_*` (connection, sync_run, account, instrument, position, trade, cash_flow, valuation_snapshot, raw_import) | positions/instruments **upsert** ; `sync_run` et `valuation_snapshot` **append** (valeur seule, sans quantité ni prix ni FX) ; brut = digest + aperçu, **non rejouable** [VERIFIED] |
| Valorisation | `asset_price_snapshot`, `asset_valuation_snapshot`, `asset_valuation_run`, `fx_rate_snapshot` | conception point-in-time correcte, mais `asset_price_snapshot` **vide** ; `fx_rate_snapshot` append [VERIFIED] |
| Marchés | `market_quote_snapshot`, `market_macro_observation`, `market_ohlcv_bar`, états/caches | **upsert** et suppression hors watchlist ; macro sans vintage (PK `series_id, observation_date`) [VERIFIED, `packages/db/src/schema/markets.ts:60-79`] |
| News et social | `news_article`, `news_article_source_ref`, `signal_item`, `signal_source`, registres X | news : insertion puis **fusion en place** des champs dérivés ; `signal_item` append [VERIFIED] |
| IA et journal | `ai_*` (19 tables), `advisor_decision_journal`, `advisor_decision_outcome`, `advisor_post_mortem` | append par exécution, statuts mis à jour [VERIFIED] |
| Apprentissage | `advisor_investment_recommendation`, `advisor_market_hypothesis`, `advisor_prediction_outcome`, `advisor_market_post_mortem`, `advisor_memory_event` | append ; colonnes `expected_move`, MFE/MAE, `legacy_recommendation_id` **jamais écrites** [VERIFIED] |
| Stratégie | `investment_strategy_profile`, `investment_strategy_bucket`, `account_strategy_policy`, `asset_universe_candidate`, `portfolio_allocation_snapshot`, `advisor_action_plan(_item)`, `strategy_lesson`, `advisor_calibration_snapshot` | configuration éditée ; snapshots append [VERIFIED] |
| Divers | `personal_goal`, `user_categorization_rule` (validité datée), `recurring_provider_cost`, `trading_lab_*`, `attention_item` ; **orphelines** : `recurring_commitment*`, `technical_probe` | — [VERIFIED] |

**Singleton disputé.** `advisor_investment_context_bundle` a deux écrivains concurrents (synchro des investissements externes et moteur de stratégie) qui écrasent le JSON entier ; le dernier gagne et efface les clés de l'autre [VERIFIED, `packages/external-investments/src/repository.ts:1172-1195` ; `investment-strategy-repository.ts:494-507`].

### 3.2 Évaluation point-in-time

- **Conservent l'historique avec une heure de disponibilité** : `fx_rate_snapshot`, `signal_item`, `news_article` (dates préservées, champs dérivés fusionnés), `asset_valuation_snapshot`, les tables `ai_*` et d'apprentissage, `portfolio_allocation_snapshot` [VERIFIED].
- **Écrasent l'historique** : transactions, soldes, positions et instruments externes, montants des trades et flux, cotations, **macro (les révisions écrasent)**, barres OHLCV (le close ajusté change à chaque dividende), singletons [VERIFIED].
- **Horloges fausses** : IBKR `valueAsOf` = heure de synchronisation et non `reportDate` (`packages/external-investments/src/normalizer.ts:689,695`) ; le fournisseur « FRED comme news » date une publication à la **date d'observation** (`providers/fred-news-provider.ts`), soit environ un mois de look-ahead sur l'heure de disponibilité [VERIFIED].
- **Conséquence** : on ne peut reconstituer ni positions, ni soldes, ni macro « tels que connus » à une date passée ; la série `dailyWealth` du cockpit est **synthétisée à rebours** à partir des flux nets, sans mouvements de marché (`create-get-dashboard-summary-use-case.ts:153-185`) [VERIFIED]. **Le système n'est pas point-in-time safe.**

### 3.3 Identité des instruments

- **Aucun référentiel canonique** : identifiants propres à chaque fournisseur (`external_investment_instrument` unique par fournisseur et connexion), identifiant de watchlist interne (`spy-us`), texte de symbole dans la stratégie, l'univers et l'advisor [VERIFIED].
- La colonne FIGI n'existe que dans la table de prix vide ; **aucune gestion d'opérations sur titres** (split, fusion, changement de ticker) [VERIFIED].
- Le résolveur d'identité du finance-engine (`resolve-asset-identity.ts:17-78`, ordre CONID → ISIN → actif Binance → symbole+place → symbole+devise) est sain mais **non persisté** [VERIFIED].
- La jointure des cotations IBKR se fait par symbole seul avec `.limit(1)` sans `ORDER BY`, sans contrôle de place ni de devise ; l'ISIN est accepté puis ignoré (`apps/worker/src/external-investments-sync.ts:233-272`) [VERIFIED].
- Les clés diffèrent entre positions et trades IBKR (`conid ?? isin ?? symbol` contre `conid ?? symbol`) ; une paire Binance comme ETHBTC devient l'actif fictif `binance:asset:ETHBTC` [VERIFIED].
- News, signaux et recommandations utilisent des tickers en texte libre [VERIFIED].

### 3.4 Monnaie, FX, valorisation, enveloppes

- **Sommes multi-devises** dans au moins trois endroits : bundle de contexte externe (`context-bundle.ts:50-90`), allocation de stratégie (`investment-strategy-engine.ts:618-694`, puis étiquetée `EUR`), total « legacy » du dashboard [VERIFIED].
- **FX** : dernier taux BCE par devise sur 30 jours, **pas le taux à la date de l'élément** (`valuation-repositories.ts:87-108`) ; taux USD→EUR **statique** pour les coûts IA (`AI_USD_TO_EUR_RATE`) [VERIFIED].
- **Positions fantômes** : les positions externes vendues ne sont jamais fermées, et les lectures ne filtrent pas sur `last_seen_at` [VERIFIED].
- **PEA invisible** : Powens n'appelle aucun endpoint de détentions ; un PEA ou une assurance-vie n'est qu'un solde de compte ; le moteur de stratégie ne lit pas ces lignes (`investment-strategy-use-cases.ts:1271-1277`) [VERIFIED].
- **Ni lots fiscaux, ni P&L réalisé** (null pour IBKR et Binance), ni coût d'acquisition Binance ; les frais sont agrégés en « devise mixte » [VERIFIED].
- **Enveloppes** : uniquement dans la configuration de stratégie (`account_strategy_policy.tax_wrapper`), rapprochées par texte, avec des politiques par défaut « PEA Trade Republic », « IBKR », « Binance » (`investment-strategy-engine.ts:309-385`) [VERIFIED].

## 4. Ingestion et orchestration

```mermaid
flowchart TB
  subgraph Worker["apps/worker"]
    C["Consommateur unique BLPOP<br/>powens:jobs + external-investments:jobs<br/>au plus une fois, sans relance"]
    S1["Synchro Powens 12 h<br/>(désactivée par défaut)"]
    S2["Ingestion news 4 h<br/>(seule active par défaut)"]
    S3["Refresh marchés 6 h"]
    S4["Advisor quotidien<br/>(ouverture NY)"]
    S5["Intelligence quotidienne<br/>23:15 et 07:30 Paris"]
    S6["Post-mortem 07:00"]
    S7["Social, attention, X veille"]
  end
  S1 --> C
  S2 -->|"POST /dashboard/news/ingest"| API["apps/api"]
  S3 -->|"POST /dashboard/markets/refresh"| API
  S4 -->|"POST /dashboard/advisor/run-daily"| API
  S5 -->|"POST /ops/refresh/all"| API
  S6 -->|"POST /dashboard/advisor/post-mortem/run"| API
  S7 --> API
  API -->|"RPUSH"| C
  API --> REG["Registre de refresh<br/>historique en mémoire (10 runs)"]
```

- **Un seul consommateur, au plus une fois** : une boucle `BLPOP` sur les deux files ; une erreur est journalisée et le job est perdu ; pas de relance, pas de file de lettres mortes ; une longue synchro IBKR bloque Powens (`apps/worker/src/index.ts:1596-1654`) [VERIFIED].
- **Heartbeat trompeur** : il ping la base et Redis puis écrit un fichier ; un job bloqué ne le rend pas obsolète (`index.ts:1681-1698`) [VERIFIED].
- **Planificateurs** : tous POSTent vers l'API avec un verrou Redis ; en production par défaut seule l'ingestion de news tourne (compose L500-581) ; l'état des planificateurs est en mémoire [VERIFIED].
- **Dépendances asynchrones traitées comme satisfaites** : le registre de refresh (`apps/api/src/routes/ops/refresh-registry.ts`) renvoie `queued` dès la mise en file Powens/IBKR/Binance et exécute aussitôt valorisation, plan et advisor sur les données de la synchro précédente ; le bundle de contexte externe est régénéré **avant** la synchro (L575-636, L950-959) [VERIFIED].
- **Deux planificateurs cassés** contre leurs routes : `attention-rebuild` envoie le jeton interne à une route qui traite le jeton comme du mode démo et répond « 0 généré » ; la veille X reçoit un 403 à chaque appel (`apps/worker/src/attention-rebuild-scheduler.ts:38-44`, `trading-lab.ts:1963-1999`, `x-twitter-daily-sync-route.ts:374-386`) [VERIFIED].

## 5. Fournisseurs de données

| Fournisseur | Ce qui est lu | Défauts relevés | Preuve |
|---|---|---|---|
| Powens | comptes, transactions (fenêtre incrémentale 7 j, 90 j au premier remplissage) | aucun endpoint de détentions (PEA, assurance-vie) ; transactions à venir et supprimées ignorées ; doublons possibles après reconnexion | `packages/powens/src/client.ts:238-324`, `apps/worker/src/sync-window.ts` [VERIFIED] ; doublons [INFERRED] |
| IBKR Flex | positions, trades, cash, rapport de cash, equity summary | `valueAsOf` = heure de synchro ; formats de date Flex non normalisés avant `new Date()` (tests uniquement en ISO) ; P&L réalisé null | `ibkr-flex-client.ts`, `normalizer.ts:620-960` [VERIFIED] ; dates [INFERRED risque] |
| Binance (GET allowlist) | compte ; dépôts et retraits sans `startTime` (1 000 au plus) ; à chaque synchro, les 500 derniers trades par paire, sans pagination et pour les 50 premières paires seulement (`external-investments-sync.ts:436-438`) ; les trades sont ajoutés par clé et jamais supprimés, donc l'historique stocké n'est complet que si aucune synchro n'a manqué plus de 500 trades sur une paire | coût d'acquisition inconnu ; devise de trade null ; paires non-stablecoin mal décomposées ; **Binance France radiée du registre AMF le 2026-07-02** (`02` EX-09) | `binance-readonly-client.ts:10-25`, `external-investments-sync.ts:469-587` [VERIFIED] |
| EODHD | 390 jours, prix = `adjusted_close ?? close`, 40 points gardés | ajusté mélangé à l'OHL non ajusté dans le Trading Lab ; volume inconnu stocké à 0 | `fetch-live-market-data.ts:221-252`, `trading-lab-market-data.ts:299-303` [VERIFIED] |
| Twelve Data | surcouche de cotations US | CGU : suppression des données sous 30 j après résiliation (`02` DA-02) | [VERIFIED] code ; CGU via recherche |
| FRED | 7 séries | **80 plus anciennes observations** ; pas de vintages | `fetch-live-market-data.ts:296-301` [VERIFIED, re-vérifié] |
| BCE | fixing du jour au lancement d'une valorisation | pas d'historique rempli | `fetch-ecb-fx-rates.ts` [VERIFIED] |
| News | HN Algolia, GDELT DOC, RSS BCE/Fed, SEC EDGAR, FRED, X | métadonnées scrapées **avant** le dédoublonnage ; pas de timeout ni de plafond de taille sur les fournisseurs ; adaptateur Bluesky non câblé | `runtime.ts:450-480`, `fetch-live-news.ts:182-221`, `news-provider-utils.ts:27-73` [VERIFIED] |
| Univers | watchlist **codée en dur de 14 instruments** et 7 séries FRED | aucun univers de recherche | `domain/market-definitions.ts:47-351` [VERIFIED] |

## 6. L'« intelligence » actuelle : flux réels

### 6.1 Pipeline quotidien de l'Advisor

```mermaid
sequenceDiagram
  participant T as Déclencheur (route, refresh, worker)
  participant U as executeAdvisorPipeline
  participant DB as PostgreSQL
  participant FE as finance-engine
  participant KS as knowledge-service
  participant OA as OpenAI (gpt-5.4-mini/nano)
  participant AN as Anthropic (claude-sonnet-4-6)
  T->>U: POST /dashboard/advisor/run-daily
  U->>DB: budget (ai_cost_ledger), ai_run, ai_eval_case
  U->>DB: résumé 30 j, objectifs, news 7 j, bundle d'investissement, 40 transactions
  U->>FE: calculateAdvisorSnapshot + 6 règles fixes
  U->>KS: context-bundle (null si désactivé => run "degraded")
  U->>OA: brief (remplace tout le texte déterministe)
  U->>AN: challenger x3 (confiance += ajustement borné)
  U->>OA: reclassement des transactions (< 0,7)
  U->>U: evals sur les recommandations AVANT challenger
  U->>DB: snapshot, brief, recommandations (expires_at null), signaux, evals
```

Points vérifiés (`apps/api/src/routes/dashboard/domain/advisor/create-dashboard-advisor-use-cases.ts:1198-1758`) [VERIFIED] :
- **Déterministe** : tous les chiffres du snapshot, les six recommandations (type, confiance, priorité, impact), les signaux macro (gabarits à sévérité 55 et confiance 50), les hypothèses, les évals.
- **Généré par LLM** : le texte du brief, le statut et l'ajustement du challenger, le reclassement, la réponse du chat, le post-mortem.
- **Run toujours « degraded » en production par défaut** : sans knowledge-service, la raison `knowledge_context_unavailable` est ajoutée (L1001-1003, L1714-1716).
- **Mode « shadow » des signaux X incohérent** : la politique dit « kept out of advisor prompt », mais jusqu'à 3 signaux sociaux entrent dans les prompts du brief, du challenger et du chat dès que le mode n'est pas `off` ; la télémétrie dit le contraire (L1340-1343, L1452-1455, L2055-2058 ; L1310-1311). La détection X par `url.includes('x.com')` matche aussi `netflix.com` (L383, L534).
- **Aucune validation locale** des sorties du brief, du chat et du reclassement ; `confidenceDelta` du brief stocké mais jamais appliqué.

### 6.2 Usage des LLM et coûts

| Fonction | Fournisseur et modèle (défaut) | Sortie max | Appel |
|---|---|---|---|
| Brief quotidien | OpenAI `gpt-5.4-mini` | 1 400 tokens | `create-dashboard-advisor-use-cases.ts:1327-1364` |
| Challenger (3 premières recommandations) | Anthropic `claude-sonnet-4-6` | 1 000 | L1409-1465 |
| Reclassement | OpenAI `gpt-5.4-nano` | 1 200 | L1535-1571 |
| Chat | OpenAI `gpt-5.4-mini` | 1 200 | L2040-2078 |
| Post-mortem | Anthropic si clé, sinon OpenAI ; modèle `claude-sonnet-4-6` | 4 000 | `runtime.ts:707-723` |
| (aucune) | `gpt-5.4` configuré, jamais utilisé | — | `runtime.ts:640` |

[VERIFIED] Routage statique, aucun repli inter-fournisseurs, **aucun timeout ni retry** sur les clients (`packages/ai/src/providers/openai-responses-client.ts:91-117`, `anthropic-messages-client.ts:45-78`). Le cache de prompt Anthropic n'est **jamais demandé** (seule l'estimation de coût en tient compte). Le budget (2 $/j, 40 $/mois) est vérifié **une fois par run**, pas par appel. Le post-mortem n'écrit **jamais** sa consommation dans le registre de coûts ; un parsing qui échoue après un HTTP 200 ne laisse aucune trace de tokens ; un identifiant de modèle inconnu lève une erreur **après** facturation (`packages/ai/src/pricing/registry.ts:117-119`).

**Coût estimé d'un run quotidien** [INFERRED, ordres de grandeur avec les tarifs de `02` LLM-38/39] : brief ≈ 0,015 $, challenger ×3 ≈ 0,10 $, reclassement < 0,005 $ ; soit ≈ 0,12 $ par run et 4 à 8 $ par mois selon la fréquence. **Le coût n'est pas une contrainte** ; la valeur ajoutée l'est.

**Sécurité des prompts** [VERIFIED] : aucun prompt ne signale le contenu non fiable ; aucune couche de redaction avant l'appel (libellés bancaires bruts, nom de compte et montant envoyés à OpenAI pour le reclassement, L1554-1567) ; le texte de signaux sociaux importés atteint aussi les prompts via le résumé du graphe, contournant `ADVISOR_X_SIGNALS_MODE` (`apps/knowledge-service/src/finance_os_knowledge/store.py:690-694`).

### 6.3 Chat, journal, post-mortem

- **Chat** : 8 derniers messages du fil `default`, pas de résumé ni de mémoire longue ; la réponse de repli déterministe est étiquetée « OpenAI / gpt-5.4-mini » même quand l'appel a échoué, et le run est toujours enregistré `completed, degraded:false` (`create-dashboard-advisor-use-cases.ts:2099-2115`) [VERIFIED].
- **Journal de décision** : décisions et résultats **saisis à la main** ; rien ne calcule un résultat ; les notes libres (≤ 480 caractères) partent dans le graphe, puis potentiellement dans les prompts (`services/advisor-graph-ingest.ts:121-177`) [VERIFIED ; propagation aux prompts INFERRED].
- **Post-mortem LLM** : un seul appel par lot de 10, **mêmes constats copiés dans chaque ligne** ; jamais sélectionnable faute d'`expires_at` (`create-post-mortem-use-cases.ts:423-644`) [VERIFIED].
- **Évals** : 13 cas ; les catégories notées évaluent des sorties **statiques** intégrées aux fixtures ; exécution le 2026-10-10 : 8 réussis, 0 échec, 5 ignorés (« require live advisor snapshot ») [VERIFIED, exécuté]. Le script n'est pas dans la CI.

## 7. Moteur de stratégie d'investissement et boucle « d'apprentissage »

```mermaid
flowchart LR
  G["generateInvestmentPlan"] --> SEED["Stratégie par défaut<br/>60 / 30 / 10, 3 politiques de compte"]
  G --> PR["asset_price_snapshot<br/>(jamais écrite)"]
  PR -->|"prix manquant"| BLK["achats bloqués"]
  G --> PLAN["advisor_action_plan + items<br/>confiance = qualité des données"]
  PLAN --> HYP["advisor_market_hypothesis<br/>probabilité = confiance bornée 0,5–0,9<br/>long_term -> 1d"]
  HYP --> OUT["3 revues J1/J7/J30"]
  OUT --> SC["scoreOutcome<br/>benchmark null, watch = baissier"]
  SC --> CAL["advisor_calibration_snapshot<br/>Brier sur pseudo-probabilité"]
  SC --> LES["strategy_lesson<br/>jamais relue"]
  CAL -.->|"jamais relu"| G
  LES -.->|"jamais relu"| G
```

[VERIFIED, sauf mention] — `apps/api/src/routes/dashboard/domain/advisor/investment-strategy-engine.ts` et `investment-strategy-use-cases.ts` :
- Plan : au plus 3 actions de politique et 6 idées « créatives » ; rééquilibrage par les apports uniquement, jamais de vente (`allocateContribution`, L696) ; invalidation = **trois chaînes statiques identiques pour tous les items** (L1488-1492).
- Confiance = `clamp(qualité_données × 0,86 + intérêt_utilisateur, 0,18, 0,88)` (L1418-1431) ; « probabilité » de l'hypothèse = confiance bornée à [0,5 ; 0,9] (L1593).
- Revue : rendement = (dernier prix − prix initial) / prix initial, avec le **dernier** prix et non celui de l'échéance ; benchmark null ; `watch` compté comme pari baissier ; revues J7/J30 bloquées après la première revue (`partially_reviewed`, jamais remis à `open`) [VERIFIED ; enchaînement INFERRED].
- Calibration : seaux fixes 50–100 %, confiances < 50 % rangées dans 50–60 %, ventilations par compte et classe toujours vides (L1706-1769).
- **Un contrat d'achat sûr existe mais n'est pas branché** : `validateInvestmentRecommendationContract` et un scoreur correct (`scorePredictionOutcome`, avec benchmark en rendement) sont du **code mort** testé (`prediction-journal.ts`, `investment-recommendation-contract.ts`) [VERIFIED].

## 8. Mémoire et graphe de connaissances

- **Moteur** : FastAPI ; schéma de 37 types de nœuds et 42 relations ; dans Neo4j, une seule étiquette `:KnowledgeNode` avec propriété `type` (`schema.py`, `backends/neo4j_adapter.py:233-281`) [VERIFIED].
- **Temporalité** : champs `observedAt`, `validFrom/To`, `invalidatedAt`, `supersededBy` présents, mais `supersededBy` pointe vers **son propre id**, `includeHistorical` vaut `true` par défaut et les copies historiques peuvent masquer la version courante ; `validFrom/To` ne filtrent jamais une requête (`models.py:40-47,164` ; `store.py:222-241,347-374`) [VERIFIED ; masquage INFERRED].
- **Contradictions** : simplement comptées et remontées, jamais détectées [VERIFIED].
- **Recherche « hybride »** : BM25 + « vecteurs » de hachage à 256 dimensions + parcours en largeur, score = 0,28 texte + 0,24 vecteur + 0,2 graphe + 0,12 récence + 0,12 confiance + 0,04 provenance ; le bundle utilisé par l'advisor **n'utilise pas Qdrant** (`store.py:543-549`, `ProductionKnowledgeStore` L210-217) [VERIFIED].
- **Reconstruction destructive** : `POST /dashboard/advisor/knowledge/rebuild` efface les données ingérées et ré-ensemence ~100 nœuds curés [VERIFIED].
- **Ingestion réelle minime** : points de décision, événements de mémoire d'investissement, sources sociales, backtests ; **aucun appel** aux endpoints news, marchés et coûts ; les recommandations quotidiennes ne sont jamais ingérées ; les arêtes `LEADS_TO` vers des nœuds jamais créés sont silencieusement perdues dans Neo4j [VERIFIED].
- **Page « Mémoire »** : affiche les 64 meilleurs résultats d'une requête fixe (« advisor knowledge graph overview »), pas la mémoire stockée [VERIFIED].

## 9. Service quant et Trading Lab

- Cinq stratégies long-only (buy-and-hold, croisement EMA, RSI, SAR, breakout), coûts 10 + 5 + 2 pb par côté, walk-forward **sans optimisation en échantillon** (`apps/quant-service/src/finance_os_quant/engines/backtest.py`, `walk_forward.py`) [VERIFIED].
- **Exécution au cours de clôture qui a servi au signal** : entrée et sortie à `close[i]` quand le signal de la barre `i` change, les rendements étant comptés à partir de la barre suivante (`backtest.py:190-235`). Ce n'est pas une fuite de rendement au sens strict, mais une exécution **irréalisable** (on ne peut pas connaître la clôture et y trader), optimiste d'environ l'écart clôture → ouverture suivante pour les stratégies de tendance [VERIFIED, mécanisme re-vérifié ; ampleur non mesurée].
- `_hash_data` ne hache que la longueur et les dates extrêmes ; endpoints `indicators`, `metrics`, `scenario/evaluate` jamais appelés [VERIFIED].
- Un **registre implicite des essais existe** : `trading_lab_backtest_run` conserve chaque backtest (utile pour un futur Deflated Sharpe, `02` EV-02) [VERIFIED].

## 10. Flash, alertes, notifications, Discord

- **Flash** : `ADVISOR_FLASH_SUPPORTED = false` et `advisorFlashState()` renvoie toujours « Aucune opportunité exceptionnelle disponible. » (`apps/web/src/features/investment-strategy-view-model.ts:40,316-320`) ; un test fige cet état [VERIFIED].
- **Alertes « urgentes »** : classification par expressions régulières des signaux (`domain/signal-classifier.ts:108-178`) et éléments d'attention du Trading Lab (urgence ≥ 80 = critique), générés seulement sur appel manuel ou planificateur désactivé — et ce planificateur est cassé (section 4) [VERIFIED].
- **Push PWA** : `deliverCriticalNotification` renvoie `delivery: 'sent'` **sans aucun appel réseau** (`apps/api/src/routes/notifications/services/delivery-worker.ts:99-118`) [VERIFIED].
- **Discord** : seul `ops-alerts` envoie un webhook au **format embed Discord** pour quatre familles (rafales de 5xx, santé, heartbeat, disque) ; état en mémoire (un redémarrage ré-alerte) ; l'état est basculé **avant** l'envoi, donc un envoi raté n'est jamais retenté ; ni fraîcheur des données, ni services knowledge/quant, ni mémoire Redis surveillés (`infra/docker/ops-alerts/monitor.mjs:106,180-215` : état basculé L187 avant l'envoi L199) [VERIFIED].
- Variables `AI_SPEND_ALERT_*` définies mais jamais lues [VERIFIED].

```mermaid
flowchart LR
  M["ops-alerts<br/>sondes 30 s"] -->|"état en mémoire<br/>basculé avant envoi"| WH["ALERTS_WEBHOOK_URL<br/>(embed Discord)"]
  ADV["Advisor"] -.->|"aucun"| WH
  PUSH["Push PWA"] -.->|"bouchon: 'sent' sans réseau"| X["(rien)"]
  FLASH["Flash UI"] -.->|"placeholder"| X
```

## 11. Brokers, plateformes et exécution

- **Frontière en lecture seule** explicite et testée : `AGENTS.md`, `docs/product.md` (« Never allowed : order placement, trading… »), allowlist GET Binance avec expression régulière interdisant ordres, transferts, marge, staking (`packages/external-investments/src/binance-readonly-client.ts:10-25`) [VERIFIED].
- **IBKR** : Flex Web Service uniquement (rapports), aucune API de trading [VERIFIED].
- **PEA** : géré chez Trade Republic (réponse du propriétaire), **aucune intégration** ; Trade Republic n'a pas d'API officielle (`02` EX-10) [VERIFIED pour le code ; fait externe sourcé].
- **Binance** : intégration en lecture seule fonctionnelle côté code ; **la plateforme n'est plus enregistrée en France depuis le 2026-07-02** et ne figure pas au registre ESMA des CASP (`02` EX-09, RG-02, vérifié par l'auteur sur la page AMF). Le produit ne le sait pas et continuerait à recommander des achats crypto sur cette plateforme si le moteur fonctionnait [VERIFIED code ; statut externe vérifié].
- **Kill switches** existants : `EXTERNAL_INTEGRATIONS_SAFE_MODE`, `EXTERNAL_INVESTMENTS_SAFE_MODE` [VERIFIED].

## 12. Surfaces produit

| Page | Ce qu'elle montre réellement | Limites | Preuve |
|---|---|---|---|
| `/investissements` | portefeuille : total connu, P&L calculable, allocation par source et classe, table filtrable, détail de position | **aucune recommandation** ; l'ancienne page de stratégie redirige ici ; statut « source indisponible » impossible car les fetchers ne lèvent jamais d'erreur | `apps/web/src/routes/_app/investissements.tsx` [VERIFIED] |
| `/ia` (Advisor) | plan : montant « à orienter », lignes d'action (« Pourquoi », poids cible/actuel, fraîcheur du prix), barres d'allocation, Flash placeholder | confiance, arguments pour/contre, invalidation et preuves **non affichés** alors que les données existent | `apps/web/src/routes/_app/ia/index.tsx` [VERIFIED] |
| `/ia/chat` | conversation avec mises en garde, hypothèses, références (libellés seuls), simulations | confiance retirée volontairement de l'affichage | `components/advisor/advisor-chat-message.tsx` [VERIFIED] |
| `/ia/memoire` | carte 3D des 64 meilleurs résultats d'une requête fixe | pas la mémoire stockée | `routes/_app/ia/memoire/index.tsx` [VERIFIED] |
| `/radar` | marchés, signaux déterministes, événements datés, fraîcheur | observe, ne recommande pas (assumé) | `routes/_app/radar.tsx` [VERIFIED] |
| `/ia/trading-lab` | backtests, hypothèses, attention | expert, admin seulement | [VERIFIED] |
| Cockpit | badge composite « N éléments à vérifier » | un endpoint en erreur peut faire tomber tout le cockpit (`Promise.all`) | `routes/_app/index.tsx:37-67` [INFERRED] |

**Démo/admin.** Quatre façons différentes de décider du mode selon les routes ; l'API traite un jeton interne seul comme du **démo** par défaut, mais comme de l'**admin** sur les lectures de stratégie, qualité des données, diagnostics, v2, replay, fine-tuning, valorisation (`apps/api/src/auth/demo-mode.ts`, `routes/investment-strategy.ts:53-57`…) [VERIFIED]. Plusieurs fetchers web **renvoient les données de démo en cas d'erreur, y compris en admin** : une page admin peut afficher silencieusement le portefeuille de démonstration comme « consolidé » (`apps/web/src/features/dashboard-api.ts:93-196`, `external-investments/api.ts:29-93`) [VERIFIED].

## 13. Sécurité

### 13.1 Fuite démo → admin (corrigée dans cette étude)

- **Chaîne** [VERIFIED, reproduite en mémoire] : le middleware SSR plaçait `PRIVATE_ACCESS_TOKEN` dans le contexte de **toute** requête (`apps/web/src/start.ts:37-40`) ; le client API l'envoyait en `x-internal-token` sur tous les appels SSR (`apps/web/src/lib/api.ts:304-307`) ; les lectures de stratégie traitaient un jeton valide comme admin (`investment-strategy.ts:53-57`) ; le loader de `/ia` préchargeait stratégie et plan **aussi pour les visiteurs démo**, sans branche démo (`ia/index.tsx:44-63`) ; l'intégration SSR de TanStack Query sérialise par défaut tout le cache dans le HTML.
- **Exposé** : profil d'investissement, poches cibles, politiques de compte, univers (dont la watchlist), dernier plan (montant à orienter, actions par actif, poids, dernier instantané d'allocation). **Non exposé** : le jeton lui-même.
- **Fenêtre** : `/ia` depuis le commit `4eaa5f8` (2026-09-03, présent sur `main`) ; variante plus large depuis `68751c8` (2026-05-23) sur l'ancienne page de stratégie, incluse dans le tag `v16.0.0`.
- **Correctif appliqué (non commité)** : plus aucun identifiant serveur dans les appels SSR ; le proxy public retire les en-têtes d'identifiants envoyés par les navigateurs ; branches démo client pour stratégie et plan ; jeton retiré du conteneur web et interdit par le contrôle de parité Compose ; tests ajoutés. Matrice vérifiée en mémoire avec la vraie couche d'authentification : anonyme, jetons ou cookies forgés → démo ; cookie admin valide → admin ; jeton serveur valide (chemin du worker) → admin.

### 13.2 Autres expositions

- **En-têtes de sécurité et `no-store` jamais appliqués aux pages SSR** [VERIFIED par lecture du code et des types de la bibliothèque ; non observé en production]. Le middleware de requête teste `response instanceof Response` (`apps/web/src/start.ts:54-84`), alors que `next()` renvoie un objet de contexte dont la propriété `response` porte la réponse (`RequestServerResult`, `@tanstack/start-client-core` 1.170.32, `createMiddleware.d.ts:197-202` ; implémentation dans `@tanstack/start-server-core` 1.169.37, `createStartHandler.js:167-220`). Le bloc ne s'exécute donc jamais : les pages HTML partent sans CSP, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `X-Robots-Tag`, HSTS, `Cache-Control: no-store`, `x-request-id` ni `server-timing`. `applyWebSecurityHeaders` n'est appelée nulle part ailleurs, et aucune configuration d'infrastructure du dépôt n'ajoute ces en-têtes. Le garde existe depuis `e2bac5e` (2026-02-25) ; aucun test ne vérifie les en-têtes d'une page SSR. **Correctif minimal proposé, non appliqué** (hors du périmètre autorisé de la partie A) : lire `result.response` au lieu du résultat de `next()` ; comme le bloc s'exécutera pour la première fois, recréer la réponse si ses en-têtes sont immuables (une redirection, par exemple) avant d'écrire ; ajouter un test du middleware couvrant une page HTML, une réponse du proxy `/api` et une redirection.

- Le proxy public relayait les en-têtes `x-internal-token`, `authorization`, `x-finance-os-access-token` envoyés par un navigateur : le jeton pouvait être essayé depuis Internet sans limite de débit (`apps/web/src/lib/api-proxy.ts:57-65`) [VERIFIED ; **corrigé**].
- Contenus externes : la « sanitisation » des news est une copie profonde JSON ; le garde-fou SSRF du scraper repose sur une liste de refus (risque de DNS rebinding) ; aucun cadrage du contenu non fiable dans les prompts (`news-provider-utils.ts:75-85`, `scrape-article-metadata.ts:56-185`) [VERIFIED ; rebinding INFERRED].
- Le logger redige toute clé qui contient « code » ou « token » : `safeErrorCode` ou un compteur de tokens deviennent `[REDACTED]` (`packages/prelude/src/logging/json-logger.ts:9-41`) [VERIFIED].

## 14. Tests, CI, observabilité

- **Volumes** (comptage de la modernisation et des agents) : API ~774 tests, web ~477, worker 114, provider-runtime 77, external-investments 67, ui 64, ai 48, finance-engine 39, Python 25 + 78 ; E2E 65 [VERIFIED, `docs/modernization-v1.md:224-228`].
- **Couvert** : moteur de stratégie (validation 60/30/10, blocages d'achat), isolation démo, rejet du vocabulaire d'exécution, scoreurs d'évals, budget, coûts, graphe démo.
- **Non couvert** : l'E2E tourne **avec l'IA, le knowledge, le quant et tous les fournisseurs désactivés** et une base injoignable (`playwright.config.ts:21-81`) ; aucun test de composant pour `/ia` ou `/investissements` ; aucun test bout en bout worker → API avec jeton ; `scripts/run-evals.ts` hors CI [VERIFIED].
- **Observabilité** : logs JSON, `x-request-id` propagé (avec des ruptures), aucune métrique Prometheus/OpenTelemetry, compteurs Redis pour Powens seulement, historique du registre de refresh en mémoire, `/sante` sans knowledge, quant ni worker [VERIFIED].

## 15. Performance et charge

- **Volumes** non mesurés (pas d'accès à la base de production). À l'échelle d'un ménage, les volumes attendus restent de l'ordre du Mo au Go [INFERRED].
- **Motifs coûteux** : persistance du plan item par item avec un appel HTTP au knowledge-service par item (N+1) ; GET qui écrivent en base (ensemencement de la stratégie par défaut) ; chaque message de chat recalcule deux fois les analyses de dépenses et jusqu'à deux fois l'aperçu complet ; challenger séquentiel ; ingestion de news séquentielle avec scrape avant dédoublonnage ; le résumé recalcule les valorisations à chaque appel [VERIFIED, `investment-strategy-use-cases.ts:1495-1602`, `create-dashboard-advisor-use-cases.ts:2006-2041`].
- **Goulots probables à l'échelle cible** : le consommateur unique du worker, l'absence de file durable, la RAM du VPS consommée par Neo4j et Qdrant alors qu'ils ne servent qu'en miroir [INFERRED].

## 16. Dette technique, code mort, doublons

| Élément | Nature | Preuve |
|---|---|---|
| `prediction-journal.ts`, `investment-recommendation-contract.ts`, `advisor-learning-repository.ts` | code mort testé ; contient le **bon** scoreur avec benchmark | [VERIFIED] |
| Deux stores de recommandation, trois concepts d'hypothèse, trois chemins d'orchestration | doublons conceptuels | [VERIFIED] |
| Types DTO dupliqués web/API (1 673 contre 1 538 lignes), partiellement migrés vers `@finance-os/api-contract` | dérive de contrat (la fixture démo a dû être normalisée pour typer : `safety.constraints`, `topActionIndex`) | [VERIFIED] |
| Colonnes jamais écrites (`expected_move`, MFE/MAE, `legacy_recommendation_id`, `expires_at`) | schéma mort | [VERIFIED] |
| Config déclarée jamais lue (`AI_OPENAI_DEEP_MODEL`, `AI_SPEND_ALERT_*`, `TRADING_LAB_ENABLED`, `KNOWLEDGE_GRAPH_EMBEDDING_*`, `KNOWLEDGE_GRAPH_RERANKING_ENABLED`) | faux réglages | [VERIFIED] |
| Endpoints jamais appelés (quant `indicators`, `metrics`, `scenario/evaluate` ; knowledge `ingest/news`, `ingest/markets`) | surface inutile | [VERIFIED] |
| 206 commentaires de type journal (`PRnn`) dans le code | bruit | [VERIFIED] |
| Tables orphelines `recurring_commitment*`, `technical_probe` | schéma mort | [VERIFIED] |

## 17. Capacités manquantes au regard de l'ambition

Aucune des capacités suivantes n'existe, même partiellement fonctionnelle : référentiel d'instruments et opérations sur titres ; historique point-in-time ; lots fiscaux et fiscalité par enveloppe ; détentions du PEA et de l'assurance-vie ; modélisation des livrets et du PER ; prévisions probabilistes mesurables ; registre de prévisions et règles de score propres ; décision par compte avec montant, moment et conditions ; logique de vente ; politique de liquidité ; Flash ; rapport mensuel ; auto-évaluation honnête ; journal de décision immuable et rejouable ; épisodes « shadow » ; portefeuilles contrefactuels ; champion/challenger ; registre d'éligibilité réglementaire ; file de travail durable ; sauvegardes ; graphe temporel réel ; routage de notifications ; chemin d'exécution gouverné.

## 18. Réponses aux premières questions de recherche

1. **Quelle intelligence Finance-OS a-t-il aujourd'hui ?** Des calculs déterministes corrects pour l'hygiène financière (épargne de précaution, dérive d'allocation, concentration, frottement du cash) et un moteur de contributions 60/30/10. Aucune intelligence prédictive. Les LLM produisent de la prose.
2. **Qu'est-ce qui est déterministe, qu'est-ce qui est généré ?** Tous les chiffres, recommandations, confiances (fixes), signaux, hypothèses et scores sont déterministes ; le texte du brief, les ajustements du challenger, le reclassement, le chat et le post-mortem sont générés (section 6).
3. **Quels signaux sont prédictifs ?** **Aucun n'a jamais été évalué.** Les données nécessaires n'existent pas : pas de prix historisés, table de prix vide, notation défectueuse. Les signaux de Radar sont descriptifs ; les règles sont normatives, pas prédictives. La littérature (`02` FC-01, LLM-01 à LLM-18) suggère qu'il ne faut pas en attendre de prédictivité forte.
4. **Quelles données manquent ?** Détentions du PEA, lots et coûts d'acquisition, historique des prix bruts et des événements, FX historique, vintages macro, univers de recherche, référentiel d'identité, registres réglementaires, comptes d'épargne réglementée, assurance-vie et PER.
5. **Quelles données sont peu fiables ?** Macro FRED (anciennes de plusieurs décennies), valeurs IBKR datées de la synchro, dates Flex non normalisées, sommes multi-devises, positions fantômes, cours ajustés mélangés, trades Binance tronqués à 500, dailyWealth synthétique, données de démo affichées en admin sur erreur.
6. **Le système est-il point-in-time safe ?** **Non** (section 3.2).
