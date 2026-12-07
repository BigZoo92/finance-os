# Gates de promotion : contrôle des fausses promotions (2026-11-06)

**Question.** Le gate de promotion des prévisions de marché garde-t-il la probabilité de **promouvoir à tort au moins une** inscription sous 5 % ? La question porte sur toute la famille : horizons chevauchants, instruments corrélés, queues épaisses, grappes de volatilité, plusieurs horizons d'un même modèle, plusieurs familles de modèles inscrites ensemble, challengers re-proposés pendant des années, amendements et sélection de recherche. Que faut-il corriger à la racine si la réponse est non ?

**Étiquettes.** Chaque affirmation porte une étiquette :

- **T** : tests unitaires ou d'intégration (PostgreSQL de test) ;
- **S** : simulation **synthétique**, ensemencée et reproductible ;
- **F** : registre jetable bâti comme le registre de recherche du 2026-10-22 (le vrai registre a été perdu avec l'ancien poste ; il sera reconstruit après fusion).

**Aucun nombre de ce document ne vient d'un vrai modèle sur un vrai marché**, et aucun n'est une preuve prospective.

## En bref

| # | Constat | Étiquette |
|---|---|---|
| 1 | L'ancienne règle ne bornait pas la famille. Les 30 inscriptions actives scellaient des niveaux dont la somme valait **0,267**. Un modèle inscrit à 4 horizons : **15,20 %** de fausse promotion familiale [14,51 ; 15,92]. Le catalogue de 28 inscriptions : **17,08 %** [16,15 ; 18,06]. | S, F |
| 2 | L'ancien test des paliers (DM-HLN contre Student à T − 1 degrés) dépasse son niveau sous asymétrie : **11,19 %** [10,76 ; 11,63] à α = 0,05 pour une perte rare, **6,93 %** pour un modèle 15 % plus étroit, **3,7×** son niveau à α = 0,005. | S |
| 3 | Correctif : registre de dépense d'α (créneau i scellé à 0,05·32/((i+31)(i+32)), somme < 0,05 pour toujours) et e-process valide à tout instant avec bornes de perte prévisibles, seul chemin de promotion. | T |
| 4 | Avec la nouvelle règle, aucun scénario ne dépasse son niveau : catalogue de 28 inscriptions **0,133 %** [0,068 ; 0,263], 4 horizons **0,030 %** [0,010 ; 0,088], 20 ans de boucle d'apprentissage **0,010 %** [0,002 ; 0,057], challenger sur-ajusté **0,000 %** [0 ; 0,038]. | S |
| 5 | Le registre ré-amendé avant données : 30 créneaux sans conflit, somme des α scellés **0,267 → 0,0242**, audit des pré-inscriptions « all invariants hold ». | F |
| 6 | Le contrôle coûte de la puissance. À un gain de 0,041 écart-type sur 7 jours, la puissance passe de 81,6 % (ancienne règle, invalide) à 68,0 % (créneau 1) et 54,8 % (créneau 28). Sur 30 jours, de 31,4 % à 6,7 %. Aux gains réalistes (≤ 0,016), aucune règle ne promeut. | S |
| 7 | Une prévision promue ne dit plus jamais « alpha » : trois affirmations séparées dans le moteur, l'API et l'interface (§ 1). Sonde de fuite à chaque cycle et contrôle de coûts doublés ajoutés (§ 7). | T |

## 1. Trois affirmations, jamais confondues

| Affirmation | Seul verdict qui peut la porter | Ce qu'elle ne dit pas |
|---|---|---|
| **Meilleure prévision probabiliste** que la référence M0 | PROMOTE du gate de prévision (`evaluateForecastPromotion`) | Rien sur les décisions, rien sur la performance du portefeuille |
| **Meilleures décisions de portefeuille** | Tableau des décisions fantômes et gate de décision | Pas d'alpha net : les rendements contrefactuels ne sont ni déflatés ni corrigés de la sélection |
| **Alpha net démontré** | PROMOTE du gate de stratégie (`evaluateStrategyPromotion`) : valeur de prévision ET de décision, nette de frais, de glissement et d'impôts, positive avec des coûts doublés, avec DSR et PBO sur le nombre total d'essais | — |

**Corrections dans le moteur et l'API** (commit `270c500`, T) :

- **Statut de l'API.** L'API renvoyait `ALPHA_DEMONSTRATED` pour **n'importe quel** PROMOTE prospectif, y compris celui d'un gate de prévision (`performance-alpha.ts`).
  - Seul un PROMOTE prospectif d'une inscription de **stratégie** produit désormais `ALPHA_DEMONSTRATED`.
  - Un PROMOTE de prévision produit `forecastStatus: FORECAST_BETTER_THAN_REFERENCE`, un champ distinct du contrat (`alphaEvidenceSchema` et rapport mensuel).
- **Moteur de décision.** Il écrivait « Aucun avantage prédictif démontré » quand aucune stratégie n'était promue, niant une compétence de prévision qu'il ne mesure pas. Il écrit désormais « Aucun alpha net démontré ». Le rapport mensuel suit. La notification, qui ne doit jamais nommer l'alpha, dit qu'aucune stratégie n'a passé le test préenregistré.
- **Statut `champion`.** Une promotion de prévision donne la raison « better forecasts than the reference, not alpha ». Le libellé web devient « Champion de prévision » au lieu de « En service ».
- **Pages web.** Performance et Rapport mensuel affichent la compétence de prévision et l'alpha net en deux énoncés séparés. Les colonnes contrefactuelles se lisent « Rendement actif » au lieu d'« Alpha ».
- **Gate de stratégie.** Il n'est appelé nulle part en production : **aucun alpha net ne peut s'afficher aujourd'hui**, ce qui est correct.

## 2. Le défaut de la mesure précédente

Le rapport final annonçait un « taux de fausse promotion < 0,075 sur 400 expériences ». Cette mesure n'établissait pas un contrôle nominal à 5 % :

1. **Précision.** Sur 400 expériences, l'intervalle de Wilson autour de 5 % va de 3,3 % à 7,5 % : un niveau réel de 7 % passait inaperçu.
2. **Une seule inscription.** Le taux familial n'était pas mesuré. Or le registre scellait 30 inscriptions actives à 0,01, 0,00625 ou 0,0056 chacune : la borne de l'union laissait plus de 26 % de chances d'au moins une fausse promotion, et chaque challenger appris ajoutait 0,01, sans limite dans le temps.
3. **Test des paliers trop libéral.** Il lisait la statistique DM-HLN contre une loi de Student à T − 1 degrés de liberté, T comptant les tours **chevauchants**. Dans des essais exploratoires à un seul palier (24 résolutions indépendantes, 6 000 à 20 000 tirages, hors du harnais archivé), le test rejetait **2,0 à 5,0 fois** son niveau à α = 0,002–0,0005 et **12,7 fois** sous asymétrie à gauche. Le harnais archivé le re-mesure sur toute la vie d'une inscription (§ 5).
4. **Deux chemins à α chacun.** Un palier franchi OU l'e-process suffisait : la borne d'une inscription était 2α, pas α.

## 3. Méthode

**Code** (commit `a52906c`) : `packages/finance-engine/src/evaluation/qualification/` (`dgp.ts`, `replay.ts`, `scenarios.ts`) et le lanceur `scripts/research/promotion-gate-qualification.ts`.

**Inscriptions réelles.** Chaque expérience scelle de vraies pré-inscriptions avec `buildMarketPreregistration`, selon la règle actuelle ou l'ancienne (`legacyMarketPromotionRule`). L'amendement passe par `amendToCurrentRule`.

**Évaluation quotidienne.** `replay.ts` rejoue toute la vie de chaque inscription, comme la gouvernance l'évalue chaque jour ; l'événement compté est « promue **au moins une fois** ». Chaque jour qui pourrait promouvoir est jugé par le vrai `evaluateForecastPromotion`. Un jour n'est sauté que si une condition nécessaire de PROMOTE échoue de façon prouvée, avec les définitions du gate : pas encore de preuve séquentielle (`createImprovementEProcess`, `groupSequentialLooks`), e-process de nuisance franchi, d̄ ≤ δ, une sous-période négative, trop peu de résolutions effectives, ou p de Diebold-Mariano ≥ α. Un test compare ce rejeu à l'évaluation brute, jour par jour, par le vrai gate : verdicts identiques sur 24 cas, promotions comprises (T).

**Processus générateurs** (S). Sous la nulle, ils respectent la nulle du gate **exactement à sa frontière** : E[d_t | information à l'émission] = δ = 0,01.

- **Structurel :** 3 instruments corrélés (ρ = 0,6 ; 8 à ρ = 0,8 pour le calendrier actions), volatilité stochastique persistante et en grappes (log-variance AR(1), φ = 0,985), prévisions gaussiennes de fenêtres de h séances émises chaque jour (donc chevauchantes), référence EWMA (0,94), modèle à k fois son écart-type, score CRPS mis à l'échelle de la référence et moyenné par date. Chaque différence est recentrée sur son espérance conditionnelle, en forme fermée. La borne de perte prévisible est le supremum exact de la perte de CRPS, connu à l'émission. Un modèle plus étroit que la référence (k < 1) donne des différences **asymétriques à gauche**.
- **Stylisé :** d_t = δ + (s/√h)·Σ des chocs quotidiens de la fenêtre, chocs en différences de martingale bornées : gaussiens, Student t3, GARCH, asymétriques à gauche (skewness −2), ou **perte rare** (−7 avec une probabilité de 2 %). Leur borne de perte est le pire cas de la famille : lâche, si bien que le nouveau test y est valide mais presque sans puissance.

**Graines appariées** entre les deux règles pour une même expérience ; **intervalles de Wilson à 95 %**.

## 4. Ce qui a été corrigé

| Faiblesse | Correctif à la racine | Commits |
|---|---|---|
| Aucun contrôle familial dans le temps | **Registre de dépense d'α** (`alpha-ledger.ts`, détail ci-dessous) | `d2ab8eb`, `f69deaf` |
| Taille du test DM-HLN aux petits niveaux et sous asymétrie | **E-process valide à tout instant avec bornes de perte prévisibles** (`createPredictableBettingEProcess`), seul chemin de promotion de la nouvelle règle (`promotionRule.anytimeValid`) | `d2ab8eb`, `db909ad`, `f69deaf` |
| Deux chemins à α chacun | La nouvelle règle refuse `groupSequential` à côté de `anytimeValid` | `d2ab8eb` |
| Le décalage δ | L'e-process teste x_t = d_t − δ avec la borne ℓ_t + δ : la nulle est E[d \| émission] ≤ δ, pas ≤ 0. Toutes les simulations sont à la frontière δ. Le contrôle de nuisance utilise le niveau de la famille (5 %) : arrêter un modèle nettement pire n'est pas une promotion | `d2ab8eb`, `f69deaf` |
| `leakageDetected: false` codé en dur | **Sonde de fuite à chaque cycle** (§ 7) | `a017006` |
| Coûts sous-estimés | Contrôle `cost_stress` du gate de stratégie (§ 7) | `d2ab8eb` |

**Registre de dépense d'α.**

- L'inscription i du registre `market_forecast` est scellée à α_i = 0,05·m/((i + m − 1)(i + m)), avec m = 32.
- Les parts télescopent : Σ_{i ≤ n} = n/(n + m) < 1 pour tout n. La borne de l'union donne P(au moins une fausse promotion) < 0,05 **sous dépendance arbitraire**, quels que soient le nombre d'inscriptions, d'horizons, de lots et d'années.
- Le créneau est scellé dans la pré-inscription (`promotionRule.familyWise`) ; le gate refuse un α différent. Un amendement avant données hérite du créneau.
- Les nouveaux créneaux vont d'abord aux horizons qui accumulent le plus de résolutions indépendantes.

**E-process valide à tout instant.**

- Chaque tour porte le supremum exact de sa perte de score (`crpsLossBound` / écart-type de la référence), connu dès l'émission.
- Les mises suivent le « predictable plug-in » de Waudby-Smith et Ramdas (2024), calibré sur le nombre de résolutions indépendantes que permet la règle d'arrêt, et plafonné à 90 % de la mise admissible.
- L'inégalité de Ville borne la probabilité de fausse promotion par α pour **toute** loi des différences, sous suivi quotidien.

## 5. Résultats (S)

Graines fixes, 4 fragments par lot. Temps de calcul : 81,4 min de CPU pour les lots hors catalogue, plus 34,4 min pour le catalogue de 28 inscriptions ; environ 9 minutes (538 s) de temps réel sur 20 processus.

**Taille d'un test seul, au même niveau** (une inscription, toute sa vie, évaluation quotidienne) :

| Processus | n | Ancien test : paliers DM-HLN OU e-process | Nouveau test : e-process à bornes prévisibles |
|---|---:|---|---|
| 7 jours, chocs gaussiens, α = 0,05 | 20 000 | **4,22 %** [3,95 ; 4,51] | **0,000 %** [0 ; 0,019] |
| 30 jours, chocs gaussiens, α = 0,05 | 20 000 | **4,63 %** [4,34 ; 4,92] | **0,000 %** [0 ; 0,019] |
| 21 séances (calendrier actions), gaussiens, α = 0,05 | 20 000 | **4,51 %** [4,23 ; 4,81] | **0,000 %** [0 ; 0,019] |
| 7 jours, Student t3, α = 0,05 | 20 000 | **4,09 %** [3,82 ; 4,37] | **0,000 %** [0 ; 0,019] |
| 7 jours, GARCH (grappes), α = 0,05 | 20 000 | **3,98 %** [3,71 ; 4,25] | **0,000 %** [0 ; 0,019] |
| 7 jours, asymétrie à gauche, α = 0,05 | 20 000 | **5,66 %** [5,35 ; 5,99] | **0,000 %** [0 ; 0,019] |
| 7 jours, perte rare (−7 à 2 %), α = 0,05 | 20 000 | **11,19 %** [10,76 ; 11,63] | **0,000 %** [0 ; 0,019] |
| 7 jours structurel, modèle 15 % plus étroit, α = 0,05 | 20 000 | **6,93 %** [6,58 ; 7,29] | **2,60 %** [2,38 ; 2,82] |
| 30 jours structurel, modèle 15 % plus étroit, α = 0,05 | 20 000 | **7,29 %** [6,94 ; 7,66] | **1,60 %** [1,44 ; 1,78] |
| 21 séances structurel, 8 actions ρ = 0,8, modèle 20 % plus large, α = 0,05 | 20 000 | **2,56 %** [2,35 ; 2,79] | **1,31 %** [1,16 ; 1,48] |
| 7 jours, gaussiens, **α = 0,005** | 20 000 | **0,750 %** [0,640 ; 0,879] | **0,000 %** [0 ; 0,019] |
| 7 jours, asymétrie à gauche, **α = 0,005** | 20 000 | **1,18 %** [1,03 ; 1,33] | **0,000 %** [0 ; 0,019] |
| 7 jours structurel étroit, **α = 0,005** | 20 000 | **1,85 %** [1,67 ; 2,04] | **0,230 %** [0,172 ; 0,307] |

Lecture : à α = 0,05 l'ancien test reste sous son niveau pour des chocs symétriques (l'union des paliers est conservatrice), mais le dépasse dès que les différences sont asymétriques à gauche, et le dépasse aux petits niveaux qu'impose une famille (1,5 à 3,7 fois à α = 0,005). Le nouveau test reste sous α partout, y compris pour la perte rare. Sur les processus stylisés sa borne de perte est lâche : 0 % signifie aussi « sans puissance » ; les lignes structurelles, aux bornes réalistes, sont celles qui éprouvent sa validité.

**Règles de production, taux familial** (au moins une inscription promue à tort ; ancienne règle : α = 0,05/nombre de challengers inscrits ensemble ; nouvelle : créneaux du registre) :

| Scénario | n | Inscriptions par expérience | Ancienne : Σα scellé | Ancienne : taux familial | Nouvelle : Σα scellé | Nouvelle : taux familial |
|---|---:|---:|---:|---|---:|---|
| Une inscription 7 jours, nulle intérieure (E[d] = −0,004 < δ) | 20 000 | 1 | 0,0100 | **0,000 %** [0 ; 0,019] | 0,0015 | **0,000 %** [0 ; 0,019] |
| Inscription amendée avant données (7 jours) | 20 000 | 1 | 0,0100 | **2,74 %** [2,53 ; 2,98] | 0,0015 | **0,040 %** [0,020 ; 0,079] |
| Sélection de recherche : meilleure de 20 variantes | 20 000 | 1 | 0,0500 | **4,26 %** [3,99 ; 4,55] | 0,0015 | **0,000 %** [0 ; 0,019] |
| Challenger sur-ajusté : meilleure de 200 variantes | 10 000 | 1 | 0,0500 | **3,83 %** [3,47 ; 4,22] | 0,0015 | **0,000 %** [0 ; 0,038] |
| Un modèle à 7, 30, 90 et 365 jours, même marché | 10 000 | 4 | 0,0400 | **15,20 %** [14,51 ; 15,92] | 0,0056 | **0,030 %** [0,010 ; 0,088] |
| Catalogue : 7 modèles × 4 horizons inscrits ensemble | 6 000 | 28 | 0,2000 | **17,08 %** [16,15 ; 18,06] | 0,0233 | **0,133 %** [0,068 ; 0,263] |
| Boucle d'apprentissage, 20 ans, re-proposition après chaque REJECT | 10 000 | 4,9 | 0,0353 | **2,73 %** [2,43 ; 3,07] | 0,0021 | **0,010 %** [0,002 ; 0,057] |

Lecture : l'ancienne règle dépasse 5 % dès qu'un modèle est inscrit à plusieurs horizons (15,2 %, soit 3,8 fois la somme de ses niveaux, car les horizons longs n'ont que 8 à 24 résolutions indépendantes pour une statistique DM-HLN à 89 ou 364 retards). La nouvelle règle reste sous la somme de ses niveaux scellés dans tous les scénarios, donc sous 5 %.

**Puissance** (le modèle connaît la vraie volatilité ; la référence a un écart-type trop étroit d'un facteur donné ; probabilité de promotion avant la règle d'arrêt, 2 000 expériences par case) :

| Horizon | Écart-type de la référence | E[d] simulé | Ancienne règle (α = 0,01) | Nouvelle, créneau 1 (α = 0,0015) | Nouvelle, créneau 8 (α = 0,0010) | Nouvelle, créneau 28 (α = 0,0004) |
|---|---:|---:|---|---|---|---|
| 7 jours | ×0,80 | 0,016 | 1,25 % [0,85 ; 1,84] | 0,60 % [0,34 ; 1,05] | 0,50 % [0,27 ; 0,92] | 0,20 % [0,08 ; 0,51] |
| 30 jours | ×0,80 | 0,018 | 2,40 % [1,81 ; 3,17] | 0,15 % [0,05 ; 0,44] | 0,10 % [0,03 ; 0,36] | 0,00 % [0 ; 0,19] |
| 7 jours | ×0,65 | 0,041 | 81,6 % [79,8 ; 83,2] | 68,0 % [65,9 ; 70,0] | 61,8 % [59,6 ; 63,9] | 54,8 % [52,6 ; 56,9] |
| 30 jours | ×0,65 | 0,043 | 31,4 % [29,4 ; 33,4] | 6,7 % [5,7 ; 7,9] | 5,4 % [4,5 ; 6,5] | 2,5 % [1,9 ; 3,3] |
| 7 jours | ×0,50 | 0,096 | 100 % [99,8 ; 100] | 100 % [99,8 ; 100] | 100 % [99,8 ; 100] | 99,95 % [99,7 ; 100] |
| 30 jours | ×0,50 | 0,096 | 95,0 % [94,0 ; 95,9] | 65,3 % [63,2 ; 67,4] | 62,8 % [60,6 ; 64,8] | 51,4 % [49,2 ; 53,5] |

Lecture : sans biais de la référence, un modèle oracle ne gagne que 0,006 < δ sur ce marché ; à 0,016, à peine au-dessus de δ, aucune règle ne promeut en quatre ans. Un effet de 0,04 écart-type (environ 15 % de CRPS en moins) est probable à 7 jours, rarement à 30 jours. La puissance perdue par rapport à l'ancienne règle est le prix d'un niveau qui tient vraiment.

## 6. Registre : ré-amendement avant données (F)

Le registre réel `finance_os_research` a été perdu avec l'ancien poste ; il sera reconstruit après la fusion de cette règle. La vérification a donc été refaite sur un registre jetable (`finance_os_gates_registry`), migré puis peuplé comme le registre du 2026-10-22 : 52 inscriptions, dont 30 actives.

| Inscriptions actives | α scellé | Règle |
|---|---:|---|
| 5 modèles du catalogue × 4 horizons crypto (originaux du 21, amendements à paliers du 22) | 0,01 | ancienne |
| 2 challengers appris | 0,01 | ancienne |
| Modèle d'événements × 4 horizons | 0,00625 | ancienne |
| Modèle de langage (optionnel) × 4 horizons | 0,0056 | ancienne |
| **Somme (borne de l'union)** | **0,267** | |

**Chemin d'amendement.** La gouvernance (`apps/worker/src/forecasts/market-governance.ts`) passe à la règle actuelle, par `amendToCurrentRule`, toute inscription dont **aucune** preuve prospective de la chaîne d'amendements n'est résolue, y compris quand son modèle manque au catalogue du jour (modèle de langage optionnel). Les originaux restent intacts (ajout seul, `amends`). Le passage ne fait que **baisser** α et retirer le chemin des paliers.

Un passage de gouvernance daté du 2026-10-23 à 20:00 UTC, avec les vrais dépôts (`registry-fixture`, script jetable hors dépôt) :

- **30** inscriptions ré-amendées : 26 jugées (CONTINUE, 0 tour), 4 du modèle de langage amendées sans être jugées ;
- créneaux 1 à 30 sans conflit : 7 jours aux créneaux 1–8 (α de 0,00152 à 0,00103), 30 jours aux créneaux 9–16, 90 jours aux créneaux 17–23, 365 jours aux créneaux 24–30 (α de 0,00052 à 0,00042) ;
- somme des α scellés **0,0242** ; part du registre consommée 30/62 = 0,484 ; il reste 0,026 pour toutes les inscriptions futures, sans limite de nombre ;
- `scripts/qualification/preregistration-audit.ts` sur ce registre : « 82 registrations, 52 amendments; all invariants hold ».

Quand le registre réel sera reconstruit, le premier cycle quotidien appliquera ces amendements, pourvu qu'aucune résolution de leur chaîne n'existe encore.

## 7. Tests adverses (T)

**Fuite d'une observation future : sonde à chaque cycle** (commit `a017006`). `probeForecastLeakage` (`packages/finance-engine/src/forecast/market/leakage-probe.ts`) remplace `leakageDetected: false` dans `apps/worker/src/forecasts/market-cycle.ts`.

1. **Altérer.** La sonde copie le magasin de marché et altère tout enregistrement postérieur à la coupure (heure de marché, de publication ou de stockage).
2. **Injecter.** Elle ajoute ce qu'un lecteur fuyant verrait : une correction tardive de la dernière clôture connue, un dividende publié après coup sur une date passée, des révisions tardives de chaque série, des barres et des taux de change futurs. Elle mord donc aussi en mode réel, quand rien de futur n'est stocké.
3. **Reprévoir.** Elle reconstruit les entrées du catalogue à partir de cette copie avec le pipeline du cycle (panneau à la coupure ; réponses du modèle de langage gardées seulement si leur contexte est inchangé) et prévoit de nouveau. La comparaison se fait par sérialisation exacte.
4. **Juger.** Une prévision différente, ajoutée ou manquante marque son modèle comme fuyant : ses gates rendent REJECT (`no_pit_leakage`). Si la référence fuit, toutes les comparaisons sont rejetées.

Tests : la référence, GARCH et le momentum passent ; un challenger construit avec tout le magasin (`test.peeking`) est détecté en rejeu comme en mode réel ; dans un cycle complet, ses trois gates rendent REJECT pendant que le challenger honnête continue de collecter. Les tests d'intégration PostgreSQL du cycle (`leakage-canary.integration.test.ts`, `forecasts.integration.test.ts`) passent avec la sonde.

**Challenger sur-ajusté** (S). `overfit_best_of_200` choisit, sur deux ans d'historique de **recherche**, la meilleure de 200 variantes, l'inscrit avec toute sa grille et la juge en prospectif. Toutes les variantes sont de vraies nulles à la frontière ; en échantillon, elles ne diffèrent que par leur bruit, que la sélection exploite. Nouvelle règle : **0,000 %** [0 ; 0,038] sur 10 000 expériences ; ancienne : 3,83 %.

**Coûts sous-estimés** (T). Le gate de stratégie exige `cost_stress` : la valeur moyenne après impôts doit rester > 0 avec frais et glissement à 2× le modèle pré-inscrit (`strategyRule.costStressMultiplier`, 2 par défaut ; impôts inchangés, ce qui surestime les coûts du cas stressé). Une stratégie positive après coûts et impôts (environ +3 par décision) mais négative à coûts doublés (environ −2) n'est pas promue : `cost_stress` est son seul contrôle en échec.

## 8. Reproduire

Graines fixées par scénario et numéro d'expérience : une même commande redonne les mêmes nombres. Quatre fragments par lot, en parallèle.

```sh
Q=scripts/research/promotion-gate-qualification.ts
run() { for i in 0 1 2 3; do bun $Q run --scenarios "$1" --rules legacy,ledger \
  --experiments "$2" --shard $i/4 --out "results/$3-$i.json" & done; wait; }
run t05_7d_gaussian,t05_30d_gaussian,t05_21s_gaussian,t05_7d_t3,t05_7d_garch,t05_7d_left_skew,t05_7d_rare_loss,t05_7d_narrow,t05_30d_narrow,t05_21s_wide_equity,t005_7d_gaussian,t005_7d_left_skew,t005_7d_narrow,interior_7d,pre_data_amendment,selection_best_of_20 20000 singles
run horizons_one_model 10000 horizons
run catalog_families 6000 families
run learning_loop_20y,overfit_best_of_200 10000 loops
run power 2000 power
bun $Q merge results/*.json
```

Tests :

```sh
cd packages/finance-engine && bun test --timeout 30000
cd apps/worker && bun test --timeout 30000
cd apps/api && bun test --timeout 30000
cd apps/web && node_modules/.bin/vitest run --config vitest.config.mjs --testTimeout 30000
```

## 9. Limites

- **Ce qui est prouvé, et sous quelle nulle.** La borne familiale (registre et inégalité de Ville) est un théorème pour la nulle **conditionnelle** de Giacomini et White, E[d_t | information à l'émission] ≤ δ à chaque date, que testent tous les e-processus du moteur. Un modèle meilleur que δ dans certains régimes et pire dans d'autres, à moyenne inconditionnelle ≤ δ, n'est pas une vraie nulle conditionnelle : le gate peut alors le promouvoir pour « meilleur que δ là où il a été mesuré », pas pour « meilleur en moyenne ». Aucun test sur 24 à 96 résolutions indépendantes ne contrôle la nulle inconditionnelle sous des régimes persistants.
- **Borne de perte.** La garantie suppose que chaque différence de score respecte sa borne calculée à l'émission ; c'est vrai par construction (score et borne sur la même grille de 100 niveaux), et le gate refuse un tour qui la viole. Une paire sans ses deux distributions retombe sur la borne enregistrée de 1 : valide, sans puissance.
- **Puissance.** Le contrôle familial coûte de la puissance (§ 5). Les horizons de 90 et 365 jours ne promouvront presque jamais : ils n'ont pas assez de résolutions indépendantes.
- **Synthétique.** Les processus reproduisent la structure de dépendance du pipeline (chevauchement, coupe transversale, grappes de volatilité, asymétrie), pas ses valeurs. Une prévision réelle est un ensemble de quantiles, pas une gaussienne ; la borne de perte réelle est pourtant calculée exactement sur les quantiles stockés.
- **Registre réel.** Perdu avec l'ancien poste ; les nombres du § 6 viennent d'un registre jetable bâti à l'identique. Le ré-amendement réel se fera au premier cycle après reconstruction.
- **Gate de stratégie.** Il n'est appelé nulle part en production ; son contrôle de coûts n'est vérifié que par des tests unitaires.
