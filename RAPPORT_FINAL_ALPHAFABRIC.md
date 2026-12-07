# Rapport final : AlphaFabric v1

**Date :** 4 décembre 2026
**Branche :** `alphafabric/v1`, à jour en local. Les commits restent à pousser par toi : `git push origin alphafabric/v1`. Rien n'a été déployé et aucun ordre n'a été transmis.

> **Statut : prêt pour le staging. Le conseiller tourne sur tes vrais comptes et s'abstient honnêtement là où il lui manque une information. Aucun alpha n'est démontré, ni revendiqué.**

Ce rapport couvre trois phases :

1. **La qualification**, du 22 octobre au 6 novembre. Elle a ré-audité ce que la mission initiale affirmait et corrigé ce qui ne tenait pas.
2. **Le changement de machine** du 6 novembre. Le travail non poussé a été perdu puis refait.
3. **La prod locale sur tes vrais comptes**, du 9 novembre au 4 décembre.

Le rapport de la mission initiale (22 octobre) suit en annexe, pour l'historique.

---

## 1. Verdicts

| Cible | Décision | Condition |
|---|---|---|
| **Staging privé en lecture seule** | **GO** | — |
| **Production, code avec fonctions AlphaFabric éteintes** | **GO conditionnel** | Répéter un déploiement et un retour arrière sur le staging Dokploy |
| **Production, conseiller activé** | **GO conditionnel** | Tes réglages remplis (§ 6), quelques jours de staging sans incident, une restauration faite sur un autre hôte |
| **Notifications Discord** | **NO-GO** | Webhooks par canal, puis une semaine de messages journalisés et relus |
| **Paper / live** | Hors périmètre | Live : jamais sans une nouvelle autorisation écrite |

Le détail est dans [`docs/finance-os-intelligence/alphafabric/qualification/10-release-decision.md`](docs/finance-os-intelligence/alphafabric/qualification/10-release-decision.md).

## 2. Ce qui est prouvé

### Sur le code (CI rejoué en local, code final, copie propre de la branche)

| Contrôle | Résultat |
|---|---|
| moon-ci | 61 tâches vertes (783 tests web, 65 UI, plus moteur, API, worker et paquets) |
| Intégration PostgreSQL/Neo4j | db 96, API 27, worker 21, reconstruction du graphe 9, exercice de restauration |
| E2E Playwright | 74 réussis |
| Lint, format, liens de doc | verts |
| Contrôle des skills | 25 skills externes déclarés |
| Scan de secrets | 0 trouvaille sur 3 804 fichiers |
| Images Docker | 5/5 construites |
| Pile Compose de production | démarre saine |
| Archive WAL | 51 fois plus légère ; restauration à un instant donné exacte |
| Retour arrière | prouvé avec une image d'avant les migrations |

### Sur les statistiques

| Point | Résultat |
|---|---|
| **Fausses promotions** | Étude sous H0 avec intervalles de Wilson : l'ancienne règle dépassait 17 % sur un catalogue de 28 expériences, la nouvelle est à **0,13 % [0,07 ; 0,26]**. Chaque pré-inscription a son emplacement dans un registre d'α global. |
| **Fuite** | Une sonde à chaque cycle recalcule toutes les prévisions sur des données altérées après la date de coupure : **0 fuite** sur tous les cycles réels. |
| **Règle de décision** | Plus de simulations ne suffisent plus à faire agir. Sur un ménage à marge étroite, l'ancienne règle passait à « agir » dès 10 000 scénarios ; la nouvelle s'abstient à toute taille. |
| **Affirmations** | Une prévision promue n'est jamais appelée « alpha ». Seul un PROMOTE prospectif d'une stratégie, net de frais, d'impôts et de coûts doublés, le pourrait. Aucune stratégie n'est inscrite, et l'interface le dit. |

### Sur tes vraies données (prod locale, 4 décembre)

| Élément | Résultat |
|---|---|
| **Comptes** | 7 connexions Powens (dont Trade Republic, Fortuneo, l'assurance-vie GMO), IBKR Flex (du cash), Binance (vide), actifs manuels |
| **Contenu réel des comptes** | Ton PEA est lu comme un **ETF** avec son ISIN, ton assurance-vie comme **2 supports**, et non plus comme du cash |
| **Données de marché** | 5 cryptos depuis 2020, change BCE, taux, et l'ETF de ton PEA (1 an via EODHD, gratuit). Les autres ETF arrivent par rotation, 20 appels par jour. |
| **Graphe** | 137 dépôts SEC, 158 événements, 111 actualités en quarantaine. Neo4j vérifié : 319 relations, 252 nœuds. |
| **Prévisions** | 46 pré-inscriptions, toutes sous la règle stricte, intégrité vérifiée. La référence « historique court » (un an, élargie ×1,4 après calibrage de recherche) prévoit tes ETF. |
| **Décisions** | 2 cycles réels, chacun avec un **verdict d'abstention** explicite. Le score de qualité des données passe de 0,60 à 0,68. |
| **Métriques d'acceptation** | **OK 9 · attente 5 · échec 4**. Les échecs portent sur des ETF que tu ne détiens pas, que la rotation comblera ; les attentes dépendent du temps (calibration, regret, alpha). |
| **Coût des modèles** | 1 $ sur 30 jours (budget 10 $) |

## 3. Défauts corrigés

Il n'y a **aucun P0** : rien ne permet de passer un ordre, de bouger de l'argent, de fuiter un secret ou de présenter une simulation comme une preuve.

**17 P1 corrigés.** Les plus importants, trouvés sur tes vraies données :

1. **PEA, CTO et assurance-vie lus comme du cash.** Le conseiller aurait proposé d'investir de l'argent déjà investi.
2. **Assurance-vie lue à 0 €.** Powens donne des quantités nulles, et le registre jetait ces lignes.
3. **Plusieurs banques ajoutées d'un coup.** Seule la dernière était suivie, et Fortuneo était perdue. Il n'existait pas non plus de bouton pour ajouter une banque.
4. **IBKR invisible.** Sur 261 relevés quotidiens, seul le plus ancien était lu.
5. **Lancement global de l'orchestration toujours en erreur 500.**
6. **Listes déroulantes inutilisables dans les fenêtres.** L'actif manuel ne pouvait pas être saisi.
7. **Compte GMO affiché comme compte courant.**
8. **Vérification X.** Le message était trompeur et les refus étaient comptés comme des lectures facturées.

Trouvés pendant la qualification :

- taux global de fausses promotions non maîtrisé ;
- contrôle de fuite codé en dur ;
- dépôts SEC datés trop tôt ;
- archive WAL sans purge ;
- pile de production qui ne démarrait pas ;
- `x-forwarded-for` du visiteur relayé à l'API ;
- erreurs de l'API en texte brut.

La liste complète, avec les commits et les preuves, est au § 2 du document 10.

**Ajouts demandés en cours de route :**

- actifs manuels transmis au conseiller, avec le choix de l'enveloppe (LDDS…) ;
- bouton « Ajouter une banque » ;
- classification automatique des fonds de l'univers vérifié ;
- budget EODHD partagé ;
- guide `docs/local-dev.md` ;
- skills communautaires et impeccable intégrés.

## 4. Ce qui n'est démontré nulle part

- **Aucun alpha net.** Aucune stratégie n'est inscrite.
- **Aucune prévision meilleure que la référence** en conditions réelles : les premières résolutions arrivent à 7 jours, et une calibration crédible demande des mois.
- **Aucune décision notée.** Les alternatives écartées n'ont pas encore atteint leur échéance (3 mois, 1 an).
- **Aucune valeur du graphe pour tes décisions.** Aucune pondération licite ne relie tes fonds aux sociétés suivies.

## 5. Sécurité : deux secrets à régénérer

- **Le webhook Discord d'alertes** a été collé en clair dans la conversation. Il est utilisé tel quel, à ta demande.
- **Le jeton du serveur MCP « thinkui »**, dans `.vscode/mcp.json`, s'est affiché dans le terminal pendant une vérification. Ce fichier n'est pas commité, et il est maintenant exclu par `.gitignore`.

Aucune clé n'est dans git : le scan de secrets passe. Le User-Agent SEC n'a été passé que sur la ligne de commande, jamais écrit.

## 6. Ce qui te reste à faire

1. **Pousser :** `git push origin alphafabric/v1`.
2. **Remplir `/investissements/reglages`.** Sans ces réglages, le conseiller s'abstient :
   - tes dépenses essentielles ;
   - la validation d'une politique ;
   - le classement de « GMO EUROS » (fonds euros) et de « GMO POSTE AVENIR ».

   Puis clique « Lancer un cycle ».
3. **Ajouter ton LDDS** sur `/patrimoine`, avec l'enveloppe « LDDS ». Relance d'abord `pnpm install`, puis `pnpm dev:apps`.
4. **Dans `.env`, mettre `MARKET_DATA_EODHD_ENABLED=false`.** Le rafraîchissement des cours épuise le quota EODHD gratuit.
5. **Régénérer les deux secrets du § 5.**
6. **Quand le serveur est prêt :** ouvrir le staging (drapeaux de l'étape 1, document 09) et une copie hors site des sauvegardes, puis répéter un déploiement et un retour arrière avant la production.

## 7. Documents

| Document | Contenu |
|---|---|
| [`qualification/00-evidence-matrix.md`](docs/finance-os-intelligence/alphafabric/qualification/00-evidence-matrix.md) | Chaque composant et son niveau de preuve |
| [`qualification/01`](docs/finance-os-intelligence/alphafabric/qualification/01-data-path.md) à [`09`](docs/finance-os-intelligence/alphafabric/qualification/09-vps-and-rollout.md) | Données, gates, décision, pré-inscriptions, graphe, reproductibilité, sécurité, pistes de recherche, VPS |
| [`qualification/10-release-decision.md`](docs/finance-os-intelligence/alphafabric/qualification/10-release-decision.md) | Verdicts, défauts, métriques |
| [`SETUP_REQUIRED.md`](SETUP_REQUIRED.md) | Chaque clé et chaque accès, avec son coût et son test |
| [`docs/local-dev.md`](docs/local-dev.md) | Lancer la prod locale |

---

# Annexe : rapport de la mission initiale (22 octobre 2026)

> Ce qui suit date d'avant la qualification. Plusieurs affirmations y sont corrigées par les § 1 à 4 ci-dessus et par les documents 00 et 10, notamment sur les gates de promotion, la règle de décision et la lecture des comptes.

## Sommaire

1. [En bref](#1-en-bref)
2. [Le mandat et les frontières](#2-le-mandat-et-les-frontières)
3. [La méthode](#3-la-méthode)
4. [Le point de départ : la matrice des affirmations](#4-le-point-de-départ--la-matrice-des-affirmations)
5. [Ce qui a été construit, couche par couche](#5-ce-qui-a-été-construit-couche-par-couche)
6. [Les deux démonstrations de bout en bout](#6-les-deux-démonstrations-de-bout-en-bout)
7. [Mesures et bancs d'essai](#7-mesures-et-bancs-dessai)
8. [Défauts trouvés et corrigés](#8-défauts-trouvés-et-corrigés)
9. [État réel des données et du registre](#9-état-réel-des-données-et-du-registre)
10. [Migrations](#10-migrations)
11. [Tests](#11-tests)
12. [Sécurité](#12-sécurité)
13. [Drapeaux et configuration](#13-drapeaux-et-configuration)
14. [Déployé ou prêt](#14-déployé-ou-prêt)
15. [Retour arrière et exploitation](#15-retour-arrière-et-exploitation)
16. [Coûts](#16-coûts)
17. [Ce qui te revient](#17-ce-qui-te-revient)
18. [Validations qui demandent du temps](#18-validations-qui-demandent-du-temps)
19. [Limites honnêtes et suites recommandées](#19-limites-honnêtes-et-suites-recommandées)
20. [Annexe A : chronologie des commits](#annexe-a--chronologie-des-commits)
21. [Annexe B : où trouver quoi](#annexe-b--où-trouver-quoi)

---

## 1. En bref

Tu m'as demandé de finaliser le nouvel advisor : un système unique, performant et original, dont la finalité est de faire fructifier ton argent. J'ai transformé `intelligence/v1` en **AlphaFabric**, un conseiller financier personnel en quatre couches. Chaque couche ne lit que ce qui était connu à sa date de coupure.

```
MODÈLE DU MONDE  →  MOTEUR DE PRÉVISION  →  MOTEUR DE DÉCISION  →  INTENTION D'EXÉCUTION
(marché, graphe)    (M0 + challengers)       (Wealth Core + méta)    (simulation / paper)
        ↑                    ↓                        ↓
        └── boucle d'apprentissage ← postmortems ← décisions shadow, contrefactuels
```

Ce que cela change concrètement pour ton argent :

- **Une décision ne s'écarte de « ne rien faire » que si elle le bat.** Le gain est mesuré après frais et impôts datés, sur un cube de scénarios commun, et doit dépasser deux erreurs-types. Sinon, le système ne bouge pas.
- **Le Wealth Core reste l'autorité.** Les prévisions ne peuvent incliner qu'un satellite borné, et seulement quand une stratégie a été promue sur preuve prospective.
- **Tout est mesuré :**
  - chaque prévision est enregistrée avant son résultat, puis notée ;
  - chaque alternative rejetée est rejouée à 3 mois et 1 an ;
  - chaque modèle est jugé par un test pré-enregistré, qui le promeut ou le rejette.
- **Rien n'est vendu comme preuve.** Un backtest ou une simulation ne promeut jamais rien. Le tableau de bord affiche « aucun alpha démontré » tant qu'un gate n'a pas dit PROMOTE sur données prospectives.

---

## 2. Le mandat et les frontières

### Frontières absolues, toutes respectées

| Frontière | Comment elle est tenue |
|---|---|
| Aucun ordre réel transmis | Aucune route de soumission. L'exécuteur paper n'est appelé que par les tests. |
| Aucune connexion de courtier live | `BrokerEnvironment = 'simulation' \| 'paper'` : « live » n'existe pas dans les types. La base refuse tout autre environnement (contrainte `exec_intent_no_live`). La porte live renvoie toujours `blocked`. |
| Aucun argent déplacé | Aucune écriture vers un fournisseur bancaire ou de courtage. Les fournisseurs de données sont en lecture seule. |
| Aucun drapeau ne transforme paper en live | Une configuration incomplète ou inconnue retombe en simulation. Le paper exige une autorisation signée Ed25519 et des comptes `DU…` uniquement. |
| Aucun secret écrit | Les clés ne viennent que de l'environnement. Les erreurs ne portent ni URL ni clé. Un scan de secrets tourne en CI. |
| Aucune donnée détruite sans sauvegarde vérifiée | Toutes les migrations ne font qu'ajouter. Les registres sont en ajout seul, par déclencheurs. Seules des bases de test et de démo synthétiques que j'avais créées ont été recréées. |
| Aucun test qui échoue caché | Chaque échec est consigné dans le journal et corrigé, ou signalé. |
| Aucun backtest présenté comme preuve prospective | Le walk-forward est étiqueté « preuve de recherche ». Les démonstrations sont étiquetées « simulation ». |
| Aucune expérience modifiée a posteriori | Les pré-inscriptions sont scellées par hachage. L'unique amendement a eu lieu avant toute donnée ; l'original est conservé et l'amendement le référence. |
| Un LLM ne fixe jamais montant, impôt, limite, conformité, probabilité affichée non calibrée, ordre ou décision | Les sorties de modèle passent par des schémas validés. Les affirmations extraites restent en quarantaine. Le challenger de langage ne produit que des prévisions shadow notées. Le récit est vérifié : aucun chiffre. |
| Aucune donnée privée sur Discord | La garde de confidentialité est renforcée : montants sous toutes leurs formes, chiffres pleine chasse, caractères invisibles, identifiants de compte, nombres groupés. |

**Le passage au trading réel reste hors périmètre.** Il exigera une nouvelle autorisation écrite, distincte, explicite et limitée, plus un nouvel adaptateur et une migration.

---

## 3. La méthode

1. **La matrice des affirmations d'abord** (`00_CLAIM_MATRIX.md`). Chaque affirmation du rapport final d'`intelligence/v1` a été confrontée au code et aux tests, et son statut noté : testée, existante, défectueuse ou absente.
2. **Ensuite, la conception** (`01_DESIGN.md`), en neuf décisions :
   - AF-01 : moteur de prévision en TypeScript dans `finance-engine` ;
   - AF-02 : tables de marché bitemporelles, rendement total reconstruit ;
   - AF-03 : fournisseurs publics d'abord, avec une matrice des besoins ;
   - AF-04 : M0 par simulation historique filtrée, à moyenne prudente ;
   - AF-05 : méta-modèle, seulement des modèles promus ;
   - AF-06 : décision sur l'ensemble complet des candidats, le Wealth Core comme contraintes ;
   - AF-07 : graphe temporel, quarantaine, promotion déterministe ;
   - AF-08 : paper derrière un environnement typé et une autorisation écrite ;
   - AF-09 : cube de scénarios en Rust, expérimental jusqu'à preuve.
3. **Une veille datée** (`02_RESEARCH.md`) :
   - fiscalité et réglementation en vigueur au 21/10/2026 (PFU, enveloppes, PLF 2027, MiCA et stablecoins) ;
   - licences des fournisseurs de données ;
   - état de la science sur la prévision, l'évaluation et les graphes.
4. **Des lots atomiques** : inspecter, chercher, concevoir, implémenter, tester, éprouver, documenter, commiter. Chaque lot est consigné dans `JOURNAL.md`.
5. **Des agents en parallèle** pour les lots indépendants : fournisseurs de données, statistiques, cube, courtier, correctifs de sécurité, graphe du monde, ops, surfaces produit, revue de sécurité. Chacun travaillait dans son arbre de travail, et j'ai fusionné, vérifié et corrigé les conflits.

---

## 4. Le point de départ : la matrice des affirmations

La matrice a révélé des écarts réels dans `intelligence/v1`, que la mission a ensuite comblés :

| Écart trouvé | Ce qui a été fait |
|---|---|
| La garde Discord laissait passer « 900 euros », « €900 », « 7,6 k€ » (bogue de confidentialité P1) | Garde réécrite (`152dd85`), puis durcie après la revue de sécurité (`a6897c9`) |
| Aucun canari de non-anticipation automatisé | Canaris dans le panneau, les prévisions, le régime, les backtests, le graphe (Neo4j et mémoire), PostgreSQL ; suite CI dédiée (`f59c13f`) |
| « Ne rien faire », garder le cash et parquer étaient du texte libre avec un delta de 0 | Méta-moteur : ensemble complet de candidats évalués, ne rien faire comme barre explicite (`7de096f`) |
| Pas de distribution de prévision, de frais par candidat ni de CVaR | Moteur de prévision à distributions, simulateur de portefeuille avec coûts et impôts, cube de scénarios |
| CSP minimale, sans `script-src` | CSP stricte à nonce en production (`6f49ff9`) |
| Restauration de sauvegarde non testée | Exercice de restauration automatisé, archivage WAL, alertes de fraîcheur (`ea69174`) |
| Politique Flash et rapport mensuel insuffisamment testés | Testés et corrigés (`34961f6`, `d85915c`) |

---

## 5. Ce qui a été construit, couche par couche

### 5.1 Modèle du monde : données de marché

- **Plan de données bitemporel (migration 0047).** Barres, observations de séries par millésime, compositions de fonds et profils d'instruments, en ajout seul. L'écriture est ensembliste et idempotente, et `loadMarketStore` relit le tout.
- **Fournisseurs** (`packages/market-data`, agent) :
  - BCE (change, €STR, courbe AAA de 1 à 30 ans, HICP) ;
  - Binance public et Kraken public, recoupés entre eux ;
  - SEC EDGAR ;
  - EODHD, avec une clé payante ;
  - un import CSV strict, rejeté en bloc à la moindre anomalie.
  - Couche HTTP, calendriers de place et horloges de publication.
  - **Yahoo et FRED écartés** : leurs conditions interdisent la collecte automatisée ou le stockage.
- **Matrice des besoins et univers de recherche** (`0406144`).
- **Outils en ligne de commande :**
  - `scripts/market-data/fetch-history.ts` : cache privé ignoré par git ;
  - `load-cache.ts` ;
  - `import-csv.ts` ;
  - `forecast-cycle.ts`.
- **Panneau point-in-time** (`src/market/panel.ts`) :
  - en mode `replay`, uniquement ce qui était disponible *et enregistré* à la coupure ;
  - en mode `research`, ce qui était publiquement disponible ;
  - le rendement total est reconstruit depuis les clôtures brutes et les événements (dividendes, splits, radiations).

### 5.2 Modèle du monde : graphe de connaissances

- **Ontologie `world-1`, résolution d'entités, affirmations, contradictions, promotion, rétractation en cascade** (migration 0048, `8a93951`) :
  - colonnes de provenance ;
  - une contrainte en base garde toute ligne extraite par un modèle en quarantaine (`research`), sauf promotion déterministe ;
  - vue bitemporelle ;
  - cache et journal des appels d'extraction.
- **Exécution du graphe** (agent, migration 0050) :
  - **Graine réelle et datée**, validée par l'ontologie : 9 pays, 3 devises, 10 régulateurs, 3 places, 13 sociétés et gérants, 26 fonds par ISIN, 13 indices, 3 matières premières, 3 détroits.
  - Ses sources : copie dorée GLEIF du 21/10/2026, fichier de tickers SEC, articles EIA cités mot pour mot, page de l'émetteur Xetra-Gold.
  - **Aucune pondération d'indice** : les fiches MSCI, S&P, STOXX et FTSE en interdisent le stockage.
  - **Routeur de modèles d'extraction**, par paliers :
    - ordre : déterministe, puis économique, moyen, frontière ;
    - cache par (empreinte du document, tâche, version, schéma, modèle) ;
    - journal de coût ;
    - plafond de budget ;
    - `not_configured` sans clé.
  - **Classifieur 8-K déterministe**, évalué sur un jeu de référence de 40 exemples : précision 1,00, rappel 41/42.
  - **Pipeline** : capture, puis extraction, puis promotion, derrière `KNOWLEDGE_PIPELINE_ENABLED` (éteint).
  - **Projection Neo4j `world-1`** :
    - deux horloges, « enregistré par Finance-OS » et « publiquement connu » ;
    - transparence vers les sous-jacents ;
    - propagation d'événements de 2 à 4 sauts ;
    - réponses identiques en Cypher et en mémoire.
- **Expositions aux événements** (`de72e8a`, corrigé dans `a6897c9`). Elles sont lues dans le journal PostgreSQL, qui fait foi, jamais dans la projection Neo4j, et selon l'horloge « enregistré » : un événement enregistré tard reste invisible avant son enregistrement. La quarantaine est exclue et un poids inconnu est compté, jamais supposé.

### 5.3 Moteur de prévision

- **M0, la référence `market.m0.fhs_shrunk`**, championne d'office et jamais retirée :
  - volatilité EWMA (λ = 0,94, persistance 0,985) ;
  - forme de Cornish-Fisher et mélange d'erreur de volatilité log-normal ;
  - primes rétrécies vers des a priori par classe d'actifs ;
  - ancrage sur le rendement courant pour les fonds obligataires ;
  - distributions à **23 quantiles**.
- **Challengers en shadow**, tous sur tirages communs :

  | Challenger | Ce qu'il fait |
  |---|---|
  | Tendance 12 mois (TSMOM) | Incline la distribution dans le sens du rendement excédentaire passé |
  | Momentum croisé 12-1 | Classe les instruments d'une même classe d'actifs entre eux |
  | GARCH(1,1) | Volatilité conditionnelle |
  | HAR | Volatilité à composantes jour, semaine, mois |
  | Mis à l'échelle par le régime | S'abstient hors distribution ; il dupliquait M0 sur la crypto, corrigé |
  | Événementiel (familles `event` et `graph`, `be48ec7`) | Élargit la distribution des instruments exposés, par le graphe, à des événements sévères récents ; sévérité tirée d'une table fixe des items 8-K |
  | Appris par postmortem (`26d8e10`) | Sa variance est ajustée par un facteur appris sur un segment de classe d'actifs × horizon |
  | Modèle de langage (`c2fbfe7`) | Cinq quantiles demandés à partir d'un contexte connu à la coupure, prospectif uniquement, éteint par défaut, version liée au modèle |

- **Familles non testées, avec leur raison** (`UNTESTED_FAMILIES`) :
  - valeur et qualité : pas de fondamentaux point-in-time sous licence ;
  - révisions d'analystes, liquidité, réseaux de neurones, arbres, régression régularisée ;
  - macro : FRED interdit ;
  - modèle de langage : sans clé.
- **Méta-modèle** : la référence seule tant qu'aucun challenger n'est promu. Ensuite, moyenne de quantiles avec un poids de 0,25 pour les promus.
- **Notation** : CRPS sur une grille de 100 points (corrigé pour les niveaux inégalement espacés), Brier, PIT, QLIKE, couverture.
- **Moteur de régime** (agent) : variables point-in-time, chaîne de Markov cachée à 3 états avec filtre avant, détection hors distribution par Ledoit-Wolf, CUSUM.
- **Cycle quotidien du worker** (`6f0d313`) :
  1. émettre les prévisions de tous les modèles sur le panneau du jour ;
  2. résoudre les horizons échus ;
  3. enregistrer le régime ;
  4. lancer la boucle d'apprentissage ;
  5. évaluer chaque gate ;
  6. rejouer les contrefactuels ;
  7. noter les décisions shadow.

### 5.4 Évaluation scientifique et gouvernance

- **Statistiques** (agent) :
  - Student-t, khi-deux, variance de long terme HAC ;
  - nombre effectif de résolutions indépendantes ;
  - Diebold-Mariano avec la correction HLN ;
  - coefficient d'information ;
  - tests d'uniformité des PIT robustes aux horizons qui se chevauchent ;
  - PBO par CSCV, ensemble de confiance de modèles (MCS) ;
  - calibration hiérarchique ;
  - DSR ;
  - e-processus anytime-valid.
- **Gates de promotion pré-enregistrés** (`4d14dfd`, durcis dans `4706e78`) :
  - **Gate de prévision :** intégrité du hachage, preuve prospective uniquement, pas de fuite ni de biais du survivant, effet minimal, Diebold-Mariano, e-processus, calibration non dégradée, stabilité du signe, règle d'arrêt.
  - **Gate de stratégie :** la valeur de prévision, plus la valeur de décision, le gain net de frais et d'impôts, le risque, la DSR avec le nombre total d'essais, et la PBO.
- **Gouvernance champion/challenger** (`a0618d9`) :
  - chaque challenger est pré-inscrit une fois par horizon, scellé avant toute preuve ;
  - chaque verdict est enregistré, y compris CONTINUE ;
  - le statut ne change qu'avec le verdict, et un REJECT après un PROMOTE vaut retour arrière.
- **Paliers séquentiels pré-enregistrés** (`157cc0e`), voir §8 : test de Diebold–Mariano HLN à des paliers comptés en résolutions indépendantes, avec une dépense d'α de type Pocock dont la somme reste ≤ α.
- **Amendement avant données** (`75173a3`) : une pré-inscription scellée sans paliers est re-scellée, et seulement si aucune de ses preuves n'est encore résolue. Le document est identique, plus les paliers et un lien `amends` vers l'original, qui reste dans le registre.

### 5.5 Moteur de décision

- **Cube de scénarios et générateur à copule gaussienne** (agent) :
  - équivalent certain CRRA, CVaR ;
  - erreur-type appariée du gain ;
  - aversion au risque déduite de ta politique par optimisation inverse.
- **Estimateur de préférences révélées** (expérimental ; γ et λ seulement).
- **Méta-moteur au-dessus du Wealth Core** (`7de096f`, `1014521`) :
  - **Candidats :** l'ensemble complet, par ressource (surplus, chaque ligne, satellites).
  - **Évaluation :** tous sur le même cube, après frais et règles fiscales françaises datées. La richesse de départ est la valeur liquidative après impôt.
  - **Sélection :** seulement si le candidat bat « ne rien faire » de `max(gain minimal, 2 erreurs-types)`.
  - **Obligations :** sortie réglementaire, déficit de tampon.
  - **Satellites :** seulement si leur stratégie est promue ; jamais de Kelly plein.
  - **Garde-fou :** le compte courant garde toujours sa trésorerie d'exploitation.
  - **Repli :** sans prévision ou en cas d'erreur, le cœur décide seul (`DECISION_META_ENGINE_ENABLED`).
- **Épisodes de décision chaînés par hachage, enrichis.** Chacun fige la méta-décision et le contexte sur lequel elle reposait : régime, chaque modèle@version utilisé, niveaux de preuve, stratégies promues.

### 5.6 Après la décision : mesurer et apprendre

- **Simulateur de portefeuille réaliste** (`a5894ae`) : exécution à la séance suivante, coûts explicites, impôts par enveloppe (PEA, CTO, crypto, assurance-vie, PER, livrets), radiations.
- **Attribution et postmortems calculés** (`9dcd9f2`) : sélection, allocation, taille, timing, enveloppe et impôt, frais, glissement. Les causes possibles sont la malchance, la mauvaise calibration, le processus de décision, l'exécution, la qualité des données, l'événement imprévu et la thèse invalidée.
- **Portefeuilles contrefactuels** (`db0b8b7`) :
  - bras rejoués : ne rien faire, cœur seul, advisor complet, advisor promu seul, sans Flash, Flash seul, référence passive, alpha égal, champion actuel, chaque challenger ;
  - ils partent des candidats enregistrés **au moment de la décision**, jamais reconstruits après coup.
- **Décisions shadow notées** (`10d55ef`). Chaque alternative sérieuse rejetée est rejouée à 3 mois et 1 an contre la sélection : même simulateur, mêmes coûts, mêmes impôts. Un tableau de score applique un test de signe : le classement du moteur bat-il le hasard ?
- **Boucle d'apprentissage** (`26d8e10`, durcie dans `157cc0e`) :
  1. diagnostic de calibration de M0 par segment (KS sur les PIT et test de couverture, en Bonferroni) ;
  2. postmortem ;
  3. hypothèse au laboratoire ;
  4. challenger paramétrique scellé avec toute sa grille de recherche ;
  5. shadow.

  Un seul challenger ouvert par segment, et une version rejetée n'est jamais retentée.

### 5.7 Exécution : simulation et paper

- **Frontière d'exécution prête pour le paper** (`packages/broker`, agent) :
  - autorisation signée Ed25519 par le propriétaire (périmètre, compte, durée de 92 jours au plus, plafonds, nonce unique) ;
  - garde de compte paper `DU…` ;
  - passerelle en HTTPS, sur liste blanche exacte ;
  - questions de confirmation refusées ;
  - écriture unique ;
  - coupe-circuit ;
  - une soumission interrompue devient `UNKNOWN` et n'est jamais renvoyée ;
  - porte live toujours fermée.
- **Journal paper PostgreSQL et routes d'administration désactivées** (migration 0051, agent ops) : statut, enregistrement et révocation d'une autorisation. **Aucune route de soumission.**
- **Notionnel déclaré contrôlé** (`a6897c9`) : il ne peut plus être inférieur à l'exposition au prix limite, et un instrument en devise étrangère exige un taux explicite.

### 5.8 Cube de scénarios en Rust (expérimental)

Le crate `crates/hypercube` reproduit le TypeScript au bit près, avec un banc d'équivalence et un repli. Le cube du foyer se calcule en 38 ms sur CPU. **GPU rejeté**, Rust maintenu en voie expérimentale.

### 5.9 Surfaces produit (agent)

- **Page Investissements v2** :
  - un plan comparé à « ne rien faire » à 3 mois et 1 an ;
  - pour chaque ressource, les options avec statut, gain ± erreur, pire 5 %, frais, impôts et raison ;
  - le contexte de la décision ;
  - les données manquantes.
- **Tableau de bord Performance** :
  - le statut honnête en tête : MOTEUR ALPHA OPÉRATIONNEL, COLLECTE DE PREUVES ACTIVE, AUCUN ALPHA DÉMONTRÉ À CE JOUR ;
  - les portefeuilles contrefactuels avec intervalles bootstrap et mention « trop court » sous 12 et 36 mois ;
  - la calibration des prévisions ;
  - le registre de recherche, avec chaque contrôle de gate ;
  - « Le choix bat-il ce qu'il a écarté ? ».
- **Rapport mensuel court** : statut, calibration, signaux, trous de données, plan du mois suivant.
- **Discord** : Flash, rapport mensuel et système, tous sous garde de confidentialité.

### 5.10 Exploitation (agent)

- **Portes CI nommées**, plus un job d'intégration PostgreSQL 16 et Neo4j 5.26, et un unique contrôle requis « CI gate ».
- **Scan de secrets**, liste d'interdiction du bundle client, parité des variables Compose.
- **Santé de production** (`GET /ops/production-health`) :
  - contrôles : fraîcheur des données, émission des prévisions, couverture de M0, retard de la projection, cycle de décision, lettres mortes, âge des sauvegardes, archivage WAL ;
  - alertes critiques horaires vers le canal système.
- **Sauvegardes** : archivage WAL, exercice de restauration (chaîne 3/3, hachages 12/12, sauvegarde corrompue rejetée), procédure de restauration à un instant donné.

### 5.11 Mesure GraphRAG ou RAG (`b5e8646`)

Le module `knowledge/retrieval.ts` rassemble :

- BM25 brut et BM25 daté ;
- un planificateur de requêtes de graphe et un routeur ;
- un jeu de référence de 23 questions écrites à la main ;
- 10 formulations réservées, écrites après le gel du planificateur.

Le planificateur est remplaçable : un planificateur par modèle de langage pourra se mesurer sur le même jeu. Résultats au §7.

### 5.12 Documentation

- **Mise à jour :** `docs/architecture.md` (section AlphaFabric), `docs/operations.md` (exploitation des prévisions et du laboratoire, sauvegardes et PITR), `docs/configuration.md` (chaque drapeau), `docs/advisor.md`, `docs/deployment.md`.
- **Dossier `docs/finance-os-intelligence/alphafabric/`** : matrice des affirmations, conception, veille, journal, rapport final, deux démonstrations, banc GraphRAG, walk-forward.

---

## 6. Les deux démonstrations de bout en bout

Les deux font tourner **le code de production du worker** contre PostgreSQL, une fois par semaine simulée, sur des données synthétiques clairement étiquetées. Elles prouvent la mécanique, pas un avantage sur les marchés réels.

### Démonstration 1 : de l'événement du monde au verdict champion / challenger (`docs/.../demos/01-world-event.md`)

Le parcours, chaque semaine simulée :

1. Des dépôts 8-K synthétiques deviennent publics.
2. Ils sont capturés comme épisodes.
3. Le tier déterministe du routeur les transforme en `Event AFFECTS société` dans le journal `world`.
4. Le cycle de marché lit les chemins d'exposition événement → société → fonds.
5. Le challenger événementiel élargit sa distribution ; sa prévision porte les chemins qui l'expliquent.
6. Les prévisions sont résolues et notées, et les gates tranchent.

Résultat sur 234 semaines :

- **À 21 séances, le challenger est rejeté et M0 reste champion.** Son gain est réel et stable (+0,0033 de CRPS normalisé, positif dans les trois sous-périodes), mais sous l'effet minimal pré-enregistré (0,01).
- **À 63 et 252 séances**, la collecte continue ; il est plutôt nuisible à 252.

Lecture : la variable dérivée du graphe porte de l'information. Mais la sensibilité fixée d'avance réagit trop peu à un choc qui double la volatilité. Un successeur serait une **nouvelle** hypothèse, pré-enregistrée, jamais une retouche de celle-ci.

### Démonstration 2 : de la prévision ratée à la promotion ou au rejet (`docs/.../demos/02-learning-loop.md`)

Le marché synthétique a des rendements autocorrélés, donc M0 y est trop étroit à court terme. Sur 215 semaines :

| Semaine ou date | Ce qui se passe |
|---|---|
| Semaine 40 | La boucle diagnostique le segment crypto × 7 jours (couverture à 90 % de 70 %, test de calibration p = 0,004) et calcule la cause `forecast_miscalibrated`. Elle crée l'hypothèse et pré-inscrit le challenger ×1,60, avec sa grille de 19 échelles. |
| Ensuite | Le challenger tourne en shadow ; seules ses prévisions émises après son inscription comptent. |
| 2034-09-18 | **Promotion** : le palier de 48 résolutions indépendantes est franchi (p = 3,8·10⁻⁴ pour un seuil de 1,0·10⁻³). |
| 2037-01-05 | **Rejet** de six challengers fixes dont l'amélioration reste sous l'effet minimal, à l'échéance de leur règle d'arrêt. Aucun n'a été promu à tort. |

---

## 7. Mesures et bancs d'essai

| Mesure | Résultat |
|---|---|
| **GraphRAG ou RAG** (`benchmarks/2026-10-22-graphrag-vs-rag.md`) | Sur les questions que le planificateur comprend, le graphe gagne : compositions F1 1,00 contre 0,49, listes complètes 1,00 contre 0,94, questions « que savait-on à telle date » 1,00 contre 0,38 en texte brut et 0,75 en texte daté. Le RAG sans date répond 3 fois avec une source postérieure à la question. **Mais** le planificateur à gabarits ne comprend aucune des 10 formulations réservées, et le routeur retombe alors sur le texte daté (F1 0,64, aucune fuite). Le goulot est le planificateur. |
| **Moteur de graphe** (`scripts/graph-bakeoff/RESULTS.md`, 1,3 M et 13 M d'arêtes) | Neo4j Community retenu : 1,5 Go jusqu'à environ 1,3 M d'arêtes, au-delà environ 1 Go plus la taille du stockage. Mesuré : filtres « au moment de », transparence, propagation, crash pendant une écriture, reconstruction. LadybugDB rejeté comme graphe de service. Requête hybride vecteur + graphe non mesurée : sans modèle d'embedding, ce serait chronométrer des vecteurs aléatoires, et Qdrant sert déjà les vecteurs. |
| **Cube de scénarios** (`crates/hypercube/BENCHMARK.md`) | Résultats TypeScript et Rust identiques au bit près, 38 ms sur CPU pour le cube du foyer, GPU rejeté |
| **Walk-forward crypto** (`backtests/2026-10-21-crypto-walk-forward.md`) | GARCH et HAR battent M0 à 7 et 30 jours (DM p 0,004–0,013). La tendance est neutre à négative, le régime nettement moins bon. M0 est trop étroit à court terme (environ 79 % de couverture) et calibré à 90 et 365 jours. **Preuve de recherche uniquement.** |
| **Puissance du gate** (simulation dans `promotion.test.ts`) | Taux de fausse promotion < 0,075 sur 400 expériences à la frontière de H0 (α = 0,05). Puissance > 90 % à l'effet de la démonstration 2. |
| **Classifieur 8-K** | Précision 1,00, rappel 41/42 sur 40 exemples étiquetés à la main. Cela mesure les règles, pas la précision sur le terrain. |

---

## 8. Défauts trouvés et corrigés

Les plus importants d'abord.

1. **Le gate de promotion n'avait quasiment aucune puissance** (trouvé par la démonstration 2).
   - Le symptôme : un challenger nettement meilleur (Diebold–Mariano p = 9·10⁻⁵ après 61 tours) restait bloqué. L'e-process était à 1,07 pour un seuil de 120.
   - La cause : les écarts de score sont bornés à 1 mais dispersés autour de 0,05, donc l'e-process misait environ un vingtième de la mise de Kelly. Il lui aurait fallu environ 600 résolutions indépendantes, soit environ 12 ans : plus que toute règle d'arrêt.
   - **Correction :** paliers séquentiels pré-enregistrés (§5.4), puis amendement avant données des 22 expériences réelles.
2. **Le test de calibration de la boucle d'apprentissage était aveugle à son propre cas d'usage.** Le KS sur les PIT donne p = 0,08 pour 79 % de couverture sur 300 résolutions indépendantes. **Correction :** ajout d'un test de couverture.
3. **Le postmortem attribuait une mauvaise calibration à la malchance.** **Correction :** un test de segment significatif constitue désormais un motif, pas de la malchance.
4. **Les lectures historiques du graphe révélaient des révisions futures** : elles montraient quand une déclaration serait remplacée. Trouvé par la suite de canaris, corrigé dans le modèle de référence et en Cypher (`73fb323`).
5. **La garde Discord laissait passer des montants** (matrice des affirmations), puis des chiffres déguisés (revue de sécurité). Corrigée deux fois.
6. **La quarantaine pouvait fuir après promotion.** Une déclaration promue puis relue ou rétractée continuait d'alimenter les expositions, et relire une nouvelle aurait rétrogradé une affirmation promue. Corrigé (`a6897c9`).
7. **Le catalogue affirmait à tort qu'un challenger de langage était « prêt ».** Il est maintenant réellement implémenté (`c2fbfe7`).
8. **Défauts du moteur de décision :**
   - la richesse de départ était brute alors que les métriques étaient après impôt ; elle est désormais la valeur liquidative après impôt ;
   - un financement trop agressif vidait le compte courant ; la trésorerie d'exploitation est maintenant gardée.
9. **Défauts de prévision :**
   - le challenger de régime dupliquait M0 sur la crypto ;
   - un instrument périmé pouvait avoir une date de résolution antérieure à son émission ;
   - le CRPS ne tenait pas compte des niveaux inégalement espacés.
10. **Défauts statistiques :**
    - l'ensemble de confiance de modèles avait une orientation inversée ;
    - l'exigence de 60 résolutions effectives était inatteignable ; elle est remplacée par un plan par horizon ;
    - les périodes sautées du coefficient d'information sont maintenant traitées comme manquantes.
11. **Résolution d'entités trop permissive** : « Appl » correspondait à Apple. Le flou n'est plus admis qu'à partir de 6 caractères, avec un ratio de longueur ≥ 0,85.
12. **Le cache d'extraction ne pouvait jamais servir une réponse** : sa clé incluait la sortie (corrigé par l'agent graphe).
13. **Divers :**
    - l'image Docker n'incluait pas les paquets broker et market-data ;
    - le contrôle de types de l'API et la parité du contrat de démo étaient cassés ;
    - le champ de provenance du graphe de démo était dupliqué après fusion.

---

## 9. État réel des données et du registre

Base de recherche `finance_os_research`, alimentée uniquement de données publiques réelles. Au 22/10/2026 :

| Élément | État |
|---|---|
| Barres crypto | Environ 8 300 : BTC, ETH, SOL, USDC, EURC (Binance et Kraken recoupés), rafraîchies le 22/10 |
| BCE | Environ 28 500 taux de change et environ 30 400 observations de séries (€STR, courbe AAA de 1 à 30 ans, HICP) |
| ETF | **Aucune donnée** : il faut la clé EODHD ou des CSV d'émetteur |
| Prévisions de marché | 280 enregistrées le 21/10 et le 22/10 : 172 émises, 108 abstentions motivées. **Première résolution le 28/10.** |
| Pré-inscriptions | 48 : 22 originales, 22 amendements avant données, 4 pour le challenger événementiel. 68 verdicts, tous CONTINUE. |
| Challengers appris réels | `market.learned.vol_scale.crypto.7d@scale=1.40` et `…crypto.30d@scale=1.35`, nés du walk-forward de recherche (couverture de 79 % et 78,6 %), étiquetés `research_backtest`, jugés sur données prospectives uniquement |
| Graphe du monde | Graine réelle disponible ; pipeline de capture éteint (il faut un User-Agent SEC à ton nom) |
| Décisions shadow et contrefactuels | Démarreront au premier épisode de production doté d'une méta-décision |
| Paper | Prêt et éteint |
| Live | **N'existe pas** |

---

## 10. Migrations

Toutes les migrations ne font qu'ajouter : tables, contraintes, déclencheurs. Les tables de registre sont en ajout seul.

| Migration | Contenu |
|---|---|
| 0047 `market_data_plane` | Barres, séries par millésime, compositions de fonds, profils d'instruments |
| 0048 `world_knowledge_graph` | Provenance, contrainte de quarantaine, vue bitemporelle, entités, preuves, dépendances, invalidations, contradictions, cache et appels d'extraction |
| 0049 `alpha_lab_and_paper_boundary` | Pré-inscriptions, verdicts, états de régime, décisions shadow et leurs résultats, runs contrefactuels, frontière paper |
| 0050 `knowledge_mentions` | Résultats de résolution des mentions extraites : la quarantaine des ambiguës |
| 0051 `paper_execution_journal` | Exécutions paper, horodatage des événements d'intention, journal des sauvegardes, déclencheurs d'ajout seul |

Le chaînage des instantanés Drizzle a été vérifié (0049 → 0050 → 0051), et `drizzle-kit check` passe. Une base neuve applique les 52 migrations.

---

## 11. Tests

Sur l'arbre final, base PostgreSQL neuve et Neo4j, le 22/10/2026 :

| Suite | Résultat |
|---|---|
| API | 949 réussis, 0 échec |
| Web (vitest) | 735 réussis (107 fichiers) |
| Worker | 355 réussis |
| finance-engine | 574 réussis |
| db (PostgreSQL + Neo4j) | 84 réussis |
| broker | 82 réussis |
| market-data | 90 réussis |
| ai | 60 réussis |
| env | 31 réussis |
| api-contract | 8 réussis |
| Rust (`cargo test`) | 16 réussis, clippy propre (lot ops) |
| E2E Playwright (démo et CSP) | 9 réussis (lot produit) |
| Contrôle de types | Propre dans tous les paquets |
| Lint et format | Propres sur tout le dépôt (le fichier vide signalé a été supprimé) |
| Parité Compose | OK |

**Canaris de non-anticipation**, qui échouent si une donnée future change un résultat :

- panneau : macro révisée, opérations sur titres tardives, radiation, composition d'ETF ;
- prévisions, régime, backtests ;
- graphe sur les deux horloges, quarantaine comprise ;
- PostgreSQL, de bout en bout ;
- contexte du challenger de langage ;
- expositions aux événements.

Deux variantes volontairement fautives sont attrapées.

**Non exécutés :**

- le flux GitHub Actions lui-même (ses commandes ont tourné localement) ;
- le smoke test de l'image Docker ;
- un E2E admin, faute de session admin ici ;
- les vérifications Python ;
- tout ce qui touche la production.

---

## 12. Sécurité

Revue en lecture seule de toute la branche par un agent dédié, avec vérification de chaque piste dans le code.

**Aucune faille critique, élevée ni moyenne.** Ce qui a été vérifié et tient :

- **Courtier :** environnement typé simulation | paper, repli en simulation, contrainte en base, porte live fermée.
- **Exécution :** aucune transmission d'ordre ; autorisation signée avec contrôles stricts.
- **Secrets :** aucun dans les erreurs, journaux ou fichiers.
- **Injections :** aucune injection SQL ni Cypher ; pas de SSRF.
- **Accès :** comparaison du jeton interne à temps constant ; routes de service sur liste blanche exacte ; mode de session signé.
- **Mode démo :** isolé, chaque POST répond 403.
- **Modèles :** les sorties sont validées et leurs citations doivent figurer mot pour mot dans la source ; les lectures de décision et de prévision excluent `research`.

**Cinq faiblesses basses, aucune atteignable aujourd'hui.** Quatre sont corrigées (`a6897c9`) :

1. Le notionnel déclaré d'un ordre pouvait être inférieur à son exposition.
2. Une déclaration promue puis remplacée continuait de nourrir les expositions.
3. Le récit laissait passer des montants écrits en lettres.
4. La garde Discord laissait passer chiffres pleine chasse, caractères invisibles, identifiants de compte IBKR et nombres groupés.

**Reste ouverte :** deux domaines d'éditeur différents comptent comme deux sources indépendantes. C'est sans effet tant que rien ne peut être promu (aucune précision d'extracteur mesurée). Correctif recommandé avant d'activer la promotion : regrouper par URL canonique ou par empreinte de quasi-doublon.

---

## 13. Drapeaux et configuration

| Drapeau | Défaut | Rôle |
|---|---|---|
| `DECISION_META_ENGINE_ENABLED` | activé | Méta-moteur au-dessus du cœur. Déterministe, sans modèle de langage ni exécution. L'éteindre laisse le cœur décider seul. |
| `FORECASTS_ENABLED` | activé | Cycle quotidien : prévisions, résolutions, gouvernance, boucle d'apprentissage, contrefactuels, décisions shadow |
| `KNOWLEDGE_PIPELINE_ENABLED` | éteint | Capture et extraction du graphe du monde |
| `MARKET_LLM_CHALLENGER_ENABLED` | éteint | Challenger de langage, avec une clé de modèle seulement |
| `PRODUCTION_HEALTH_ALERTS_ENABLED` | activé | Alertes critiques sans montant, mises en file (le relais Discord est éteint par défaut) |
| `NOTIFICATION_RELAY_ENABLED` | éteint | Envoi vers Discord |
| `GRAPH_PROJECTION_ENABLED` | éteint | Projection Neo4j |
| `PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY` | absent | Sans elle, le paper répond `paper_not_configured` |
| `KNOWLEDGE_EXTRACTION_DAILY_BUDGET_USD` et `…_MONTHLY_…` | — | Plafonds de dépense des modèles (extraction et challenger) |

Chaque drapeau est décrit dans `docs/configuration.md`.

---

## 14. Déployé ou prêt

| Composant | État |
|---|---|
| Tout le code | **Prêt, non déployé** (aucun accès production) |
| Données publiques réelles et registre prospectif | **En fonctionnement** sur une base de recherche locale (`finance_os_research`). Le cycle quotidien est à relancer chaque jour, ou il tournera via le worker une fois déployé. |
| Paper | Prêt, éteint |
| Live | N'existe pas |

---

## 15. Retour arrière et exploitation

**Retour arrière :**

1. Éteindre les drapeaux : `DECISION_META_ENGINE_ENABLED` (le cœur décide alors seul, sans redéploiement), puis `FORECASTS_ENABLED`, `KNOWLEDGE_PIPELINE_ENABLED`, `MARKET_LLM_CHALLENGER_ENABLED`, `PRODUCTION_HEALTH_ALERTS_ENABLED`, `GRAPH_PROJECTION_ENABLED`, `NOTIFICATION_RELAY_ENABLED`.
2. Revenir à l'image précédente : les tables restent en place, sans lecture.
3. Ne jamais supprimer une table du registre sans sauvegarde restaurée et vérifiée (`scripts/db-backup.ts drill`).

**Exploitation**, détaillée dans `docs/operations.md` :

- **Charger les données :** `scripts/market-data/fetch-history.ts`, puis `load-cache.ts`. Pour les ETF sans clé : `import-csv.ts`.
- **Cycle à la main :** `bun scripts/market-data/forecast-cycle.ts`, idempotent par séance d'origine.
- **Recherche, jamais promotionnelle :**
  - `scripts/research/walk-forward.ts` et `learning-loop.ts` ;
  - `retrieval-benchmark.ts` ;
  - `scripts/demo/*.ts`, sur une base `*_demo` seulement.
- **Santé :** `GET /ops/production-health`.

---

## 16. Coûts

| Poste | Coût |
|---|---|
| BCE, Binance public, Kraken, SEC | 0 € |
| EODHD (ETF européens) | Abonnement payant, à ton choix |
| Modèles de langage | 0 € tant qu'aucune clé n'est donnée. Avec une clé : environ un appel par instrument, par horizon et par jour pour le challenger, au tier moyen et sous cache, plus l'extraction de nouvelles si tu l'actives. Le tout est plafonné par les deux budgets. |
| Infrastructure | Neo4j environ 1,5 Go de RAM à l'échelle actuelle, un volume pour les archives WAL, aucun GPU |

---

## 17. Ce qui te revient

| # | Action | Pourquoi |
|---|---|---|
| 1 | ~~`rm apps/worker/src/forecasts/shadow-outcome-cycle.ts`~~ | **Fait.** Fichier vide laissé par une écriture que le bac à sable avait refusée. |
| 2 | `pnpm install` avec pnpm 11.28 | Le lockfile a changé (broker, market-data, ai). Trois liens d'espace de travail ont été recréés à la main faute de pnpm 11 ici, et l'agent ops a réparé des liens que pnpm avait cassés. |
| 3 | Clé EODHD (`EODHD_API_KEY`) ou CSV de VL d'émetteur | Prévisions et décisions sur les ETF du PEA et du CTO |
| 4 | `SEC_EDGAR_USER_AGENT` (« Nom contact@domaine ») | Capture des dépôts 8-K. Je n'ai pas utilisé ton adresse sans ton accord. |
| 5 | Une clé `AI_ANTHROPIC_API_KEY` ou `AI_OPENAI_API_KEY`, puis `MARKET_LLM_CHALLENGER_ENABLED` et `KNOWLEDGE_PIPELINE_ENABLED` | Challenger de langage, extraction de nouvelles, planificateur de questions par modèle (le goulot du GraphRAG) |
| 6 | Webhooks Discord | Flash, rapport mensuel, alertes système |
| 7 | Accès production | Déploiement, sauvegardes réelles, restauration à un instant donné, copie hors site, smoke tests |
| 8 | `.env.example` et `.env.prod.example` | Le bac à sable interdit leur lecture. Les nouvelles variables sont dans Compose et `docs/configuration.md`. |
| 9 | Budget du bundle web | Relevé de 3,40 à 3,75 Mo bruts pour les nouvelles pages (+78 ko bruts, +22 ko gzip). À réduire si tu préfères l'ancien plafond. |
| 10 | Relancer le cycle quotidien sur `finance_os_research` | Pour que les preuves continuent de s'accumuler localement d'ici le déploiement (la première résolution tombe le 28/10) |
| 11 | Trading réel | **Hors périmètre.** Il faudra une nouvelle autorisation écrite, distincte, explicite et limitée. |

---

## 18. Validations qui demandent du temps

| Validation | Au plus tôt |
|---|---|
| Premières résolutions crypto à 7 jours | 28 octobre 2026 |
| Premier palier des challengers à 7 jours (24 résolutions indépendantes) | Environ 6 mois de prévisions quotidiennes |
| Premier palier des challengers à 30 jours | Environ 2 ans |
| Horizons actions (21, 63 et 252 séances) | Dès que les données ETF existent, puis 2 à 8 ans selon l'horizon |
| Décisions shadow notées | 3 mois et 1 an après le premier épisode de production avec méta-décision |
| Tout « alpha démontré » | Uniquement un verdict PROMOTE sur preuve prospective, jamais un backtest ni une simulation |

---

## 19. Limites honnêtes et suites recommandées

**Limites :**

- Le système ne garantit aucun gain. Sa valeur aujourd'hui :
  - décider après frais et impôts ;
  - ne pas agir quand le gain attendu est sous le bruit ;
  - mesurer sans complaisance.
- La question « ses modèles battent-ils la référence ? » ne trouvera de réponse que dans des mois, et la réponse peut être non : le gate le dira.
- Le challenger événementiel, tel que pré-inscrit, réagit trop peu.
- Le planificateur de questions du graphe ne généralise pas encore : il s'abstient plutôt que d'inventer.
- Les démonstrations utilisent des données synthétiques : elles valident la mécanique, pas un effet de marché.
- Sans données ETF, le cœur du patrimoine (PEA et CTO) n'a pas encore de prévisions de marché réelles. La crypto seule est couverte.

**Suites recommandées, dans l'ordre :**

1. Brancher les données ETF (EODHD ou CSV), puis déployer. C'est ce qui donne aux décisions sur ton patrimoine principal leurs prévisions réelles.
2. Fournir une clé de modèle, puis mesurer un planificateur de questions par modèle sur le jeu GraphRAG, formulations réservées comprises.
3. Corriger la règle d'indépendance des sources avant d'activer la promotion des affirmations.
4. Pré-inscrire, comme nouvelle hypothèse, un successeur du challenger événementiel : sensibilité plus forte, décroissance qui dépend de l'horizon.
5. Laisser le temps faire son travail : relire le tableau de bord Performance chaque mois, et ne jamais promouvoir à la main.

---

## Annexe A : chronologie des commits

107 commits de la mission, du plus ancien au plus récent.

```
d2299d1 2026-10-21 feat(alphafabric): claim matrix, design, point-in-time market panel and forecast contracts
eecfd6e 2026-10-21 feat(db): bitemporal market data plane with set-based idempotent writes
152dd85 2026-10-21 fix(worker): Discord privacy guard catches every amount form, paced relay
ffc56d1 2026-10-21 feat(forecast): market Forecast Engine with M0, challengers and walk-forward scoring
34961f6 2026-10-21 fix(intelligence): Flash policy tested, cancellations and opportunities gated
d85915c 2026-10-21 fix(intelligence): monthly report follow-up adds up, content tested
f41ceae 2026-10-21 feat(alphafabric): regime engine (PIT features, 3-state HMM, Ledoit-Wolf OOD, CUSUM)
ac06483 2026-10-21 feat(evaluation): Student-t, chi-square and HAC long-run variance
aa4ebf6 2026-10-21 feat(evaluation): effective number of independent resolutions
63ca7a4 2026-10-21 feat(evaluation): Diebold-Mariano test with the HLN correction
0017e15 2026-10-21 feat(evaluation): information coefficient and rank IC through time
d35a389 2026-10-21 feat(evaluation): PIT uniformity tests robust to overlapping horizons
8a93951 2026-10-21 feat(graph): world knowledge graph with quarantined claims and deterministic promotion
8321c46 2026-10-21 merge: regime engine lot
b5a571a 2026-10-21 chore(finance-engine): export the regime engine entry point
386f030 2026-10-21 feat(evaluation): probability of backtest overfitting by CSCV
a171c92 2026-10-21 feat(evaluation): Model Confidence Set with T_max and T_R
86d6fab 2026-10-21 feat(forecast): regime-scaled volatility challenger
89b012e 2026-10-21 feat(evaluation): hierarchical calibration with effective-count fallback
a5894ae 2026-10-21 feat(backtest): realistic portfolio simulator, explicit cost model and metrics
9dcd9f2 2026-10-21 feat(attribution): outcome attribution and computed postmortems
86c84e1 2026-10-21 docs(alphafabric): journal after the first six lots
273c7f3 2026-10-21 feat(decision): scenario cube evaluator and Gaussian-copula generator
1fa5d52 2026-10-21 feat(decision): experimental revealed-preference estimator (γ, λ only)
b323d9a 2026-10-21 feat(hypercube): experimental Rust scenario cube with exact safety checks
5d66141 2026-10-21 feat(hypercube): equivalence harness, fail-soft wrapper and benchmark
1368652 2026-10-21 docs(hypercube): benchmark results and GPU / Rust-lane decisions
66e73b6 2026-10-21 merge: scenario cube evaluator, copula generator and preference estimator (hypercube lot, part 1)
3104284 2026-10-21 feat(broker): paper-ready execution boundary behind a signed authorization
6e22649 2026-10-21 merge: Scenario Hypercube experiment (Rust crate, equivalence, benchmark, GPU rejection)
460effc 2026-10-21 merge: paper-ready execution boundary (@finance-os/broker)
0fc5b7c 2026-10-21 docs(alphafabric): dated research scan; register the broker workspace package
6f49ff9 2026-10-21 fix(web): strict nonce-based content security policy in production
4e12ccf 2026-10-21 merge: security and notification fixes (privacy guard, Flash policy, monthly report, nonce CSP)
90d3146 2026-10-21 feat(evaluation): synchronous SHA-256 and canonical JSON
4d14dfd 2026-10-21 feat(evaluation): pre-registered forecast and strategy promotion gates
5665e5f 2026-10-21 fix(evaluation): spacing-aware CRPS for unequally spaced quantile levels
7de096f 2026-10-21 feat(decision): Meta Decision Engine over the Wealth Core
e6032c2 2026-10-21 feat(db): alpha laboratory registry and the paper boundary in PostgreSQL
b1118b6 2026-10-21 feat(forecast): M0 anchors bond funds on their current yield
c6f4747 2026-10-21 fix(evaluation): keep skipped IC periods as missing in the HAC
98509a3 2026-10-21 perf(evaluation): CSCV testing-half sums from column totals
4706e78 2026-10-21 fix(evaluation): harden the promotion gates after review
3587ac2 2026-10-21 feat(market-data): provider HTTP layer, calendars and publication clocks
780dede 2026-10-21 feat(market-data): ECB, Binance public, Kraken and SEC EDGAR adapters
a974e22 2026-10-21 feat(market-data): EODHD end-of-day adapter and strict manual CSV import
c45824e 2026-10-21 merge: scientific evaluation statistics and pre-registered promotion gates
0406144 2026-10-21 feat(market-data): requirements matrix and curated research universe
587361c 2026-10-21 feat(market-data): history fetch and manual import CLIs
6f0d313 2026-10-21 feat(worker): daily market forecast cycle accrues prospective evidence
0346164 2026-10-21 merge: market data plane providers (ECB, Binance public, Kraken, SEC EDGAR, EODHD, manual CSV)
ebee654 2026-10-21 chore(market-data): register the package and its Tokyo calendar
a0c6895 2026-10-21 feat(research): real-data forecast cycle and recorded crypto walk-forward
a0618d9 2026-10-21 feat(governance): pre-registered champion/challenger gates on prospective evidence
165994e 2026-10-21 style(worker): drop an unnecessary assertion in market governance
b525b67 2026-10-21 fix(ci): copy broker and market-data manifests into the Docker build
fb9bfcd 2026-10-21 feat(automation): let reconciliation return a located UNKNOWN order to SUBMITTED
1014521 2026-10-21 feat(intelligence): the decision cycle runs the meta engine over the Wealth Core
db0b8b7 2026-10-21 feat(counterfactual): portfolios replayed from what each episode recorded
73fb323 2026-10-21 fix(graph): as-known-at reads no longer reveal later revisions
f59c13f 2026-10-21 test(canaries): leakage canary suite across panel, forecasts, regime and backtests
5d4463a 2026-10-21 feat(ai): extraction model router, deterministic 8-K classifier and gold-set harness
26d8e10 2026-10-21 feat(learning): postmortems propose pre-registered challengers
10d55ef 2026-10-21 feat(shadow): rejected alternatives are scored against the selection
bd8bb07 2026-10-21 feat(db): record entity-resolution outcomes of extracted mentions (migration 0050)
62c1d21 2026-10-21 feat(graph): ontology world-1 projection with public clock, look-through and event propagation
be48ec7 2026-10-21 feat(forecast): event-conditioned challenger fed by graph exposures
d0988fe 2026-10-21 docs(alphafabric): journal through the learning loop, shadow scoring and event challenger
41608b0 2026-10-21 fix(api): restore the API typecheck and demo contract parity
842eb58 2026-10-21 feat(execution): PostgreSQL paper journal and admin authorization routes (disabled)
99efb12 2026-10-21 docs: AlphaFabric layers in the architecture, market forecast runbook
54fdf37 2026-10-21 feat(db): alpha registry reads for the performance dashboard
613a937 2026-10-21 feat(intelligence): AlphaFabric surfaces in the decision, performance and report contracts
3a7e46f 2026-10-21 fix(knowledge): per-source keys of extracted claims, latest-version filters, cache key
5527666 2026-10-21 feat(knowledge): dated, licence-clean world seed validated against world-1
e8948f6 2026-10-21 feat(worker): knowledge pipeline behind KNOWLEDGE_PIPELINE_ENABLED
6ee43fb 2026-10-21 test(knowledge): project the real seed with a household into Neo4j
02ca4f6 2026-10-21 docs(knowledge): world graph pipeline contract, flag and journal status
0313e5b 2026-10-21 feat(ops): production health of the data plane, critical checks to #finance-system
157cc0e 2026-10-22 fix(governance): pre-registered group-sequential looks give the gate power
71b831a 2026-10-22 merge: world knowledge graph runtime (model router, 8-K classifier, world seed, world-1 projection, pipeline)
69096f0 2026-10-22 fix(api): demo graph keeps one copy of the provenance fields after the merge
90d925e 2026-10-22 wip(web): investments v2, performance dashboard and report lines
ea69174 2026-10-22 feat(backup): WAL archiving, automated restore drill and backup freshness alerts
998c387 2026-10-22 docs(demo): failed forecast to promotion or rejection, end to end
8351d7a 2026-10-22 Merge branch 'alphafabric/v1' into worktree-agent-a59d983c04239acb2
de72e8a 2026-10-22 feat(events): graph exposures from the journal feed the event challenger
34e7487 2026-10-22 feat(intelligence): shadow scoreboards and the context a decision stood on
2200658 2026-10-22 merge: alphafabric/v1 (world knowledge graph runtime, learning loop) into the ops foundation lot
a16ca62 2026-10-22 feat(web): investments v2, AlphaFabric performance dashboard and report lines
b5e8646 2026-10-22 feat(retrieval): GraphRAG versus RAG measured on the world graph, with a router
1947e5b 2026-10-22 docs(demo): world event to champion/challenger verdict, end to end
3d9d582 2026-10-22 ci: named merge and deploy gates, PostgreSQL + Neo4j integration job, secret scan
27e7075 2026-10-22 style(demo): drop unnecessary assertions in the world event demonstration
548846d 2026-10-22 docs(alphafabric): journal through gate power, event exposures, demonstrations and retrieval
ffeb8a2 2026-10-22 docs: CI gates, production health, paper boundary, WAL archiving and restore drill
75173a3 2026-10-22 feat(governance): amend pre-registrations before data to add the looks
d109b38 2026-10-22 style: format the hypercube scripts (pnpm format:check gate)
3ecf7a9 2026-10-22 docs(alphafabric): journal the pre-data amendment of the real registrations
9b484f3 2026-10-22 fix(web): plan risk as the change over doing nothing, mobile-safe chart tables
98b623a 2026-10-22 docs(product): AlphaFabric decision surfaces, E2E smoke and bundle budget
f280175 2026-10-22 Merge branch 'alphafabric/v1' into worktree-agent-a59d983c04239acb2
bf6688a 2026-10-22 feat(ai): market return quantiles task for the language-model challenger
f123db5 2026-10-22 merge: ops foundation (CI gates, leakage canary suite, paper journal 0051, observability, PITR)
2ad85c4 2026-10-22 merge: product surfaces (Investments v2, Performance dashboard, monthly report)
c2fbfe7 2026-10-22 feat(forecast): language-model challenger, prospective only and opt-in
a6897c9 2026-10-22 fix(security): close the low findings of the branch review
c07509a 2026-10-22 docs(alphafabric): final report and journal close-out
```

---

## Annexe B : où trouver quoi

| Sujet | Emplacement |
|---|---|
| Matrice des affirmations, conception, veille, journal | `docs/finance-os-intelligence/alphafabric/00_CLAIM_MATRIX.md`, `01_DESIGN.md`, `02_RESEARCH.md`, `JOURNAL.md` |
| Rapport final suivi par git | `docs/finance-os-intelligence/alphafabric/FINAL_REPORT.md` |
| Démonstrations | `docs/finance-os-intelligence/alphafabric/demos/` |
| GraphRAG ou RAG | `docs/finance-os-intelligence/alphafabric/benchmarks/2026-10-22-graphrag-vs-rag.md` |
| Walk-forward crypto | `docs/finance-os-intelligence/alphafabric/backtests/2026-10-21-crypto-walk-forward.md` |
| Données de marché | `packages/market-data`, `packages/db/src/market-data`, `packages/finance-engine/src/market` |
| Prévision | `packages/finance-engine/src/forecast/market` (modèles dans `models/`), `apps/worker/src/forecasts/market-cycle.ts` |
| Évaluation et gates | `packages/finance-engine/src/evaluation` (notamment `promotion.ts`, `sequential.ts`), `forecast/market/governance.ts`, `apps/worker/src/forecasts/market-governance.ts` |
| Boucle d'apprentissage | `packages/finance-engine/src/attribution/learning.ts`, `apps/worker/src/forecasts/market-learning.ts` |
| Décision | `packages/finance-engine/src/decision/meta-engine`, `decision/meta`, `apps/api/src/routes/dashboard/domain/intelligence` |
| Décisions shadow et contrefactuels | `packages/finance-engine/src/counterfactual`, `apps/worker/src/forecasts/alternatives-cycle.ts`, `counterfactual-cycle.ts` |
| Graphe du monde | `packages/finance-engine/src/knowledge`, `packages/db/src/graph-projection`, `packages/db/src/knowledge`, `apps/worker/src/knowledge`, `packages/ai/src/extraction` |
| Exécution | `packages/broker`, `packages/db/src/execution`, `apps/api/src/routes/dashboard/domain/execution` |
| Cube Rust | `crates/hypercube` |
| CI et exploitation | `scripts/ci-gates.mjs`, `scripts/check-secrets.mjs`, `scripts/db-backup.ts`, `packages/db/src/ops`, `docs/operations.md` |
| Scripts de recherche et de démonstration | `scripts/research/`, `scripts/demo/`, `scripts/market-data/` |
