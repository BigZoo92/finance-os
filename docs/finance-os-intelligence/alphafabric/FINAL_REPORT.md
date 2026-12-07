# AlphaFabric : rapport final (2026-10-22)

> **ALPHA ENGINE OPERATIONAL · EVIDENCE COLLECTION ACTIVE · NO ALPHA DEMONSTRATED YET**
>
> Le moteur tourne sur des données réelles et accumule des preuves prospectives depuis le 2026-10-21. Les premières résolutions tombent le 2026-10-28. Aucun modèle n'a encore battu la référence sur des prévisions émises avant leur résultat : aucun avantage n'est revendiqué. Aucun ordre réel n'existe ni ne peut exister dans ce code.

Branche `alphafabric/v1` : 166 commits au-dessus de `main`, dont 107 depuis `intelligence/v1`. Rien n'est poussé ni déployé. Le journal détaillé des lots est dans [JOURNAL.md](JOURNAL.md), les décisions de conception dans [01_DESIGN.md](01_DESIGN.md) et les faits datés dans [02_RESEARCH.md](02_RESEARCH.md).

## 1. Ce que fait le système, en une page

Quatre couches, chacune lit celle du dessous telle qu'elle était connue à sa date de coupure. Aucune n'écrit dans une couche inférieure.

1. **Modèle du monde.**
   - Plan de données de marché bitemporel, en ajout seul (migrations 0047–0051), alimenté par des sources dont la licence permet la collecte : BCE, Binance public, Kraken, SEC EDGAR, EODHD avec clé, import CSV strict.
   - Panneau point-in-time.
   - Graphe de connaissances du monde (`world-1`) :
     - les faits viennent des registres (GLEIF, SEC, EIA, ISO) ;
     - les affirmations des modèles restent en quarantaine ;
     - la promotion est déterministe et la rétractation se propage.
2. **Moteur de prévision.**
   - La référence M0 est championne d'office.
   - Huit familles de challengers en shadow : tendance, momentum croisé, GARCH, HAR, régime, événementiel (graphe), appris par postmortem, modèle de langage.
   - Toutes les prévisions sont des distributions à 23 quantiles, émises, résolues et notées chaque jour.
3. **Moteur de décision.**
   - Le Wealth Core reste l'autorité.
   - Le méta-moteur construit l'ensemble complet des candidats par ressource et les compare sur un même cube de scénarios, après frais et impôts datés.
   - Un candidat n'est retenu que s'il bat « ne rien faire » de `max(gain minimal, 2 erreurs-types)`.
   - Une stratégie satellite doit être promue pour peser.
   - Un modèle de langage ne fixe jamais un montant, un impôt, une limite, une probabilité, un ordre ni la décision.
4. **Intention d'exécution.**
   - Simulation et paper seulement : autorisation signée Ed25519 par le propriétaire, comptes `DU` seulement, porte live toujours fermée.
   - Aucune route n'envoie d'ordre.

Autour du moteur :

- **Gouvernance :**
  - pré-inscriptions scellées ;
  - gates prospectifs : e-process valide à tout instant avec bornes de perte prévisibles, niveau tiré d'un registre de dépense d'α commun à toutes les inscriptions (contrôle familial à 5 %, voir [qualification/02-promotion-gates.md](qualification/02-promotion-gates.md)) ; les paliers séquentiels du 2026-10-22 sont remplacés ;
  - chaque verdict est enregistré, et REJECT après PROMOTE vaut retour arrière.
- **Boucle d'apprentissage :** postmortem, puis hypothèse, puis challenger pré-enregistré.
- **Décisions shadow notées :** à 3 mois et 1 an.
- **Portefeuilles contrefactuels :** tous les bras.
- **Surfaces :** page Investissements v2, tableau de bord Performance avec le statut honnête, rapport mensuel, Discord sous garde de confidentialité.

## 2. Démonstrations de bout en bout

Les deux exécutent le **code de production du worker** contre PostgreSQL, en temps simulé sur des données synthétiques. Elles prouvent la mécanique, pas un avantage.

| Chemin | Résultat | Document |
|---|---|---|
| ÉVÉNEMENT DU MONDE → épisode → déclaration du graphe → chemin d'exposition → variable → prévision du challenger → shadow → score → CHAMPION / CHALLENGER | Le challenger événementiel a un gain réel et stable à 21 séances (+0,0033 de CRPS normalisé), mais sous l'effet minimal pré-enregistré (0,01). Il est **rejeté** à l'échéance de sa règle d'arrêt et M0 reste champion. | [demos/01-world-event.md](demos/01-world-event.md) |
| PRÉVISION RATÉE → attribution → postmortem → hypothèse → challenger pré-enregistré → shadow → score → PROMOTION OU REJET | M0 est trop étroit sur un segment. La boucle diagnostique le défaut (cause `forecast_miscalibrated`) et enregistre un challenger ×1,60 avec sa grille, qui est **promu** au palier de 48 résolutions indépendantes. Six challengers sans effet suffisant sont **rejetés**. Aucune fausse promotion. | [demos/02-learning-loop.md](demos/02-learning-loop.md) |

**Ce que les démonstrations ont changé.** La démonstration 2 a montré que le gate n'avait pas de puissance : un challenger nettement meilleur (Diebold–Mariano p = 9·10⁻⁵) aurait mis environ 12 ans à être promu, plus que sa règle d'arrêt. Corrections apportées :

- **Paliers séquentiels pré-enregistrés :** dépense d'α de type Pocock, risque de fausse promotion ≤ α vérifié par simulation.
- **Test de couverture dans la boucle :** le KS sur les PIT ne voyait pas une distribution trop étroite.
- **Postmortem :** il attribuait ces défauts à la malchance, ce n'est plus le cas.

Les 22 pré-inscriptions réelles, qui n'avaient encore aucune résolution, ont été amendées avant toute donnée. Les originaux restent intacts dans le registre.

## 3. Mesures

| Mesure | Résultat | Document |
|---|---|---|
| GraphRAG ou RAG | Le graphe gagne sur les questions qu'il comprend : compositions (F1 1,00 contre 0,49), listes complètes, « que savait-on à telle date ». Le RAG sans date répond 3 fois avec une source publiée après la date de la question. Mais le planificateur à gabarits ne comprend aucune des 10 formulations écrites après son gel ; le routeur retombe alors proprement sur le texte daté (F1 0,64, aucune fuite). Le goulot est le planificateur : un planificateur par modèle se mesure sur le même jeu dès qu'une clé existe. | [benchmarks/2026-10-22-graphrag-vs-rag.md](benchmarks/2026-10-22-graphrag-vs-rag.md) |
| Moteur de graphe (1,3 M et 13 M d'arêtes) | Neo4j Community retenu : 1,5 Go suffit à 1,3 M d'arêtes, il faut environ 1 Go plus la taille du stockage au-delà. Mesuré : filtres « au moment de », transparence, propagation à 1–2 sauts, crash pendant une écriture, reconstruction. Non mesuré : requête hybride vecteur + graphe (sans modèle d'embedding elle ne chronométrerait que des vecteurs aléatoires, et Qdrant sert déjà les vecteurs). | `scripts/graph-bakeoff/RESULTS.md` |
| Cube de scénarios | Le TypeScript et le Rust donnent des résultats identiques au bit près. Cube du foyer en 38 ms sur CPU. GPU rejeté, Rust expérimental. | `crates/hypercube/BENCHMARK.md` |
| Walk-forward crypto (recherche) | GARCH et HAR battent M0 à 7 et 30 jours (DM p 0,004–0,013), la tendance non, le régime fait pire. M0 est trop étroit à court terme. **Preuve de backtest, jamais promotionnelle.** | [backtests/2026-10-21-crypto-walk-forward.md](backtests/2026-10-21-crypto-walk-forward.md) |
| Contrôle du gate | **Corrigé.** L'ancienne mesure (« < 0,075 sur 400 expériences ») n'établissait pas un contrôle à 5 % : l'ancienne règle dépassait son niveau (paliers DM-HLN, asymétrie, OU de deux chemins) et ne bornait pas la famille des inscriptions (somme des α scellés 0,267). Nouvelle règle et étude de taille avec intervalles de Wilson : voir le rapport. | [qualification/02-promotion-gates.md](qualification/02-promotion-gates.md) |

## 4. État réel au 2026-10-22 (base `finance_os_research`, données publiques réelles)

| Élément | État |
|---|---|
| Données | Environ 8 300 barres crypto (BTC, ETH, SOL, USDC, EURC ; Binance et Kraken recoupés), change BCE, €STR, courbe AAA et HICP. Aucune donnée ETF : il faut la clé EODHD ou des CSV d'émetteur. |
| Prévisions | 280 enregistrées en deux jours (172 émises, 108 abstentions motivées). Première résolution le 2026-10-28. |
| Pré-inscriptions | 48 : 22 originales, 22 amendements avant données, 4 du challenger événementiel. Verdicts : tous CONTINUE (68). |
| Challengers appris | `crypto 7d ×1,40` et `crypto 30d ×1,35`, nés du walk-forward de recherche (étiquetés comme tels) et jugés seulement sur des données prospectives. |
| Graphe du monde | Graine réelle et vérifiée, sans pondérations d'indices (licences). Le pipeline de capture est prêt mais éteint : il faut un User-Agent SEC à votre nom. |
| Shadow | Les décisions shadow et les contrefactuels démarreront avec le premier épisode de production doté d'une méta-décision. |
| Paper | Prêt et éteint : il faut une clé publique d'autorisation et une passerelle IBKR paper. Aucune route de soumission. |
| Live | **N'existe pas.** Le type `BrokerEnvironment` n'a pas de membre live, la base refuse tout environnement autre que simulation et paper, et la porte live est toujours fermée. |

## 5. Tests (arbre fusionné, 2026-10-22)

| Suite | Résultat |
|---|---|
| API (PostgreSQL) | 949 réussis |
| Web (vitest) | 735 réussis (107 fichiers) |
| Worker (PostgreSQL) | 355 réussis |
| finance-engine | 574 réussis |
| db (PostgreSQL + Neo4j) | 84 réussis |
| api-contract | 8 réussis |
| broker | 82 réussis |
| market-data | 90 réussis |
| ai | 60 réussis |
| env | 31 réussis |
| Rust (`cargo test`) | 16 réussis, clippy propre (exécuté par le lot ops) |
| E2E Playwright (démo et CSP) | 9 réussis (exécuté par le lot produit) |
| Lint (dépôt entier), format, types | propres, sauf un fichier vide à supprimer (§11) |

Les **portes CI nommées** (`scripts/ci-gates.mjs`) couvrent :

- la non-anticipation et les canaris de fuite (moteur, PostgreSQL, Neo4j) ;
- la sécurité, la confidentialité SSR et le scan de secrets ;
- la reconstruction du graphe ;
- le rejeu des décisions et la notation des prévisions ;
- les invariants de simulation ;
- l'exercice de restauration.

Le flux GitHub Actions n'a pas tourné ici : ses commandes ont été exécutées localement.

## 6. Sécurité

Une revue en lecture seule de toute la branche n'a trouvé **aucune faille critique, élevée ni moyenne**. Aucune des frontières absolues ne peut être franchie par le code tel qu'il est :

- aucun ordre réel ;
- aucune connexion live ;
- aucun mouvement d'argent ;
- aucun drapeau ne transforme paper en live ;
- aucun secret dans le code, les journaux ou les rapports ;
- aucun montant vers Discord ;
- aucun modèle ne fixe une décision ;
- le mode démo est isolé ;
- la quarantaine est étanche.

Cinq points faibles, inatteignables aujourd'hui, ont été trouvés ; quatre sont corrigés (`a6897c9`) :

- la propagation lisait une affirmation promue même après son remplacement ;
- la garde Discord laissait passer chiffres pleine chasse, caractères invisibles, identifiants de compte IBKR et nombres groupés ;
- le récit laissait passer des montants écrits en lettres ;
- le notionnel déclaré d'un ordre pouvait être inférieur à son exposition réelle.

**Reste ouvert :** deux domaines d'éditeur différents comptent comme deux sources indépendantes. Une dépêche reprise pourrait donc corroborer une affirmation. C'est sans effet tant qu'aucune précision d'extracteur n'est mesurée, puisque rien n'est promu. Correctif recommandé : regrouper par URL canonique ou empreinte de quasi-doublon avant d'activer la promotion.

## 7. Composants retirés ou fermés

- **Yahoo Finance et FRED :** leurs conditions interdisent la collecte automatisée ou le stockage, donc aucun adaptateur.
- **Anciens canaux de recommandation de l'advisor :** déjà retirés derrière un drapeau, éteint par défaut.
- **Familles non testées**, avec leur raison dans `UNTESTED_FAMILIES` :
  - valeur et qualité : pas de fondamentaux point-in-time sous licence ;
  - révisions d'analystes, liquidité, réseaux de neurones, arbres, macro (FRED interdit).
- **GPU pour le cube :** rejeté.
- **LadybugDB comme graphe de service :** rejeté.

## 8. Retour arrière

Toutes les migrations ne font qu'ajouter des tables, contraintes et déclencheurs. Revenir à une image précédente les laisse en place, sans lecture.

1. Éteindre d'abord les drapeaux :
   - `DECISION_META_ENGINE_ENABLED` : le cœur décide alors seul, sans redéploiement ;
   - `FORECASTS_ENABLED`, `KNOWLEDGE_PIPELINE_ENABLED`, `MARKET_LLM_CHALLENGER_ENABLED`, `PRODUCTION_HEALTH_ALERTS_ENABLED`, `GRAPH_PROJECTION_ENABLED`, `NOTIFICATION_RELAY_ENABLED`.
2. Puis revenir à l'image précédente.

Ne jamais supprimer une table du registre sans sauvegarde restaurée et vérifiée (`scripts/db-backup.ts drill`). La procédure de restauration à un instant donné (WAL) est dans `docs/operations.md`.

## 9. Exploitation

`docs/operations.md`, section « Market forecasts and the alpha laboratory », décrit :

- le chargement des données et le cycle quotidien ;
- la lecture des verdicts et ce qui relève de la recherche ;
- les incidents.

Le reste de la documentation :

- **Santé :** `GET /ops/production-health` (admin) et les alertes critiques horaires.
- **Configuration :** chaque drapeau dans `docs/configuration.md`.
- **Architecture :** `docs/architecture.md`.

## 10. Coûts

| Poste | Coût |
|---|---|
| Sources de données actuelles (BCE, Binance, Kraken, SEC) | 0 € |
| EODHD (ETF européens) | abonnement payant, à votre choix |
| Modèles de langage | 0 € tant qu'aucune clé n'est donnée. Avec une clé, le challenger de langage fait environ un appel par instrument et par horizon et par jour, au tier moyen, sous cache ; extraction et challenger restent plafonnés par `KNOWLEDGE_EXTRACTION_DAILY_BUDGET_USD` et `…_MONTHLY_BUDGET_USD`. |
| Infrastructure | Neo4j environ 1,5 Go de RAM à l'échelle actuelle, volume d'archives WAL, aucun GPU |

## 11. Ce qui vous revient

| Action | Pourquoi |
|---|---|
| `rm apps/worker/src/forecasts/shadow-outcome-cycle.ts` | Fichier vide laissé par une écriture que le bac à sable a refusée. C'est la seule erreur de lint du dépôt. |
| `pnpm install` avec pnpm 11.28 | Le lockfile a changé (broker, market-data, ai). Des liens d'espace de travail ont été créés à la main ici, faute de pnpm 11. |
| Clé EODHD (`EODHD_API_KEY`) ou CSV de VL d'émetteur | Prévisions et décisions sur les ETF du PEA et du CTO |
| `SEC_EDGAR_USER_AGENT` (« Nom contact@domaine ») | Capture des dépôts 8-K : je n'ai pas utilisé votre adresse sans votre accord |
| Clé `AI_ANTHROPIC_API_KEY` ou `AI_OPENAI_API_KEY`, puis `MARKET_LLM_CHALLENGER_ENABLED` et `KNOWLEDGE_PIPELINE_ENABLED` | Challenger de langage et extraction de nouvelles, à budget plafonné |
| Webhooks Discord | Flash, rapport mensuel, système |
| Accès production | Déploiement, sauvegardes, PITR, copie hors site, smoke tests |
| `.env.example` et `.env.prod.example` | Le bac à sable interdit leur lecture. Les nouvelles variables sont dans Compose et `docs/configuration.md`. |
| Budget du bundle web | Relevé de 3,40 à 3,75 Mo bruts pour les nouvelles pages (+78 ko bruts, +22 ko gzip). À réduire si vous préférez tenir l'ancien plafond. |
| Trading réel | **Hors périmètre.** Il exigerait une nouvelle autorisation écrite, distincte, explicite et limitée, plus un nouvel adaptateur et une migration. |

## 12. Validations qui demandent du temps

| Validation | Au plus tôt |
|---|---|
| Premières résolutions crypto à 7 jours | 2026-10-28 |
| Premier verdict possible d'un challenger à 7 jours (24 résolutions indépendantes au minimum) | environ 6 mois de prévisions quotidiennes ; bien plus pour un effet proche de δ (puissance dans [qualification/02-promotion-gates.md](qualification/02-promotion-gates.md)) |
| Challengers à 30 jours, 1er palier | environ 2 ans |
| Horizons actions (21, 63 et 252 séances) | dès que les données ETF existent, puis 2 à 8 ans selon l'horizon |
| Décisions shadow à 3 mois et 1 an | 3 mois et 1 an après le premier épisode de production avec méta-décision |
| Tout « alpha net démontré » | uniquement un PROMOTE du **test de stratégie** sur preuve prospective (net de frais, glissement et impôts, coûts doublés, DSR et PBO), jamais un PROMOTE de prévision, un backtest ni une simulation |

## 13. Limites honnêtes

- Le système ne garantit aucun gain. Sa valeur aujourd'hui : décider après frais et impôts, ne pas agir quand le gain attendu est sous le bruit, et mesurer sans complaisance.
- Ses modèles battent-ils la référence ? On ne le saura que dans des mois, et la réponse peut être non : le gate le dira.
- Le challenger événementiel, tel que pré-enregistré, réagit trop peu. Un successeur serait une nouvelle hypothèse, pas une retouche.
- Le planificateur de questions du graphe ne généralise pas encore. Il s'abstient plutôt que d'inventer.
- Les démonstrations utilisent des données synthétiques : elles valident la mécanique, pas un effet de marché.
