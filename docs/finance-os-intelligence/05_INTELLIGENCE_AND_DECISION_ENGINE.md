# 05 — Moteur d'intelligence et de décision

> **Étude Finance-OS Intelligence** · 2026-10-10 · commit `8dc6ebe` · statut : **étude — proposition, pas un contrat durable**. Tout ce document est **[PROPOSED]**. Renvois `XX-nn` vers `02_RESEARCH_LEDGER.md`.

## 0. Principes non négociables

1. **Prévoir n'est pas décider.** Les prévisions sont des distributions mesurables ; la décision est un problème d'optimisation sous contraintes du ménage, avec coûts, impôts, liquidité et risque.
2. **Cœur certain, satellite prouvé.** Le cœur patrimonial (PEA, CTO de long terme, assurance-vie, PER, livrets, poche crypto de long terme) suit une politique déterministe avec une **inclinaison nulle par construction** : les prévisions n'y servent qu'à la liquidité, au risque et aux flux du ménage. Toute prise de position active vit dans un **satellite séparé**, avec son capital plafonné, sa plateforme, son hypothèse nulle et ses portes de preuve (§10.9). Raison **[INFERRED, calcul]** : avec 5 à 12 décisions par an sur 4 à 6 poches indicielles, même une compétence généreuse (IC 0,05, 4 paris indépendants par an, coefficient de transfert 0,3) ne donne qu'un ratio d'information d'environ 0,03 (loi fondamentale, EV-16). Cela vaut ≈ 60 € par an pour 100 k€ avec 2 % d'écart de suivi, et demanderait plus de 4 000 ans de preuve. La localisation PEA, la liquidité, les frais et la discipline pèsent 10 à 20 fois plus, presque à coup sûr (HH-20, HH-31). Le moteur minimal (politique + bandes + fiscalité) tourne en permanence comme **bras témoin** (`06` §5).
3. **Ne rien faire est une décision.** Une zone de non-transaction rend HOLD optimal tant que le gain net d'agir n'excède pas son incertitude (HH-13).
4. **Un seul pipeline.** Le cycle mensuel et les Flash passent par le même moteur ; un Flash est un cycle anticipé, pas un chemin à part.
5. **Les LLM ne décident jamais**, ne fixent jamais un nombre, une limite ou une taille ; ils extraient, critiquent et racontent à partir de faits calculés (LLM-14, LLM-32).
6. **Tout est daté et rejouable** : chaque décision cite l'instantané de données, de graphe, de modèles, de politique et de règles utilisé (`06`).

## 1. Vue d'ensemble

```mermaid
flowchart TB
  subgraph Inputs["Entrées (as-of T)"]
    LED[("Ledger de preuves<br/>PostgreSQL")]
    KG[("Graphe temporel")]
    REG["Règles réglementaires et fiscales datées"]
  end
  subgraph Kernel["Noyau d'intelligence (Python)"]
    ST["État as-of<br/>ménage, marchés, régime, qualité des données"]
    FC["Prévisionnistes<br/>M0 référence + challengers"]
    CAL["Calibration, combinaison,<br/>abstention"]
    SC["Scénarios et analogues"]
    HH["Modèle du ménage<br/>liquidité, objectifs, impôts, éligibilité"]
    DE["Moteur de décision du cœur<br/>politique, liquidité, routage,<br/>non-transaction, actions"]
  end
  subgraph LLM["Couche LLM (en quarantaine)"]
    EX["Extraction d'événements et d'assertions"]
    CR["Critique de thèse"]
    NA["Narration à partir des faits"]
  end
  LED --> ST
  KG --> ST
  REG --> HH
  ST --> FC --> CAL --> DE
  ST --> SC --> DE
  ST --> HH --> DE
  EX -->|"assertions en quarantaine"| LED
  CR -->|"preuves contraires citées"| DE
  DE --> RG["Porte de risque déterministe"]
  RG --> EP["DecisionEpisode<br/>(immuable, signé)"]
  EP --> NA
  EP --> UI["Page Investissements, Flash,<br/>rapport mensuel, Discord"]
  CAL --> REGF[("Registre des prévisions")]
```

## 2. Des données aux signaux

- **État as-of** : chaque calcul lit le ledger avec un filigrane de connaissance `T` (`recorded_at ≤ T`, `available_at ≤ T`) et produit un vecteur d'état versionné : patrimoine par enveloppe, flux de trésorerie, objectifs, prix et rendements bruts ajustés à la volée, volatilités réalisées, état de régime, conditions financières, qualité des données.
- **Univers de recherche** (pour la puissance statistique, EV-13) : 60 à 150 instruments : ETF éligibles PEA (monde, Europe, émergents, secteurs, facteurs), ETF UCITS du CTO (obligations par duration, or, monétaire €STR, États-Unis), indices de référence, BTC et ETH, EUR/USD, plus les lignes détenues. Les prévisions portent sur tout l'univers ; les décisions portent sur le ménage.
- **Qualité des données** : un score par entrée (fraîcheur, complétude, cohérence entre sources, statut point-in-time) ; en dessous d'un seuil, le moteur s'abstient sur les décisions qui en dépendent.

## 3. Couche quantitative

| Modèle | Rôle | Statut au départ | Fondement |
|---|---|---|---|
| **M0 référence** | rendement espéré = prior d'équilibre rétréci (primes de long terme, pas de moyenne glissante courte) ; volatilité = Log-HAR ; corrélations Ledoit-Wolf ; innovations Student-t par bootstrap filtré | **champion** | FC-01, FC-08, HH-02, HH-04 |
| M1 tendance | inclinaison bornée selon la tendance multi-horizons (12-1) | **satellite et recherche seulement** | FC-06 |
| M2 valorisation et carry | inclinaison lente (régions, duration obligataire) | **satellite et recherche seulement** | HH-22 |
| M3 régime | conditionne volatilité et corrélations par un état probabiliste (statistical jump model) et un drapeau de rupture (BOCPD robuste) | challenger | FC-29 à FC-31 |
| M4 volatilité TSFM | membre d'une combinaison de volatilité avec le Log-HAR | challenger | FC-14 |
| M5 événements | variables issues de l'extraction LLM (types d'événements, déclarations prospectives) | challenger **à évaluation prospective uniquement** | LLM-21, PIT-22 |
| Crypto | prior large, modèle séparé (tendance, volatilité) | challenger | FC-11 |

- **Ce qui est prévisible** : la volatilité et les risques de queue ; très peu la moyenne (FC-01). La valeur ajoutée attendue vient donc surtout de σ : quantiles, probabilité de drawdown, budgets de risque.
- **Hypothèse nulle de marché** : quand le marché publie déjà une prévision, c'est elle la référence à battre : volatilité implicite (VIX, DVOL, DA-19), enquêtes de la BCE pour les taux et l'inflation, formule réglementaire pour les livrets. Battre un « nul de paille » gonflerait les e-values (`MASTER_BLUEPRINT` WC-05).
- **Couche fondamentale** : différée tant que l'allocation passe par des ETF ; pour des lignes directes, faits ESEF/EDGAR datés par `acceptanceDateTime` (PIT-14).
- **Couche géopolitique** : indices GPR et EPU comme variables d'état (DA-14) ; les événements géopolitiques passent par le graphe (`04` §13) et produisent des **scénarios de choc** sur les expositions, pas des prévisions de rendement.
- **Signaux de graphe** : expositions par transparence, concentrations cachées, impact de second ordre ; utilisés pour le risque, les scénarios et les déclencheurs Flash, pas comme prédicteurs tant qu'ils n'ont pas passé les tests de `04` §13.

## 4. Couche LLM : rôles et frontières de confiance

| Rôle | Ce que fait le LLM | Garde-fous | Tier de modèle (prix d'octobre 2026, LLM-38/39) |
|---|---|---|---|
| Triage et dédoublonnage | pertinence, langue, regroupement | sortie en énumérations, sans outils ni données privées | petit (Haiku 5.5, gpt-6-luna), batch de nuit |
| Extraction | événements, assertions, déclarations prospectives, avec extrait cité | extrait vérifié mot pour mot en code ; bornes en code ; précision mesurée sur un gold set | petit à moyen selon le gold set |
| Liaison d'entités | proposer un appariement avec explication | revue humaine sauf identifiant fort | petit |
| Critique de thèse | chercher et citer les preuves contraires, lister les hypothèses fragiles | ne voit pas la réponse « majoritaire » ; citations obligatoires ; aucun chiffre | moyen à frontier |
| Narration | rédiger le brief, le rapport mensuel, l'explication d'une décision | uniquement à partir des faits calculés ; chaque nombre vérifié contre le ledger ; texte non fiable jamais dans son contexte | moyen |
| Génération d'hypothèses | proposer des idées testables | chaque idée entre dans le registre des essais ; aucune incidence directe | frontier, batch |
| **Jamais** | arithmétique, fiscalité, taille, limites de risque, optimisation, probabilités non calibrées, décision finale, auto-évaluation | — | — |

**Architecture de sécurité** (LLM-31 à LLM-34) : trois zones — Z0 de confiance (code, faits calculés, propriétaire), Z1 non fiable (news, web, documents, réseaux), Z2 privée (transactions, positions). Les extracteurs voient Z1 sans outils ni Z2 ; les modèles privilégiés voient Z0 et Z2 et des faits typés, jamais le texte brut de Z1 ; aucun ne réunit données privées, contenu non fiable et canal de sortie. Les libellés bancaires sont pseudonymisés avant tout envoi ; `store: false` ; un modèle local est une option pour la recatégorisation.

**Coût** : socle estimé entre 7 et 15 $ par mois avec batch et cache (LLM-38) ; **le coût ne limite pas, la preuve de valeur oui**. Toute fonction LLM a une ablation programmée (`06`).

## 5. Prévisions mesurables

**Enregistrement immuable** (registre des prévisions, append-only) :

| Champ | Contenu |
|---|---|
| `forecast_id`, `issued_at`, `knowledge_watermark` | identité et filigrane as-of |
| `target` | instrument ou classe, devise de mesure (EUR), quantité : log-rendement en excès de l'€STR et relatif au benchmark |
| `horizons` | 21, 63, 252 séances (jours calendaires pour la crypto) |
| `quantiles` | 2,5 / 5 / 10 / 25 / 50 / 75 / 90 / 95 / 97,5 |
| `derived` | espérance, P(excès > 0), P(rendement < −10 %), P(drawdown > x %), volatilité prévue |
| `baseline_ref` | prévision M0 correspondante (pour les scores relatifs) |
| `model_version`, `feature_snapshot`, `graph_snapshot`, `prompt_version` | provenance |
| `resolution_rule` | source et date de résolution, définies **avant** l'émission |
| `status` | émise, abstention (référence publiée), résolue, annulée (avec motif) |

**Cohérence multi-horizon** : un seul générateur de trajectoires produit tous les horizons ; contraintes de non-décroissance des largeurs et des probabilités de drawdown avec l'horizon ; réarrangement des quantiles (FC-35).

**Attentes réalistes** : avec un Sharpe de 0,4, P(excès mensuel > 0) ≈ 0,55 ; un système calibré dira rarement 70 % à un mois. Une confiance de 70 % n'est publiée que si les prévisions passées de cette classe se sont résolues près de 70 % (diagramme CORP, `06`).

**Familles de prévisions, dans l'ordre d'ouverture.** Une famille n'entre au registre que si elle déclare **avant** la décision qu'elle peut faire bouger et sa valeur de l'information ; sinon elle reste en recherche (WC-06).

| Ordre | Famille | Résolution | Référence à battre | Décision qu'elle fait bouger |
|---|---|---|---|---|
| 1 | Flux du ménage (revenus, dépenses, excédent à 90 jours) | mensuelle | saisonnier naïf | tampon, montant investissable, excédent déployable (WC-07) |
| 2 | Prédictions de la lettre mensuelle | mensuelle | prévision naïve | aucune directe : discipline et calibration (WC-12) |
| 3 | Volatilité réalisée des poches | 21 à 63 séances | volatilité implicite (WC-05) | budgets de risque, plafond crypto |
| 4 | Taux réglementés et directeurs | semestrielle, réunions | formule réglementaire, enquêtes BCE | échelle de liquidité |
| 5 | Événements réglementaires (registres, lois) | à l'événement | taux de base par stade d'adoption | sorties forcées, échéances (WC-13) |
| 6 | Univers large (60 à 150 instruments) | 21 à 252 séances | M0 | satellite seulement, et recherche |

La famille 1 est la seule où une compétence peut être démontrée en quelques mois : les flux se résolvent chaque mois et commandent de vraies décisions. **Puissance** : détecter 55 % contre 50 % jusqu'à e = 20 demande environ 600 résolutions avec un pari optimal connu à l'avance (ln 20 divisé par une croissance de ≈ 0,005 nat par résolution), environ 1 450 avec un pari adaptatif (calcul de la contre-expertise, dans le cadre d'EV-18 et EV-19).

## 6. Combinaison, désaccord, incertitude, calibration, abstention

- **Combinaison** : poids égaux sur les modèles promus, par moyenne des quantiles, puis contrôle PIT ; le stacking reste un challenger (FC-27, EV-24).
- **Désaccord** : dispersion entre modèles mesurée à chaque émission. Elle élargit les intervalles ou déclenche l'abstention **seulement si** elle prédit l'erreur hors échantillon (corrélation dispersion–CRPS significative) ; sinon elle ne déclenche qu'une revue de recherche. Le désaccord de modèles internes n'est **jamais** un signal de rendement (FC-25), et l'accord de deux LLM n'est pas une confirmation (LLM-25).
- **Calibration** : calibration beta des probabilités d'événements au-delà de ~300 issues par segment ; intervalles conformalisés en ligne (quantile tracker) sur scores normalisés par σ̂ ; recalibration adoptée seulement si elle baisse la miscalibration hors échantillon (FC-20, FC-21).
- **Abstention** : s'abstenir = publier la prévision de référence, scorée normalement, et garder la prévision « fantôme » pour mesurer la valeur de l'abstention (FC-23, PIT-29). Motifs standardisés :

| Code | Déclencheur |
|---|---|
| `DATA_QUALITY_TOO_LOW` | score de qualité sous le seuil, source périmée |
| `OUT_OF_DISTRIBUTION` | distance de Mahalanobis de l'état au-delà du 99ᵉ centile historique |
| `MODEL_DISAGREEMENT` | dispersion validée comme prédictive d'erreur au-delà du seuil |
| `REGIME_BREAK` | probabilité de rupture BOCPD élevée |
| `NO_DEMONSTRATED_EDGE` | aucun modèle n'a battu M0 avec une preuve suffisante |
| `WAIT_FOR_EVENT` | événement daté dont l'information vaut plus que le coût d'attendre |
| `INSUFFICIENT_EVIDENCE` | thèse sans preuve primaire ou contradiction ouverte majeure |

## 7. Scénarios et analogues

- **Générateur de scénarios** : bootstrap par blocs multi-pays (HH-19) ; épisodes historiques (2008, 2011, 2020, 2022, crypto −80 %) ; chocs propagés par le graphe (pays, fournisseur, matière première, route) ; scénarios réglementaires et fiscaux (plateforme crypto fermée, USDT exclu, changement du PFU, retrait anticipé du PEA). Sorties : distribution du patrimoine par objectif, besoin de liquidité, pertes par enveloppe.
- **Analogues historiques** : au plus 6 variables d'état normalisées en fenêtre expansive, exclusion de ±36 mois, nombre effectif d'épisodes affiché (alerte sous 5). Ils servent d'**explication** et de pondération de scénarios ; ils n'entrent dans les prévisions qu'après un test placebo réussi (FC-33).

## 8. Modèle du ménage

| Bloc | Contenu | Source | Remarque |
|---|---|---|---|
| Bilan par enveloppe | PEA (Trade Republic), CTO (IBKR), compte crypto (plateforme autorisée), livrets (Livret A, LDDS, LEP), assurance-vie (fonds euros, UC), PER, comptes courants | Powens, relevés courtiers, imports manuels datés | le PEA et l'assurance-vie doivent être lus ligne à ligne (aujourd'hui absents, `01` §3.4) |
| Flux | revenus, dépenses essentielles et discrétionnaires, prévisions à 1–12 mois | Powens | référence : saisonnier naïf / ETS ; challenger : modèle bayésien hiérarchique (AR-16) |
| Objectifs | montant, date, priorité, flexibilité, enveloppe préférée | saisie du propriétaire | probabilité d'atteinte et ampleur du déficit comme métriques (HH-16, HH-19) |
| Risque | tolérance déclarée (questionnaire), capacité (tampon, stabilité du revenu, capital humain) | propriétaire + calcul | la capacité borne la tolérance (HH-17) |
| Fiscalité | TMI, option PFU ou barème, date d'ouverture du PEA et de l'assurance-vie, versements cumulés, moins-values reportables CTO, prix total d'acquisition crypto, plafonds de déduction PER | relevés, saisie, règles datées | aucune règle en dur : couche réglementaire §10.8 |
| Contraintes | plafonds (PEA 150 k€, Livret A 22 950 €, LEP 10 k€ et éligibilité), éligibilité PEA et KID, disponibilité des plateformes (MiCA), exécution humaine du PEA | règles datées | contrôlées à chaque décision |
| Compilateur fiscal | prix moyen pondéré en CTO, formule du portefeuille global en crypto, prélèvements sociaux et PFU en données ; brouillons des formulaires 2074 (courtier étranger, sans IFU), 2086 (crypto), 3916 et 3916-bis (comptes à l'étranger), 2047 (revenus étrangers et crédits conventionnels) | ledger, règles datées | **seule prévision avec une vérité officielle** : l'estimation est notée chaque année contre l'avis d'imposition (WC-02) |
| Échéances | versements PER avant le 31/12, appariement des plus et moins-values crypto dans l'année (moins-values non reportables) et seuil de 305 €, abattement annuel de l'assurance-vie, 5 ans du PEA, éligibilité au LEP, révisions des livrets au 1/2 et au 1/8 | règles datées, calendrier | décisions datées à forte espérance, surfacées avant l'échéance (WC-03) |

## 9. Construction de portefeuille : des alternatives départagées par la preuve

**Référence P0** : portefeuille de politique par poche d'objectif, défini au réexamen annuel par Monte Carlo (bootstrap multi-pays) : part actions de la poche long terme, plafond crypto par budget de risque, composition de la poche défensive. Indice mondial pondéré par les capitalisations pour le cœur actions (AR-18, HH-30).

**Choix robuste de la politique** (inspiré d'un jumeau numérique du ménage, sans programmation dynamique) : une famille paramétrique de politiques (part actions et trajectoire selon l'horizon, plafond crypto, seuils de l'échelle de liquidité, ordre de routage, largeur des bandes) est simulée sur plusieurs jeux d'hypothèses (prime de risque incertaine, bootstrap multi-pays, fiscalité versionnée), avec des nombres aléatoires communs ; la politique retenue minimise le regret maximal, et un changement n'est adopté qu'au-delà d'un seuil de matérialité. Réexamen annuel pré-enregistré ou sur événement de vie, jamais sur mouvement de marché. Exemple de ce que le calcul corrige : avec un achat immobilier à 3 ans, « PEA d'abord » est faux, car un retrait avant 5 ans clôt le PEA alors que le PER se débloque pour la résidence principale.

**Construction du cœur, sans vues** (banc skfolio + cvxpy, HH-12), en walk-forward avec coûts et fiscalité françaises, sur l'équivalent certain (CRRA γ = 3 et 5) : 1/N, inverse-volatilité, variance minimale Ledoit-Wolf, HRP, CVaR en contrainte, optimisation convexe avec coûts et taxes ; plafond de Kelly fractionnaire en diagnostic. **Règle de sélection** : le plus simple gagne sauf écart supérieur à un écart-type bootstrap, avec DSR et PBO calculés sur tous les essais (EV-01, EV-02).

**Pas de Black-Litterman dans le cœur.** Un Ω tiré d'un IC ponctuel est du bruit, et une inclinaison réalisée en CTO paie 31,4 % sur la plus-value. Une stratégie du satellite **n'entre jamais dans le cœur comme inclinaison** ; une preuve obtenue dans le satellite peut seulement motiver une révision de la politique P0 au réexamen annuel, décidée par le propriétaire. Si un avantage est prouvé, c'est le satellite lui-même qui peut être logé dans une enveloppe sans friction fiscale (WC-17), à condition que la **borne basse** de la séquence de confiance de son avantage net dépasse la friction de cette enveloppe.

## 10. Moteur de décision

### 10.1 Vocabulaire d'actions

| Action | Sens | Exemple |
|---|---|---|
| `CONTRIBUTE` | router un apport vers une enveloppe et un instrument | versement mensuel dans le PEA |
| `BUY` / `ADD` | ouvrir / renforcer une ligne | ADD sur l'ETF monde du PEA |
| `HOLD` | conserver : dans la zone de non-transaction | dérive de 2 points, bande à ±5 |
| `WAIT` | différer jusqu'à un événement daté, avec condition | attendre le vote du PLF 2027 |
| `REDUCE` / `SELL` | alléger / solder | ligne au-delà du plafond de concentration |
| `REBALANCE` | ramener à la bordure de bande | après un choc de marché |
| `DE_RISK` | baisser le budget de risque global | drawdown au-delà de la tolérance |
| `RAISE_CASH` | reconstituer la liquidité | dépense imprévue, objectif proche |
| `PARK` | placer en véhicule défensif | excédent de trésorerie vers le LEP |
| `MOVE` | transférer entre enveloppes ou plateformes | sortie d'une plateforme non autorisée |
| `HARVEST` | réaliser une moins-value fiscalement utile (CTO) | moins-value imputable sur 10 ans |
| `ABSTAIN` | pas de recommandation, motif standardisé | données insuffisantes |
| `REVIEW` | revue humaine requise avant tout | contradiction ouverte sur une thèse active |

### 10.2 Algorithme d'un cycle

1. **Liquidité et obligations** (déterministe). Tampon cible = *k* mois de dépenses essentielles (*k* entre 3 et 6 selon la volatilité du revenu, HH-18) + 100 % des objectifs à 24 mois au plus + part croissante des objectifs à 2–5 ans + impôts à payer. Surplus investissable = trésorerie au-dessus du tampon + apports prévus.
2. **Politique** : poids cibles par poche et par classe (P0), réexamen annuel ou sur événement de vie.
3. **Localisation et routage** (§10.3) : chaque euro va dans l'enveloppe la moins taxée qui respecte l'horizon, l'éligibilité et les plafonds.
4. **Aucune inclinaison dans le cœur** (principe 2) : les prévisions entrent par la liquidité (flux, tampon, excédent), le risque (volatilité, corrélations, budgets) et les scénarios ; le satellite a son propre cycle (§10.9).
5. **Évaluation des actions candidates** (HOLD compris) sur les scénarios : utilité CRRA de la richesse après impôts aux horizons des objectifs, pénalité de déficit d'objectif, contrainte de CVaR. Pour chaque action *a* :
   - ΔCE_net(a) = ΔCE(a) − frais − impôts déclenchés − perte d'antériorité (PEA) − valeur d'option perdue ;
   - **exécuter seulement si** ΔCE_net(a) > max(θ_abs, 2 × SE(ΔCE)), SE obtenu par ré-échantillonnage des paramètres (HH-13, HH-08).
6. **Taille** : jusqu'à la **bordure** de la bande, pas jusqu'à la cible (HH-10) ; apports d'abord, ventes en dernier.
7. **Moment et conditions** : immédiat par défaut (HH-21) ; étalement ≤ 6 mois proposé seulement si le propriétaire l'a choisi, avec son coût espéré affiché ; `WAIT` si P(la décision change) × enjeu > coût du délai ; prix limite borné (collar) et heures de marché.
8. **Éligibilité et règles** (§10.8) : toute action dépendant d'une règle expirée ou non vérifiée est bloquée en `REVIEW`.
9. **Porte de risque** : limites de concentration, budget de risque, plafond crypto, liquidité, fraîcheur des prix, cohérence des montants ; rejet = décision `ABSTAIN` motivée.
10. **Sortie** : un `DecisionEpisode` immuable (§11) avec toutes les alternatives évaluées et rejetées.

### 10.3 Routage entre comptes et enveloppes

| Besoin | Ordre de préférence | Justification (calcul, pas dogme) |
|---|---|---|
| Liquidité et objectifs ≤ 24 mois | LEP (si éligible) → Livret A → LDDS → fonds euros (si horizon et frais adaptés) → ETF €STR en CTO → cash IBKR | rendement **net d'impôt** et liquidité ; ETF €STR retenu seulement s'il bat le Livret de plus de 0,2 point pendant deux relevés (hystérésis, HH-37) |
| Actions de long terme (≥ 5 ans) | PEA (ETF éligibles, jusqu'au plafond) → assurance-vie en UC si horizon ≥ 8 ans et frais acceptables → CTO (UCITS capitalisants) | localisation : ≈ +0,6 pt/an pour le PEA face au CTO sur 20 ans (HH-20) ; PS 18,6 % contre PFU 31,4 % |
| Obligations et défensif long terme | assurance-vie (fonds euros, UC obligataires) → CTO (ETF obligataires) | pas d'obligations dans le PEA ; assurance-vie à 17,2 % de PS (HH-33) |
| Retraite | PER seulement si la valeur de la déduction (TMI) dépasse le coût du blocage et de la fiscalité de sortie | règle versionnée ; calcul par le propriétaire de sa TMI |
| Crypto | uniquement dans le budget de risque crypto et **sur une plateforme autorisée MiCA** | Binance en sortie seulement (EX-09, RG-02) |
| Rééquilibrage | par les apports d'abord ; arbitrages internes au PEA (non imposés) ; ventes CTO seulement si le gain net justifie l'impôt | HH-14 |

### 10.4 Logique de vente

Une vente ou une réduction n'est envisagée que dans l'un de ces cas : bande franchie et non résorbable par les apports en ≤ 6 mois ; besoin de liquidité ; budget de risque ou plafond de concentration dépassé ; condition d'invalidation d'une thèse vérifiée ; sortie forcée par une règle (plateforme non autorisée, stablecoin non conforme, perte d'éligibilité) ; risque de plateforme ou d'émetteur ; récolte de moins-value d'espérance positive en CTO.

- **Fiscalité de la vente** calculée avant de recommander : PEA = aucune imposition interne ; CTO = plus-value au **prix moyen pondéré d'acquisition** des titres fongibles (et non au FIFO des relevés IBKR) ; crypto = formule du portefeuille global (HH-34).
- **Jamais de stop-loss ni de take-profit mécaniques** : le prix d'achat n'entre dans la décision que par l'impôt (HH-28). Un drawdown au-delà de la tolérance déclenche `DE_RISK` en revue, pas une vente automatique.
- **Symétrie** : une vente passe par les mêmes calculs, seuils et contrôles qu'un achat.

### 10.5 Cash, capital défensif et stablecoins

Le capital défensif est une **poche à part entière**, évaluée sur des dimensions explicites ; aucun véhicule n'est « sûr » par décret. Taux réglementés et taux BCE **[VERIFIED]** sur les sources officielles le 2026-10-10 (RG-10, DA-10) ; rendements nets des autres véhicules **[INFERRED]**.

| Véhicule | Rendement net (au 2026-10-10) | Liquidité | Risques principaux | Éligibilité | Rôle |
|---|---|---|---|---|---|
| LEP | 2,5 % net | immédiate | quasi nul (garanti) | conditions de revenu, plafond 10 k€ | premier échelon si éligible |
| Livret A / LDDS | 1,7 % net | immédiate | quasi nul | plafonds 22 950 € / LDDS (à vérifier) | échelon principal |
| Fonds euros (assurance-vie) | taux du contrat (donnée) | quelques jours | assureur, effet cliquet, frais | contrat existant | défensif moyen terme |
| ETF €STR (CTO) | ≈ 1,6 % net après PFU | J+2 | swap, émetteur, fiscalité | CTO seulement | si au-dessus du Livret avec hystérésis |
| Cash chez IBKR | règle du courtier (non vérifiée) | immédiate | contrepartie courtier | — | tampon opérationnel |
| Bons du Trésor (via courtier) | taux courant (donnée) | marché secondaire | taux, accès | — | option à étudier |
| EURC / USDC (EMT autorisés) | **0 %** (intérêts interdits, RG-05) | selon la plateforme | émetteur, dépeg (USDC −12 % en mars 2023), garde, plateforme, fiscalité crypto, change pour USDC | plateformes autorisées | **utilité de règlement** dans la poche crypto, pas un placement |
| USDT | — | sortie seulement | non autorisé dans l'UE (RG-03, RG-04), opacité des réserves (HH-27) | **exclu** | à liquider, convertir ou retirer |

**Conséquence pour une question fréquente** : « garer en USDT » n'est pas une option pour un résident français en 2026. Le moteur répond `MOVE` ou `SELL` pour un solde USDT existant, avec le calendrier d'exigence de l'ESMA et l'effet fiscal (conversion crypto → crypto aujourd'hui en sursis, possiblement taxée dès 2027 selon le PLF, HH-36). Les stablecoins ne sont jamais comptés comme du cash : décote et plafond par émetteur et par plateforme (HH-25, HH-26).

### 10.6 Thèse d'investissement

Toute recommandation non mécanique (autre qu'apport routé, rééquilibrage ou liquidité) est rattachée à une **thèse**. Dans le **cœur**, une thèse porte sur un **état vérifiable** dont dépend la position : autorisation d'une plateforme, statut d'un stablecoin, éligibilité d'un fonds au PEA, solvabilité d'un émetteur, disponibilité d'un véhicule défensif (WC-10). Une thèse **de marché** (« tel actif fera mieux que tel autre ») n'existe que dans le **satellite** (§10.9) ; le cœur n'en tire aucune inclinaison.

| Champ | Contenu |
|---|---|
| `thesis_id`, `created_at`, `horizon`, `status`, `book` | identité, horizon, actif ou invalidé, cœur ou satellite |
| `subject` | instrument, classe, exposition |
| `claim` | proposition testable : « USDC reste un EMT autorisé et la plateforme qui le garde reste un CASP autorisé » (cœur) ; « l'excès de rendement des actions zone euro sur 12 mois sera positif » (satellite seulement) |
| `expected_outcome` | règle de vérification de l'état (cœur) ; distribution de prévision citée au registre (satellite) |
| `assumptions` | hypothèses reliées à des assertions du graphe |
| `evidence_for` / `evidence_against` | assertions et prévisions, groupes indépendants |
| `catalysts`, `risks` | événements datés, risques nommés |
| `invalidation_conditions` | **prédicats machine** évalués chaque jour (exemples ci-dessous) |
| `regime`, `portfolio_context` | état de régime et exposition au moment de la création |
| `snapshots` | données, graphe, modèles, prompts, politique |
| `review_by` | date de revue obligatoire |

Exemples de prédicats d'invalidation. Cœur : `emt.authorized('USDC') == false` ; `venue.authorized_for('custody') == false` ; `fund.pea_eligible(isin) == false` ; `claim(id).status == 'RETRACTED'`. Satellite seulement : `HICP_EA_yoy > 3.5 for 2 consecutive releases` ; `drawdown(instrument, 63d) < -20% AND regime_break_prob > 0.8`. Une baisse de prix **seule** n'invalide pas une thèse, une hausse ne la valide pas (`06` §8).

### 10.7 Flash

Un Flash est un **cycle de décision anticipé**, déclenché quand attendre le prochain cycle mensuel coûterait plus que l'alerte elle-même (attention consommée, risque de sur-réaction).

**Définition opérationnelle** : un Flash naît quand la **sortie de la fonction de décision change** (avec hystérésis), et il joint l'ensemble minimal de faits qui l'ont fait basculer ainsi que la condition de retour, par exemple « dérive 6,2 % > bande 5 % ; redevient HOLD si la poche perd 1,3 % » (WC-11). Une vente devient ainsi aussi naturelle qu'un achat.

**Générateurs primaires : les changements d'état**, portés par le graphe (`04` §0 et §13) : plateforme radiée ou réautorisée, stablecoin retiré du registre des EMT, perte d'éligibilité PEA d'un fonds, loi adoptée, taux réglementé révisé, échéance fiscale proche. Le premier Flash légitime de Finance-OS aurait été la radiation de Binance France le 2026-07-02, que le produit ignore encore (`01` §11).

**Déclencheurs déterministes** (alerte même sans prévision ; chacun correspond à une classe de `07` §5) : franchissement d'une limite de risque (concentration, budget de risque, drawdown au-delà de la tolérance) ; événement de liquidité (dépense, perte de revenu) ; excédent déployable détecté (WC-07) ; changement réglementaire qui force une action (plateforme radiée, stablecoin non autorisé, perte d'éligibilité) ; dépeg d'un stablecoin détenu au-delà de *x* pb pendant *y* heures ; condition d'invalidation d'une thèse vérifiée ; incident de plateforme (retraits suspendus).

**Déclencheur probabiliste** : valeur d'agir maintenant (EVAN) = ΔCE_net(maintenant) − ΔCE_net(au prochain cycle) − pénalité de fausse alerte ; Flash si EVAN > θ_flash **et** si les prévisions qui y contribuent ont une compétence démontrée. Sans compétence démontrée, seuls les déclencheurs déterministes existent.

**Discipline d'attention** (AR-17, EX-22) : plafond de 2 à 4 Flash par mois hors classes réglementaire, plateforme et liquidité, avec une cible en régime d'au plus 1 par mois (`07` §5) ; dédoublonnage par (actif, thèse, sens) ; cooldown ; hystérésis (un Flash ne se ré-émet pas tant que l'état n'a pas changé d'un seuil) ; délai de réflexion de 24 h pour les Flash d'opportunité (pas pour les risques de liquidation ou de fraude) ; **jamais d'exécution depuis une notification**.

**Symétrie** : un Flash peut recommander `SELL`, `REDUCE`, `DE_RISK`, `RAISE_CASH`, `MOVE` aussi naturellement que `BUY`. **Mesure** : chaque Flash est évalué contre « ignorer l'alerte » à 30 et 90 jours, net de coûts et d'impôts ; une classe **probabiliste** dont la valeur reste nulle ou négative après 30 occurrences est coupée ; une classe **déterministe** voit ses seuils revus sans être supprimée, car elle protège d'un risque de queue (`06` §16, `07` §5).

### 10.8 Couche réglementaire et d'éligibilité

Les règles sont des **données versionnées**, jamais du code en dur (DA/RG, `02` §12) :

| Champ | Rôle |
|---|---|
| `rule_id`, `jurisdiction`, `domain` (fiscalité, éligibilité, autorisation, plafond, taux) | identité |
| `value`, `applicability` (par ex. date d'ouverture du PEA, catégorie de revenu) | contenu |
| `time_axis`, `valid_from`, `valid_to` | année de revenu, date de cession, date d'effet |
| `source_url`, `verbatim_quote`, `published_at`, `retrieved_at`, `verified_at`, `content_hash` | provenance |
| `confidence`, `supersedes`, `ttl` | qualité et péremption |

Comportement : si `verified_at` dépasse le TTL, la règle passe « non vérifiée » et toute action qui en dépend devient `REVIEW`. Une recommandation crypto exige une vérification de moins de 7 jours de l'autorisation de la plateforme (registre AMF ou ESMA) et du statut du jeton (EMT autorisé ou non), plus la disponibilité réelle sur le compte (permissions de l'API en lecture).

**Deux dates par règle** : adoption et effet. Une loi de finances rétroagit souvent au 1er janvier ; une décision prise en novembre doit donc être évaluée sous la règle **probable** de l'année suivante.

**La loi comme donnée probabiliste** (WC-13). En saison budgétaire, un amendement a une probabilité qui dépend de son stade (déposé, adopté en commission, voté, promulgué). Les décisions à échéance sont évaluées sous ce mélange : par exemple, convertir des USDT en stablecoin autorisé avant une éventuelle taxation des conversions en 2027. Un LLM peut rédiger le diff de règle avec citations et tests rétroactifs ; le propriétaire l'approuve ; le moteur n'utilise que la version approuvée.

### 10.9 Satellite de trading

Le satellite est le **seul** endroit où une prévision peut produire une position active. Il est séparé du cœur sur cinq plans :

| Plan | Règle |
|---|---|
| Capital | plafond fixé par le propriétaire (par exemple 5 % du patrimoine financier), compté dans le budget de risque ; une perte du satellite ne déclenche jamais de vente dans le cœur |
| Plateforme | IBKR en CTO, d'abord en paper ; un PEA-PME chez un courtier à API si l'enquête le permet (WC-17) ; jamais Binance |
| Hypothèse nulle | « P&L net de coûts et de PFU ≤ 0 » ; e-processus sur le P&L net, MinTRL affiché, arrêt pré-enregistré |
| Origine des stratégies | registre des essais ; un laboratoire agentique éventuel tourne **hors du VPS**, sans secret ni donnée du ménage, après calibration sur rendements permutés et fuite implantée (`03`) |
| Exécution | hôte séparé, seul détenteur des clés, tickets signés par passkey (`07` §9) ; autorisation écrite du propriétaire limitée au satellite |

Au départ, le satellite est **vide** : aucune stratégie n'a de preuve. Il ne reçoit du capital réel qu'après les portes L4 et L5 de `06` §17.

## 11. Contrat d'une recommandation

Une recommandation appartient toujours à un `DecisionEpisode` (`06` §6). Forme conceptuelle (illustrative, types TypeScript) :

```ts
type Recommendation = {
  id: string                      // uuidv7
  episodeId: string               // DecisionEpisode immuable
  kind: 'cycle' | 'flash'
  book: 'core' | 'satellite'      // le cœur n'a jamais d'inclinaison
  action: 'CONTRIBUTE' | 'BUY' | 'ADD' | 'HOLD' | 'WAIT' | 'REDUCE' | 'SELL' | 'REBALANCE'
        | 'DE_RISK' | 'RAISE_CASH' | 'PARK' | 'MOVE' | 'HARVEST' | 'ABSTAIN' | 'REVIEW'
  wrapper: 'PEA' | 'CTO' | 'CRYPTO' | 'LIVRET_A' | 'LDDS' | 'LEP' | 'ASSURANCE_VIE' | 'PER' | 'CURRENT'
  venue: { id: string; executionMode: 'human' | 'paper' | 'api'; authorized: boolean | null }
  instrument: { id: string; isin?: string; name: string } | null
  amount: { value: number; currency: 'EUR'; basis: 'notional' | 'share_of_wrapper' } | null
  sizing: { from: number; to: number; bandEdge: number }     // poids avant, après, bordure visée
  timing: { mode: 'now' | 'staged' | 'on_condition' | 'on_date'; condition?: string; notAfter?: string }
  priceGuard: { reference: number; collarPct: number; asOf: string } | null
  rationale: {
    summary: string                                          // narration vérifiée
    attribution: Array<{ driver: 'liquidity' | 'policy_drift' | 'location_tax' | 'risk_budget'
                         | 'deadline' | 'regulatory' | 'thesis' | 'satellite'; deltaCE: number }>
    flipSet?: string[]                                       // faits qui ont fait basculer la décision (Flash)
  }
  expectedImpact: { deltaCENet: number; deltaCESe: number; goalSuccessDelta?: number }
  confidence: { kind: 'calibrated_probability' | 'not_applicable'; value?: number; calibrationBucketN?: number }
  risks: string[]
  invalidation: Array<{ predicate: string; checkedDaily: true }>
  alternativesRejected: Array<{ action: string; deltaCENet: number; reason: string }>
  dataQuality: { score: number; staleSources: string[]; abstentionCode?: string }
  thesisId?: string
  reviewAt: string                                           // date de réévaluation
  provenance: { dataSnapshot: string; graphSnapshot: string; policyVersion: string;
                modelVersions: string[]; promptVersions: string[]; rulesVersion: string }
  status: 'proposed' | 'acknowledged' | 'executed_by_owner' | 'not_followed' | 'expired' | 'superseded'
}
```

**Règles** : `confidence` ne porte une valeur que pour une probabilité **calibrée** (classe avec assez d'issues résolues) ; sinon `not_applicable` et l'interface montre l'incertitude par des intervalles. `amount` est toujours en euros, avec la conversion de change datée. Aucun champ n'est rempli par un LLM, sauf `rationale.summary` (vérifié).

## 12. Ce que reçoit la page Investissements

Une seule réponse, calculée à partir du dernier `DecisionEpisode` et de l'état courant :

```jsonc
{
  "asOf": "2026-11-02T07:30:00Z",
  "episodeId": "…",
  "nextReview": "2026-12-01",
  "headline": { "verdict": "CONTRIBUTE_AND_HOLD", "text": "Versez 800 € dans le PEA ; rien d'autre à faire ce mois-ci." },
  "availableCapital": { "investable": 2400, "keptAsBuffer": 9600, "bufferTargetMonths": 4, "why": "…" },
  "accounts": [
    { "wrapper": "PEA", "venue": "Trade Republic", "executionMode": "human", "actions": ["…Recommendation…"] },
    { "wrapper": "CTO", "venue": "IBKR", "executionMode": "human", "actions": ["…"] },
    { "wrapper": "CRYPTO", "venue": "Binance", "venueStatus": "exit_only", "actions": ["…"] },
    { "wrapper": "LEP", "actions": ["…"] }
  ],
  "defensivePlan": { "ladder": ["LEP", "Livret A", "LDDS"], "rates": { "asOf": "2026-08-01" } },
  "risk": { "volatility12m": 0.11, "cvar95_1y": -0.17, "maxDrawdownTolerance": -0.25, "concentrationAlerts": [] },
  "theses": [{ "id": "…", "status": "ACTIVE", "invalidationState": "clear" }],
  "flash": { "open": [], "budgetUsedThisMonth": 1, "budgetMonthly": 3 },
  "selfEvaluation": { "edgeStatus": "NO_DEMONSTRATED_EDGE", "since": "2026-11-01", "link": "/performance" },
  "dataQuality": { "score": 0.92, "stale": ["fonds euros rate"] },
  "provenance": { "dataSnapshot": "…", "graphSnapshot": "…", "policyVersion": "…" }
}
```

## 13. Exemples de sorties

> **Exemples illustratifs, montants et instruments fictifs.** Ils montrent la forme et le raisonnement attendus, pas des conseils.

**PEA — CONTRIBUTE / BUY (cycle mensuel).**
> **PEA · Trade Republic · exécution manuelle** — **Acheter pour 800 €** de l'ETF monde éligible PEA (ISIN fictif FR000000000X), ordre à cours limité ≤ 1 % au-dessus du dernier cours, avant le 2026-11-08.
> Pourquoi : la poche actions long terme est 3,1 points sous sa cible ; le PEA est l'enveloppe la moins taxée pour cet horizon (18,6 % de prélèvements sociaux après 5 ans contre 31,4 % en CTO) ; l'apport suffit à corriger la dérive sans vendre. Gain estimé : +38 € d'équivalent certain par an (± 12).
> Confiance : sans objet (décision de politique, pas de prévision). À réévaluer : 2026-12-01. Ce qui la rendrait fausse : un besoin de liquidité avant 5 ans (clôture du PEA).

**IBKR — WAIT.**
> **CTO · IBKR** — **Attendre** : 1 500 € de trésorerie restent sur le cash IBKR jusqu'à la révision du taux du Livret A du 2027-02-01.
> Pourquoi : le choix entre l'ETF €STR et le Livret dépend de ce taux, que la formule réglementaire permet d'estimer ; l'écart attendu (+0,1 point pour l'ETF) est sous le seuil d'hystérésis de 0,2 point ; attendre coûte moins de 5 €.
> Condition d'expiration : décision automatique au cycle du 2027-02-01.

**IBKR — REDUCE.**
> **CTO · IBKR** — **Réduire de 2 100 €** la ligne action en direct (poids 9,4 % ; cible maximale 7 %, bande tolérée jusqu'à 8 %) jusqu'à la bordure de la bande (8 %).
> Pourquoi : dépassement de la bande de concentration ; ΔCE net +61 € (± 20) après impôt sur la plus-value calculée au prix moyen pondéré (impôt estimé 186 €). Alternative rejetée : vente totale de la ligne de 14 100 € (impôt ≈ 1 250 €, gain de diversification insuffisant).
> Ce qui la rendrait fausse : aucune — décision de risque, pas de prévision.

**Crypto — MOVE / SELL (règle).**
> **Crypto · Binance (plateforme radiée en France le 2026-07-02, sortie seulement)** — **Convertir les 1 200 USDT et retirer** vers une plateforme autorisée MiCA, ou vendre contre euros.
> Pourquoi : USDT n'est pas un stablecoin autorisé dans l'UE ; l'ESMA demande aux CASP de cesser les services hors liquidation, conversion et retrait sous environ 3 mois (déclaration du 2026-10-08) ; la plateforme n'est plus autorisée en France. Fiscalité : une conversion crypto → crypto est aujourd'hui en sursis d'imposition ; un amendement au PLF 2027 pourrait la taxer dès le 2027-01-01 : à re-vérifier après le vote du 2026-10-20.
> Urgence : Flash déterministe (règle), pas de prévision.

**Crypto — HOLD.**
> **Crypto · plateforme autorisée** — **Conserver** BTC (6,2 % du patrimoine financier, plafond du budget de risque 7 %).
> Pourquoi : dans la bande ; le cœur n'utilise aucune prévision de rendement ; renforcer ne relève que de la politique, déjà respectée. Thèse d'état intacte : la plateforme reste autorisée (vérifiée il y a 2 jours).

**Cash / défensif — PARK.**
> **Livrets** — **Verser 3 000 € sur le LEP** (si éligible), puis compléter le Livret A ; ne pas acheter l'ETF €STR.
> Pourquoi : rendement net LEP 2,5 %, Livret A 1,7 % ; ETF €STR ≈ 1,6 % net après PFU, sous le Livret ; tampon cible de 4 mois atteint avec cette affectation.
> Réévaluation : 2027-02-01 (révision des taux réglementés) ou à la prochaine décision BCE.

**Patrimoine global — HOLD.**
> **Rien à faire ce mois-ci** hors apports routés. Toutes les poches sont dans leurs bandes ; aucune règle ni thèse ne déclenche d'action ; le gain net de la meilleure action alternative (+6 € ± 15) est sous le seuil.

**ABSTAIN.**
> **Poche obligataire — pas de recommandation** (`DATA_QUALITY_TOO_LOW`) : le taux du fonds euros n'a pas été vérifié depuis 14 mois et les cours de l'ETF obligataire sont périmés de 3 jours. Action demandée : importer le dernier relevé du contrat.

## 14. Invariants garantis par le moteur

- Aucune recommandation sans `DecisionEpisode`, provenance complète et alternatives évaluées.
- Aucune action qui dépend d'une règle expirée ; aucune recommandation crypto sans vérification de la plateforme et du jeton de moins de 7 jours.
- Aucune confiance publiée sans calibration démontrée ; aucune inclinaison dans le cœur ; le satellite n'agit qu'avec ses portes franchies.
- Aucun chiffre écrit par un LLM ; tout nombre narré est vérifié contre le ledger.
- Aucune exécution : la sortie est une proposition ; l'exécution future passe par `07` (porte de risque, approbation par passkey, passerelle isolée).
