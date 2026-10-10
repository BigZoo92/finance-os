# 03 — Architecture cible

> **Étude Finance-OS Intelligence** · 2026-10-10 · commit `8dc6ebe` · statut : **étude — proposition, pas un contrat durable**. Tout ce document est **[PROPOSED]** ; les scores comparatifs sont des jugements argumentés **[INFERRED]**, seuls les tests décisifs de §4 et le benchmark de graphe (`02` §10) sont des mesures ou des protocoles de mesure. Renvois `XX-nn` vers `02_RESEARCH_LEDGER.md`, `WC-nn` vers les jokers de `MASTER_BLUEPRINT.md`.

## 0. Verdict

**Architecture recommandée : « cœur certain, satellite prouvé, graphe d'états ».**

1. Un **socle de preuves** dans PostgreSQL : faits append-only à plusieurs horloges, journal d'assertions, épisodes de décision ancrés, file de travail durable et outbox, sauvegardes PITR testées.
2. Un **cœur patrimonial déterministe à inclinaison nulle** : identité des instruments, valorisation multidevise datée, compilateur fiscal, échelle de liquidité, routage entre enveloppes, bandes et zone de non-transaction, calendrier des échéances. Les prévisions n'y servent qu'à la liquidité, au risque et aux flux.
3. Un **vrai graphe de connaissances temporel** (Neo4j Community, sous réserve d'un bake-off pré-enregistré contre FalkorDB et LadybugDB), projection reconstructible du journal d'assertions, dont la mission première est de **détecter les changements d'état** et de les propager jusqu'aux décisions.
4. Un **registre de prévisions par familles**, chacune liée à une décision, notées par des règles propres, avec un canari de compétence implantée et un bras témoin permanent.
5. Un **satellite de trading séparé** (capital plafonné, plateforme propre, hypothèse nulle propre, hôte d'exécution séparé), vide tant qu'aucune stratégie n'a de preuve.
6. Une **couche LLM en quarantaine** (extraction, critique, narration), jamais décisionnelle.
7. **Un seul système de décision** pour la page Investissements, les Flash, le rapport mensuel, Discord et l'auto-évaluation (`07`).

**Pourquoi.** Le gain certain d'un ménage vient de la discipline (localisation, liquidité, frais, impôt, comportement), qui pèse 10 à 20 fois plus qu'une inclinaison même généreuse et ne demande aucune prévision de rendement (`05` §0). La preuve statistique n'est possible que là où les décisions sont nombreuses : flux du ménage, volatilité, et un satellite. L'architecture met donc la complexité **là où elle peut se prouver**, et seulement quand la preuve arrive. Au départ, elle ressemble à l'architecture sobre ; elle n'ajoute des composants que derrière des portes mesurables.

## 1. Exigences et contraintes qui départagent

| Source | Exigence ou contrainte | Effet sur l'architecture |
|---|---|---|
| Propriétaire | maximiser le résultat de long terme après impôts, frais et risque ; dire quoi, combien, où, quand | décision par compte et par enveloppe, fiscalité dans la boucle (`05`) |
| Propriétaire | **une vraie base de données de graphe, persistante et temporelle**, non négociable | graphe réel, interrogé, porteur de propriétés bitemporelles ; projection reconstructible autorisée |
| Propriétaire | apprentissage réel et vérifiable | registre pré-enregistré, règles de score propres, e-processus, rollback (`06`) |
| Propriétaire | préparer l'automatisation, aucune exécution réelle non supervisée sans autorisation | propositions d'ordre, porte de risque, passkey, hôte séparé, échelle d'autonomie (`07`) |
| Propriétaire | ruptures assumées si elles servent la qualité | suppression de services, réécriture du schéma, nouvelles surfaces |
| Forensique **[VERIFIED]** | aucun historique point-in-time, aucune sauvegarde dans le dépôt, file « au plus une fois », pas de référentiel d'instruments (`01` §3–4) | le socle de preuves passe avant toute intelligence |
| Forensique **[VERIFIED]** | somme des limites mémoire de 7 936 Mo sur un hôte d'environ 7,6 Go (`01` §2) | budget RAM assaini avant d'ajouter le graphe |
| Forensique **[VERIFIED]** | Binance France radiée ; chaque synchro ne lit que les 500 derniers trades de 50 paires au plus, et les dépôts et retraits sans date de début (`01` §5, §11) | archive urgente ; crypto en sortie seulement sur cette plateforme |
| Forensique **[VERIFIED]** | en-têtes de sécurité et `no-store` jamais appliqués aux pages SSR (`01` §13.2) | correctif minimal proposé, en attente d'autorisation |
| Externe | PEA chez Trade Republic sans API officielle (EX-10) | PEA en exécution humaine, à vie sauf changement de courtier |
| Externe | rendements peu prévisibles, LLM sans avantage démontré en direct (FC-01, LLM-01 à LLM-09) | aucune décision fondée sur une prévision de rendement non prouvée |
| Exploitation | un seul opérateur, un VPS, temps de maintenance limité | composants peu nombreux, batch plutôt que services permanents |

## 2. Candidats comparés

Neuf architectures ont été étudiées, dont quatre proposées par une contre-expertise indépendante (A1 à A4). Toutes celles qui restent en lice satisfont l'exigence d'une vraie base de graphe.

| Code | Nom | Idée centrale | Graphe |
|---|---|---|---|
| **C0** | Statu quo corrigé | corriger les défauts de `01` sans changer la forme | miroir Neo4j actuel |
| **C1** | Sobre (moteur minimal) | ledger PostgreSQL, cœur déterministe (politique, bandes, fiscalité, liquidité), aucune prévision au-delà de références naïves | LadybugDB embarqué, léger |
| **C2** | Hybride (direction provisoire de l'étude) | ledger, graphe en projection, noyau Python, registre de prévisions, inclinaisons Black-Litterman gagnées par l'IC | Neo4j en projection |
| **A1** | Jumeau numérique du ménage | simulation jointe de familles de politiques sur 10 000 trajectoires × 600 mois, choix robuste par regret minimal, simulateur fiscal en données | Neo4j en projection |
| **A2** | Bourse interne de prévisions | questions à oracle déterministe ; modèles, LLM et propriétaire « parient » ; influence pondérée par la richesse logarithmique | Neo4j en projection |
| **A3** | OS décisionnel graph-native | le graphe bitemporel est le système d'enregistrement ; toutes les écritures sont des actions typées signées | Neo4j ou Memgraph comme vérité |
| **A4** | Laboratoire agentique scellé | des agents proposent hypothèses et code ; un harnais exécute, compte les essais, applique placebos et canaris | sans objet (hors VPS) |
| **C3** | Plateforme quant ambitieuse | streaming (Kafka/Redpanda), orchestrateur (Airflow), feature store, modèles ML de rendement | Neo4j |
| **C4** | Apprentissage de bout en bout | apprentissage par renforcement ou *decision-focused learning* du portefeuille | sans rôle |
| **R** | **Recommandée** | C1 au départ ; plus ce qui ne se rachète pas (archives, engagements horodatés, registre) ; plus A1 léger, A2 par paliers, actions typées de A3 dans PostgreSQL, A4 hors VPS, satellite séparé ; chaque ajout derrière une porte | Neo4j en projection, bake-off |

**C3 et C4 sont écartés d'emblée**, pour des raisons mesurées ou documentées : Airflow demande au moins 4 Go et Redpanda 2 Go par cœur, incompatibles avec le VPS (AR-09) ; aucune preuve en conditions réelles pour l'apprentissage par renforcement de portefeuille, et des faux positifs reconnus par ses propres auteurs (AR-15) ; la prévision ML de rendements n'apporte rien de démontré pour un allocataire par ETF (FC-01, FC-13).

## 3. Comparaison sur dix critères

Échelle de 1 à 5 ; **5 est toujours favorable** (5 = coût faible, complexité faible, risque faible). Jugements argumentés, non mesurés.

| Critère | C0 | C1 | C2 | A1 | A2 | A3 | A4 | C3 | C4 | **R** |
|---|---|---|---|---|---|---|---|---|---|---|
| Potentiel prédictif et décisionnel | 1 | 3 | 3 | 4 | 3 | 3 | 2 | 2 | 1 | **4** |
| Validité scientifique | 1 | 4 | 4 | 3 | 4 | 3 | 2 | 3 | 1 | **5** |
| Maintenabilité | 3 | 5 | 3 | 3 | 3 | 2 | 2 | 1 | 2 | **4** |
| Coût | 4 | 5 | 3 | 4 | 4 | 2 | 3 | 1 | 3 | **4** |
| Complexité (5 = simple) | 3 | 5 | 2 | 2 | 3 | 1 | 2 | 1 | 1 | **3** |
| Latence | 4 | 5 | 4 | 4 | 5 | 3 | 3 | 5 | 4 | **4** |
| Besoins en données (5 = faibles) | 4 | 4 | 2 | 3 | 3 | 3 | 2 | 1 | 1 | **3** |
| Risque opérationnel (5 = faible) | 2 | 4 | 3 | 4 | 4 | 1 | 4 | 2 | 2 | **4** |
| Facilité d'évaluation | 1 | 3 | 4 | 2 | 5 | 3 | 3 | 3 | 1 | **5** |
| Préparation au trading automatisé | 1 | 2 | 3 | 2 | 3 | 3 | 4 | 4 | 3 | **4** |
| **Somme non pondérée** | 24 | **40** | 31 | 31 | 37 | 24 | 27 | 23 | 19 | **40** |
| **Somme pondérée** (voir ci-dessous) | 32 | 63,5 | 53 | 52 | 60,5 | 40,5 | 42,5 | 36,5 | 26 | **69** |

**Pondération** reflétant la demande du propriétaire (qualité réelle des décisions, fiabilité, efficacité, maintenabilité, valeur mesurable) : potentiel ×3, validité ×3, maintenabilité ×2, risque opérationnel ×2, évaluation ×2, coût ×1, complexité ×1, données ×1, trading ×1, latence ×0,5.

**Lecture honnête.**
- **C1 (sobre) fait jeu égal avec R sans pondération.** C'est attendu : C1 capte déjà l'essentiel du gain certain (localisation, liquidité, impôt, discipline) à coût minimal. R ne gagne que parce qu'il **mesure** (évaluation, validité) et qu'il **prépare** ce que C1 ne sait pas faire (satellite, propagation multi-sauts des changements d'état, apprentissage). Si le propriétaire valorisait surtout le coût et la simplicité, C1 l'emporterait ; c'est pourquoi R **commence** comme C1.
- **A2 est le meilleur candidat non conventionnel** : sa force est l'évaluation (tout devient un pari noté), sa faiblesse le manque de questions informées ; il entre dans R par paliers.
- **A1 a le plus fort potentiel brut** (il traite les enveloppes comme des horloges dépendantes du chemin), mais il est difficile à évaluer et sujet à la fausse précision ; R en garde la version légère.
- **A3 est le plus risqué** : sans sauvegarde à chaud en Neo4j Community et sans type décimal exact, un graphe système d'enregistrement met en danger la vérité ; R en garde les actions typées, dans PostgreSQL.
- **C2, la direction provisoire de l'étude, perd** : sa machinerie d'inclinaisons produirait zéro pendant des années, tout en coûtant en complexité.

**Sensibilité** : R reste premier tant que le potentiel et la validité pèsent nettement plus que le coût et la complexité. Si l'on triple le poids du coût et de la complexité (×3 chacun, autant que le potentiel et la validité), C1 passe devant d'un demi-point (83,5 contre 83). Les deux options sont donc proches : ce qui les départage n'est pas un score, c'est la valeur des composants que R ajoute derrière des portes, et ces portes sont mesurables (§4).

## 4. Tests décisifs : ce qui ferait changer la recommandation

Chaque option ambitieuse a un test pré-enregistré ; le résultat décide de son entrée, pas l'enthousiasme.

| Option | Test décisif | Si réussi | Sinon |
|---|---|---|---|
| A1 complet (programmation dynamique) | tournoi de politiques sous mauvaise spécification : choix avec l'information du 2026-10-10, évaluation sur la moitié des pays de la base JST tenus à l'écart, flux réels rejoués, même simulateur fiscal ; pré-test d'un soir : nombre de décisions mensuelles qui auraient différé sur 24 mois | +25 pb/an d'équivalent certain après impôt dans ≥ 70 % des mondes tenus à l'écart, sans plus de transactions : A1 complet | jumeau léger seulement (déjà dans R) ; arrêt immédiat si moins de 2 décisions matérielles diffèrent |
| A2 mécanique de bourse | course de compétence implantée : un prévisionniste synthétique à avantage connu (~0,005 nat par question) et un nul injectés dans le flux réel | promotion ≥ 30 % plus rapide à taux de fausse promotion égal (1 000 rejeux sous H0) **et** agrégat meilleur que les poids égaux sur 6 mois | champion/challenger et poids égaux (`06` §12) |
| A3 graphe système d'enregistrement | exercice de rétractation et de crash : 30 questions transversales, 20 décisions reconstituées as-of, 10 corrections injectées, `kill -9` pendant une rafale d'écritures puis restauration | exact partout, RPO ≤ 1 min avec restauration testée, temps d'implémentation des questions transversales divisé par deux | graphe en projection (défaut de R), actions typées dans PostgreSQL |
| A4 laboratoire | (1) une semaine sur rendements permutés et données à fuite implantée ; (2) neuf mois prospectifs, e-BH à FDR 10 % | zéro survivant sur les permutations, 100 % des fuites détectées, puis au moins un signal significatif net de coûts **et** de PFU sur une plateforme accessible | pas de laboratoire |
| Prévisions du cœur | bras témoin B3 (`06` §5) pendant 12 à 18 mois | les prévisions changent des décisions avec un gain d'équivalent certain, e ≥ 20 | familles sans effet retirées ; le cœur revient au moteur minimal |
| Graphe | bake-off pré-enregistré (`04` §16) ; tests de valeur (`04` §12–13) ; délai de détection des changements d'état | Neo4j confirmé, ou moteur gagnant | moteur suivant du bake-off ; la mission « changements d'état » reste, les usages analytiques sans valeur sont coupés |
| Couche LLM | ablations (`06` §11) | extraction F1 au-dessus du seuil sur gold set | rôles coupés un par un |

## 5. Recommandation détaillée

**Ce que R prend à chaque candidat.**

| Source | Repris dans R | Laissé de côté |
|---|---|---|
| C1 | cœur déterministe, moteur minimal comme bras témoin, sobriété de départ | graphe embarqué comme choix par défaut (gouvernance du fork, opérateur récursif lent, GB-02) |
| C2 | ledger bitemporel, graphe en projection, noyau Python, registre de prévisions, épisodes de décision | inclinaisons Black-Litterman dans le cœur |
| A1 | choix robuste de la politique par simulation, simulateur fiscal en données, échéances, valeur de l'information | programmation dynamique complète (seulement si son test réussit) |
| A2 | registre d'engagements par familles, propriétaire noté comme prévisionniste, canari de compétence | pondération par la richesse (seulement si son test réussit) |
| A3 | actions typées avec préconditions, signées par passkey pour les types sensibles, implémentées dans PostgreSQL | graphe système d'enregistrement |
| A4 | harnais strict, registre des essais, placebos et canaris, **hors VPS** | tout agent qui exécute du code sur le VPS ou voit des données du ménage |

**Pourquoi pas plus simple.** C1 seul n'apprend rien de vérifiable ; il détecterait en SQL les changements d'état directs (registre → position), mais ni leur propagation multi-sauts ni une provenance interrogeable ; il ne prépare pas l'automatisation et ne satisfait l'exigence de graphe que de façon minimale.

**Pourquoi pas plus ambitieux.** Chaque composant ambitieux a un test décisif bon marché (§4). Le construire avant son test reviendrait à payer en complexité une valeur non démontrée — exactement le défaut de l'existant, dont la boucle « d'apprentissage » écrit des artefacts que rien ne relit (`01` §7).

**Ce que R refuse de construire** : agents de trading LLM, comités ou débats de LLM, ajustements de confiance par LLM, post-mortems LLM comptés comme apprentissage ; GNN ou modèles de fondation pour prévoir des rendements ; alpha par liens économiques ; GraphRAG conversationnel comme entrée de décision ; Black-Litterman sur le cœur ; moteur d'étalement des achats ; gestion par la volatilité dans le PEA ; graphe système d'enregistrement ; deux moteurs de graphe ; Qdrant ; knowledge-service à vecteurs de hachage ; base temporelle supplémentaire (XTDB, Datomic) ; alertes de prix intrajournalières ; tout chemin d'exécution atteignable depuis un LLM ou depuis l'hôte du web public ; automatisation sur Binance ; backtester qui exécute sur la barre du signal ; modèle bayésien joint du ménage estimé de bout en bout.

## 6. Contexte du système

```mermaid
flowchart TB
  OWN["Propriétaire<br/>navigateur et téléphone"]
  subgraph VPS["VPS principal (Dokploy)"]
    WEB["web<br/>TanStack Start SSR et proxy"]
    API["api<br/>Elysia : lectures, actions typées,<br/>porte de risque"]
    JOBS["jobs<br/>workflows durables PostgreSQL,<br/>ingestion, routeur de notifications"]
    KER["noyau Python, file et sous-processus<br/>prévisions, scénarios, optimisation,<br/>fiscalité, évaluation, projecteur"]
    PG[("PostgreSQL<br/>ledger de preuves, file, outbox")]
    GDB[("Graphe temporel<br/>Neo4j CE, sous bake-off")]
    RAW[("Brut adressé par contenu<br/>chiffré")]
  end
  subgraph SRC["Sources en lecture seule"]
    BANK["Powens"]
    BRK["IBKR Flex, Binance en sortie,<br/>imports Trade Republic"]
    MKT["EODHD, BCE, ALFRED,<br/>registres AMF et ESMA, GLEIF, OpenFIGI"]
  end
  LLMP["Fournisseurs LLM<br/>zones de confiance"]
  NOTIF["Discord, Pushover ou ntfy,<br/>Web Push"]
  OFF[("Hors site<br/>WAL et brut chiffrés")]
  LAB["Laboratoire hors VPS<br/>Mac ou VM éphémère"]
  EXE["Hôte d'exécution séparé<br/>futur, satellite seulement"]
  OWN --> WEB --> API --> PG
  API --> GDB
  JOBS --> PG
  JOBS --> SRC
  JOBS --> RAW
  JOBS --> LLMP
  JOBS --> NOTIF
  KER --> PG
  KER --> GDB
  PG --> OFF
  RAW --> OFF
  PG -->|"export Parquet as-of"| LAB
  EXE -.->|"tire les tickets signés, en sortie seulement"| API
```

## 7. Composants

| Composant | Responsabilité et état | Entrées → sorties | Modes d'échec et repli | Alternatives écartées et raison |
|---|---|---|---|---|
| **web** (existant, TypeScript) | SSR, proxy `/api`, surfaces de `07` ; aucun état propre | API → HTML et interactions | API indisponible ⇒ pages dégradées explicites ; jamais de données démo présentées comme admin (`01` §12) | SPA seule : sans gain, le SSR fonctionne |
| **api** (existant, Elysia) | authentification, frontière démo/admin, modèles de lecture, actions typées (réponses du propriétaire, réglages, approbations), **porte de risque déterministe** | requêtes → lectures PostgreSQL et graphe, actions journalisées | porte de risque en erreur ⇒ rejet (échec fermé) | porte de risque dans le noyau Python : une seconde implémentation indépendante évite les erreurs de mode commun |
| **jobs** (worker réécrit) | workflows durables dans PostgreSQL : ingestion par fournisseur, planification, instantanés quotidiens des registres AMF et ESMA, relais d'outbox, routeur de notifications, appels LLM en batch | planification et événements → `ingest_run`, faits, messages | retries bornés, lettres mortes, alerte ; au moins une fois + idempotence | BLPOP Redis actuel (au plus une fois) ; BullMQ ; Temporal (AR-10, AR-11) |
| **noyau Python** (fusion de quant-service et knowledge-service) | consommateur léger de la file PostgreSQL, calculs lourds en sous-processus : état as-of, prévisions et notation, scénarios, choix de politique, optimisation, moteur de décision du cœur et du satellite, compilateur fiscal, évaluation, projecteur du graphe, résolution d'identité | ledger as-of → épisodes, prévisions, scores, projection | échec ⇒ pas de nouvel épisode ; la page affiche le dernier avec son âge ; `ABSTAIN` global au-delà de N jours | deux services Python permanents (statu quo) ; tout en TypeScript (écosystème scientifique absent) |
| **PostgreSQL** (16, puis 18) | **vérité** : faits à plusieurs horloges, journal d'assertions, prévisions, épisodes, résultats, règles datées, file, outbox, chaîne de hachage | toutes les écritures | point de défaillance unique assumé : PITR, restauration testée chaque semaine | XTDB, Datomic, magasin d'événements (PIT-05, PIT-06, PIT-09) |
| **Brut adressé par contenu** | payloads des fournisseurs, documents, sorties brutes des LLM, chiffrés ; manifeste dans PostgreSQL | captures → fichiers par SHA-256 | disque plein ⇒ alerte ; copie hors site | blobs dans la base ; stockage objet auto-hébergé (plus tard si le volume l'exige) |
| **Graphe temporel** + projecteur | projection bitemporelle du journal d'assertions ; requêtes as-of, chemins, algorithmes, index vectoriel et plein texte (remplace Qdrant) | changelog neutre → nœuds et arêtes | indisponible ⇒ le cœur continue (ses montants n'en dépendent pas) ; changements d'état critiques détectés aussi en SQL de secours ; reconstruction ≤ 15 min | graphe système d'enregistrement (A3) ; CTE récursives seules (GB-03) ; deux moteurs |
| **Détecteur de changements d'état** (dans jobs et le noyau) | mission première du graphe : à chaque instantané de registre ou assertion promue, propage le changement jusqu'aux positions, thèses et décisions touchées et déclenche un cycle anticipé ; une détection SQL directe tourne en parallèle | `register.changed`, `assertion.promoted` → changement typé, éléments touchés, chaîne de preuves | graphe indisponible ⇒ seule la détection SQL directe fonctionne ; désaccord SQL/graphe ⇒ alerte | détection manuelle par le propriétaire (l'état actuel, qui a ignoré la radiation de Binance) ; SQL seul (pas de propagation multi-sauts) (`04` §13) |
| **Lac d'analyse** | Parquet et DuckDB : exports as-of nocturnes, recherche, backtests, miroir du laboratoire | ledger → fichiers datés | non critique | ClickHouse, Iceberg, lakeFS (PIT-07, PIT-32) |
| **Passerelle LLM** (`packages/ai`, étendu) | zones de confiance, pseudonymisation, prompts versionnés dans git avec empreinte, sorties structurées, vérification des nombres narrés, registre de coûts par appel, timeouts | faits typés ou texte Z1 isolé → sorties validées | fournisseur indisponible ⇒ gabarits déterministes ; budget dépassé ⇒ coupure du non essentiel | proxy LiteLLM (service de plus) ; modèles locaux seuls (qualité) |
| **Routeur de notifications** (dans jobs) | outbox → canaux, niveaux P0 à P2, budgets, heures calmes, idempotence | événements → messages | canal indisponible ⇒ retries ; critique via Pushover ou ntfy | bot Discord avec interactions (EX-19) |
| **Sauvegardes et exploitation** | sauvegarde de base + archive WAL continue hors site, exercice de restauration, digest de santé, SLO | base, brut → hors site | échec de sauvegarde ⇒ alerte critique | `pg_dump` nocturne seul : RPO de 24 h, jamais testé |
| **Laboratoire** (hors VPS) | harnais d'essais strict, registre, placebos, canaris ; aucun secret ni donnée du ménage | miroir Parquet → candidats figés pour le satellite | évasion du bac à sable : machine jetable, pas de réseau | agents sur le VPS (LLM-13, AR-08, AR-20) |
| **Hôte d'exécution** (futur) | seul détenteur des clés de trading du satellite ; vérifie la signature passkey et les limites ; réconcilie | tire les tickets signés auprès de l'API, en sortie seulement et sans accès à PostgreSQL → ordres, fills | battement de cœur absent ⇒ refus de tout ordre ; kill switch | passerelle sur le VPS principal (surface d'attaque partagée avec le web et les LLM) |

## 8. Flux

**Données et connaissance.**

```mermaid
flowchart LR
  P["Fournisseurs"] --> IR["ingest_run<br/>brut adressé par contenu"]
  IR --> N["Normalisation<br/>identité, devise, horloges"]
  N --> F[("Faits append-only<br/>valid, available, recorded")]
  D["Documents, flux, registres"] --> EP["Épisodes datés"]
  EP --> X["Extraction<br/>règles + LLM en zone Z1"]
  X --> AS[("Assertions en quarantaine")]
  AS --> V["Validation, corroboration,<br/>promotion déterministe"]
  V --> AS
  AS --> CL["Changelog neutre"] --> PRJ["Projecteur"] --> G[("Graphe temporel")]
  F --> ST["État as-of"]
  G --> ST
  ST --> FC["Prévisions par familles"]
  ST --> DEC["Moteur de décision"]
  FC --> DEC
  DEC --> EPI[("DecisionEpisode<br/>ancré")]
  EPI --> OUT[("Outbox")] --> SURF["Surfaces et notifications"]
```

**Décision.** Un cycle suit `05` §10.2 ; un Flash est un cycle anticipé déclenché par un changement d'état ou par un changement de la sortie de la fonction de décision (`05` §10.7) ; les parcours du propriétaire sont dans `07` §1.

**Exécution des traitements.** Le noyau Python est un processus léger qui consomme la file PostgreSQL ; chaque calcul lourd tourne dans un sous-processus qui libère sa mémoire en sortant. Aucun service n'a accès au socket Docker.

```mermaid
sequenceDiagram
  participant J as jobs
  participant PG as PostgreSQL
  participant K as Noyau Python
  participant G as Graphe
  participant O as Routeur de notifications
  J->>PG: planification durable, ingest_run, faits, outbox
  K->>PG: prend un job dans la file
  K->>PG: lit l'état as-of
  K->>G: projette le changelog, interroge as-of
  K->>PG: écrit épisode, prévisions, scores et outbox dans une transaction
  O->>PG: relaie l'outbox au moins une fois
  O->>O: budgets, niveaux de confidentialité, idempotence
```

**Événements** (outbox PostgreSQL, livraison au moins une fois, consommateurs idempotents, EX-23) :

| Événement | Producteur | Consommateurs |
|---|---|---|
| `ingest.completed`, `facts.revised` | jobs | noyau (recalcul as-of), qualité des données |
| `register.changed` (plateforme, EMT, éligibilité, taux) | jobs (instantanés de registres) | projecteur, détecteur de changements d'état, Flash |
| `assertion.promoted`, `assertion.retracted` | noyau (validation) | projecteur, thèses dépendantes |
| `forecast.issued`, `forecast.resolved` | noyau | notation, page Performance |
| `episode.published` | noyau | api (lectures), narrateur, routeur |
| `flash.emitted`, `flash.suppressed` | noyau | routeur, évaluation |
| `owner.responded`, `reconciliation.mismatch` | api, jobs | évaluation, alertes |
| `model.promoted`, `model.rolled_back` | noyau (registre) | `#finance-system`, rapport mensuel |
| `backup.verified`, `killswitch.tripped` | exploitation, hôte d'exécution | canal critique, digest |

**Modèles.** Registre, recherche, shadow, champion, rollback : `06` §12.

## 9. Déploiement, frontières de panne, budget mémoire

```mermaid
flowchart LR
  subgraph V["VPS principal"]
    direction TB
    T["Traefik et Dokploy"]
    W["web"]
    A["api"]
    J["jobs"]
    K["noyau (file et sous-processus)"]
    PG[("postgres")]
    N[("neo4j")]
  end
  subgraph O["Hors site"]
    S3[("stockage objet<br/>WAL, base, brut")]
  end
  subgraph M["Poste du propriétaire"]
    L["laboratoire et lac de recherche"]
  end
  subgraph X["Hôte d'exécution (futur)"]
    G["passerelle"]
  end
  T --> W --> A
  A --> PG
  J --> PG
  K --> PG
  K --> N
  A --> N
  PG --> S3
  PG -.->|"Parquet"| L
  G -.->|"tire les tickets signés, en sortie seulement"| A
```

**Budget mémoire cible** (limites Compose ; la consommation réelle doit être mesurée en phase 0 de `08`) :

| Service | Limite actuelle (Mo) | Cible (Mo) | Remarque |
|---|---|---|---|
| web | 256 | 256 | inchangé |
| api | 1 280 | 768 | à confirmer par mesure |
| worker → jobs | 1 024 | 512 | ingestion, routeur, relais |
| ops-alerts | 256 | 0 | fusionné dans le routeur |
| knowledge-service | 512 | 0 | supprimé, fusionné dans le noyau |
| quant-service | 512 | 0 | supprimé, fusionné dans le noyau |
| noyau Python | — | ≈ 100 au repos, ≤ 1 024 en pic | consommateur de la file ; calculs lourds en sous-processus qui libèrent leur mémoire |
| neo4j | 2 048 | 1 280 à 1 536 | tas 512 + cache de pages 512, selon bake-off |
| qdrant | 768 | 0 | supprimé |
| postgres | 1 024 | 1 536 | le ledger grandit |
| redis | 256 | 128, puis 0 | supprimé si la file PostgreSQL le rend inutile |
| **Total** | **7 936** | **≈ 4 600 à 4 850 au repos ; ≈ 5 500 à 5 800 en pic** | marge faible pour Traefik, Dokploy et le système : le pic touche la porte de 75 % de la phase 0 de `08` |

Si la mesure montre que ce budget ne tient pas : LadybugDB embarqué (~150 Mo en régime établi, GB-02 ; fichier de base écrit par le projecteur et lu par l'API) ou FalkorDB deviennent prioritaires au bake-off, ou le VPS passe à une taille supérieure.

**Frontières de panne.**

| Panne | Effet | Repli | Détection |
|---|---|---|---|
| PostgreSQL | tout s'arrête (point unique assumé) | restauration PITR ; objectif de restauration < 1 h ; exercice hebdomadaire | santé, alerte critique |
| Graphe | plus de propagation ni de requêtes as-of du graphe | le cœur continue ; détection SQL de secours des changements d'état critiques ; reconstruction ≤ 15 min | santé, échec de projection |
| Noyau | pas de nouvel épisode | dernier épisode affiché avec son âge ; `ABSTAIN` global après N jours | SLO de publication |
| Fournisseur | source périmée | qualité des données dégradée, abstentions ciblées | SLO de fraîcheur |
| LLM | ni narration ni extraction | gabarits déterministes, extraction différée | taux d'erreur |
| Discord | notifications retardées | outbox et retries ; critique via Pushover ou ntfy | profondeur de l'outbox |
| Courtier (futur) | ordres impossibles | kill switch, réconciliation au retour | `07` §12 |
| VPS entier | application indisponible | restauration sur un nouvel hôte depuis le hors-site (objectif 4 h) ; l'hôte d'exécution refuse tout faute de battement de cœur | sonde externe |

## 10. Observabilité et objectifs de service

Pas de pile Prometheus au départ : journaux JSON avec `x-request-id` (existant dans les journaux et le proxy, absent des réponses SSR à cause du défaut de `01` §13.2), tables de jobs et de santé dans PostgreSQL, digest quotidien sur `#finance-system`, sonde externe de disponibilité. Un collecteur de métriques léger ne s'ajoute que si un besoin mesuré apparaît.

| Objectif | Cible | Mesure |
|---|---|---|
| Fraîcheur des sources critiques | positions ≤ 1 jour ouvré ; clôtures J+1 avant 9 h ; registres AMF et ESMA ≤ 24 h | âge par source |
| Publication de l'épisode mensuel | le jour prévu avant 9 h | statut du workflow |
| Livraison des notifications | Flash livré en moins de 5 minutes dans 99 % des cas ; aucun perdu | profondeur et âge de l'outbox |
| Sauvegarde | WAL archivé en moins de 5 minutes ; restauration testée chaque semaine | journal de l'exercice |
| Réconciliation | aucun écart inexpliqué de plus d'un jour | rapprochements |
| Projection du graphe | 0 violation de contrainte ; reconstruction hebdomadaire aux empreintes identiques | contrôles du projecteur |
| Coût LLM | sous le budget mensuel, mesuré par appel | registre de coûts |

## 11. Sécurité

- **Frontière démo/admin** : fixtures déterministes pour toutes les surfaces ; appels SSR sans identifiant serveur ; proxy qui retire les en-têtes d'identifiants (correctif de la partie A) ; tests de frontière en CI.
- **LLM** : zones Z0, Z1, Z2 (`05` §4) ; pseudonymisation des libellés bancaires ; aucun texte Z1 dans un contexte privilégié ; aucun outil d'écriture ; aucun chemin vers l'exécution.
- **Secrets** : SOPS + age, secrets fichiers par service (EX-25, EX-26) ; URL de webhook traitées comme secrets ; clés de trading uniquement sur l'hôte d'exécution, sans permission de retrait.
- **Réseau** : noyau et jobs sans port exposé ; scraper avec liste d'autorisation et résolution DNS épinglée contre le rebinding (`01` §13.2).
- **Intégrité** : rôle applicatif sans `UPDATE` ni `DELETE` sur les faits ; chaîne de hachage des épisodes et prévisions, ancrée chaque semaine (PIT-35, PIT-38) ; actions typées journalisées.
- **Approbations** : passkey avec vérification de l'utilisateur, liée au hash canonique de l'ordre (`07` §11).
- **Chaîne d'approvisionnement** : dépendances épinglées, lockfiles, images minimales, mises à jour revues ; aucune collection de skills ou d'agents tiers.
- **Données personnelles** : brut chiffré au repos, niveaux de confidentialité des notifications (`07` §8), rétention définie.

## 12. Coût

| Poste | Estimation mensuelle | Source |
|---|---|---|
| VPS | inchangé ; quelques euros de plus si un passage à 16 Go devient nécessaire | à vérifier chez l'hébergeur |
| Stockage hors site | quelques euros (dizaines de Go) | à vérifier |
| LLM, socle | 7 à 15 $ avec batch et cache | LLM-38, LLM-39 |
| LLM, familles d'extraction | 10 à 60 $ | estimation de la contre-expertise |
| LLM, laboratoire (si activé, hors VPS) | 50 à 300 $ | AR-02 |
| Données de marché | 0 ; option EODHD Historian ≈ 200 € par an | DA-01 |
| Notifications | ntfy auto-hébergé (0) ou Pushover (achat unique) | EX-21 |
| Temps du propriétaire | 2 à 4 h par mois en régime ; environ 10 h par an à chaque loi de finances | estimation |

Le coût monétaire n'est pas la contrainte ; le temps d'exploitation d'un opérateur unique l'est.

## 13. Performance et passage à l'échelle

- **Volumes** : 10³ à 10⁵ transactions, 10² positions, un univers de recherche de 60 à 150 instruments, un graphe de 10⁵ à 10⁶ arêtes. À cette échelle, toutes les requêtes types répondent en 1 à 60 ms quand elles sont bien écrites (GB-01).
- **Latence** : aucune exigence temps réel ; le cycle mensuel tourne en minutes, un Flash en moins d'une heure après le changement d'état, l'interface en lectures précalculées.
- **Échelle** : verticale seulement ; les limites sont la RAM du VPS et le temps du propriétaire, pas le débit.
- **Goulots surveillés** : chemins variables du graphe (motifs bornés explicites), scénarios Monte-Carlo (vectorisés, nombres aléatoires communs), ingestion de news (dédoublonnage avant scraping).

## 14. Fiches de décision technique

### TDR-01 — Ledger de preuves dans PostgreSQL

| Champ | Contenu |
|---|---|
| Problème | aucune vérité point-in-time : les upserts écrasent l'histoire (`01` §3) |
| Alternatives | XTDB v2 (bitemporel natif, JVM, second SGBD, PIT-05) ; Datomic (temps de transaction seulement) ; KurrentDB (licence changeante, PIT-06) ; time travel de lakehouse (expiration par défaut, PIT-07) |
| Décision et raison | PostgreSQL : faits append-only à trois horloges, journal d'assertions, épisodes, file et outbox dans la même base ; contraintes temporelles natives de PostgreSQL 18 (`WITHOUT OVERLAPS`, `PERIOD`, `uuidv7()`, PIT-01) après montée de version |
| Pourquoi plus simple ne suffit pas | c'est déjà l'option la plus simple ; le statu quo détruit la preuve |
| Migration | nouveau schéma à côté de l'ancien ; double écriture par l'ingestion ; backfill depuis les bruts et exports ; bascule des lecteurs ; suppression des anciennes tables (`08`) |
| Exploitation | PITR ; tables insert-only peu sujettes au gonflement ; partitionnement mensuel si nécessaire |
| Performance | vues as-of indexées (`recorded_at`, intervalles de validité) ; volumes de l'ordre du Go |
| Coût | aucune licence ; environ 512 Mo de RAM en plus |
| Modes d'échec | upsert réintroduit (test de CI qui l'interdit) ; mauvaise horloge (tests d'étanchéité, `06` §1) |
| Sortie | SQL standard, exports Parquet |

### TDR-02 — Moteur de graphe

| Champ | Contenu |
|---|---|
| Problème | exigence d'une vraie base de graphe temporelle ; le graphe actuel est un prototype en mémoire avec des miroirs (`01` §8) |
| Alternatives | Neo4j Community, FalkorDB, LadybugDB, Memgraph, Apache AGE, RDF, CTE récursives (`04` §16) |
| Décision et raison | Neo4j Community plafonné à 1,2–1,5 Go, en projection du journal d'assertions par un changelog neutre ; maturité, Cypher 5 et ses quantified path patterns, bibliothèque d'algorithmes ; **sous réserve du bake-off pré-enregistré** |
| Pourquoi plus simple ne suffit pas | les CTE récursives sont rapides (GB-03) mais sans langage ni algorithmes de graphe ; elles ne satisfont pas l'exigence |
| Migration | projection neuve ; retrait du miroir actuel et du knowledge-service ; les ~100 nœuds curés deviennent des assertions sourcées |
| Exploitation | reconstruction hebdomadaire de contrôle ; pas de sauvegarde nécessaire (reconstruction depuis le ledger) ; suite du bake-off en CI à chaque montée de version |
| Performance | 1 à 60 ms par requête type à 1,3 M d'arêtes sur les moteurs mesurés (GB-01) ; Neo4j à mesurer sur le VPS |
| Coût | GPLv3, usage interne ; 1,2 à 1,5 Go de RAM |
| Modes d'échec | falaises de performance des chemins variables ; dérive de projection ; verrouillage ; configuration sous le minimum documenté par l'éditeur (2 Go en développement, KG-09), donc non supportée : critère de 30 jours stables sous 1,5 Go avant adoption |
| Sortie | adaptateur pour un autre moteur et rejeu du changelog ; exercice annuel |

### TDR-03 — File de travail et workflows durables

| Champ | Contenu |
|---|---|
| Problème | consommateur BLPOP unique, au plus une fois, sans relance ni lettres mortes ; registre de refresh en mémoire (`01` §4) |
| Alternatives | pg-boss (MIT, un mainteneur) ; graphile-worker ; DBOS Transact ; BullMQ ; Temporal, Dagster, Airflow (AR-09 à AR-11) |
| Décision et raison | file PostgreSQL, pg-boss en premier choix sous réserve d'un essai sous Bun ; mise en file dans la même transaction que les données ; DBOS seulement si les chaînes multi-étapes le justifient |
| Pourquoi plus simple ne suffit pas | cron + BLPOP perd des jobs et ne reprend pas une chaîne ingestion → décision → notification |
| Migration | files recréées comme jobs ; planificateurs déplacés ; courte période avec les deux consommateurs sur des files distinctes |
| Exploitation | nettoyage des jobs terminés ; métriques de profondeur et de lettres mortes |
| Performance | quelques milliers de jobs par jour, très loin des limites de `SKIP LOCKED` |
| Coût | nul |
| Modes d'échec | abandon du projet ; contention de verrous mal configurés |
| Sortie | sémantique simple, remplaçable par graphile-worker ou une table dédiée |

### TDR-04 — Noyau d'intelligence Python unique, en batch

| Champ | Contenu |
|---|---|
| Problème | deux services Python permanents, désactivés en production, sans usage réel (`01` §8–9) ; besoin d'un vrai calcul scientifique |
| Alternatives | garder les deux services ; tout en TypeScript ; service Python permanent |
| Décision et raison | un paquet Python : un processus léger consomme la file PostgreSQL et lance chaque calcul lourd dans un sous-processus qui libère sa mémoire ; lit et écrit PostgreSQL et le graphe ; aucune API publique ; aucun accès au socket Docker ; contrats de données versionnés et testés des deux côtés |
| Pourquoi plus simple ne suffit pas | TypeScript n'a pas d'équivalent mûr à cvxpy et HiGHS, skfolio, arch, Splink ; deux services doublent l'exploitation |
| Migration | reprise des parties utiles du quant-service avec exécution à l'ouverture suivante ; abandon du knowledge-service ; tests Python dans la CI |
| Exploitation | image unique, dépendances verrouillées, durée des jobs suivie |
| Performance | cycle mensuel en minutes ; 10 000 trajectoires vectorisées |
| Coût | ≈ 100 Mo au repos, ≤ 1 Go en pic |
| Modes d'échec | dérive des dépendances ; divergence de contrat avec TypeScript |
| Sortie | modules découplés (prévision, décision, fiscalité, évaluation) |

### TDR-05 — Lac d'analyse Parquet et DuckDB

| Champ | Contenu |
|---|---|
| Problème | la recherche ne doit ni charger la base de production ni lire des données non filtrées par T ; besoin de jointures as-of (PIT-08) |
| Alternatives | requêtes directes sur PostgreSQL ; ClickHouse ; Iceberg ou Delta (PIT-07) ; DuckLake 1.0 (PIT-08) ; lakeFS ou DVC (PIT-32) |
| Décision et raison | exports Parquet as-of nocturnes, DuckDB embarqué ; DuckLake réévalué plus tard |
| Pourquoi plus simple ne suffit pas | la recherche sur la base de production mélange charge, risque et fuite temporelle |
| Migration | nouveau composant |
| Exploitation | fichiers datés, rétention définie, copie vers le poste du laboratoire |
| Performance | largement suffisante à l'échelle d'un ménage |
| Coût | nul |
| Modes d'échec | export qui ne respecte pas l'as-of (test d'étanchéité) |
| Sortie | Parquet standard |

### TDR-06 — Recherche vectorielle et plein texte

| Champ | Contenu |
|---|---|
| Problème | Qdrant n'est utilisé que par les requêtes d'administration du knowledge-service, pas par le contexte de l'advisor, et coûte 768 Mo (`01` §2, §8) |
| Alternatives | Qdrant ; pgvector + `tsvector` ; index du moteur de graphe |
| Décision et raison | index vectoriel et plein texte du moteur de graphe retenu ; pgvector + `tsvector` si ce moteur n'en a pas ; Qdrant supprimé |
| Pourquoi plus simple ne suffit pas | c'est l'option la plus simple |
| Migration | ré-indexation des segments d'épisodes avec un modèle d'embedding versionné |
| Exploitation | ré-indexation = événement daté |
| Performance | quelques 10⁵ segments au plus |
| Coût | RAM libérée |
| Modes d'échec | qualité de récupération (mesurée sur les 60 questions de `04` §12) |
| Sortie | les embeddings sont stockés avec leur version, réindexables ailleurs |

### TDR-07 — Brut adressé par contenu, chaîne de hachage, ancrage

| Champ | Contenu |
|---|---|
| Problème | bruts écrasés ou non rejouables (`01` §3) ; aucune preuve d'antériorité des prévisions et décisions |
| Alternatives | blobs en base ; stockage objet auto-hébergé ; journaux transparents type Trillian ou Rekor (PIT-36) ; horodatage RFC 3161 (PIT-38) |
| Décision et raison | fichiers chiffrés (age) nommés par SHA-256 avec manifeste (PIT-34) ; chaîne de hachage des épisodes et prévisions (PIT-35) ; ancrage hebdomadaire OpenTimestamps, RFC 3161 en option |
| Pourquoi plus simple ne suffit pas | sans brut, pas de re-parsing ni de preuve ; sans ancrage, l'évaluation prospective n'est pas démontrable |
| Migration | nouveau ; capture des bruts encore disponibles (urgence de `08`) |
| Exploitation | vérification de la chaîne par un script maison ; copie hors site |
| Performance | négligeable |
| Coût | stockage de quelques Go |
| Modes d'échec | perte de la clé de chiffrement (deux copies hors ligne) |
| Sortie | fichiers et hachages standards |

### TDR-08 — Sauvegardes et restauration

| Champ | Contenu |
|---|---|
| Problème | aucune sauvegarde (`01` §17) |
| Alternatives | `pg_dump` nocturne ; pgBackRest ; WAL-G ; instantanés de l'hébergeur |
| Décision et raison | pgBackRest ou WAL-G : base hebdomadaire + archive WAL continue, chiffrées, hors site ; exercice de restauration automatisé chaque semaine (PIT-39) ; copie du brut |
| Pourquoi plus simple ne suffit pas | `pg_dump` seul donne un RPO de 24 h et n'est jamais testé ; un instantané chez le même hébergeur ne protège pas d'une perte du compte |
| Migration | aucune ; à faire en premier |
| Exploitation | alerte critique si l'archive WAL ou l'exercice échoue |
| Performance | négligeable |
| Coût | quelques euros de stockage |
| Modes d'échec | sauvegardes non restaurables (d'où l'exercice) |
| Sortie | formats PostgreSQL standards |

### TDR-09 — Secrets

| Champ | Contenu |
|---|---|
| Problème | secrets en variables d'environnement visibles par tous les processus ; jeton privé longtemps présent dans le conteneur web (`01` §13) |
| Alternatives | variables Dokploy ; Vault ou OpenBao ; Infisical ; SOPS + age (EX-25, EX-26) |
| Décision et raison | SOPS + age dans le dépôt de déploiement, secrets fichiers par service ; Vault surdimensionné |
| Pourquoi plus simple ne suffit pas | les variables d'environnement partagées exposent tout à chaque service |
| Migration | inventaire, rotation, découpage par service |
| Exploitation | rotation documentée, clés age hors ligne |
| Performance | sans objet |
| Coût | nul |
| Modes d'échec | perte de la clé age ; secret commité en clair (contrôle en CI) |
| Sortie | fichiers chiffrés standards |

### TDR-10 — Notifications

| Champ | Contenu |
|---|---|
| Problème | aucune notification d'investissement ; push PWA factice ; `ops-alerts` bascule son état avant l'envoi (`01` §10) |
| Alternatives | bot Discord avec interactions ; Telegram ; e-mail ; ntfy ; Pushover ; Web Push (EX-18 à EX-22) |
| Décision et raison | outbox PostgreSQL et routeur dans `jobs` ; webhooks Discord (P0, P1), Pushover ou ntfy (critique), Web Push VAPID chiffré (P2, approbations) ; `ops-alerts` fusionné |
| Pourquoi plus simple ne suffit pas | un webhook appelé directement perd les messages et ne sait ni budgéter ni dédoublonner |
| Migration | remplacement de `ops-alerts` et du push factice |
| Exploitation | file de l'outbox surveillée ; rotation des URL |
| Performance | quelques dizaines de messages par mois |
| Coût | nul ou quasi nul |
| Modes d'échec | URL de webhook fuitée (faux messages) ; fatigue d'alertes |
| Sortie | canaux interchangeables derrière le routeur |

### TDR-11 — Passerelle et modèles LLM

| Champ | Contenu |
|---|---|
| Problème | aucun timeout ni retry, aucune redaction, coûts mal enregistrés ; prompts versionnés à la main (clé et version), sans empreinte de contenu (`01` §6.2) |
| Alternatives | proxy LiteLLM ; SDK directs ; modèles locaux |
| Décision et raison | étendre `packages/ai` : zones de confiance, pseudonymisation, prompts versionnés dans git avec empreinte dans chaque épisode (PIT-33), sorties structurées, vérification des nombres, coût par appel, timeouts et retries via la politique de fournisseurs existante, API batch ; modèles épinglés (LLM-38, LLM-39) |
| Pourquoi plus simple ne suffit pas | l'état actuel facture sans tracer et envoie des libellés bancaires bruts |
| Migration | réécriture des appels du brief, du chat et du reclassement |
| Exploitation | changement de modèle = rupture d'évaluation explicite (`06` §3) |
| Performance | batch de nuit pour l'extraction |
| Coût | 7 à 15 $ par mois de socle, plus 10 à 60 $ selon les familles d'extraction actives (§12) |
| Modes d'échec | modèle retiré, injection de prompt, dérive de qualité (ablations, gold sets) |
| Sortie | deux fournisseurs, contrats de sortie typés |

### TDR-12 — Calcul scientifique et optimisation

| Champ | Contenu |
|---|---|
| Problème | aucun optimiseur, aucune prévision mesurable, aucune résolution d'identité probabiliste |
| Alternatives | cvxpy + HiGHS ; OR-Tools ; Gurobi (licence) ; Riskfolio ; cvxportfolio (GPL) (HH-12) |
| Décision et raison | cvxpy et HiGHS (programmes convexes et MILP), skfolio pour le banc de portefeuilles, arch et statsmodels pour la volatilité, Splink pour l'identité (KG-19), DuckDB, numpy et polars ; licences permissives |
| Pourquoi plus simple ne suffit pas | les heuristiques actuelles (allocation de contributions) ne savent ni arbitrer impôt, liquidité et risque, ni chiffrer une alternative |
| Migration | nouveau, dans le noyau |
| Exploitation | versions verrouillées, tests numériques de référence |
| Performance | problèmes de petite taille, résolus en secondes |
| Coût | nul |
| Modes d'échec | solutions en coin, instabilité numérique (régularisation, seuil de matérialité) |
| Sortie | formulations portables entre solveurs |

### TDR-13 — Exécution (différée)

| Champ | Contenu |
|---|---|
| Problème | préparer le satellite sans exposer le système principal |
| Alternatives | NautilusTrader épinglé (AR-04) ; client minimal pour le seul courtier retenu ; passerelle sur le VPS principal |
| Décision et raison | **décision reportée au niveau L4** ; principe arrêté : hôte séparé, seul détenteur des clés, tickets signés par passkey, double contrôle des limites (`07` §9–12) |
| Pourquoi plus simple ne suffit pas | une passerelle sur le VPS partagerait sa surface d'attaque avec le web public et les LLM |
| Migration | aucune avant autorisation écrite |
| Exploitation | IB Gateway (JVM, environ 0,5 à 1 Go), 2FA hebdomadaire, exercices de kill switch |
| Performance | quelques ordres par mois |
| Coût | un petit hôte de plus |
| Modes d'échec | doublons, statut inconnu, ré-authentification manquée |
| Sortie | le ledger d'intentions est indépendant de la bibliothèque d'exécution |

### TDR-14 — Redis

| Champ | Contenu |
|---|---|
| Problème | Redis porte aujourd'hui la file, des verrous, des limites de débit et des compteurs |
| Alternatives | le garder ; verrous consultatifs et compteurs dans PostgreSQL |
| Décision et raison | gardé pendant la migration ; supprimé si, la file migrée, il ne reste que des verrous et des compteurs |
| Pourquoi plus simple ne suffit pas | — (la suppression est l'option simple) |
| Migration | après TDR-03 |
| Exploitation | un service de moins |
| Performance | sans effet à cette échelle |
| Coût | 128 à 256 Mo libérés |
| Modes d'échec | limites de débit des fournisseurs mal portées (tests) |
| Sortie | réintroduction triviale |

## 15. Ruptures assumées

- **Supprimés** : knowledge-service et quant-service (fusionnés dans le noyau), Qdrant, miroir Neo4j actuel, `ops-alerts` (fusionné), Redis (option), les deux stores de recommandation et les trois concepts d'hypothèse, `strategy_lesson` et instantanés de calibration jamais relus, colonnes et tables mortes (`01` §16).
- **Réécrits** : schéma des faits (append-only), worker, moteur de stratégie (remplacé par le moteur de décision), Flash, notifications, pages `/investissements`, `/ia`, `/ia/memoire`.
- **Créés** : `/performance`, `/rapports`, `/theses`, `/decisions`, registre de prévisions, journal d'assertions, épisodes, ledger d'intentions.
- **Inchangé jusqu'à décision écrite du propriétaire** : le contrat qui interdit le passage d'ordres, les retraits, les transferts et tout chemin d'exécution caché (`docs/product.md`), ainsi que toute capacité d'exécution sur les investissements externes (`AGENTS.md`).

Ordre, parallèles, backfills et retours arrière : `08`.

## 16. Risques de l'architecture

| Risque | Probabilité | Parade |
|---|---|---|
| Complexité au-delà du temps d'un opérateur unique | moyenne | suppressions d'abord, composants derrière des portes, budget de complexité revu chaque trimestre |
| Bake-off défavorable à Neo4j sous 1,5 Go | moyenne | FalkorDB ou LadybugDB ; changelog neutre |
| Évaluation sans puissance (rien ne se prouve) | élevée | familles rapides (flux), canari, bras témoin, délais de décision annoncés à l'avance |
| Fausse précision du choix de politique | moyenne | regret minimal, seuil de matérialité, intervalles affichés |
| Bogue fiscal silencieux | moyenne | compilateur noté contre l'avis d'imposition, propriétés métamorphiques |
| Dépendance à un mainteneur unique (pg-boss, LadybugDB) | moyenne | sorties documentées |
| Dérive des LLM (retraits, prix, comportement) | élevée | épinglage, évaluation par modèle, ruptures explicites |
| Point unique PostgreSQL | faible | PITR, exercice hebdomadaire |
| Glissement vers l'exécution | faible à moyenne | contrat inchangé, portes L4 et L5, hôte séparé |
