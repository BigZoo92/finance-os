# MASTER BLUEPRINT — Finance-OS Intelligence

> **Étude Finance-OS Intelligence** · 2026-10-10 · commit `8dc6ebe` · statut : **étude — proposition, pas un contrat durable**. Document de synthèse, écrit en dernier. Étiquettes : **[VERIFIED]** observé dans le code, une exécution ou une source primaire relue ; **[INFERRED]** déduction argumentée ; **[PROPOSED]** proposition. Renvois `XX-nn` vers `02_RESEARCH_LEDGER.md`, `WC-nn` vers la section 11.

## 0. Comment lire ce dossier

`00` décide, `01` constate, `02` prouve, `03` choisit l'architecture, `04` à `07` la détaillent, `08` l'ordonne. Ce document relie l'ensemble : verdicts, contradictions résolues, décisions, risques, index des questions de recherche, jokers et décisions ouvertes. Rien n'est implémenté au-delà du correctif de sécurité de la partie A, et rien n'est commité.

## 1. Étoile polaire

**Maximiser le résultat patrimonial de long terme du ménage, après impôts, après frais et ajusté du risque**, sous les contraintes de liquidité, d'objectifs et de règles. Mesure principale : l'équivalent certain du patrimoine, comparé à la politique du propriétaire (P0), à une routine passive (B0) et au moteur minimal sans prévision (B3) (`06` §5). Toute action — acheter, renforcer, conserver, attendre, réduire, vendre, rééquilibrer, dérisquer, lever du cash, garer, déplacer, s'abstenir — est jugée sur cette mesure, nette de coûts et d'impôts. [PROPOSED]

## 2. Verdict sur l'état actuel

Finance-OS est un cockpit bien outillé dont l'« intelligence » est un moteur de règles fixes habillé de narration (`01` §1) [VERIFIED] :
- recommandations déterministes à confiances codées en dur ; LLM qui narrent, ajustent ou reclassent ;
- achats du plan toujours bloqués (table de prix sans écrivain) ; notation des résultats défectueuse ; « probabilités » qui sont des scores de qualité des données ; post-mortem LLM qui ne peut jamais s'exécuter ;
- macro FRED vieille de plusieurs décennies ; historique majoritairement écrasé ; aucun référentiel d'instruments ; aucun lot fiscal ; PEA et assurance-vie invisibles ligne à ligne ;
- graphe de connaissances prototype en mémoire, désactivé en production ; Flash placeholder ; seules des alertes d'infrastructure existent ;
- aucune sauvegarde ; file de travail « au plus une fois » ; limites mémoire supérieures à la RAM de l'hôte ;
- fuite de données privées vers les visiteurs anonymes, **corrigée pendant l'étude** (non commité) ;
- en-têtes de sécurité (CSP, anti-framing, HSTS) et `no-store` prévus pour les pages SSR **jamais appliqués**, à cause d'un test de type devenu faux avec TanStack Start ; correctif minimal proposé, **en attente d'autorisation** (`01` §13.2) ;
- produit ignorant que Binance France est radiée depuis le 2026-07-02.

**Le système n'est pas point-in-time safe et n'apprend rien de vérifiable.** Ses parties saines (clients fournisseurs avec politique d'opérations, frontière démo/admin, calculs d'hygiène financière, contrat d'achat et scoreur corrects mais non branchés) sont à préserver (`08` §4).

## 3. Constats clés de la recherche

| # | Constat | Conséquence | Sources |
|---|---|---|---|
| 1 | La moyenne des rendements est à peine prévisible ; la volatilité l'est | la valeur d'une prévision passe par le risque, pas par le pari directionnel | FC-01, FC-08, FC-13 |
| 2 | Aucun agent de trading LLM ne bat un achat-conservation de façon robuste en direct après frais ; les profits s'effondrent après la date de coupure | aucun LLM décideur | LLM-01, LLM-02, PIT-26 |
| 3 | Avant sa date de coupure, la compétence de prévision d'un LLM est non identifiable | évaluation prospective seulement | PIT-22, PIT-29 |
| 4 | Le débat entre LLM vaut à peu près un vote ; leurs erreurs sont corrélées | pas de comités ; tous les LLM forment une seule grappe d'erreurs | LLM-22, FC-28 |
| 5 | L'extraction de graphe par LLM produit environ 20 % de triples faux | quarantaine et promotion déterministe | KG-06 |
| 6 | Le gain certain d'un ménage vient de la localisation, de la discipline, du « ne rien faire » optimal et de l'investissement immédiat | cœur déterministe | HH-13, HH-20, HH-21, HH-30, HH-31 |
| 7 | Un avantage se prouve lentement : 616 prévisions indépendantes pour 55 % contre 50 % ; 27,8 ans pour détecter un Sharpe de 0,5 avec une puissance élevée (EV-13), et 11 ans au minimum pour le seul MinTRL à 95 % (EV-03) ; ≈ 20 à 100 ans pour +0,2 de Sharpe contre la politique | familles rapides, univers large, satellite | EV-13, EV-03, AR-21 |
| 8 | Regarder un test classique en continu donne 37 % de faux positifs ; un e-processus reste à 2,8 % ; une règle « 7 succès sur 10 » adopte du bruit | e-processus, registre des essais | EV-22, EV-18, EV-19 |
| 9 | À l'échelle d'un ménage, tous les moteurs de graphe mesurés répondent en 1 à 60 ms ; LadybugDB a des limites mesurées ; Neo4j demande plus de mémoire | le choix se fait sur l'expressivité, l'exploitation et la gouvernance, par bake-off | GB-01, GB-02, KG-09 |
| 10 | Binance France est radiée ; USDT n'est pas un EMT autorisé ; l'ESMA demande la fin des services hors sortie sous ≈ 3 mois ; un EMT ne rapporte rien | crypto en sortie sur Binance ; « garer en USDT » n'est pas une option | EX-09, RG-02 à RG-05 |
| 11 | Prélèvements sociaux 18,6 % (17,2 % en assurance-vie), PFU 31,4 %, PLF 2027 en discussion | fiscalité en données datées, avec TTL | RG-07, RG-08, RG-14 |
| 12 | Une alerte est un déclencheur d'attention qui détruit souvent de la valeur chez les particuliers | Flash rares, budgetés, sans exécution | AR-17, EX-22, EX-27 |
| 13 | Les contrôles pré-trade, le kill switch et la réactivation humaine sont des pratiques établies ; l'échec de Knight Capital montre le coût d'une alerte non conçue comme telle | porte de risque, disjoncteurs, hôte séparé | EX-12 à EX-15 |

## 4. Architecture retenue

**« Cœur certain, satellite prouvé, graphe d'états »** (`03`) [PROPOSED].

```mermaid
flowchart TB
  SRC["Sources en lecture seule"] --> LED[("Socle de preuves PostgreSQL<br/>faits à horloges, assertions,<br/>épisodes ancrés, file, outbox")]
  LED --> PRJ["Projecteur"] --> KG[("Graphe temporel<br/>changements d'état, expositions,<br/>provenance")]
  LED --> CORE["Cœur déterministe<br/>liquidité, routage, fiscalité,<br/>bandes, échéances"]
  KG --> CORE
  LED --> FC["Familles de prévisions<br/>flux, volatilité, taux, règles"]
  FC --> CORE
  FC --> SAT["Satellite séparé<br/>vide tant que non prouvé"]
  CORE --> EP[("DecisionEpisode")]
  SAT --> EP
  EP --> SURF["Investissements, Flash,<br/>lettre mensuelle, Discord, Performance"]
  EP --> EVAL["Évaluation : bras témoin,<br/>canari, e-processus"]
  EVAL --> FC
  LLM["LLM en quarantaine<br/>extraction, critique, narration"] -.-> LED
  EP -.-> LLM
```

**Pourquoi celle-ci.** Elle met la complexité là où elle peut se prouver. Le cœur capte le gain certain sans dépendre d'une prévision ; le graphe sert d'abord ce qui a déjà coûté à Finance-OS (un changement d'état ignoré) ; les prévisions ne s'ouvrent que sur des familles qui font bouger une décision ; le satellite isole le pari. Neuf architectures ont été comparées : l'option sobre fait jeu égal sans pondération, l'option recommandée l'emporte dès que la qualité de décision et l'évaluation pèsent plus que le coût (`03` §3) ; chaque option ambitieuse a un test décisif bon marché qui décidera de son entrée (`03` §4).

## 5. Contradictions résolues

| Tension | Résolution |
|---|---|
| « Une vraie base de graphe est non négociable » contre « son apport prédictif est présumé nul » | La base de graphe est réelle, persistante, temporelle et interrogée en production ; sa mission première est la détection des changements d'état, les expositions et la provenance, pas la prédiction. Son apport prédictif reste à démontrer (`04` §0) |
| Graphe « projection reconstructible » contre graphe « qui fait foi » | Le ledger fait foi ; le graphe en est une projection, mais chaque décision stocke les résultats des requêtes de graphe qu'elle a consommées, donc l'audit ne dépend pas de la version du projecteur (`06` §6) |
| « Maximiser la performance » contre « aucun avantage démontré » | Cœur sans inclinaison, satellite séparé avec sa propre preuve ; la performance vient d'abord de la discipline (`05` §0) |
| « Préparer le trading automatique » contre le contrat produit (`docs/product.md` interdit passage d'ordres, retraits et transferts ; `AGENTS.md` interdit toute capacité d'exécution sur les investissements externes) | La préparation se fait sans code d'ordre (L0 à L3) ; le paper (L4) puis l'argent réel (L5) exigent chacun une autorisation écrite limitée au satellite ; toute automatisation du cœur (L7) ou de la trésorerie exigerait une autorisation distincte ; le contrat reste inchangé d'ici là (`07` §9–13, `06` §17) |
| « IA qui apprend » contre post-mortems LLM | Apprendre = un challenger enregistré d'avance bat le champion sur des données postérieures, avec un e-processus, et reste réversible ; un post-mortem n'est qu'une hypothèse (`06` §0) |
| « USDT comme parking » contre MiCA | USDT n'est pas autorisé dans l'UE ; seule la sortie reste possible ; un EMT autorisé rapporte 0 % et ne bat pas le Livret ou le LEP (`05` §10.5) |
| Flash « opportunités » contre recherche sur l'attention | Un Flash = un changement de décision ou d'état, budgeté, avec délai de réflexion pour les opportunités, jamais d'exécution depuis une notification (`07` §5) |
| Ambition contre sobriété | L'architecture recommandée commence comme l'option sobre et n'ajoute un composant qu'après son test décisif (`03` §5) |
| Direction provisoire de l'étude (inclinaisons Black-Litterman) contre contre-expertise | La contre-expertise a été adoptée : pas de Black-Litterman dans le cœur, satellite séparé (`05` §9) |
| Notifications Discord dédiées contre confidentialité | Discord en niveaux P0 et P1 sans montants par défaut ; montants seulement dans l'application et en Web Push chiffré (`07` §8) |
| PEA à optimiser contre absence d'API chez Trade Republic | PEA en exécution humaine avec ticket prêt à saisir ; un plan d'investissement programmé du courtier, s'il existe, automatise sans code (`07` §9) |
| Politique documentaire du dépôt (pas de journaux d'étude) contre demande explicite d'un dossier d'étude | Dossier daté, marqué « étude — proposition, pas un contrat durable » ; les guides maintenus restent la référence opérationnelle (`01` en-tête) |

## 6. Registre des décisions

| ID | Décision | Où |
|---|---|---|
| D-01 | PostgreSQL comme socle de preuves append-only à plusieurs horloges | `03` TDR-01, `06` §1 |
| D-02 | Neo4j Community comme base de graphe, sous réserve d'un bake-off pré-enregistré ; projection par changelog neutre | `03` TDR-02, `04` §16 |
| D-03 | File de travail durable dans PostgreSQL et outbox | `03` TDR-03 |
| D-04 | Un seul noyau Python, consommateur de la file avec calculs lourds en sous-processus, à la place des services knowledge et quant | `03` TDR-04 |
| D-05 | Lac Parquet + DuckDB pour la recherche, hors de la base de production | `03` TDR-05 |
| D-06 | Qdrant supprimé ; index du moteur de graphe | `03` TDR-06 |
| D-07 | Brut adressé par contenu, chaîne de hachage, ancrage hebdomadaire | `03` TDR-07 |
| D-08 | Sauvegardes PITR hors site avec exercice hebdomadaire | `03` TDR-08 |
| D-09 | Secrets SOPS + age par service | `03` TDR-09 |
| D-10 | Outbox et routeur de notifications ; Discord en webhooks, canal critique, Web Push | `03` TDR-10, `07` §8 |
| D-11 | Cœur à inclinaison nulle ; moteur minimal comme bras témoin | `05` §0, §9 |
| D-12 | Familles de prévisions liées à une décision, références de marché, canari | `05` §5, `06` §7 |
| D-13 | Satellite séparé, hôte d'exécution séparé, autorisations écrites | `05` §10.9, `07` §9–13 |
| D-14 | LLM en zones de confiance, jamais décisionnels, évalués prospectivement | `05` §4, `06` §3 |
| D-15 | Un seul pipeline de décision pour cycles et Flash ; Flash = changement de décision | `05` §10.7, `07` §5 |

## 7. Construire, supprimer, reporter

| Catégorie | Contenu |
|---|---|
| **Construire d'abord** | sauvegardes PITR, archives de l'irremplaçable (Binance, registres, relevés), ledger à horloges, identité, valorisation datée, lots fiscaux, file durable, outbox, chaîne de hachage, couche de règles, cœur déterministe, épisodes, page Investissements, Flash d'états, lettre mensuelle, routeur de notifications |
| **Construire ensuite** | graphe temporel (après bake-off), registre de prévisions par familles, canari, bras témoin, page Performance, durcissement de la passerelle LLM |
| **Construire sous porte** | jumeau complet, bourse de prévisions, laboratoire hors VPS, satellite, hôte d'exécution, automatisation de trésorerie |
| **Supprimer** | knowledge-service, quant-service (fusion), Qdrant, miroir Neo4j actuel, `ops-alerts` (fusion), consommateur BLPOP, registre de refresh en mémoire, stores de recommandation et concepts d'hypothèse en double, leçons et calibrations jamais relues, colonnes, tables, configuration et endpoints morts, backtester sur la barre du signal, placeholder Flash, push factice |
| **Reporter** | GraphRAG complet, GNN, modèles de fondation pour les rendements, apprentissage par renforcement, Black-Litterman (satellite seulement, jamais dans le cœur), fondamentaux tant que l'allocation passe par des ETF, jeux géopolitiques lourds, DuckLake, PostgreSQL 19, migration vers un courtier à API pour le PEA (enquête seulement) |

Détail et sort de chaque élément existant : `08` §3–4.

## 8. Feuille de route et portes d'autonomie

| Phase | Objet | Porte de sortie |
|---|---|---|
| 0 (semaines 0–2) | sauvegarder, archiver, assainir, sécuriser | restauration réussie ; export Binance réconcilié ; pic mémoire < 75 % ; correctif de sécurité vérifié en production |
| 1 (semaines 2–8) | socle de preuves | test d'étanchéité ; positions et soldes réconciliés ; revenus 2025 recalculés à 50 € près |
| 2 (semaines 6–12) | cœur et produit | deux cycles en shadow ; épisodes rejouables ; mutants détectés ≥ 80 % ; Flash rejoués ≤ 1 par mois |
| 3 (semaines 8–14) | graphe temporel | critères du bake-off ; reconstruction déterministe ; changements d'état détectés sur événements rejoués |
| 4 (semaines 10–20) | prévisions et évaluation | canari détecté ; notation exacte ; page Performance honnête |
| 5 (mois 5–12) | expériences sous porte | critère pré-enregistré de chaque expérience |
| 6 (≥ mois 9) | satellite et automatisation | autorisations écrites ; portes de `06` §17 |

| Niveau | Sens | Condition principale |
|---|---|---|
| L0 | recherche | ledger as-of, sauvegardes |
| L1 | décisions shadow | ledger as-of en service ; épisodes rejouables |
| L2 | conseil, exécution humaine | 2 cycles complets en L1 ; revue du propriétaire ; porte de risque ; Flash budgetés |
| L3 | portefeuille simulé | 6 mois de L2, réconciliation exacte |
| L4 | paper | **autorisation écrite** (code d'ordre limité au paper) ; fautes injectées ; kill switch < 60 s |
| L5 | canary en argent réel | **seconde autorisation écrite**, limitée au satellite ; 3 mois de L4 |
| L6 | live contraint | 6 mois de L5 |
| L7 | automatisation bornée du cœur | 12 mois de L6 ; **autorisation écrite distincte** ; politiques mécaniques seulement, enveloppe signée, revue annuelle |

Le PEA reste en exécution humaine ; une proposition issue d'un LLM ne dépasse jamais L2 (`06` §17, `07` §13).

## 9. Risques principaux

| Risque | Probabilité | Impact | Parade |
|---|---|---|---|
| Perte de l'historique Binance avant export | moyenne | fiscalité crypto incalculable | phase 0 en priorité absolue |
| Aucune sauvegarde aujourd'hui | — (état actuel) | perte totale possible | phase 0 |
| Évaluation sans puissance : rien ne se prouve | élevée | apprentissage nul, frustration | familles rapides, canari, délais annoncés, honnêteté affichée |
| Complexité au-delà d'un opérateur unique | moyenne | dette, abandon | suppressions d'abord, portes, budget de complexité |
| Bogue fiscal silencieux | moyenne | mauvaises décisions systématiques | compilateur noté contre l'avis, propriétés métamorphiques |
| Mémoire du VPS insuffisante pour le graphe | moyenne | instabilité | mesure en phase 0, bake-off sous plafond, moteurs légers en repli |
| Pollution du graphe par les extractions | moyenne | décisions fondées sur du faux | partition ménage/recherche, quarantaine, audit par prédicat |
| Injection de prompt via les news | moyenne | narration manipulée | zones de confiance, aucun outil d'écriture, vérification des nombres |
| Fatigue d'alertes, trading induit | moyenne | destruction de valeur | budget de Flash, délai de réflexion, rotation suivie |
| Glissement vers l'exécution | faible à moyenne | pertes réelles | contrat inchangé, autorisations écrites, hôte séparé, kill switch |
| Faits réglementaires périmés | élevée (calendrier fiscal) | recommandations fausses | règles datées avec TTL, `REVIEW` à expiration |

## 10. Index des questions de recherche

> **Limite.** La liste numérotée d'origine des 39 questions n'a pas pu être relue : la transcription de la session initiale n'est pas accessible depuis l'environnement de rédaction. L'index ci-dessous reprend les six premières questions telles que traitées dans `01` §18, puis suit les thèmes du brief dans son ordre. Chaque question pointe vers la section qui y répond.

| # | Question | Réponse courte | Où |
|---|---|---|---|
| 1 | Quelle intelligence Finance-OS a-t-il aujourd'hui ? | des calculs d'hygiène financière corrects et six règles fixes ; aucune intelligence prédictive | `01` §1, §6, §18 |
| 2 | Qu'est-ce qui est déterministe, qu'est-ce qui est généré ? | tous les chiffres et décisions sont déterministes ; les LLM génèrent la prose, des ajustements et des reclassements | `01` §6.1 |
| 3 | Quels signaux sont prédictifs ? | aucun n'a jamais été évalué ; la littérature en promet peu pour la moyenne, davantage pour la volatilité | `01` §18, `02` §3 |
| 4 | Quelles données manquent ? | détentions PEA et assurance-vie, lots, prix bruts et événements, FX historique, vintages, registres, référentiel d'identité | `01` §17–18 |
| 5 | Quelles données sont peu fiables ? | macro FRED, horodatages IBKR, sommes multi-devises, positions fantômes, trades Binance tronqués | `01` §18 |
| 6 | Le système est-il point-in-time safe ? | non | `01` §3.2 |
| 7 | Comment garantir la vérité point-in-time ? | faits à trois horloges et horloges supplémentaires, vintages, brut adressé par contenu, vues as-of, test d'étanchéité | `06` §1, `03` TDR-01 |
| 8 | Quel rôle pour un graphe temporel, et quel moteur ? | changements d'état, expositions, provenance, récupération ; Neo4j sous bake-off | `04` §0–1, §16 |
| 9 | Comment résoudre l'identité des entités et instruments ? | identifiant interne et alias datés, OpenFIGI, GLEIF, Splink, LLM seulement proposeur | `04` §5 |
| 10 | Comment représenter faits, assertions, hypothèses et contradictions ? | statuts épistémiques, promotion déterministe, rétractation propagée | `04` §8 |
| 11 | Comment juger la fiabilité des sources ? | fiabilité mesurée par méthode et prédicat, groupes d'indépendance ; code de l'Amirauté en affichage seulement | `04` §9 |
| 12 | Les dépendances économiques ont-elles une valeur prédictive ? | présumée nulle ; utiles pour les expositions et les scénarios, à tester contre placebos | `04` §13, WC-20 |
| 13 | Quelle architecture d'intelligence ? | noyau Python, référence M0 et challengers, cœur déterministe, LLM en quarantaine | `05` §1–4, `03` |
| 14 | Quels rôles pour les LLM, lesquels leur interdire ? | extraction, critique, narration, hypothèses ; jamais chiffres, limites, tailles, décisions | `05` §4 |
| 15 | Le scepticisme multi-agents améliore-t-il les décisions ? | le débat vaut un vote ; un critique unique avec citations obligatoires, sans voir la réponse majoritaire | `05` §4, LLM-22 |
| 16 | Comment produire des prévisions mesurables ? | registre immuable, quantiles, règle de résolution fixée avant l'émission, familles liées à une décision | `05` §5 |
| 17 | Comment combiner, calibrer, traiter le désaccord ? | poids égaux, CORP, calibration beta, conformal en ligne ; désaccord jamais pris pour un signal | `05` §6, `06` §7 |
| 18 | Quand s'abstenir ? | codes standardisés ; s'abstenir = publier la référence et la noter | `05` §6 |
| 19 | Comment traiter les régimes ? | modèles de saut et détection de rupture, en challengers, pour le risque | `05` §3, WC-22 |
| 20 | Que valent les analogues historiques ? | explication et pondération de scénarios ; prévision seulement après test placebo | `05` §7 |
| 21 | Comment intégrer la géopolitique ? | indices GPR et EPU comme état ; chocs propagés par le graphe en scénarios | `05` §3, `04` §13 |
| 22 | Pourquoi une prévision n'est-elle pas une décision ? | la décision optimise l'utilité du ménage sous contraintes, coûts et impôts ; zone de non-transaction | `05` §0, §10.2 |
| 23 | Comment décider acheter, vendre, conserver, attendre, combien, quand, où ? | algorithme en dix étapes, ΔCE net au-delà de son incertitude, taille jusqu'à la bordure de bande | `05` §10, `07` §2–3 |
| 24 | Que faire du cash, du capital défensif, des stablecoins ? | échelle LEP, Livret A, LDDS, fonds euros, ETF €STR avec hystérésis ; USDT exclu ; EMT à 0 % | `05` §10.5 |
| 25 | Comment router entre PEA, CTO, crypto, livrets, assurance-vie, PER ? | enveloppe la moins taxée compatible avec l'horizon et l'éligibilité, par calcul | `05` §10.3 |
| 26 | Qu'est-ce qu'une thèse et comment l'invalider ? | objet daté avec prédicats machine évalués chaque jour | `05` §10.6, `07` §4, WC-10 |
| 27 | Qu'est-ce qu'un Flash légitime ? | un changement de décision ou d'état qui rend l'attente plus coûteuse qu'une alerte | `05` §10.7, `07` §5, WC-11 |
| 28 | Comment rendre une décision rejouable ? | DecisionEpisode immuable, ancré, avec résultats des requêtes consommées | `06` §6 |
| 29 | Comment évaluer les décisions non prises ? | information complète : toutes les candidates sont notées, rejetées comprises | `06` §9 |
| 30 | Quels portefeuilles contrefactuels sont utiles ? | P0, B0, B3, « tout suivi », ablations, timing aléatoire | `06` §10 |
| 31 | Qu'est-ce qu'apprendre, et comment le prouver ? | challenger pré-enregistré qui bat le champion en prospectif, avec e-processus et rollback | `06` §0, §12, §16 |
| 32 | Quand réentraîner ou fine-tuner ? | sur dérive des scores et données suffisantes ; fine-tuning seulement pour des tâches étroites et étiquetées | `06` §13 |
| 33 | Comment backtester sans biais ? | as-of, exécution à l'ouverture suivante, coûts et impôts, registre des essais, holdout scellé | `06` §2–4 |
| 34 | Quels benchmarks et ablations ? | P0, B0 à B3, marché, cash, inflation ; ablations permanentes par couche | `06` §5, §11 |
| 35 | Comment séparer compétence et chance ? | attribution, bootstrap sous l'hypothèse nulle, MinTRL | `06` §8 |
| 36 | Que doit dire l'auto-évaluation ? | statut d'avantage par domaine, « aucun avantage démontré » par défaut | `06` §18, `07` §7 |
| 37 | Comment préparer l'exécution automatisée en sécurité ? | propositions d'ordre, porte de risque doublée, passkey liée à l'ordre, hôte séparé, kill switch, autorisations écrites | `07` §9–13, `06` §17 |
| 38 | Comment concevoir Flash, rapport mensuel et Discord ? | un seul système de décision, niveaux de confidentialité, budgets, outbox | `07` §5–8 |
| 39 | Quelles données acquérir, sous quel cadre réglementaire et fiscal ? | sources et licences triées ; règles fiscales et MiCA en données datées avec TTL | `02` §8, `05` §10.8 |

## 11. WILD CARDS

> **Règle.** Un joker est une idée non conventionnelle **qui n'est pas promue sans preuve**. Chacun porte son idée, la raison pour laquelle il pourrait marcher, ce qui le ferait échouer, une expérience qui pourrait le **falsifier**, sa complexité (S, M, L) et son statut. WC-01 à WC-18 viennent de la contre-expertise indépendante ; WC-19 à WC-23 de l'auteur. Tous sont **[PROPOSED]**. Plusieurs sont intégrés à la feuille de route comme expériences : chacun y entre derrière la **porte** indiquée (phase de `08` et critère), et son échec au test le retire.

### Statut « prouvé » (mécanisme établi, valeur à mesurer chez le propriétaire)

**WC-01 — Archiver d'abord l'irremplaçable** · complexité S · porte : phase 0, adopté d'office (coût faible, perte irréversible sinon) ; le test mesure ce qui est déjà perdu
- *Idée* : en régime prospectif, la ressource rare est le temps calendaire. Les prix se rachètent ; l'historique complet Binance, les transactions au-delà des fenêtres des fournisseurs, l'état quotidien des registres AMF et ESMA (fichiers écrasés), les news telles que vues à T et les sorties LLM à T ne se rachètent pas.
- *Pourquoi* : la fiscalité crypto (portefeuille global depuis l'origine) et tout audit point-in-time en dépendent.
- *Échec* : des exports complets existent déjà ailleurs.
- *Test* : un soir d'inventaire « fenêtre de rétention × déjà perdu », puis un export Binance réconcilié aux soldes ; tout écart inexpliqué est une perte en cours.

**WC-02 — Compilateur fiscal noté contre l'avis d'imposition** · complexité M à L · porte : phases 1 et 2 ; revenus 2025 recalculés à 50 € près
- *Idée* : produire les brouillons des formulaires 2074, 2086, 3916 et 3916-bis, 2047, et noter chaque année l'estimation d'impôt contre l'avis : la seule prévision qui dispose d'une vérité officielle.
- *Pourquoi* : euros certains, pénalités évitées, crédits conventionnels récupérés.
- *Échec* : volumes CTO et crypto trop faibles pour justifier l'effort.
- *Test* : recalculer les revenus 2025 depuis les données brutes ; tout écart de plus de 50 € avec la déclaration déposée est une erreur de déclaration ou un bogue, et les deux valent de l'argent.

**WC-03 — Calendrier des décisions à échéance** · complexité S à M · porte : phase 2 ; échéances applicables valant au moins 300 € par an, sinon simple liste
- *Idée* : les décisions à forte espérance d'un ménage sont datées : versements PER avant le 31/12, appariement des plus et moins-values crypto dans l'année et seuil de 305 €, abattement de l'assurance-vie, 5 ans du PEA, éligibilité au LEP, révisions des livrets au 1/2 et au 1/8.
- *Pourquoi* : gains quasi certains, oubliés faute de rappel au bon moment.
- *Échec* : peu d'échéances s'appliquent au propriétaire.
- *Test* : valoriser les échéances applicables en 2024–2026 ; en dessous de 300 € par an, une simple liste suffit.

**WC-04 — CI de décisions et propriétés métamorphiques** · complexité M · porte : phases 1 et 2 ; au moins 80 % des mutants détectés
- *Idée* : rejouer à chaque modification des épisodes figés et exiger une explication pour toute différence ; ajouter des invariants (doubler les montants double les ordres ; plus de cash ne fait jamais vendre plus d'actions ; un PFU plus élevé n'augmente jamais la rotation en CTO).
- *Pourquoi* : les bogues de décision sont silencieux ; ces tests les rendent bruyants.
- *Échec* : trop de différences légitimes, donc du bruit.
- *Test* : injecter 20 mutants plausibles (signe du change, taux de prélèvements sociaux, priorité PEA/CTO) ; moins de 80 % détectés impose de renforcer les invariants.

**WC-05 — Références implicites de marché** · prouvé pour la volatilité et les taux, prometteur pour les événements · complexité S à M · porte : phase 4 ; trois mois de QLIKE contre la référence implicite
- *Idée* : la prévision à battre est celle qui est déjà dans les prix ou le consensus : volatilité implicite (VIX, DVOL), enquêtes de la BCE, formule réglementaire des livrets, cotes publiques en lecture seule pour les événements législatifs.
- *Pourquoi* : sans cela, les e-values se gonflent contre une référence de paille.
- *Échec* : accès, licences, marchés trop minces sur la loi française.
- *Test* : trois mois de HAR-RV contre un mélange HAR + implicite, notés en QLIKE ; le gagnant devient la référence.

### Statut « prometteur »

**WC-06 — Feuille de route par valeur de l'information** · complexité M · porte : phase 5 ; classement stable sous trois jeux d'hypothèses
- *Idée* : calculer la valeur espérée de l'information parfaite (EVPI) pour chaque entrée incertaine (prime de risque, volatilité, flux, paramètres fiscaux, change) et investir l'effort là où elle est élevée ; celle d'une prévision de rendement sous bandes de non-transaction vaut probablement quelques dizaines d'euros.
- *Pourquoi* : elle remplace l'intuition par un classement chiffré des chantiers.
- *Échec* : l'EVPI hérite des hypothèses du modèle.
- *Test* : 4 entrées sous 3 jeux d'hypothèses ; si le classement est stable, il devient l'outil de priorisation.

**WC-07 — Détecteur d'excédent, puis investissement immédiat** · complexité M · porte : phase 2 pour la règle, phase 4 pour la prévision ; rejeu de 24 mois
- *Idée* : combiner le besoin de liquidité au 95ᵉ centile sur 90 jours et les cibles de l'échelle pour chiffrer un « excédent déployable », routé vers la bonne enveloppe et signalé.
- *Pourquoi* : investir immédiatement bat l'étalement environ deux fois sur trois (HH-21) ; l'argent oisif coûte.
- *Échec* : revenus irréguliers, donc intervalles trop larges.
- *Test* : rejouer 24 mois de transactions ; mesurer les euros-jours oisifs, le CRPS contre une prévision saisonnière naïve et la valeur perdue.

**WC-08 — Le propriétaire noté comme prévisionniste, et ses anti-portefeuilles** · complexité S · porte : phase 4 ; trois mois et au moins 30 questions
- *Idée* : chaque idée discrétionnaire est inscrite comme prévision ; un budget d'écarts (par exemple 3 par an) et un délai de réflexion modulé par la calibration mesurée du propriétaire ; des anti-portefeuilles rejouent ses impulsions passées et chiffrent leur coût ou leur gain.
- *Pourquoi* : l'écart de comportement est l'un des plus gros postes mesurables (HH-31).
- *Échec* : la friction pousse au contournement.
- *Test* : trois mois, au moins 30 questions ; comparer son score de Brier à celui d'un prévisionniste de taux de base, et suivre le P&L des idées abandonnées.

**WC-09 — Canari de compétence implantée** · complexité S · porte : phase 4 ; détection conforme à la théorie à ± 30 %
- *Idée* : un prévisionniste synthétique à avantage connu doit rester détecté en permanence ; si son e-value cale, ce sont les oracles ou la notation qui sont cassés.
- *Pourquoi* : il aurait révélé les défauts actuels de notation (`long_term → 1d`, benchmark `null`).
- *Échec* : le canari fuit dans les décisions (typage dédié qui l'exclut).
- *Test* : délai de détection sur 6 mois d'historique conforme à la théorie à ± 30 %.

**WC-10 — Thèses exécutables** · complexité M · porte : phase 2 ; au plus 30 % de thèses inexprimables
- *Idée* : toute thèse capable de faire agir est un prédicat évalué chaque jour par du code (« USDC reste un EMT autorisé ∧ le dépositaire est un CASP autorisé ∧ le poids est sous le plafond ») ; un LLM peut proposer le prédicat, le code l'évalue.
- *Pourquoi* : une thèse non vérifiable n'est qu'une opinion.
- *Échec* : les thèses importantes ne s'expriment pas sous cette forme.
- *Test* : réécrire les six règles et les items du plan actuels ; plus de 30 % inexprimables signale une logique sous-spécifiée.

**WC-11 — Flash = changement de décision, avec ensemble de bascule minimal** · complexité M · porte : phase 2 ; rejeu de 24 mois, au plus 1 Flash par mois et moins de 10 % renversés
- *Idée* : alerter seulement quand la sortie de la fonction de décision change (avec hystérésis), en joignant les faits qui l'ont fait basculer et la condition de retour.
- *Pourquoi* : une vente devient aussi naturelle qu'un achat, et le bruit de marché ne déclenche rien.
- *Échec* : sorties d'optimisation discontinues, donc battements.
- *Test* : rejouer 24 mois ; au plus 1 Flash par mois et moins de 10 % renversés sous 7 jours.

**WC-12 — Lettre mensuelle pré-enregistrée** · complexité S · porte : phase 2 ; trois lettres meilleures que la prévision naïve
- *Idée* : chaque lettre contient 5 à 10 prédictions falsifiables, ancrées, notées dans la lettre suivante.
- *Pourquoi* : le rapport devient un instrument de calibration au lieu d'un récit.
- *Échec* : prédictions triviales (notées contre une prévision naïve).
- *Test* : trois lettres doivent battre la prévision naïve.

**WC-13 — La loi comme donnée probabiliste, maintenue par LLM sous test** · complexité M · porte : phases 2 et 3 ; rejeu de la LFSS 2026 et du vote du PLF 2027
- *Idée* : en saison budgétaire, un amendement a une probabilité qui dépend de son stade ; les décisions à échéance sont évaluées sous ce mélange ; un LLM rédige les diffs de règles avec citations et tests rétroactifs, le propriétaire approuve.
- *Pourquoi* : les lois de finances rétroagissent et se décident en fin d'année, au moment des échéances.
- *Échec* : probabilités arbitraires, lecture fautive du texte.
- *Test* : rejouer la LFSS 2026 (prélèvements sociaux de 17,2 à 18,6 % avec exceptions), puis le vote du 2026-10-20.

**WC-14 — Hôte d'exécution séparé** · complexité S à M · porte : phase 6 ; test du shell root sur le VPS principal
- *Idée* : un hôte minimal distinct détient seul les identifiants de trading et n'accepte que des tickets signés par passkey sur le hash de l'ordre.
- *Pourquoi* : le VPS principal peut être entièrement compromis sans jamais pouvoir trader.
- *Échec* : un second hôte à exploiter.
- *Test* : depuis un shell root sur le VPS principal, en paper, obtenir une exécution doit être impossible.

**WC-15 — L'autonomie commence par la trésorerie** · complexité M · porte : phase 6, sur autorisation distincte ; trois mois de tickets manuels d'abord
- *Idée* : éprouver toute la chaîne gouvernée sur des virements entre comptes du propriétaire par initiation de paiement, bénéficiaires en liste blanche, authentification forte à chaque fois.
- *Pourquoi* : aucun risque de marché, gain réel (argent oisif placé plus tôt).
- *Échec* : initiation de paiement indisponible ou trop chère (non vérifié) ; le contrat actuel interdit aussi les transferts.
- *Test* : trois mois de tickets manuels ; si le délai entre décision et exécution est inférieur à 2 jours, automatiser n'apporte rien.

**WC-19 — Famille « déclarations prospectives » extraites par LLM** · complexité M · porte : phases 4 et 5 ; 12 mois prospectifs, e ≥ 20
- *Idée* : utiliser les LLM pour extraire des attentes structurées (investissements, embauches, prévisions de la direction) des documents des émetteurs détenus, et les noter comme prévisions, plutôt que de leur demander des prix.
- *Pourquoi* : un score d'investissement extrait des conférences de résultats prédit l'investissement futur des entreprises (LLM-21).
- *Échec* : lien faible avec les rendements d'ETF indiciels ; erreurs d'extraction ; contamination si évalué avant la date de coupure.
- *Test* : 12 mois prospectifs sur les émetteurs principaux, contre le consensus ou une référence naïve ; e ≥ 20 ou abandon.

**WC-20 — Propagation de chocs par le graphe et les tables input-output** · complexité M à L · porte : phase 5 ; au-delà du 95ᵉ centile des placebos
- *Idée* : révéler les expositions de second ordre (un même fournisseur ou une même juridiction derrière plusieurs ETF) et chiffrer un choc pays ou matière première en scénario.
- *Pourquoi* : invisibles dans une liste de positions ; tables FIGARO disponibles (KG-26).
- *Échec* : pondérations trop grossières ; aucune décision ne change.
- *Test* : études d'événements (Tōhoku 2011, Ever Given 2021, Ukraine 2022, mer Rouge 2023–2024) contre 100 graphes placebo recâblés ; le classement des expositions doit dépasser le 95ᵉ centile des placebos (`04` §13).

**WC-21 — Alerte précoce plateformes et stablecoins** · complexité S à M · porte : phase 5 ; rejeu 2022–2026
- *Idée* : un score de risque par plateforme et par émetteur (statut au registre, attestations de réserves, incidents de retrait, écart au pair) pour sortir avant d'y être forcé.
- *Pourquoi* : les sorties forcées sont les événements crypto les plus coûteux pour un ménage, et des signaux publics les précèdent souvent (HH-25 à HH-27, DA-20).
- *Échec* : événements rares, calibration impossible ; fausses alertes.
- *Test* : rejouer 2022–2026 (FTX, USDC en mars 2023, Binance France le 2026-07-02, ESMA le 2026-10-08) ; signal au moins deux semaines avant, au plus deux fausses alertes par an.

**WC-23 — Modèle local pour la catégorisation des transactions** · complexité M · porte : phase 5 ; F1 à moins de 2 points du modèle distant
- *Idée* : un petit modèle local, entraîné sur les étiquettes du propriétaire, remplace l'appel distant pour la recatégorisation.
- *Pourquoi* : tâche étroite, stable et étiquetée, seul cas où un réglage fin se justifie (`06` §13) ; les libellés bancaires ne quittent plus la machine.
- *Échec* : mémoire du VPS, qualité inférieure, maintenance.
- *Test* : F1 sur un gold set de 500 transactions contre le modèle distant ; adoption à moins de 2 points d'écart.

### Statut « spéculatif »

**WC-16 — Préférences révélées par optimisation inverse** · complexité M · porte : phase 5 ; ajustement stable sur deux moitiés de l'historique
- *Idée* : estimer l'aversion au risque et aux pertes impliquée par les décisions passées et la comparer au profil déclaré.
- *Pourquoi* : le questionnaire de risque est un mauvais instrument ; le comportement en dit plus.
- *Échec* : trop peu d'observations.
- *Test* : ajuster sur deux moitiés de l'historique ; plus de 50 % d'écart entre les deux, et on abandonne.

**WC-17 — PEA-PME automatisable** · complexité S pour l'enquête, M pour l'intégration · porte : phase 5 ; enquête sans code
- *Idée* : une enveloppe distincte du PEA (plafond cumulé de 225 k€), éventuellement ouvrable chez un courtier à API, pour loger le satellite sans friction fiscale.
- *Pourquoi* : l'arbitrage interne y est non imposé, contrairement au CTO.
- *Échec* : univers étroit, ou API sans support du PEA-PME (EX-11, non vérifié).
- *Test* : une demande au support et la lecture de la documentation de l'API ; zéro code.

**WC-18 — Contrepartie cachée : ETF synthétiques du PEA et dépôts bancaires** · complexité M · porte : phase 5 ; calcul unique
- *Idée* : le swap d'un ETF synthétique éligible au PEA peut être conclu avec le même groupe bancaire que les dépôts du propriétaire (garantie des dépôts limitée à 100 k€ par établissement).
- *Pourquoi* : risque de concentration invisible dans les vues habituelles.
- *Échec* : le plafond réglementaire d'exposition à la contrepartie des OPCVM (~10 % de l'actif net) rend l'effet immatériel.
- *Test* : un calcul unique ; en dessous de 2 % du patrimoine, une revue annuelle suffit.

**WC-22 — Budget de risque crypto conditionné au régime** · complexité M · porte : phase 5 ; Deflated Sharpe ≥ 0,95 avec le N du registre
- *Idée* : moduler le plafond de la poche crypto selon un état de régime (modèle de saut, détection de rupture), puisque la volatilité crypto se regroupe fortement.
- *Pourquoi* : réduire les drawdowns sans perdre beaucoup de rendement (FC-30, FC-31).
- *Échec* : la gestion par la volatilité échoue souvent en temps réel (FC-09, HH-23) ; chaque réduction est imposée ; battements.
- *Test* : walk-forward 2017–2026 avec coûts et fiscalité, contre un plafond statique ; gain d'équivalent certain avec un Deflated Sharpe ≥ 0,95 calculé avec le N du registre.

## 12. Décisions ouvertes du propriétaire

| # | Décision | Défaut proposé | Où |
|---|---|---|---|
| 0 | Autoriser le correctif minimal des en-têtes de sécurité et du `no-store` des pages SSR | autoriser : une ligne de code et un test | `01` §13.2, `08` §9 |
| 1 | Approuver ou amender l'architecture recommandée et l'ordre des phases | approuver la phase 0 seule d'abord | `03`, `08` |
| 2 | Plafond du satellite, ou renoncement | 5 % du patrimoine financier, vide jusqu'à preuve | `05` §10.9 |
| 3 | Plateforme crypto cible parmi les prestataires autorisés, ou sortie de la crypto | décision après l'export Binance | `08` §1 |
| 4 | Discord en niveau P2 (montants) | non | `07` §8 |
| 5 | Données que seul le propriétaire détient (objectifs, tolérance, TMI, dates d'ouverture, éligibilité au LEP) | à saisir en phase 2 | `05` §8 |
| 6 | Agrandir le VPS si le budget mémoire ne tient pas | décider après la mesure de la phase 0 | `03` §9 |
| 7 | Abonnement de données historiques (EODHD Historian) | seulement si le backfill gratuit est insuffisant | DA-01 |
| 8 | Plafond mensuel du budget LLM | aligné sur l'usage mesuré | `03` §12 |
| 9 | Conserver ce dossier d'étude dans le dépôt ou le déplacer | conserver, daté, hors des guides maintenus | §5 |
| 10 | Autorisations écrites L4 puis L5, limitées au satellite ; autorisation distincte pour toute automatisation du cœur (L7) ou de la trésorerie | aucune à ce stade | `06` §17, `07` §13 |

## 13. Limites de cette étude

- **Aucune donnée de production** n'a été lue : volumes, qualité réelle et consommation mémoire réelle ne sont pas mesurés.
- **Pas de Docker ni de port local** dans l'environnement : Neo4j, FalkorDB, Memgraph et PostgreSQL n'ont pas été mesurés ; le benchmark porte sur LadybugDB, SQLite et un graphe en mémoire (`02` §10).
- **Suites Python non exécutées** ; pour le correctif de la partie A, le build web, le budget de bundle, les tests E2E et le lint avec typage n'ont pas tourné.
- **Recherche externe** : quota de recherche web épuisé en cours de route ; plusieurs pages officielles en 403 ou 503 ; certaines entrées reposent sur des résumés d'agents, signalés comme tels dans `02`.
- **Scores comparatifs** : jugements argumentés, pas des mesures (`03` §3).
- **Calculs de puissance et de ratio d'information** : approximations analytiques (loi fondamentale, paris optimaux), pas des simulations sur les données du propriétaire.
- **Liste des 39 questions** : reconstruite à partir des thèmes du brief (§10).
- **Faits réglementaires et fiscaux** datés du 2026-10-10 : à re-vérifier avant usage (`02` §12), notamment après le vote du PLF 2027.
