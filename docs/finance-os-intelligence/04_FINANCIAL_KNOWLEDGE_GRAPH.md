# 04 — Graphe de connaissances financier temporel

> **Étude Finance-OS Intelligence** · 2026-10-10 · commit `8dc6ebe` · statut : **étude — proposition, pas un contrat durable**. Tout ce document est **[PROPOSED]** sauf mention contraire ; les renvois `PIT-xx`, `KG-xx`, `GB-xx` pointent vers `02_RESEARCH_LEDGER.md`.

## 0. Décision en bref

- Finance-OS aura **une vraie base de données de graphe, persistante et temporelle**. Elle est le lieu où l'on **interroge** le monde économique, les relations, les assertions, les thèses et la provenance des décisions.
- **Moteur recommandé : Neo4j Community** (versions calendaires 2025/2026), dimensionné à environ 1,2 à 1,5 Go, **sous réserve d'un bake-off sur le VPS** contre FalkorDB et LadybugDB avec le jeu de données de `02` section 10. LadybugDB reste le repli léger mesuré (~150 Mo en régime établi), FalkorDB l'alternative serveur économe.
- Le graphe est une **projection reconstructible** d'un **journal d'assertions bitemporel** tenu dans PostgreSQL. Il porte lui-même les propriétés temporelles, pour que les requêtes « telles que connues à T » s'exécutent dans le graphe. Le journal reste la source de vérité, et une reconstruction à n'importe quelle date d'enregistrement est possible.
- **Aucune sortie de LLM ne devient un fait par elle-même.** Une assertion porte un statut épistémique, une provenance et une confiance mesurée par méthode ; la promotion vers un statut de fait suit des règles déterministes.
- **Mission première : détecter les changements d'état** (plateforme radiée, jeton retiré du registre, fonds devenu inéligible au PEA, loi adoptée, taux révisé, échéance) et les propager jusqu'aux positions, thèses et décisions concernées (détecteur décrit en §13). Ce sont eux qui déclenchent les Flash légitimes (`05` §10.7).
- Le graphe sert ensuite à **l'identité, la propagation des expositions, le risque de second ordre, la provenance et l'explication**. Son apport prédictif est présumé nul jusqu'à démonstration (H-03).
- **Partition épistémique** : le graphe du ménage (sources faisant autorité ou dérivations par code) et le graphe de recherche (extractions LLM en quarantaine) ne se mélangent jamais dans un calcul de décision ; une assertion de recherche ne passe dans le graphe du ménage que par promotion déterministe (§8).

## 1. Rôle du graphe

**Ce que le graphe doit permettre.**
0. Répondre à « **qu'est-ce qui vient de changer et que dois-je revoir** ? » : un changement d'état (registre, éligibilité, loi, taux, échéance) propagé jusqu'aux positions, thèses et décisions qui en dépendent (§13, mission première).
1. Répondre à « **à quoi suis-je réellement exposé** ? » : par transparence des ETF, géographie des revenus, chaînes d'approvisionnement, matières premières, devises, routes maritimes, juridictions et sanctions — à une date donnée.
2. Répondre à « **qu'est-ce que cet événement touche dans mon patrimoine** ? » : propagation d'un choc pays, secteur, fournisseur ou réglementaire jusqu'aux positions, avec la chaîne de preuves.
3. Répondre à « **que savait Finance-OS à la date T** ? » : assertions connues, contradictions ouvertes, thèses actives, sources.
4. Porter les **thèses d'investissement** et leurs conditions d'invalidation, reliées aux preuves pour et contre.
5. Porter la **provenance des décisions** : quelles données, assertions, prévisions, versions de modèles et de politique ont produit une recommandation.
6. Servir de **support de récupération** pour les LLM : un sous-graphe daté, sourcé et filtré plutôt qu'un sac de textes.

**Ce que le graphe ne doit pas contenir.** Les cours, transactions, soldes, positions comptables, lots fiscaux et flux bancaires restent dans le ledger relationnel ; le graphe ne contient que des **références** vers eux (nœud `Position` léger, sans montant). Ni sentiments ni prévisions de LLM comme faits ; ni arêtes de similarité d'embeddings ou de co-mention ; ni coefficients input-output (matrice dans le noyau analytique) ; ni arête générique « related_to » ; aucune arête sans prédicat typé, source et période de validité.

## 2. Allocation des couches de stockage

| Couche | Technologie | Contenu | Pourquoi ici |
|---|---|---|---|
| **Ledger de preuves** (vérité) | PostgreSQL (16 puis 18) | faits observés à trois horloges, journal d'assertions, transactions, positions, lots, prix bruts, événements sur titres, FX, vintages macro, règles réglementaires et fiscales datées, décisions, prévisions, résultats, outbox, chaîne de hachage | transactions ACID, contraintes, sauvegardes PITR, requêtes as-of simples, un seul système de vérité |
| **Graphe temporel** (projection) | Neo4j Community (cible), LadybugDB/FalkorDB (alternatives) | entités, relations économiques, assertions, épisodes, événements, thèses, décisions (provenance) avec propriétés bitemporelles | parcours multi-sauts, chemins explicatifs, algorithmes (PageRank personnalisé, centralité), langage de graphe |
| **Stockage brut** | fichiers chiffrés adressés par SHA-256 (volume local + copie hors site) | payloads des fournisseurs, documents (PDF, HTML, RSS), réponses brutes des LLM | re-parsing, preuve, dédoublonnage ; jamais dans la base |
| **Lac d'analyse** | Parquet + DuckDB (embarqué) | instantanés as-of exportés chaque nuit, jeux de recherche, backtests | jointures as-of rapides, calcul vectorisé, isolation de la recherche |
| **Recherche vectorielle et plein texte** | index vectoriel et plein texte du moteur de graphe (Neo4j) ; à défaut pgvector + `tsvector` dans PostgreSQL | segments de documents et assertions | Qdrant est **supprimé** : un miroir de plus sans usage réel (01 §8) |
| **Cache et verrous** (transitoire) | Redis | verrous, limites de débit, caches courts | les files de travail passent dans PostgreSQL (durables) ; Redis est supprimé si, la file migrée, il ne reste que des verrous et des compteurs (`03` TDR-14) |

## 3. Architecture du graphe

```mermaid
flowchart LR
  SRC["Sources<br/>registres, fichiers émetteurs, flux,<br/>documents, saisies"] --> CAP["Capture<br/>ingest_run + brut adressé par contenu"]
  CAP --> EP["Episode<br/>(document daté, immuable)"]
  EP --> EXT["Extraction<br/>règles + LLM en quarantaine"]
  EXT --> LNK["Liaison d'entités<br/>identifiants, puis Splink, puis LLM proposeur"]
  LNK --> ASR[("Journal d'assertions<br/>PostgreSQL, bitemporel, append-only")]
  ASR --> VAL["Validation<br/>contraintes, corroboration, audit"]
  VAL -->|"promotion / rétractation<br/>= nouvelles assertions"| ASR
  ASR -->|"outbox, idempotent"| PRJ["Projecteur"]
  PRJ --> GDB[("Graphe temporel<br/>Neo4j")]
  GDB --> Q["Requêtes as-of, chemins,<br/>algorithmes, récupération"]
  ASR -->|"reconstruction à T"| PRJ
```

- **Écrivain unique** : seul le projecteur écrit dans le graphe, à partir de l'outbox du journal, avec une clé d'idempotence par assertion. Pas de double écriture applicative.
- **Reconstruction** : `rebuild(recorded_as_of = T)` rejoue le journal jusqu'à T dans une base neuve, puis bascule. Une reconstruction complète hebdomadaire vérifie que la projection incrémentale n'a pas dérivé (comptes et empreintes par type).
- **Instantané de graphe** : un identifiant = filigrane d'enregistrement (`recorded_as_of`) + version de l'ontologie + version du projecteur. Chaque DecisionEpisode cite cet identifiant **et stocke les résultats des requêtes qu'il a consommées** : si le code de projection change, la réponse d'origine reste lisible (`06` §6). Un test de CI vérifie que deux reconstructions à la même date donnent les mêmes empreintes.
- **Changelog neutre** : le projecteur lit un journal de changements indépendant du moteur (assertion, version, horodatages) ; un adaptateur par moteur le rejoue. Changer de moteur revient à écrire un adaptateur et à rejouer.

## 4. Ontologie pratique de Finance-OS

Inspirée de FIBO pour les noms (sans l'importer, KG-13), de PROV-O pour la provenance (KG-31), de GLEIF pour l'identité des entités (KG-14).

| Famille | Étiquettes de nœuds | Remarques |
|---|---|---|
| Identité | `LegalEntity` (émetteur, groupe, contrepartie, régulateur), `Instrument` (action, part d'ETF, obligation, crypto-actif, stablecoin), `Listing` (instrument × MIC × devise), `FundShareClass`, `Venue` (place, plateforme crypto, courtier) | identifiants en propriétés et en alias datés (§5) |
| Ménage | `Household`, `Goal`, `Wrapper` (PEA, CTO, assurance-vie, PER, livret, compte courant, compte crypto), `Account`, `Position` (référence sans montant), `CashFlowStream` | les montants vivent dans le ledger |
| Monde | `Country`, `Region`, `Industry` (NACE/ICB), `Commodity`, `Currency`, `Chokepoint` (route maritime), `Index` | référentiels lents |
| Règles | `Regulation`, `Rule` (fiscale, éligibilité, autorisation), `Register` (AMF, ESMA), `SanctionList` | règles datées, versionnées |
| Connaissance | `Episode` (document source), `Claim` (assertion extraite), `Event`, `Signal`, `Forecast`, `Scenario`, `Regime` | les `Claim` restent en quarantaine jusqu'à promotion |
| Raisonnement | `Thesis`, `Assumption`, `Catalyst`, `Risk`, `InvalidationCondition` | conditions machine-vérifiables |
| Décision | `DecisionEpisode`, `Recommendation`, `Action`, `OrderProposal`, `Outcome`, `Postmortem`, `ModelVersion`, `PromptVersion`, `PolicyVersion`, `DataSnapshot` | provenance complète, références vers le ledger |

## 5. Identité des entités

**Principe** : un identifiant interne permanent (`uuidv7`) par entité ; tous les identifiants externes sont des **alias datés** avec méthode et confiance (KG-16). Un ticker n'est jamais une clé.

| Identifiant | Niveau | Source | Usage |
|---|---|---|---|
| LEI | entité juridique | GLEIF niveaux 1 et 2 (KG-14) | émetteurs, groupes (« consolidé par »), contreparties |
| ISIN | titre (pays, pas place) | émetteurs, courtiers, GLEIF ISIN→LEI | instrument |
| Share-class FIGI / composite FIGI / FIGI | instrument mondial / pays / place | OpenFIGI (KG-15) | instrument et cotation |
| MIC (+ segment) | place | ISO 10383 | cotation = (instrument, MIC, devise) |
| CFI | type d'instrument | ISO 10962 | classification |
| CIK | émetteur US | SEC | dépôts US |
| CAIP-19, DTI | crypto-actif | standards, registre MiCA (KG-17) | actif on-chain ; un symbole d'exchange est une cotation |
| `conid` IBKR, actif/paire Binance, identifiant Trade Republic | fournisseur | courtiers | alias de fournisseur, jamais clé |

**Résolution** en trois étages (KG-18, KG-19) : (1) correspondance par identifiants forts (ISIN, LEI, FIGI, CIK, conid) ; (2) appariement probabiliste Splink pour les noms et adresses ; (3) LLM **proposeur** avec explication, envoyé en revue humaine sauf corroboration par un identifiant. Chaque alias porte `method`, `confidence`, `valid_from/to`, `reviewed_by`.

**Opérations sur titres** = `Event` typés (split, regroupement, fusion, scission, changement de nom ou de ticker, radiation, migration de token, changement de classe de parts) avec ratio et arêtes `PREDECESSOR_OF` / `SUCCESSOR_OF` datées. L'identité historique n'est jamais écrasée : l'ancien instrument reste interrogeable « tel qu'il était ».

| Cas | Modélisation |
|---|---|
| Changement de ticker | nouvel alias daté sur le même `Listing` |
| Fusion | `Event(MERGER)` ; l'instrument absorbé reçoit `valid_to` et `SUCCESSOR_OF` vers l'absorbant, avec ratio |
| Scission | `Event(SPINOFF)` ; nouvel instrument avec `DERIVED_FROM` et ratio de distribution |
| Split | `Event(SPLIT, ratio)` ; prix bruts inchangés dans le ledger, ajustements calculés |
| Radiation | `valid_to` de la cotation ; instrument conservé (biais de survie, PIT-15) |
| Cotations multiples | plusieurs `Listing` d'un même `Instrument` |
| ADR et action locale | deux `Instrument` reliés par `REPRESENTS {ratio}` au même émetteur |
| Classes de parts de fonds | `FundShareClass` liées au même fonds (`SHARE_CLASS_OF`) |
| Migration de token | `Event(TOKEN_MIGRATION)` ; ancien et nouveau `CryptoAsset` reliés, contrats CAIP-19 distincts |

## 6. Types de relations

| Relation | Domaine → portée | Sémantique | Statut par défaut | Source |
|---|---|---|---|---|
| `ISSUED_BY` | Instrument → LegalEntity | émetteur | fait (registre) | ISIN→LEI, OpenFIGI |
| `CONSOLIDATED_BY` | LegalEntity → LegalEntity | contrôle | fait | GLEIF niveau 2 |
| `LISTED_ON` | Listing → Venue | cotation | fait | MIC, courtier |
| `HOLDS {weight, as_of}` | FundShareClass → Instrument | composition d'ETF | fait daté | fichiers émetteurs, relevé manuel |
| `OPERATES_IN {revenue_share}` | LegalEntity → Country | exposition de chiffre d'affaires | rapporté | rapports annuels (IFRS 8) |
| `IN_INDUSTRY` | LegalEntity → Industry | classification | fait | référentiel |
| `SUPPLIES {share, input}` | LegalEntity → LegalEntity | lien fournisseur → client | rapporté ou curé | curation citée (KG-24) |
| `DEPENDS_ON {intensity}` | LegalEntity/Industry → Commodity | intensité d'intrant | statistique | FIGARO, rapports |
| `EXPOSED_TO` | LegalEntity/Industry → Chokepoint/Currency | exposition logistique ou de change | hypothèse ou statistique | curation, PortWatch |
| `SANCTIONED_BY` | LegalEntity/Person/CryptoAddress → SanctionList | sanction | fait | OFAC, UE, UK (DA-16) |
| `AUTHORIZED_FOR {service}` | Venue → Regulation | autorisation MiCA, PSAN | fait daté | AMF, ESMA (RG-02) |
| `ELIGIBLE_IN` | Instrument → Wrapper | éligibilité PEA, KID | règle datée | règles versionnées |
| `AFFECTS {direction, magnitude}` | Event → toute entité | impact allégué | rapporté ou hypothèse | épisodes |
| `ASSERTS` | Claim → (sujet), avec prédicat et objet | assertion brute | quarantaine | extraction |
| `SUPPORTS` / `CONTRADICTS {weight}` | Claim/Signal/Forecast → Thesis/Claim | preuve | dérivé | règles, critique |
| `INVALIDATES` | Event/Claim → Thesis/Assumption | invalidation déclenchée | dérivé | moniteur de thèses |
| `CORRELATED_WITH {rho, window, as_of}` | Instrument → Instrument | statistique | statistique, fenêtre explicite | noyau analytique |
| `USED_IN` | Claim/Forecast/DataSnapshot/ModelVersion → DecisionEpisode | provenance | fait (système) | moteur de décision |
| `RESULTED_IN` | DecisionEpisode → Outcome | résultat observé | fait (système) | évaluation |
| `DERIVED_FROM` / `HAD_PRIMARY_SOURCE` | Claim → Episode | provenance PROV | fait (système) | extraction |

## 7. Sémantique temporelle

Chaque nœud et chaque relation porte :
- `valid_from`, `valid_to` : quand c'est vrai dans le monde (temps de validité) ;
- `available_at` : quand la source l'a rendu public (publication, `acceptanceDateTime`, `realtime_start`) ;
- `recorded_from`, `recorded_to` : quand Finance-OS l'a tenu pour vrai (temps système) ; une correction ferme `recorded_to` et crée une nouvelle version, sans rien effacer ;
- `observed_at` : quand l'observation a été faite (scrape, relevé) ;
- `superseded_by`, `contradicted_by` : liens vers les versions ou assertions qui remplacent ou contestent.

**Requête « telle que connue à T »** : `valid_from ≤ t_world < valid_to` **et** `recorded_from ≤ T < recorded_to` **et** `available_at ≤ T`. Pour un backtest, T = date de décision simulée ; pour un audit, T = date de la décision réelle.

**Episodes** (KG-01) : chaque document est un nœud immuable daté ; toute assertion dérivée pointe vers son épisode ; supprimer une assertion = créer une rétractation, jamais effacer l'épisode.

**Changement de relation dans le temps** (fournisseur qui change, dirigeant remplacé, règle modifiée, thèse invalidée, corrélation qui disparaît) : fermeture de la validité de l'ancienne version, nouvelle version avec sa propre provenance. Une corrélation est toujours rattachée à sa fenêtre d'estimation et expire (`valid_to` = fin de fenêtre + délai de revue).

## 8. Sémantique épistémique

| Statut | Signification | Qui peut le poser | Utilisable par le moteur de décision |
|---|---|---|---|
| `AUTHORITATIVE_FACT` | issu d'un registre ou d'un fichier faisant autorité (GLEIF, AMF, ESMA, émetteur, relevé de courtier) | ingestion déterministe | oui |
| `VERIFIED_FACT` | rapporté puis vérifié par un humain ou corroboré par ≥ 2 sources indépendantes de rang A–B | règle de promotion | oui |
| `REPORTED_CLAIM` | affirmé par une source identifiée, non vérifié | extraction | en scénario seulement |
| `OBSERVATION` | mesure faite par Finance-OS (prix, volume, fraîcheur) | ingestion | oui |
| `STATISTICAL_RELATIONSHIP` | corrélation ou exposition estimée, avec fenêtre et intervalle | noyau analytique | oui, avec son incertitude |
| `HYPOTHESIS` / `CAUSAL_HYPOTHESIS` | lien plausible, non démontré (proposition de LLM, analogie) | LLM, analyste | jamais directement ; peut déclencher une recherche |
| `CAUSAL_RELATIONSHIP` | mécanisme documenté par une source primaire et un mécanisme économique identifié | promotion avec revue humaine | oui |
| `THESIS` | proposition d'investissement avec hypothèses, horizon, invalidation | moteur de thèses | via ses prévisions évaluées |
| `OUTDATED` | validité expirée ou date de revue dépassée | moniteur | non |
| `INVALIDATED` / `RETRACTED` | contredite par une preuve plus forte ou retirée | moniteur, humain | non |

**Règles de promotion** (déterministes, versionnées) :
- un `Claim` d'origine LLM n'atteint jamais `VERIFIED_FACT` sans **extrait cité vérifié mot pour mot** dans l'épisode **et** corroboration indépendante ou revue humaine ;
- un groupe de dépêches syndiquées compte pour **une** source (KG-32) ;
- les inférences de règles (parent ultime transitif, exposition calculée) sont **recalculées**, jamais stockées comme faits ;
- tout artefact généré par Finance-OS (brief, rapport, post-mortem) est **interdit comme source primaire** : cela coupe les boucles d'auto-renforcement.

**Confiance** : un nombre n'est publié que s'il est **calibré** par méthode et par prédicat (précision mesurée sur un échantillon audité, KG-06) ; sinon on affiche le statut et la fiabilité de la source (A–F) sans pourcentage.

## 9. Provenance, fiabilité des sources, contradictions

- **Provenance** (noms PROV-O) : `wasDerivedFrom`, `wasGeneratedBy` (extracteur + version), `wasAttributedTo` (source), `hadPrimarySource`, `invalidatedAtTime`.
- **Fiabilité des sources** : grille A–F affichée (KG-29), mais la pondération apprise vient de l'historique **mesuré** de chaque source : part de ses assertions confirmées, contredites ou rétractées. Une source secondaire ne remplace jamais silencieusement un dépôt primaire : en cas de conflit, la contradiction est créée et le primaire garde la priorité.
- **Indépendance** : regroupement des quasi-doublons (MinHash) et détection de l'agence d'origine ; le nombre de groupes indépendants remplace le nombre d'articles.
- **Contradictions** : nœud ou relation `CONTRADICTS` explicite, statut ouvert ou résolu, règle de résolution (primaire > secondaire, plus récent valide > ancien, revue humaine si enjeu > seuil). Une contradiction ouverte sur une hypothèse d'une thèse active déclenche une revue de thèse, pas une décision.

## 10. Sous-graphes d'exemple

**Identité et opération sur titres.**

```mermaid
flowchart LR
  LE["LegalEntity<br/>émetteur (LEI)"] -->|"CONSOLIDATED_BY<br/>valid 2019-"| P["LegalEntity<br/>groupe (LEI)"]
  I1["Instrument<br/>action (ISIN, share-class FIGI)"] -->|"ISSUED_BY"| LE
  L1["Listing<br/>XPAR, EUR (FIGI)"] -->|"OF"| I1
  L2["Listing<br/>XETR, EUR (FIGI)"] -->|"OF"| I1
  EV["Event SPLIT<br/>ratio 1:10, ex-date"] -->|"AFFECTS"| I1
  I0["Instrument<br/>ancienne classe"] -->|"SUCCESSOR_OF<br/>valid_to = date de fusion"| I1
```

**Propagation d'un événement jusqu'au portefeuille.**

```mermaid
flowchart LR
  E["Event<br/>contrôle à l'exportation<br/>(REPORTED_CLAIM puis AUTHORITATIVE)"] -->|"AFFECTS"| IND["Industry<br/>semi-conducteurs"]
  S["LegalEntity fournisseur"] -->|"IN_INDUSTRY"| IND
  S -->|"SUPPLIES share 0,18<br/>(curé, cité, revue 12 mois)"| C["LegalEntity client"]
  INS["Instrument du client"] -->|"ISSUED_BY"| C
  F["FundShareClass<br/>ETF monde éligible PEA"] -->|"HOLDS weight 0,9 %"| INS
  POS["Position PEA<br/>(référence ledger)"] -->|"REFERS_TO"| F
```

Sortie attendue : une **exposition** (part du portefeuille touchée par chemin, avec intervalle), un **scénario** de choc et la chaîne de preuves — jamais une prévision de rendement.

**Thèse d'état, preuves et décision** (les thèses du cœur portent sur des états vérifiables, pas sur des rendements ; une thèse de marché n'existe que dans le satellite, `05` §10.6).

```mermaid
flowchart TB
  T["Thesis<br/>'garder USDC comme stablecoin de règlement'<br/>poche crypto du cœur"] --> A1["Assumption<br/>USDC reste un EMT autorisé"]
  T --> A2["Assumption<br/>la plateforme reste un CASP autorisé"]
  T --> IC["InvalidationCondition<br/>USDC absent du registre EMT<br/>ou plateforme absente du registre CASP<br/>(prédicats machine)"]
  C1["Claim (registre ESMA, AUTHORITATIVE)"] -->|"SUPPORTS"| A1
  C2["Claim (registre AMF, AUTHORITATIVE)"] -->|"SUPPORTS"| A2
  C3["Claim (presse, REPORTED)"] -->|"CONTRADICTS"| A2
  T -->|"USED_IN"| D["DecisionEpisode 2026-11"]
  D -->|"RESULTED_IN"| O["Outcome<br/>état revu à chaque instantané"]
```

## 11. Ingestion, validation et pollution

**Pipeline** (§3) : capture → épisode → extraction → liaison → assertion → validation → promotion → projection. Chaque étape est idempotente (clé = hash du payload normalisé + version de l'extracteur) et journalisée dans `ingest_run`.

**Contraintes vérifiées à chaque projection** (équivalent SHACL exprimé en requêtes de violation, KG-07) :
- toute relation a un prédicat typé, au moins une source, `valid_from` et `recorded_from` ; `valid_from < valid_to` ;
- cardinalités : un `Instrument` a exactement un émetteur actif ; un `Listing` a exactement un MIC et une devise ;
- aucun cycle de provenance (aucun artefact Finance-OS comme source primaire) ;
- aucune relation de statut `HYPOTHESIS` utilisée par un `DecisionEpisode` sans passer par une prévision évaluée ;
- unités et bornes (parts entre 0 et 1, poids d'ETF sommant à ~1 par date).

**Détection de pollution** (métriques publiées sur `#finance-system`) :

| Signal | Seuil d'alerte (à calibrer) | Réaction |
|---|---|---|
| Taux de violation des contraintes | > 0 sur une projection | projection bloquée, épisode en quarantaine |
| Précision auditée par prédicat (échantillon mensuel de 30 assertions) | < 95 % sur un prédicat promu automatiquement | retour du prédicat en revue humaine |
| Nœuds à degré anormal (pic soudain) | z-score > 5 | revue (collision d'identité probable) |
| Part d'arêtes au-delà de leur date de revue | > 10 % | campagne de revue, statut `OUTDATED` |
| Corroborations avant / après dédoublonnage | écart > 30 % | renforcer le regroupement des syndications |
| Liens dont les deux extrémités ne sont pas détenues ni suivies | > 50 % des nouveaux liens | réduire le périmètre d'extraction |

**Réparation** : une rétractation est une nouvelle assertion `RETRACTED` avec motif ; le moniteur propage l'invalidation aux thèses et décisions dépendantes (marquées « fondées sur une assertion rétractée ») ; la projection est recalculée ; l'audit garde l'historique complet.

## 12. Récupération pour les LLM : GraphRAG ou alternatives

**Décision** : pas de GraphRAG complet (résumés de communautés par LLM coûteux, gains modestes une fois les biais de juge retirés, KG-03, KG-04). Récupération **guidée par le graphe** :
1. liaison d'entités de la question ou de la thèse (identifiants, puis noms) ;
2. sous-graphe **as-of** borné (2 à 3 sauts, prédicats autorisés selon la tâche) ;
3. classement des preuves : statut épistémique, fiabilité mesurée, indépendance, fraîcheur, proximité (PageRank personnalisé façon HippoRAG, KG-05) ;
4. paquet de contexte avec citations (identifiant d'épisode et extrait) pour le critique de thèse ou le narrateur.

**Vecteurs et plein texte** : index vectoriel et plein texte du moteur de graphe sur les segments d'épisodes et les `Claim` ; recherche hybride (BM25 + vecteurs) restreinte au sous-graphe as-of. Modèle d'embedding versionné ; la ré-indexation est un événement daté.

**Évaluation** : 60 questions avec réponses de référence (20 factuelles, 20 multi-sauts, 20 globales), comparaison RAG hybride + SQL contre récupération guidée par le graphe, juge à ordre inversé et longueur contrôlée. La récupération graphe n'est conservée que si elle gagne au moins 5 points sur les questions multi-sauts (critère pré-enregistré).

## 13. Analytique de graphe

**Détecteur de changements d'état (mission première).**

| Élément | Contenu |
|---|---|
| Entrées | événements `register.changed` (instantanés quotidiens des registres AMF et ESMA, éligibilité PEA, taux réglementés, règles fiscales datées) et `assertion.promoted` / `assertion.retracted` (`03` §8) |
| Propagation | requête as-of bornée : nœud changé → `Venue`, `Instrument` ou `Rule` → positions, thèses et `DecisionEpisode` ouverts qui en dépendent, en 1 à 4 sauts explicites |
| Sortie | un changement d'état typé, la liste des positions et décisions touchées, la chaîne de preuves ; le moteur de décision relance un cycle anticipé (`05` §10.7) |
| Délai visé | moins d'une heure après l'instantané du registre ; moins de 24 h après la publication officielle |
| Secours | une détection SQL directe (registre → position) tourne en parallèle sur le ledger et doit concorder ; elle seule fonctionne avant la phase 3 de `08` et pendant une panne du graphe |
| Tests | rejeu des événements réels de 2026 (radiation de Binance France le 2026-07-02, déclaration de l'ESMA le 2026-10-08) : détection et propagation attendues avant que le propriétaire ne les apprenne |

- **Exposition par transparence** : position → part d'ETF → lignes → émetteur → pays, secteurs, devises, matières premières ; calcul des poids dans le graphe, agrégation vectorisée dans le noyau analytique.
- **Propagation sectorielle** : coefficients input-output FIGARO (KG-26) appliqués aux expositions pays × industrie, en algèbre linéaire (inverse de Leontief) hors du graphe ; le graphe fournit la cartographie des expositions, la matrice reste un artefact versionné.
- **Second ordre au niveau entreprise** : liens fournisseurs curés pour les ~20 principales lignes directes et les principaux contributeurs des ETF ; sortie = scénarios de choc et intervalles.
- **Centralité et concentration** : PageRank personnalisé depuis les positions pour révéler des dépendances cachées (un même fournisseur, une même juridiction derrière plusieurs ETF).
- **Tests de valeur** (H-03) : études d'événements (Tōhoku 2011, Ever Given 2021, Ukraine 2022, mer Rouge 2023–2024) avec l'état du graphe connu à chaque date, comparées à 100 graphes placebo recâblés à degrés préservés (WC-20).

## 14. Exemples de requêtes temporelles

Syntaxe Cypher 5 (quantified path patterns, comparaisons chaînées), à valider pendant le bake-off ; `$t` = date du monde, `$asOf` = date de connaissance.

**a) Exposition pays par transparence, telle que connue à `$asOf`.**
```cypher
MATCH (p:Position)-[:REFERS_TO]->(f:FundShareClass)-[h:HOLDS]->(i:Instrument)-[:ISSUED_BY]->(e:LegalEntity)-[o:OPERATES_IN]->(c:Country)
WHERE h.valid_from <= $t < h.valid_to AND h.recorded_from <= $asOf < h.recorded_to
  AND o.valid_from <= $t < o.valid_to AND o.recorded_from <= $asOf < o.recorded_to
RETURN c.code AS country, sum(h.weight * o.revenue_share) AS look_through_weight
ORDER BY look_through_weight DESC
```

**b) Que savait Finance-OS à T sur un émetteur ?**
```cypher
MATCH (e:LegalEntity {lei: $lei})<-[a:ASSERTS]-(cl:Claim)-[:HAD_PRIMARY_SOURCE]->(ep:Episode)
WHERE a.recorded_from <= $asOf < a.recorded_to AND ep.available_at <= $asOf
RETURN cl.predicate, cl.object, a.status, ep.source_id, ep.available_at
ORDER BY ep.available_at DESC
```

**c) Impact de second ordre d'un choc pays sur les positions.**
```cypher
MATCH (c:Country {code: $country})<-[o:OPERATES_IN]-(s:LegalEntity)
      ((x:LegalEntity)-[r:SUPPLIES]->(y:LegalEntity)
        WHERE r.valid_from <= $t < r.valid_to AND r.recorded_from <= $asOf < r.recorded_to){1,2}
      (cust:LegalEntity)
WHERE o.valid_from <= $t < o.valid_to AND o.recorded_from <= $asOf < o.recorded_to
MATCH (cust)<-[:ISSUED_BY]-(i:Instrument)<-[h:HOLDS]-(f:FundShareClass)<-[:REFERS_TO]-(p:Position)
WHERE h.valid_from <= $t < h.valid_to
RETURN p.id AS position, count(*) AS paths, sum(h.weight) AS exposed_weight
```

**d) Preuves pour et contre une thèse, groupes indépendants seulement.**
```cypher
MATCH (th:Thesis {id: $thesis})<-[ev:SUPPORTS|CONTRADICTS]-(cl:Claim)-[:HAD_PRIMARY_SOURCE]->(ep:Episode)
WHERE ev.recorded_from <= $asOf < ev.recorded_to AND cl.status IN ['AUTHORITATIVE_FACT', 'VERIFIED_FACT', 'REPORTED_CLAIM']
RETURN type(ev) AS direction, ep.independence_group AS grp, max(ep.source_reliability) AS best_source, count(*) AS claims
```

**e) Relations qui ont changé entre deux dates pour les émetteurs détenus.**
```cypher
MATCH (p:Position)-[:REFERS_TO]->(:FundShareClass)-[:HOLDS]->(:Instrument)-[:ISSUED_BY]->(e:LegalEntity)-[r]->(x)
WHERE (r.valid_from <= $t1 < r.valid_to) <> (r.valid_from <= $t2 < r.valid_to)
RETURN e.name, type(r), x.name, r.valid_from, r.valid_to
```

**f) Expliquer une décision passée (provenance).**
```cypher
MATCH (d:DecisionEpisode {id: $decision})<-[:USED_IN]-(input)
OPTIONAL MATCH (input)-[:HAD_PRIMARY_SOURCE]->(ep:Episode)
RETURN labels(input)[0] AS kind, input.id, input.version, ep.source_id, ep.available_at
```

**g) Croyances périmées encore utilisées par une thèse active.**
```cypher
MATCH (th:Thesis {status: 'ACTIVE'})<-[:SUPPORTS]-(cl:Claim)
WHERE cl.review_by < date($today) OR cl.status IN ['OUTDATED', 'RETRACTED']
RETURN th.id, cl.id, cl.status, cl.review_by
```

**h) Éligibilité réglementaire d'une plateforme à une date.**
```cypher
MATCH (v:Venue {id: $venue})-[a:AUTHORIZED_FOR {service: $service}]->(:Regulation {code: 'MiCA'})
WHERE a.valid_from <= $t < a.valid_to AND a.recorded_from <= $asOf < a.recorded_to
RETURN count(a) > 0 AS authorized, a.source_id, a.available_at
```

## 15. Rétention, invalidation, versionnement

- Rien n'est effacé dans le journal d'assertions ; la projection peut **compacter** les versions fermées au-delà de 5 ans dans un graphe d'archive reconstructible.
- Chaque relation curée porte un `review_by` (12 mois pour un lien fournisseur, quotidien pour GLEIF et les sanctions, à chaque publication pour les compositions d'ETF).
- L'ontologie est versionnée (migration = nouvelle version du projecteur + reconstruction).
- Les embeddings sont versionnés par modèle ; une ré-indexation ne réécrit pas les épisodes.

## 16. Performance, moteurs candidats et bake-off

**Mesures disponibles** (`02` section 10) : à 1,3 M d'arêtes, toutes les requêtes types répondent en 1 à 60 ms quand elles sont écrites sous leur forme efficace ; LadybugDB 0.15.3 a deux limites mesurées (paramètres refusés dans les filtres récursifs, opérateur récursif lent) ; un buffer de 256 Mo ne suffit pas au chargement.

| Moteur | Modèle et langage | Temporel | Algorithmes | Ressources | Licence | Gouvernance | Mesuré ici | Verdict |
|---|---|---|---|---|---|---|---|---|
| **Neo4j Community** | graphe de propriétés, Cypher 5 | propriétés temporelles, quantified path patterns avec prédicats et paramètres | GDS Community (PageRank personnalisé, centralités, communautés, chemins) | 2 Go en développement selon l'éditeur ; viser heap 512 Mo + page cache 512 Mo à valider | GPLv3 | très mature | non | **cible, sous réserve du bake-off** |
| FalkorDB | graphe de propriétés (GraphBLAS), sous-ensemble Cypher | propriétés | basiques | faible empreinte annoncée | SSPL (usage interne autorisé) | jeune, soutenue | non | alternative serveur économe |
| Memgraph | en mémoire, Cypher | propriétés | MAGE | ~2 Go pour 10⁷ arêtes | BSL | établi | non | possible si RAM disponible |
| LadybugDB (fork de Kùzu) | embarqué colonnaire, Cypher | propriétés | extensions | ~150 Mo en régime établi, 84 Mo sur disque à 1,3 M d'arêtes | MIT | fork jeune | **oui** | repli léger, motifs explicites obligatoires |
| Apache AGE | extension PostgreSQL, openCypher | — | limités | — | Apache-2.0 | fragile (KG-11) | non | rejeté |
| PostgreSQL seul (CTE récursives) | relationnel | excellent (ledger) | aucun | minimal | — | mature | proxy SQLite **oui** | rejeté comme base de graphe (GB-03) |
| RDF (Oxigraph, GraphDB) + SHACL | triplets, SPARQL | named graphs, RDF-star | faibles | variable | divers | mature (standard) | non | rejeté : second modèle de données sans gain |

**Protocole de bake-off sur le VPS** (porte de décision de la phase 3 de `08`) :
1. Même jeu synthétique qu'en `02` §10, aux échelles 4 (1,3 M d'arêtes) et 40 (≈ 13 M, marge) ; mêmes cinq requêtes réécrites dans le dialecte de chaque moteur ; plus une charge d'écriture (10 000 assertions par jour, idempotentes) et une reconstruction complète.
2. Conteneurs bornés en mémoire (Neo4j 1,5 Go ; FalkorDB 1 Go). LadybugDB, embarqué, est testé à 512 Mo comme **fichier de base écrit par le projecteur et lu par l'API** (liaison Node ; compatibilité avec Bun à vérifier), car le noyau Python tourne en batch et ne peut pas servir les lectures de l'interface.
3. Mesures : p50/p95 à chaud et à froid, RSS établi, temps de chargement et de reconstruction, sauvegarde et restauration chronométrées, empreintes de résultats identiques.
4. **Critères, figés avant toute mesure** (le protocole est pré-enregistré, comme un challenger) : résultats identiques ; p95 ≤ 200 ms pour Q1, Q2, Q3, Q5 et ≤ 2 s pour Q4 à l'échelle 40, **sous un plafond mémoire de 1 Go, puis de 1,5 Go**, puis 30 jours stables sous ce plafond en conditions réelles avant adoption définitive ; reconstruction complète depuis le ledger ≤ 15 min à l'échelle 4 ; `kill -9` pendant une rafale d'écritures puis reprise sans perte ni doublon (le projecteur rejoue depuis son dernier point) ; paramètres acceptés dans les filtres temporels des chemins variables ; pilote fonctionnel sous Bun ; santé du projet (versions, mainteneurs, gouvernance) et licence compatible. En cas d'égalité, la maturité et l'outillage l'emportent.
5. **A priori déclaré** : Neo4j Community plafonné devrait gagner en expressivité et en maturité, FalkorDB en mémoire, LadybugDB perdre sur la gouvernance et l'opérateur récursif. Comme le graphe est une projection, l'absence de sauvegarde à chaud dans Neo4j Community ne compte pas : seule la reconstruction compte.
6. **Réversibilité** : la suite du bake-off reste dans la CI et tourne contre le moteur retenu à chaque montée de version ; le changelog neutre (§3) permet de rejouer vers un autre moteur.

**Résultat du bake-off (2026-10-11, machine de développement)** : harnais et chiffres dans `scripts/graph-bakeoff/RESULTS.md`.
- **Aucun moteur ne passe la porte telle qu'écrite** : le critère 2 (p95 à l'échelle 40 sous 1 Go puis 1,5 Go) échoue pour les trois (Neo4j et FalkorDB tués en mémoire au chargement sous 1 Go ; Neo4j sous 1,5 Go manque les seuils de Q1, Q2, Q4 et Q5 ; LadybugDB ne charge pas ou épuise son buffer).
- Sur tous les autres critères, Neo4j et FalkorDB passent ; LadybugDB échoue sur les résultats identiques, les paramètres dans les filtres récursifs et la santé du projet. L'égalité est tranchée par la règle pré-enregistrée (maturité et outillage) : **Neo4j Community 5.26 LTS, 1,5 Go (heap 512m, page cache 512m)**, valable jusqu'à environ 1,3 M d'arêtes ; FalkorDB 6.0 (1 Go, AOF activé) reste le second choix documenté.
- **Décision d'implémentation** : la projection (`packages/db/src/graph-projection`) écrit dans le Neo4j déjà déployé pour le service de connaissance, sous le label `FoEntity`, par l'API HTTP (aucune nouvelle dépendance). Le graphe du foyer compte quelques centaines d'arêtes, très loin de l'échelle 4 ; la porte d'échelle 40 reste ouverte et devra être rejouée sur le VPS, avec la stabilité de 30 jours, avant d'y projeter la partition de recherche à grande échelle.
- **Preuves fournies** : projection par lots atomiques avec point de reprise lié au journal, rejeu sans doublon après interruption, reconstruction identique (empreinte), test d'étanchéité temporelle (exposition « telle que connue » à quatre instants identique à la référence calculée depuis le journal, et échec du test quand on retire la borne de connaissance), vérification quotidienne avec instantané `graph_snapshot`.

## 17. Risques et parades

| Risque | Parade |
|---|---|
| Pollution par des extractions fausses (15 à 25 % d'erreurs par triple) | quarantaine, promotion déterministe, audit mensuel par prédicat (§11) |
| Fausse causalité | statuts épistémiques ; seules les relations `CAUSAL_RELATIONSHIP` revues servent de mécanisme ; sorties en scénarios et intervalles |
| Look-ahead par le graphe d'aujourd'hui | requêtes as-of sur `recorded_*` et `available_at` ; test d'étanchéité (reconstruction à 20 dates avec injection de corrections rétroactives) |
| Relations périmées | `review_by` obligatoire, statut `OUTDATED`, métrique de fraîcheur |
| Auto-renforcement (sorties Finance-OS réingérées) | interdiction des artefacts Finance-OS comme sources primaires ; détection de cycles de provenance |
| Charge d'exploitation et mémoire du VPS | projection unique, Qdrant supprimé, bake-off avec plafond RAM, sauvegarde du ledger qui suffit à reconstruire |
| Neo4j sous le minimum documenté par l'éditeur (2 Go en développement, KG-09) | configuration non supportée par l'éditeur : critère de stabilité de 30 jours sous 1,5 Go au bake-off ; sinon FalkorDB ou LadybugDB |
| Verrouillage moteur | journal d'assertions autoritaire, requêtes en Cypher standard, reconstruction vers un autre moteur comme exercice annuel |
| Biais vers les émetteurs américains documentés | métrique de couverture par pays des émetteurs détenus ; curation ciblée des lignes européennes |
