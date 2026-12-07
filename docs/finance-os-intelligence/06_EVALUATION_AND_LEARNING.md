# 06 — Évaluation scientifique et apprentissage vérifiable

> **Étude Finance-OS Intelligence** · 2026-10-10 · commit `8dc6ebe` · statut : **étude — proposition, pas un contrat durable**. Tout ce document est **[PROPOSED]**. Renvois `XX-nn` vers `02_RESEARCH_LEDGER.md`.

## 0. Définition opérationnelle de « l'apprentissage »

Finance-OS **apprend** seulement quand une modification versionnée d'un composant (modèle, poids, seuil, prompt, règle, politique) :
1. a été **enregistrée comme challenger avant** d'être évaluée, avec son hypothèse, son effet minimal attendu et son test ;
2. **bat le champion sur des données postérieures à cet enregistrement**, selon un test séquentiel valide à tout instant (e-processus) fixé à l'avance ;
3. reste **réversible** (rollback vers l'artefact précédent).

Un post-mortem rédigé par un LLM, une « leçon », une réflexion, un réentraînement ou un réglage manuel ne sont **que des hypothèses** : ils entrent dans le registre des essais et ne changent rien tant qu'ils n'ont pas passé ce test (LLM-35, EV-22).

## 1. Architecture point-in-time

```mermaid
flowchart LR
  SRC["Sources"] --> RAW["Brut adressé par contenu<br/>(ingest_run)"]
  RAW --> FACT[("Faits append-only<br/>valid / available / recorded")]
  FACT --> ASOF["Vue as_of(T)<br/>recorded_at ≤ T et available_at ≤ T"]
  ASOF --> FEAT["État et variables<br/>(versionnés)"]
  FEAT --> FCST["Prévisions<br/>(registre, filigrane T)"]
  FEAT --> DEC["DecisionEpisode<br/>(filigrane T)"]
  FACT --> RES["Résolution des issues<br/>(sources définies d'avance)"]
  FCST --> SCORE["Scores propres"]
  RES --> SCORE
  DEC --> ATTR["Attribution"]
  RES --> ATTR
  FACT -->|"export nocturne Parquet"| LAKE[("Lac DuckDB<br/>recherche, backtests")]
```

- **Trois horloges** sur chaque fait : validité (`valid_from/to`), disponibilité à la source (`available_at`), enregistrement par Finance-OS (`recorded_at`) ; plus l'heure d'observation pour les relevés (PIT-04).
- **Horloges supplémentaires** là où elles s'appliquent : date de coupure des connaissances du modèle (toute dérivée LLM d'un événement antérieur est marquée « non identifiable », §3) ; dates d'adoption et d'effet d'une règle (rétroactivité, `05` §10.8) ; version du code de projection du graphe ; heure de résolution d'une prévision.
- **Append-only réel** : le rôle applicatif n'a ni `UPDATE` ni `DELETE` sur les tables de faits ; une correction est une nouvelle ligne ; un test de CI interdit les upserts sur ces tables (aujourd'hui, transactions, soldes, positions, cotations et macro sont écrasés, `01` §3.2).
- **Révisions** : macro par vintages (ALFRED pour l'historique, capture propre ensuite, première publication via `output_type=4`) ; fondamentaux par `acceptanceDateTime` ; news avec `published`, `updated` et `first_seen` (PIT-12 à PIT-17).
- **Prix** : bruts + événements sur titres ; séries ajustées et total return **calculées** à T avec les seuls événements connus à T (PIT-16).
- **Univers versionné** : les instruments délistés restent dans l'univers historique (PIT-15).
- **Contrôle d'étanchéité** : reconstruction à 20 dates passées avec injection de corrections rétroactives ; tout usage d'une donnée enregistrée après T fait échouer la CI.

## 2. Backtests dignes de confiance

| Biais | Parade |
|---|---|
| Look-ahead, fuite, données révisées, publication | vues as-of sur `recorded_at` et `available_at` ; vintages ; variable « canari » (rendement du lendemain + bruit) injectée dans chaque backtest : si un modèle en profite, la fuite est prouvée (EV-28) |
| Biais de survie, délistages, opérations sur titres | univers versionné, prix bruts + événements, rendements de délistage |
| Cours ajustés anachroniques | ajustement recalculé à T |
| Exécution sur la barre du signal | signal à la clôture de t, exécution au plus tôt à l'ouverture de t+1 ; ordres limités avec collar ; fills partiels possibles |
| Coûts oubliés | demi-spread mesuré (XLM pour les ETF liquides, 1,6–2,7 pb pour 100 k€, EV-27), commissions avec minimums (IBKR à calibrer sur Flex, Trade Republic 1 € par ordre à vérifier), change, TTF 0,4 % sur les actions françaises concernées, frais Binance 0,10 %, fiscalité par enveloppe (PS 18,6 %, PFU 31,4 %, PMP en CTO, portefeuille global en crypto) |
| Financement, emprunt, funding | hors périmètre (pas de levier ni de vente à découvert) ; interdit par la porte de risque |
| Liquidité irréaliste | taille d'ordre plafonnée à une fraction du volume moyen ; ordre refusé si spread > seuil |
| Latence et horodatage des news | coupure quotidienne fixe ; heure de première vue |
| Contamination LLM | §3 |
| Benchmark choisi après coup | benchmarks déclarés d'avance (§5) |
| Sur-réglage des hyperparamètres, tests multiples, sur-ajustement au régime | registre des essais **automatique** ; Deflated Sharpe avec N lu dans le registre ; PBO par CSCV ; SPA/StepM ; holdout scellé ; analyse par régime pré-déclarée (EV-01 à EV-09) |

**Protocole** (inspiré d'Arnott, Harvey et Markowitz, EV-08) : hypothèse économique écrite ; essais comptés par le moteur lui-même ; CPCV avec purge et embargo en recherche ; walk-forward ancré pour la sélection ; **holdout scellé** postérieur au dernier développement ; puis **shadow en direct**, seul vrai hors-échantillon. Un backtest profitable n'est jamais une preuve d'avantage : il donne seulement le droit d'entrer en shadow.

## 3. Contamination par les LLM

- **Avant le cutoff** d'un modèle, sa compétence de prévision est **non identifiable** (PIT-22) ; les consignes et le masquage ne suffisent pas (PIT-21, PIT-27).
- **Règle** : toute affirmation de compétence d'un signal dérivé d'un LLM se fonde sur une **évaluation prospective** : prévisions pré-enregistrées, horodatées et ancrées (OpenTimestamps), segmentées par identifiant de modèle (PIT-38, PIT-29).
- Un backtest LLM sur une période antérieure au cutoff est étiqueté **« contaminé »** et sert uniquement à tester la plomberie ; pour de la recherche historique, on évalue un **proxy** point-in-time (famille ChronoGPT, PIT-24), pas le modèle de production.
- **Changement de modèle** = nouvelle série d'évaluation (rupture explicite) ; les sorties sont stockées et relues, jamais régénérées (PIT-30).

## 4. Modèle de coûts et d'exécution

- Coût total d'une action = demi-spread + commission (avec minimum) + change + taxes de transaction + impôt déclenché + perte d'antériorité fiscale (PEA) + coût d'opportunité du délai.
- **Calibration** : rapprochement de chaque exécution réelle (relevés Flex, exports Trade Republic) avec le coût modélisé ; un écart supérieur à 20 % sur 20 exécutions déclenche la révision du modèle (EV-15, EV-27).
- **Implementation shortfall** mesuré sur chaque ordre exécuté : prix de décision horodaté contre prix réel.

## 5. Benchmarks

| Benchmark | Rôle | Question à laquelle il répond |
|---|---|---|
| **P0 — politique du propriétaire** | référence principale | les décisions au-delà de la politique ajoutent-elles de la valeur ? |
| B0 — routine passive | Livret jusqu'au tampon + versement mensuel dans un ETF monde du PEA, sans vente | la complexité bat-elle la routine la plus simple ? |
| B1 — ancien moteur 60/30/10 | continuité | le nouveau système fait-il mieux que l'existant ? |
| B2 — politique statique, rééquilibrage annuel | discipline | les bandes et le routage valent-ils mieux qu'un calendrier ? |
| **B3 — moteur minimal, bras témoin permanent** | le cœur sans aucune prévision : politique, bandes, fiscalité, échelle de liquidité, références naïves à la place des prévisions | les prévisions (flux, volatilité) changent-elles des décisions, et pour combien d'euros ? |
| ACWI en EUR ; 60/40 mondial en EUR | marché | performance brute relative |
| €STR ; Livret A | cash | le risque pris est-il rémunéré ? |
| Inflation (IPCH France) | pouvoir d'achat | le patrimoine réel progresse-t-il ? |

Tous les benchmarks sont calculés **avec les flux réels du propriétaire**, les coûts et la fiscalité, pour que la comparaison soit à armes égales.

## 6. DecisionEpisode : l'expérience immuable

Chaque cycle et chaque Flash produisent un épisode immuable, chaîné par hachage et ancré chaque semaine (PIT-35, PIT-38) :

| Élément | Contenu |
|---|---|
| `EpisodeHeader` | id, type, déclencheur, `decided_at`, filigrane de connaissance par source, versions (code, politique, règles, modèles, prompts, ontologie) |
| `PortfolioSnapshot` | positions, lots, cash, valeurs, devise, par enveloppe, à T |
| `HouseholdSnapshot` | flux, objectifs, tampon, profil de risque et fiscal |
| `ForecastSnapshot` | identifiants des prévisions utilisées (registre) |
| `EvidenceSnapshot` | assertions et thèses citées, identifiant d'instantané du graphe **et résultats matérialisés des requêtes de graphe consommées**, commit du code |
| `CandidateSet` | **toutes** les actions évaluées, y compris HOLD et les rejetées, avec ΔCE net et motif |
| `Decision` | recommandations émises (contrat `05` §11) |
| `RiskGateLog` | contrôles passés ou échoués |
| `OwnerResponse` | suivie, non suivie, modifiée, date (déclarée ou détectée par réconciliation) |
| `OutcomeLinks` | résolutions à 1, 3, 12 mois et à l'horizon de la thèse |

**Question test** : « Pourquoi Finance-OS a-t-il recommandé cette vente il y a six mois ? » La réponse se reconstruit en lisant l'épisode et en rejouant la partie déterministe avec ses versions ; le hachage de la sortie doit être identique.

**Pourquoi stocker les résultats des requêtes de graphe.** Le graphe est une projection reconstructible (`04` §3) : si le code de projection change, « ce que disait le graphe à T » change aussi. L'unité d'audit est donc l'épisode complet, avec les réponses du graphe effectivement consommées, et non un simple pointeur vers un instantané. Un test de CI vérifie en plus que deux reconstructions du graphe à la même date d'enregistrement donnent les mêmes empreintes.

**CI de décisions** (WC-04). Chaque modification du code rejoue un jeu d'épisodes figés ; toute différence de décision doit être expliquée dans la revue. Des **propriétés métamorphiques** complètent les tests : doubler les montants double les ordres (hors minimums) ; plus de cash ne fait jamais vendre davantage d'actions ; un PFU plus élevé n'augmente jamais la rotation en CTO. Leur efficacité est mesurée en injectant des mutants plausibles (signe du change, taux de prélèvements sociaux, priorité PEA/CTO) : moins de 80 % de mutants détectés impose de renforcer les invariants.

## 7. Notation des prévisions

- **Scores** : CRPS et perte pinball (distributions), Brier (événements binaires, borné donc compatible avec les e-values), log-score en diagnostic, QLIKE (volatilité), perte FZ (VaR, ES) ; scores de compétence relatifs à M0 (FC-15 à FC-19).
- **Calibration** : diagrammes CORP avec bandes, décomposition MCB/DSC/UNC, histogrammes PIT ; l'ECE par classes n'est pas utilisé (FC-16, FC-17).
- **« Si Finance-OS dit 70 % »** : la classe de prévisions 65–75 % est affichée avec son taux réalisé et son intervalle ; tant qu'elle compte moins de ~300 issues indépendantes, la page dit « calibration non encore mesurable ».
- **Discrimination** : un système calibré qui annonce toujours le taux de base est inutile ; DSC et IC rang (Spearman) sont suivis.
- **Puissance** : chaque challenger annonce, à l'enregistrement, le temps nécessaire pour conclure (simulation de puissance) ; au-delà de 3 ans, il est refusé ou reformulé (EV-13).
- **Référence de marché** : quand elle existe (volatilité implicite, enquêtes de la BCE, formule des livrets), la prévision implicite est l'hypothèse nulle ; un modèle qui ne bat qu'une référence naïve n'a pas de compétence utile (WC-05).
- **Canari de compétence implantée** (WC-09) : un prévisionniste synthétique à avantage connu (par exemple 55 % contre 50 %) est noté en permanence par la même chaîne ; s'il cesse d'être détecté au rythme prévu par la théorie (± 30 %), ce sont les oracles ou la notation qui sont cassés. Il aurait révélé la conversion `long_term → 1d` et le benchmark `null` (`01` §1). Un typage dédié l'empêche d'atteindre une décision.

## 8. Attribution : compétence, chance, prévision, taille, moment, exécution, impôt

**Décomposition mensuelle** (EV-14 à EV-16) :
- **Politique** (P0 contre benchmarks) : effet de l'allocation stratégique.
- **Allocation et sélection** (Brinson-Fachler par enveloppe, contre P0).
- **Prévision** : IC calculé sur **toutes** les prévisions candidates, pas seulement les recommandées.
- **Taille** : coefficient de transfert TC entre poids recommandés et poids optimaux ex ante.
- **Moment** : écart entre exécution au jour recommandé et exécution étalée ou différée (contrefactuel).
- **Exécution** : implementation shortfall.
- **Fiscalité et coûts** : impôts et frais payés contre P0.
- **Comportement** : écart entre recommandations et actions du propriétaire ; TRI − TWR par compte (HH-31). Les idées discrétionnaires du propriétaire sont inscrites au registre comme des prévisions et notées comme les autres ; des « anti-portefeuilles » rejouent ses impulsions passées pour chiffrer en euros le coût ou le gain de son comportement (WC-08).
- **Résidu** : attribué à la chance, avec intervalle bootstrap.

**Taxonomie des issues de thèse** (pour chaque thèse résolue, classée par règles, pas par un LLM) :

| Cas | Critère |
|---|---|
| Bonne thèse, mauvaise issue | prévision bien calibrée, issue dans la queue défavorable de la distribution annoncée (PIT ≤ 10 %) |
| Mauvaise thèse, issue chanceuse | hypothèse invalidée par les faits, mais rendement positif |
| Bonne thèse, mauvais moment | direction juste à l'horizon, trajectoire défavorable au moment de l'action (écart du contrefactuel décalé) |
| Bonne direction, mauvaise taille | IC positif, TC faible ou budget de risque mal fixé |
| Bonne décision, mauvaise exécution | implementation shortfall au-delà du modèle de coûts |
| Mauvaise hypothèse de régime | état de régime déclaré contredit par la suite (probabilité filtrée a posteriori) |
| Événement externe inattendu | choc non couvert par les scénarios, documenté par un épisode |
| Défaillance de données | entrée périmée, révisée ou erronée (qualité < seuil au moment de la décision) |
| Défaillance de modèle | erreur hors des intervalles de façon répétée (dépassements groupés) |

**Compétence ou chance** : bootstrap sous l'hypothèse nulle (avantage retiré), calibré par simulation placebo sur les données de Finance-OS (EV-11 à EV-13) ; MinTRL affiché ; tant que T < MinTRL, le statut est « non démontré ».

## 9. Décisions shadow

Finance-OS est *price-taker* : le résultat de marché d'une opportunité **rejetée** est observable. L'évaluation est donc en **information complète** : on note **toutes** les prévisions candidates et toutes les actions évaluées, retenues ou non (EV-17). Pas besoin d'évaluation hors politique (IPS) pour le portefeuille.

- **Journal des candidats** : chaque cycle enregistre l'ensemble évalué (§6, `CandidateSet`) plus un **échantillon aléatoire** de l'univers filtré, pour mesurer le biais du générateur de candidats.
- **Exemple** : « candidat ADD sur l'ETF émergents ; ΔCE net +9 € ± 14 ; seuil non atteint ; décision HOLD ». À l'horizon, l'issue est notée ; si les rejets de ce type surperforment systématiquement, le seuil est trop strict (faux négatifs) ; s'ils sous-performent, le seuil a protégé.
- **Mesure du seuil** : courbe risque–couverture (abstention) et regret des rejets ; un changement de seuil est lui-même un challenger.

## 10. Portefeuilles contrefactuels

| Contrefactuel | Scientifiquement utile ? | Usage |
|---|---|---|
| Portefeuille réel | oui (référence de fait) | performance réelle |
| P0 politique | **oui** | valeur ajoutée des décisions au-delà de la politique |
| B3 moteur minimal (bras témoin) | **oui** | valeur des prévisions du cœur (flux, volatilité) |
| B0 routine passive | **oui** | valeur de toute la machinerie |
| « Toutes les recommandations suivies » | **oui** | valeur du conseil, séparée du comportement |
| Écart réel − « tout suivi » | **oui** | coût ou bénéfice des écarts du propriétaire |
| « Recommandations à haute confiance seulement » | oui, si la confiance est calibrée | valeur de la sélectivité |
| « Mensuel seulement » vs « Flash seulement » | **oui** | valeur des Flash (doivent battre « ignorer l'alerte ») |
| Ablations : sans LLM, sans graphe, sans news, quant seul | **oui**, en parallèle sur les mêmes cycles | contribution de chaque couche (§11) |
| « LLM seul » | non en production (dangereux et non évaluable avant cutoff) ; seulement en shadow prospectif | contrôle |
| Cash (€STR) ; ACWI | oui | coût d'opportunité |
| Timing aléatoire | utile pour les Flash : mêmes actions à des dates tirées au hasard | valeur du moment |

Tous sont recalculés chaque nuit à partir des mêmes données as-of et du même modèle de coûts et de fiscalité.

## 11. Ablations

Chaque couche coûteuse a une ablation **permanente** en shadow : sans couche LLM, sans graphe (expositions directes seulement), sans news, sans régimes, sans satellite (le cœur seul). Une couche est **retirée** si, après le temps de décision annoncé, elle n'améliore ni les scores de prévision, ni l'équivalent certain des décisions, ni les métriques de risque — avec un e-processus fixé à l'avance. Le coût de maintenance compte dans la décision (AR-19).

## 12. Champion, challenger, registre, rollback

```mermaid
stateDiagram-v2
  [*] --> Proposed: hypothèse + effet minimal + test + temps de décision
  Proposed --> Rejected: checklist AHM échouée ou puissance > 3 ans
  Proposed --> Research: registre des essais (backtests comptés)
  Research --> Rejected: DSR < 0,95 ou PBO > 0,2 ou holdout scellé échoué
  Research --> Shadow: offline réussi (droit d'entrer en shadow seulement)
  Shadow --> Rejected: e-processus « pire » ≥ 10 ou délai écoulé
  Shadow --> Champion: e-value ≥ 20 (ou 20K avec K challengers), calibration non dégradée, effet ≥ minimum, ≥ 50 tours effectifs
  Champion --> Shadow: ancien champion gardé en shadow inversé
  Champion --> RolledBack: dégradation (e-processus ≥ 10, CUSUM sur MCB, coûts réels > modèle)
  RolledBack --> [*]
  Rejected --> [*]
```

- **Registre des modèles** (table PostgreSQL + artefacts adressés par contenu) : code, poids, prompt, données d'entraînement (filigrane), métriques, statut, date de promotion, motif de rollback. Aucun serveur MLflow (PIT-33).
- **Tests séquentiels** : un tour = une date de résolution ; horizons non chevauchants de préférence ; e-processus par mélange de paris ; seuil 1/α (α = 0,05 ⇒ 20), ajusté pour K challengers simultanés (EV-18 à EV-21). Un test à n fixe regardé en continu est **interdit** (37 % de faux positifs simulés contre 2,8 %, EV-22).
- **Promotion d'une confiance** : une probabilité n'est affichée à l'utilisateur que si sa classe est calibrée (§7).
- **Rollback automatique** vers l'artefact précédent, avec trace et alerte `#finance-system`.
- **Variante « bourse de prévisions »** (`03`, candidat A2) : chaque prévisionniste, le propriétaire compris, est payé par son score logarithmique relatif à la référence, et l'agrégat est pondéré par cette « richesse » (fixed-share contre la non-stationnarité, plafond par grappe d'erreurs corrélées : tous les LLM forment une seule grappe, LLM-25). Elle ne remplace le champion/challenger que si une **course de compétence implantée** le justifie : promotion au moins 30 % plus rapide à taux de fausse promotion égal (1 000 rejeux sous H0) **et** agrégat meilleur que les poids égaux sur 6 mois. Pour tester « pas meilleur que la référence », on utilise des e-processus sur les **différences** de scores (EV-19), car le score cumulé contre la référence n'est un test valide que si la référence est la vraie loi de probabilité.
- **Satellite** : un e-processus séparé porte sur son P&L **net de coûts et de PFU**, avec MinTRL affiché et règle d'arrêt pré-enregistrée (`05` §10.9).

## 13. Dérive, réentraînement, fine-tuning

- **Dérive** : CUSUM et ADWIN sur les **scores** et les PIT standardisés (pas sur les prix) ; martingales conformes pour l'échangeabilité ; décroissance attendue des signaux publiés (haircut a priori ≥ 50 %, EV-25, KG-22).
- **Réentraînement justifié** seulement si : (a) dérive détectée sur les scores, (b) nouvelles données suffisantes selon l'analyse de puissance, (c) le modèle réentraîné passe le même parcours de challenger. Jamais par calendrier seul, jamais après une série de pertes.
- **Fine-tuning de LLM** justifié seulement si les trois conditions sont réunies : tâche **stable et étroite** (par exemple catégorisation de transactions), **plusieurs milliers d'étiquettes** fiables, échec démontré de l'optimisation de prompts sur gold set (LLM-37). Jamais pour décider ou prévoir (LLM-08).
- **Données d'entraînement** : DecisionEpisodes et prévisions résolues, découpés **dans le temps** (entraînement < validation < test scellé), sans recouvrement d'horizons ; aucune donnée enregistrée après le filigrane de l'exemple.

## 14. Post-mortems structurés

Un post-mortem est une **fiche calculée**, pas un essai : issue, attribution (§8), classe de la taxonomie, prévision et sa PIT, état de régime déclaré et réalisé, qualité des données, écart d'exécution. Un LLM peut rédiger un résumé **à partir de la fiche** et proposer des hypothèses, qui entrent dans le registre des essais comme challengers potentiels. Le post-mortem n'écrit **aucune** « leçon » active.

## 15. Ce que Finance-OS ne doit pas apprendre

- Le P&L d'une décision isolée ou d'une courte série (une règle « ≥ 7 succès sur 10 » adopte du bruit 17 % du temps, 98 % avec 20 leçons candidates, EV-22).
- Les post-mortems et réflexions de LLM non convertis en tests.
- Les backtests sur la barre du signal, sans coûts, non enregistrés, ou LLM avant le cutoff.
- Toute donnée enregistrée après le filigrane (révisions, restatements, cours ajustés).
- Les rejets dont l'ensemble de candidats n'a pas été journalisé au moment de la décision.
- Les résolutions ambiguës tranchées a posteriori par un LLM.
- Les écarts dus à la fiscalité ou à l'enveloppe, interprétés comme de la compétence.
- Le taux de réussite seul comme critère de promotion.
- Ses propres artefacts (briefs, rapports) comme preuves.

## 16. Preuves exigées pour affirmer une amélioration

| Affirmation | Preuve minimale |
|---|---|
| « X améliore les prévisions » | e ≥ 20 (ajusté K) sur écarts de scores propres appariés en shadow, ≥ 50 tours effectifs, calibration non dégradée (MCB), effet ≥ minimum pré-enregistré |
| « X améliore les décisions » | la précédente **et** ΔCE des décisions en shadow > 0 avec e ≥ 20, nets de coûts et d'impôts, contre P0 |
| « Finance-OS a un avantage » | DSR ≥ 0,95 avec le N du registre, PBO ≤ 0,2, P0 hors du Model Confidence Set, T ≥ MinTRL ; sinon la page affiche « aucun avantage démontré » |
| « Les Flash sont utiles » | valeur nette des Flash contre « ignorer l'alerte » > 0 après ≥ 30 occurrences par classe, sans hausse de rotation |
| « La couche LLM ajoute de la valeur » | ablation : différence significative en faveur de la couche sur les tâches d'extraction (F1 sur gold set) **et** sur les décisions en shadow |
| « Le graphe ajoute de la valeur » | tests de `04` §12 et §13 (récupération +5 points multi-sauts ; expositions de second ordre au-delà du 95ᵉ centile des placebos) ; et, pour sa mission première, détection des changements d'état avant le propriétaire (délai mesuré sur les événements réglementaires réels) |
| « Le satellite a un avantage » | e-processus ≥ 20 sur le P&L net de coûts et de PFU, T ≥ MinTRL, DSR ≥ 0,95 avec le N du registre ; stratégie issue du laboratoire seulement si celui-ci a passé la calibration placebo et la fuite implantée |
| « Les prévisions du cœur valent quelque chose » | décisions différentes de celles du moteur minimal (B3) **et** gain d'équivalent certain des différences > 0 avec e ≥ 20 ; sinon le cœur revient au moteur minimal |

## 17. Portes de maturité par niveau d'autonomie

| Niveau | Ce qui est automatisé | Preuves pour y entrer | Retour arrière automatique |
|---|---|---|---|
| **L0** Recherche | acquisition, analyse | ledger as-of, sauvegardes restaurées, tests d'étanchéité | — |
| **L1** Décisions shadow | DecisionEpisodes journalisés, non montrés | ledger as-of en service ; épisodes produits à chaque cycle et rejouables au hash près | épisode non traçable |
| **L2** Conseil (humain exécute) | recommandations affichées et notifiées | ≥ 2 cycles complets en L1 ; premiers épisodes revus par le propriétaire ; porte de risque testée ; Flash budgétés ; réconciliation des actions du propriétaire | erreur de montant ou d'éligibilité |
| **L3** Portefeuille simulé | exécution simulée avec coûts et fiscalité | ≥ 6 mois de L2 ; zéro écart de réconciliation ; modèle de coûts calé sur les relevés réels | écart de valorisation > seuil |
| **L4** Paper broker | IBKR paper pour le satellite (plateforme crypto autorisée en démo si retenue) | **autorisation écrite du propriétaire pour un code d'ordre limité au paper** (le contrat actuel interdit tout code de passage d'ordre) ; hôte d'exécution séparé ; 30 jours sans doublon malgré timeouts, 5xx et 429 injectés ; exercice de kill switch < 60 s ; aucune intervention SSH | doublon, ordre orphelin |
| **L5** Canary | capital réel minime, **passkey par ordre** | ≥ 3 mois de L4 ; limites RTS 6 art. 8 ; décision écrite du propriétaire modifiant le contrat produit (`AGENTS.md`, `docs/product.md`), limitée au satellite | tout écart ⇒ disjoncteur + réactivation humaine |
| **L6** Live contraint | passkey par ordre, limites doublées par palier | ≥ 6 mois de L5 ; post-mortems clos ; taux d'override mesuré | perte journalière ou drawdown |
| **L7** Automatisation bornée | **seulement** des politiques mécaniques du cœur (apports, rééquilibrage par bandes) dans une enveloppe signée et revue chaque année | ≥ 12 mois de L6 ; **autorisation écrite distincte**, puisqu'elle touche le cœur et non plus le seul satellite | sortie d'enveloppe ⇒ approbation humaine |

Une proposition issue d'un LLM n'est **jamais** éligible au-delà de L2. Le PEA chez Trade Republic reste en exécution humaine (pas d'API officielle, EX-10). Aucune exécution réelle non supervisée sans autorisation explicite du propriétaire.

## 18. Ce que l'auto-évaluation doit pouvoir répondre

La page « Performance de Finance-OS » répond, avec intervalles et statut de preuve, à : précision et calibration des prévisions ; signaux qui ajoutent ou détruisent de la valeur (ablations) ; classes d'actifs bien ou mal traitées ; régimes défavorables ; utilité des Flash ; BUY contre « acheter le benchmark » ; utilité des SELL ; parts de la valeur venant de la taille, de la sélection, du moment ; part de chance ; dégradation récente ; composants à désactiver. Par défaut, et tant que la preuve manque : **« Je n'ai pas d'avantage démontré ici. »**
