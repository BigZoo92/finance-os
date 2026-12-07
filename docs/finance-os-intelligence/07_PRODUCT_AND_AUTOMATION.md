# 07 — Produit, notifications et préparation à l'automatisation

> **Étude Finance-OS Intelligence** · 2026-10-10 · commit `8dc6ebe` · statut : **étude — proposition, pas un contrat durable**. Tout ce document est **[PROPOSED]** ; les constats sur l'existant renvoient à `01`. Renvois `XX-nn` vers `02_RESEARCH_LEDGER.md`. **Aucune exécution réelle n'est proposée sans autorisation explicite du propriétaire** ; le contrat actuel reste en vigueur : `docs/product.md` interdit notamment « order placement, trading, withdrawal, transfer » et tout chemin d'exécution caché, et `AGENTS.md` interdit toute capacité d'exécution sur les investissements externes.

## 0. Un seul système de décision, cinq surfaces

Le produit n'est pas une collection de pages. Il a **une seule source** : le `DecisionEpisode` immuable produit par le moteur (`05` §10, `06` §6). Toutes les surfaces le **lisent** ; aucune ne calcule de décision.

```mermaid
flowchart LR
  ENG["Moteur de décision<br/>cycle mensuel ou Flash"] --> EP[("DecisionEpisode<br/>immuable")]
  EP --> INV["Page Investissements<br/>quoi, combien, où, quand"]
  EP --> FL["Flash<br/>changement d'état important"]
  EP --> MR["Rapport mensuel<br/>court et honnête"]
  EP --> OUT[("Outbox PostgreSQL")]
  OUT --> NR["Routeur de notifications"]
  NR --> DC["Discord<br/>finance-flash, finance-monthly, finance-system"]
  NR --> CR["Canal critique<br/>Pushover ou ntfy"]
  NR --> WP["Web Push chiffré<br/>(approbations futures)"]
  EP --> PERF["Page Performance<br/>auto-évaluation"]
  OWN["Propriétaire"] -->|"exécute, ou non"| REC["Réconciliation<br/>relevés, imports, saisie"]
  REC --> EVAL["Évaluation<br/>06"]
  EVAL --> PERF
```

**Règles transverses.**
- Une recommandation affichée, notifiée ou racontée porte l'identifiant de son épisode ; un texte de notification ne contient **jamais** une information absente de l'application.
- `HOLD`, `WAIT` et `ABSTAIN` sont des réponses de premier rang, présentées avec la même clarté qu'un achat.
- Aucune surface ne permet d'exécuter depuis une notification (AR-17, EX-19).
- Le mode démo sert toutes les surfaces depuis des fixtures déterministes, sans fournisseur, sans base et sans envoi de notification (§14).

## 1. Parcours du propriétaire

**Le mois type.**

```mermaid
sequenceDiagram
  participant S as Planificateur durable
  participant E as Moteur
  participant N as Narrateur LLM
  participant A as Application
  participant D as Discord
  participant O as Propriétaire
  participant R as Réconciliation
  S->>E: cycle mensuel (1er jour ouvré, 07:30 Paris, ou à la détection du salaire)
  E->>E: état as-of, liquidité, politique, routage, candidats, porte de risque
  E->>A: DecisionEpisode publié
  E->>N: faits calculés seulement
  N->>A: texte vérifié (chaque nombre contrôlé)
  A->>D: résumé sans montants (finance-monthly)
  O->>A: lit la page Investissements (2 minutes)
  O->>O: passe les ordres chez Trade Republic et IBKR
  O->>A: « J'ai exécuté » (prix, quantité) ou « Je ne suis pas »
  R->>A: détection automatique (Flex IBKR, imports) et rapprochement
  A->>E: OwnerResponse rattachée à l'épisode
```

**Un Flash.** Un déclencheur déterministe ou un EVAN suffisant (`05` §10.7) produit un épisode anticipé ; le propriétaire reçoit un message court sans montant ; il ouvre l'application ; l'action, le délai et le coût de l'inaction y sont détaillés ; il exécute lui-même ou ignore ; dans les deux cas, la valeur du Flash est mesurée à 30 et 90 jours contre « ignorer l'alerte » (`06` §10).

**La revue annuelle de politique.** Une fois par an, ou après un événement de vie (naissance, achat immobilier, changement de revenu), le propriétaire revoit objectifs, tolérance au risque, tampon et politique P0 ; la nouvelle politique est une version datée, et les épisodes futurs la citent.

## 2. Page Investissements : la décision d'abord

La page actuelle `/investissements` montre un portefeuille sans recommandation, et le plan vit sur `/ia` sans confiance ni invalidation (`01` §12). La cible inverse l'ordre : **la décision d'abord, le portefeuille ensuite**.

```text
+--------------------------------------------------------------------------+
| INVESTISSEMENTS · décision du 2026-11-02 · prochaine revue le 2026-12-01 |
| > Versez 800 EUR dans le PEA. Rien d'autre à faire ce mois-ci.           |
|   Qualité des données 92 % · Aucun avantage prédictif démontré (Perf.)   |
+--------------------------------------------------------------------------+
| CAPITAL  2 400 EUR investissables · 9 600 EUR gardés en tampon (4 mois)  |
+--------------------------------------------------------------------------+
| PEA · Trade Republic · exécution manuelle                                |
|   BUY  800 EUR  ETF monde éligible PEA · limite <= +1 % · avant le 08/11 |
|        [Voir le détail]  [J'ai exécuté]  [Je ne suis pas]                |
| CTO · IBKR                                                               |
|   HOLD  toutes les lignes dans leurs bandes                              |
| CRYPTO · Binance (sortie seulement)                                      |
|   MOVE  1 200 USDT -> plateforme autorisée MiCA · avant le 15/12         |
| LIVRETS                                                                  |
|   PARK  3 000 EUR -> LEP (si éligible)                                   |
| ASSURANCE-VIE · PER                                                      |
|   ABSTAIN  taux du fonds euros non vérifié depuis 14 mois -> importer    |
+--------------------------------------------------------------------------+
| Risque · Thèses · Expositions réelles · Qualité des données · Provenance |
| Portefeuille détaillé (positions, lots, P&L) plus bas                    |
+--------------------------------------------------------------------------+
```

| Bloc | Contenu | Source | Règle d'affichage |
|---|---|---|---|
| **Verdict** | une phrase : ce qu'il faut faire ce mois-ci, ou « rien » | `headline` (`05` §12) | toujours présent ; « rien à faire » est un verdict |
| **Capital** | investissable, tampon conservé et pourquoi | étape 1 de `05` §10.2 | le tampon est justifié en mois de dépenses et objectifs proches |
| **Comptes** | une carte par enveloppe et plateforme, actions triées par urgence | `accounts[]` | le mode d'exécution (manuel, paper, API) est toujours visible |
| **Ce qui n'est pas recommandé** | meilleures alternatives rejetées avec leur ΔCE net | `alternativesRejected` | montre pourquoi « attendre » ou « conserver » gagne |
| **Risque** | volatilité, CVaR, drawdown contre tolérance, concentrations | `risk` | intervalles, jamais un chiffre seul |
| **Expositions réelles** | pays, secteurs, devises, émetteurs par transparence | graphe (`04` §13) | daté, avec part de couverture des données |
| **Thèses** | thèses actives, état des prédicats d'invalidation | `theses[]` | une thèse « fragilisée » est signalée avant d'être invalidée |
| **Qualité des données** | score, sources périmées, abstentions | `dataQuality` | une donnée périmée est nommée, avec l'action pour la corriger |
| **Provenance** | instantanés de données, de graphe, versions | `provenance` | repliée par défaut |
| **Portefeuille** | positions, lots, P&L réalisé et latent, frais | ledger | sous la décision, plus au-dessus |

**Réponse du propriétaire.** Chaque action porte deux boutons : « J'ai exécuté » (prix, quantité, date ; pré-rempli par la réconciliation si disponible) et « Je ne suis pas » (motif facultatif en liste fermée : désaccord, liquidité, oubli, autre). Ces réponses alimentent l'attribution comportementale (`06` §8) sans jamais modifier la recommandation passée.

## 3. Détail d'une recommandation

Chaque recommandation répond, dans cet ordre, aux questions du propriétaire :

| Question | Champ du contrat (`05` §11) | Exemple de rendu |
|---|---|---|
| Quoi ? | `action`, `instrument` | « Acheter l'ETF monde éligible PEA (ISIN) » |
| Combien ? | `amount`, `sizing` | « 800 € ; le poids passe de 46,9 % à 49,0 % (bordure de bande) » |
| Où ? | `wrapper`, `venue` | « PEA chez Trade Republic, exécution manuelle » |
| Quand ? | `timing` | « avant le 2026-11-08 » ou « après la réunion BCE du 2026-12-17 » |
| À quel prix ? | `priceGuard` | « limite ≤ 1 % au-dessus du dernier cours (référence datée) » |
| Pourquoi ? | `rationale.attribution` | décomposition en euros d'équivalent certain : politique, localisation, liquidité, thèse |
| Qu'est-ce qui la rendrait fausse ? | `invalidation`, `risks` | prédicats évalués chaque jour, état actuel affiché |
| Avec quelle confiance ? | `confidence` | probabilité calibrée **seulement** si la classe est mesurée ; sinon « sans objet » et intervalles |
| Quelles alternatives ? | `alternativesRejected` | « tout vendre : impôt ≈ 1 250 €, gain insuffisant » |
| Quel coût, quel impôt ? | `expectedImpact`, fiscalité | frais, impôt déclenché, perte d'antériorité PEA |
| Les données sont-elles fiables ? | `dataQuality` | score, sources périmées |
| Quand la revoir ? | `reviewAt` | date, ou événement |
| D'où vient-elle ? | `provenance`, `episodeId` | lien vers l'épisode rejouable |

**Règles d'honnêteté.** Pas de « confiance 82 % » décorative : un pourcentage n'apparaît que s'il est calibré (`06` §7). Les montants sont en euros, avec la date du taux de change. Le texte narré est vérifié nombre par nombre contre l'épisode ; en cas d'échec de vérification, la page affiche le gabarit déterministe sans texte LLM.

## 4. Vue d'une thèse

| Zone | Contenu |
|---|---|
| En-tête | énoncé testable, horizon, statut (`ACTIVE`, `WEAKENED`, `INVALIDATED`, `EXPIRED`, `RESOLVED`), date de revue |
| Distribution attendue | prévision citée du registre, avec intervalles et référence M0 |
| Hypothèses | chacune liée à des assertions du graphe, avec leur statut épistémique |
| Pour / contre | preuves par groupes indépendants, sources et dates de disponibilité |
| Invalidation | prédicats machine, valeur courante, distance au seuil |
| Catalyseurs | événements datés à venir |
| Positions liées | lignes et montants concernés |
| Historique | changements de statut, critiques reçues, épisodes qui l'ont utilisée |

Une thèse n'est jamais « confirmée » par une hausse de prix ni invalidée par une baisse seule (`05` §10.6). Son issue est classée par règles (`06` §8), pas par un LLM.

## 5. Flash : un changement d'état qui justifie d'agir avant le prochain cycle

Aujourd'hui, Flash est un placeholder (`01` §10). La cible suit `05` §10.7 ; cette section en décrit le produit. **Un Flash = un changement de la décision**, pas un mouvement de marché : il naît quand la sortie de la fonction de décision change, et il dit quels faits l'ont fait basculer et à quelle condition elle reviendrait en arrière (WC-11). Ses générateurs primaires sont des **changements d'état** détectés par le graphe : plateforme, jeton, éligibilité, loi, taux, échéance.

**Classes de Flash.**

| Classe | Déclencheur | Actions typiques | Délai de réflexion |
|---|---|---|---|
| `RISK` | limite de concentration, budget de risque, drawdown au-delà de la tolérance | `REDUCE`, `DE_RISK` (en `REVIEW`), `REBALANCE` | aucun |
| `LIQUIDITY` | dépense imprévue, baisse de revenu, objectif avancé | `RAISE_CASH`, report d'un achat | aucun |
| `REGULATORY` | plateforme radiée, stablecoin non autorisé, perte d'éligibilité, règle expirée | `MOVE`, `SELL`, `REVIEW` | aucun |
| `PLATFORM` | retraits suspendus, incident de courtier, dépeg d'un stablecoin détenu | `MOVE`, `SELL`, `HOLD` motivé | aucun |
| `THESIS` | prédicat d'invalidation vérifié | `REDUCE`, `SELL`, annulation d'un achat prévu | 24 h si aucun risque de perte rapide |
| `CANCEL` | une information nouvelle rend caduque une recommandation en cours | « ne faites pas ce qui était prévu » | aucun |
| `SURPLUS` | excédent déployable détecté (WC-07), apport bloqué qui redevient possible | `CONTRIBUTE`, `PARK`, `BUY` routé par la politique | 24 h |
| `OPPORTUNITY` (satellite seulement) | EVAN > seuil **et** compétence démontrée des prévisions qui y contribuent | `BUY`, `ADD` dans le satellite | 24 h obligatoire |

Au démarrage, la classe `OPPORTUNITY` est **vide par construction** : aucune prévision n'a de compétence démontrée (`05` §6), et elle ne concerne de toute façon que le satellite. Dans le cœur, un Flash d'achat ne naît que d'une règle, par la classe `SURPLUS`, jamais d'une intuition de marché.

**Cycle de vie.**

```mermaid
stateDiagram-v2
  [*] --> Detected: déclencheur
  Detected --> Evaluated: cycle anticipé du moteur
  Evaluated --> Suppressed: ΔCE sous le seuil, budget épuisé, doublon ou cooldown
  Evaluated --> Emitted: épisode publié
  Emitted --> Acknowledged: propriétaire a lu
  Acknowledged --> Acted: exécution réconciliée
  Acknowledged --> Ignored: refus déclaré
  Emitted --> Expired: délai dépassé
  Acted --> Scored: 30 et 90 jours
  Ignored --> Scored: 30 et 90 jours
  Expired --> Scored: 30 et 90 jours
  Suppressed --> Scored: valeur de la suppression mesurée aussi
  Scored --> [*]
```

**Gabarit d'un Flash dans l'application.**
- Titre : action, compte, montant (« Réduire de 2 100 € la ligne X du CTO »).
- Pourquoi maintenant : le déclencheur, en une phrase, avec la donnée et sa date.
- Ce qui a fait basculer la décision : l'ensemble minimal de faits, et la condition de retour (« redevient HOLD si la poche perd 1,3 % »).
- Que faire : les étapes concrètes, le prix limite et le délai.
- Si vous ne faites rien : le coût estimé de l'inaction, avec son intervalle.
- Ce qui rendrait cette alerte fausse : prédicats et données sensibles.
- Confiance : calibrée ou « sans objet » (règle).
- Lien vers l'épisode.

**Discipline d'attention.** Plafond de 2 à 4 Flash par mois hors classes `REGULATORY`, `PLATFORM` et `LIQUIDITY`, avec une cible en régime d'au plus 1 par mois (test de rejeu ci-dessous) ; déduplication par (actif, thèse, sens) ; cooldown et hystérésis ; heures calmes de 22 h à 7 h 30 sauf risque de perte rapide ; aucun Flash pour un mouvement de marché seul (AR-17, EX-22). Un Flash supprimé est journalisé et noté comme les autres, pour mesurer le coût de la discipline.

**Mesure.** Chaque classe est comparée à « ignorer l'alerte » à 30 et 90 jours, nette de coûts et d'impôts ; après 30 occurrences sans valeur nette positive, la classe probabiliste est coupée ; les classes déterministes sont revues (seuils) mais pas supprimées, car elles protègent d'un risque de queue (`06` §16). **Test d'avant lancement** : rejouer 24 mois de données ; cible au plus 1 Flash par mois et moins de 10 % de Flash renversés sous 7 jours (sinon l'hystérésis est trop faible et la décision « bat »).

## 6. Rapport mensuel : court et honnête

**Forme.** Une page lisible en trois minutes, plus des annexes. Le contenu est calculé ; le LLM ne fait que rédiger à partir des faits, et chaque nombre est vérifié. Livraison : page `/rapports/AAAA-MM` dans l'application, résumé sans montant sur `#finance-monthly`.

> **Exemple illustratif, chiffres fictifs**, daté d'une année après la mise en service pour être compatible avec la feuille de route (aucune promotion n'est possible avant la phase 4 de `08`) : il montre la forme et le ton attendus, pas un résultat.

```text
RAPPORT DE NOVEMBRE 2027 · épisode 0193… · données au 2027-11-30

1. VERDICT
   Rien d'urgent. Un apport PEA à faire et un versement PER à décider avant le 31/12.

2. ACTIONS
   Ce mois-ci : PEA BUY 800 EUR (avant le 08/12) · PER : décision avant le 31/12.
   Le mois dernier : 3 recommandations, 2 suivies, 1 non suivie (liquidité).

3. PATRIMOINE
   Variation : apports +1 200 · marché +640 · change -90 · frais -4 · impôts 0.
   Rendement pondéré par le temps 1,9 % · rendement de l'argent investi 1,7 %.

4. CONTRE LES RÉFÉRENCES (12 mois, après frais et impôts estimés)
   Politique P0 : -0,2 pt [-1,1 ; +0,7] · Routine passive B0 : +0,4 pt [-0,6 ; +1,4]
   ACWI : -1,8 pt · Livret A : +4,1 pt · Inflation : +5,0 pt
   Lecture : aucune différence significative avec la politique.

5. CE QUE FINANCE-OS A BIEN OU MAL FAIT
   Prévisions de volatilité : meilleures que la référence implicite (QLIKE -6 %, preuve suffisante).
   Prévisions de rendement (univers de recherche) : aucune compétence démontrée (n = 84 issues).
   Flash : 1 émis (REGULATORY), 2 supprimés ; valeur non encore mesurable.
   Erreur du mois : un prix périmé a bloqué un apport pendant 3 jours.

6. RISQUES, THÈSES, RÈGLES
   Thèse d'état « USDC reste un EMT autorisé, plateforme autorisée » : intacte (vérifiée le 28/11).
   À surveiller : adoption définitive de la loi de finances 2028 (fin décembre) ·
   révision du Livret A (01/02/2028).

7. QUALITÉ DES DONNÉES ET INCIDENTS
   92 % · source périmée : fonds euros · 0 incident de réconciliation.

8. CHANGEMENTS DU SYSTÈME
   Challenger « volatilité combinée » promu le 14/11 (e = 31). Aucun rollback.

9. PRÉDICTIONS
   Notées ce mois-ci : 7 prédictions d'octobre, score de Brier 0,19 contre 0,23 pour
   la prévision naïve. Pour décembre (ancrées le 2027-11-30) : dépenses essentielles
   entre 2 100 et 2 600 EUR (80 %) · aucun Flash de risque (85 %) · tampon toujours
   au-dessus de 4 mois (90 %) · …
```

**Prédictions pré-enregistrées** (WC-12). Chaque lettre contient 5 à 10 prédictions falsifiables (flux, échelle de liquidité, nombre de Flash, fourchette de patrimoine conditionnelle), horodatées et ancrées, puis notées dans la lettre suivante contre une prévision naïve. Elles transforment le rapport en instrument de calibration ; trois lettres consécutives qui ne battent pas la prévision naïve imposent de revoir les modèles de flux.

**Règles d'honnêteté.** Les écarts aux références sont donnés avec intervalle et lecture explicite (« pas de différence significative ») ; le rapport dit ce que Finance-OS a mal fait avant d'en tirer une conclusion ; la chance n'est jamais présentée comme une compétence (`06` §8) ; aucune métrique flatteuse sans sa référence ; la section 5 commence par « aucun avantage démontré » tant que la preuve manque.

## 7. Page Performance : l'auto-évaluation

| Panneau | Question | Contenu | Source |
|---|---|---|---|
| Statut d'avantage | « Finance-OS a-t-il un avantage ? » | statut par domaine (volatilité, rendements actions, crypto, décisions, Flash) ; défaut : « aucun avantage démontré » | `06` §16 |
| Calibration | « Quand il dit 70 %, a-t-il raison 70 % du temps ? » | diagrammes CORP avec bandes, MCB/DSC, histogrammes PIT, taille des classes | `06` §7 |
| Prévisions | « Bat-il la référence ? » | scores relatifs à M0, e-processus en cours, temps restant pour conclure | `06` §12 |
| Décisions | « Ses décisions valent-elles mieux que la politique ? » | réel, P0, B0, « tout suivi », écarts avec intervalles | `06` §10 |
| Attribution | « D'où vient la valeur ? » | politique, sélection, taille, moment, exécution, impôt, comportement, chance | `06` §8 |
| Flash | « Les alertes servent-elles ? » | valeur contre « ignorer » par classe, taux de suppression | §5 |
| Ablations | « Quelle couche est utile ? » | sans LLM, sans graphe, sans news, sans régimes | `06` §11 |
| Registre des essais | « Combien d'essais pour ce résultat ? » | N, Deflated Sharpe, PBO | `06` §2 |
| Dégradation | « Se dégrade-t-il ? » | CUSUM, dérive des scores, rollbacks | `06` §13 |
| À désactiver | « Que faut-il couper ? » | composants sans valeur au terme de leur délai | `06` §11 |

## 8. Notifications et Discord

**Niveaux de confidentialité.** Discord chiffre en transit et au repos, sans chiffrement de bout en bout ; un prestataire a déjà fuité des données en 2025 (EX-20). Les messages sont donc classés :

| Niveau | Contenu autorisé | Canaux |
|---|---|---|
| **P0** système | santé, fraîcheur des données, versions, incidents techniques, sans donnée personnelle | Discord, application |
| **P1** décision sans montant | type d'action, enveloppe, classe d'actif, délai, sévérité, identifiant court d'épisode | Discord, Pushover/ntfy, application |
| **P2** financier précis | montants, soldes, positions nommées, prix, lots, impôts | **application et Web Push chiffré seulement** |

Le passage de Discord en P2 est une **décision du propriétaire** (désactivé par défaut).

**Canaux.**

| Canal | Contenu | Niveau | Volume visé |
|---|---|---|---|
| `#finance-flash` | Flash émis, rappels de délai, annulations | P1 | plafond de 2 à 4 par mois hors réglementaire, plateforme et liquidité ; cible ≤ 1 |
| `#finance-monthly` | résumé du rapport mensuel, lien | P1 | 1 par mois |
| `#finance-system` | santé, fraîcheur, sauvegardes, réconciliation, pollution du graphe, promotions et rollbacks de modèles, budget LLM, événements du kill switch | P0 | digest quotidien, alerte immédiate seulement si action requise |
| Critique (Pushover priorité 2 ou ntfy auto-hébergé) | kill switch déclenché, incident de plateforme sur un actif détenu, risque de perte rapide, échec de sauvegarde | P1 | rare, acquittement exigé |
| Web Push (application installée) | approbations futures, Flash détaillé | P2 chiffré (RFC 8291) | à la demande |

**Exemples.**

```text
#finance-flash
[FLASH · RÉGLEMENTAIRE · CRYPTO] Sortie à organiser : un stablecoin détenu n'est plus
autorisé dans l'UE. À faire avant le 15/12. Détail dans Finance-OS (épisode 0192-7c).

#finance-monthly
[RAPPORT · NOVEMBRE 2026] Rien d'urgent. 2 actions ce mois-ci (PEA, crypto).
Aucun avantage prédictif démontré sur les rendements. Rapport complet dans Finance-OS.

#finance-system
[DIGEST · 2026-11-03] Données 92 % (fonds euros périmé) · sauvegarde OK, restauration
testée le 01/11 · projection du graphe OK (0 violation) · 1 challenger en shadow (J+41).
```

**Fonctionnement du routeur.**
- **Outbox** PostgreSQL écrite dans la même transaction que l'épisode (EX-23) ; relais au moins une fois ; clé d'idempotence par (épisode, canal) ; l'identifiant du message renvoyé par Discord (`wait=true`) est stocké (EX-18).
- **Retries** avec `retry_after` et backoff borné ; l'état « envoyé » n'est basculé **qu'après succès**, contrairement à `ops-alerts` aujourd'hui (`01` §10).
- **Webhooks seulement** : pas de bot ni d'interactions Discord. Les boutons exigeraient un endpoint public signé et ne lieraient le clic à aucun contenu d'ordre (EX-19).
- **URL de webhook = secret porteur** : stockée comme secret, rotation documentée ; une URL fuitée permettrait de forger un faux Flash « SELL » (EX-18). Parade : chaque message renvoie à l'application, qui fait foi, et cite un identifiant d'épisode vérifiable.
- **Budgets et heures calmes** appliqués par le routeur, pas par chaque producteur.
- **Aucun lien d'action** dans une notification : pas de lien d'approbation, pas de lien qui pré-remplit un ordre. On ouvre l'application soi-même (protection contre l'hameçonnage).

## 9. Préparer l'automatisation sans exécuter

**Principe.** Le moteur produit des **propositions d'ordre**, jamais des ordres. Le chemin d'ordre n'existe que dans une **passerelle d'exécution isolée**, construite et éprouvée d'abord sur un compte paper. Aujourd'hui, le contrat du dépôt interdit tout code de passage d'ordre : les niveaux L0 à L3 le respectent ; le niveau L4 (paper) exige une autorisation écrite du propriétaire limitée au paper ; le niveau L5 (argent réel) en exige une seconde (`06` §17).

```mermaid
sequenceDiagram
  participant E as Moteur de décision
  participant L as Ledger d'intentions
  participant G as Porte de risque
  participant O as Propriétaire et passkey
  participant X as Passerelle d'exécution
  participant B as Courtier, compte paper d'abord
  participant R as Réconciliation
  E->>L: OrderProposal, hash canonique
  L->>G: contrôles pré-trade
  G-->>L: accepté ou rejeté avec motif
  L->>O: approbation demandée dans l'application
  O->>L: assertion WebAuthn sur le hash de l'ordre
  X->>L: interroge l'API en sortie seulement et récupère l'ordre approuvé et signé
  X->>X: re-vérification indépendante des limites et de la signature
  X->>B: ordre limite, référence = identifiant de proposition
  B-->>X: accusé et exécutions
  X->>L: statuts et fills
  R->>B: relevé indépendant de fin de journée (Flex)
  R->>L: rapprochement, tout écart déclenche alerte et disjoncteur
```

**Ledger d'intentions et idempotence.** Chaque proposition suit un automate : `PROPOSED` → `RISK_REJECTED` ou `AWAITING_APPROVAL` → `EXPIRED` ou `APPROVED` → `SUBMITTING` → `SUBMITTED` → `PARTIALLY_FILLED` → `FILLED`, `CANCELLED` ou `REJECTED`. Un timeout ou une erreur 5xx place l'ordre en `UNKNOWN` : **aucune nouvelle soumission** tant que l'état n'est pas établi auprès du courtier (ordres ouverts et exécutions par référence). L'idempotence est tenue par Finance-OS, car un identifiant client n'est unique que parmi les ordres ouverts chez certaines plateformes (EX-07).

**Isolation de la passerelle.**
- **Hôte séparé** et minimal, **seul** détenteur des clés de trading, montées en secrets fichiers (EX-25, EX-26) ; il n'accepte que des tickets signés par passkey sur le hash canonique de l'ordre. Le VPS principal (web public, API, LLM) peut être entièrement compromis sans jamais pouvoir trader (WC-14). Test : depuis un shell root sur le VPS principal, obtenir une exécution sur le compte paper doit être impossible.
- Aucun port exposé : la passerelle **tire** les ordres approuvés en interrogeant l'API du VPS principal en sortie seulement, sans accès à PostgreSQL ; sortie réseau limitée à cette API et aux endpoints du courtier ; dépendances minimales et épinglées ; aucun SDK LLM.
- IBKR : utilisateur API dédié, car une seule session est permise par identifiant (EX-01) ; option « Read Only API » conservée jusqu'au canary (EX-02) ; ré-authentification hebdomadaire planifiée.
- Clés crypto : Ed25519, restreintes à l'IP de l'**hôte d'exécution** (jamais à celle du VPS principal), **sans permission de retrait** (EX-08), et seulement sur une plateforme autorisée (RG-02).
- Candidat technique pour la passerelle : NautilusTrader en version épinglée, ou un client minimal écrit pour le seul courtier retenu (AR-04) ; décision reportée au niveau L4.

**Automatisation sans code d'ordre.** Si la plateforme du PEA propose un plan d'investissement programmé (à vérifier), la routine d'apport peut y être déléguée : Finance-OS recommande le montant mensuel, la plateforme exécute. C'est la forme d'automatisation la plus sûre, et elle est compatible avec le contrat actuel.

**L'autonomie commence par la trésorerie** (WC-15). Avant tout ordre de marché, la chaîne gouvernée (proposition, porte de risque, approbation, exécution, réconciliation) peut être éprouvée sur des virements entre comptes du propriétaire (excédent vers le LEP ou le Livret A, apport vers le courtier) par initiation de paiement DSP2, si l'agrégateur la propose (non vérifié) : bénéficiaires en liste blanche, authentification forte de la banque à chaque virement, aucun risque de marché. Test préalable : trois mois de tickets manuels ; si le délai entre décision et exécution reste sous 2 jours, automatiser n'apporte rien.

**Dimensionnement réaliste.** Le cœur produit de l'ordre de 10 ordres par an ; une passerelle IBKR impose une JVM (environ 0,5 à 1 Go) et une 2FA hebdomadaire (EX-02). Les tickets d'exécution humaine et la réconciliation suffisent donc au cœur ; la passerelle ne se justifie que pour le satellite, et seulement après ses premières preuves.

## 10. Contrôles pré-trade

Gabarit inspiré de la règle SEC 15c3-5 et de RTS 6 (EX-12, EX-13), appliqué deux fois : par la porte de risque et par la passerelle, avec des configurations indépendantes.

| Contrôle | Règle | Source |
|---|---|---|
| Collar de prix | limite à ±1 % d'un cours de référence de moins de 15 minutes pour un ETF liquide ; ±2 % pour la crypto | EX-13 |
| Valeur maximale par ordre | canary : 100 à 250 € ; puis doublement par palier après revue | EX-13 art. 8 |
| Notionnel quotidien et mensuel | plafond absolu et part du compte | EX-12 |
| Fréquence | nombre d'ordres par jour et messages par seconde bornés | EX-13 |
| Doublons | même instrument, même sens, montant voisin dans une fenêtre ⇒ rejet | EX-12 |
| Univers | liste blanche d'instruments (KID, éligibilité PEA, UCITS) ; ni dérivés, ni levier, ni vente à découvert | EX-06 |
| Plateforme | autorisation vérifiée depuis moins de 7 jours ; plateforme radiée en sortie seulement | RG-01, RG-02 |
| Calendrier | marché ouvert ; pas de demi-séance pour un ordre non urgent | EX-28 |
| Liquidité | cash disponible sans marge ; tampon du ménage préservé | `05` §10.2 |
| Messages du courtier | toute réponse hors liste blanche ⇒ rejet et alerte ; jamais de confirmation automatique | EX-03 |
| Disjoncteur | désactivation après N exécutions ou une perte journalière ; réactivation humaine | EX-13 art. 15 |
| Retraits et transferts | **impossibles** : aucune clé n'a cette permission | EX-08 |

## 11. Approbation par passkey

- **Où** : dans l'application seulement, après authentification. Discord et Pushover n'approuvent rien ; Web Push signale seulement qu'une approbation attend.
- **Ce que voit le propriétaire** : compte, plateforme, instrument (nom et ISIN), sens, quantité, prix limite, notionnel maximal, validité, coût et impôt estimés, contrôles passés, épisode d'origine, écart éventuel avec la recommandation.
- **Ce qui est signé** : une assertion WebAuthn avec vérification de l'utilisateur obligatoire, sur un challenge = SHA-256 de l'ordre canonique, d'un nonce et d'une expiration, calculé côté serveur à partir de la proposition stockée (EX-24). La passerelle vérifie de nouveau la signature avec la clé publique enregistrée.
- **Règles** : expiration en 10 minutes ; une approbation = un ordre ; toute modification crée une nouvelle proposition ; pas d'approbation groupée avant L6.
- **Limite connue** : l'authentificateur n'affiche pas l'ordre ; une interface compromise pourrait montrer un ordre et en faire signer un autre. Parade : au-delà d'un seuil, une confirmation hors bande chiffrée (Web Push) récapitule l'ordre réellement reçu par la passerelle, avec une fenêtre d'annulation.
- **Récupération** : deux passkeys enregistrées ; aucun repli par SMS ni par e-mail.

## 12. Kill switch, disjoncteurs et incidents

**États** : `ARMED` (normal) → `TRIPPED` (aucune soumission, ordres ouverts annulés, passerelle arrêtée) → `RECOVERY` (réconciliation complète) → `ARMED` par réactivation humaine avec passkey. **Arrêter** doit être facile (bouton dans l'application sans passkey, commande sur le VPS, variable d'environnement) ; **redémarrer** exige une personne et une passkey (EX-13 art. 15).

**Déclencheurs automatiques** : perte journalière ou drawdown au-delà de la limite ; N exécutions ; écart de réconciliation ; statut `UNKNOWN` non résolu après N minutes ; prix de référence périmés ; taux d'erreur du courtier ; **absence de battement de cœur** de la porte de risque (la passerelle refuse alors tout ordre) ; changement de configuration non signé.

**Actions** : bloquer les soumissions ; annuler les ordres ouverts (`reqGlobalCancel` chez IBKR, EX-02) ; arrêter la passerelle et désactiver les clés ; alerte critique ; post-mortem calculé (`06` §14). Exercice mensuel chronométré : moins de 60 secondes du déclenchement à l'annulation (`06` §17).

| Incident | Première action | Ensuite |
|---|---|---|
| Courtier indisponible | `TRIPPED`, aucune nouvelle soumission | réconciliation au retour, aucune resoumission aveugle |
| Ordre en double | annuler l'excédent, `TRIPPED` | post-mortem, test de non-régression |
| Statut inconnu | interroger ordres ouverts et exécutions | `TRIPPED` si non résolu dans le délai |
| Données corrompues ou périmées | `ABSTAIN` sur les décisions dépendantes | correction, rejeu des épisodes concernés |
| Régression de modèle | rollback automatique (`06` §12) | shadow inversé |
| Compromission suspectée du VPS | **révoquer les clés chez le courtier d'abord** | enquête, rotation de tous les secrets |
| URL de webhook Discord fuitée | rotation de l'URL | audit des messages émis |
| Passkey perdue | seconde passkey | ré-enrôlement, révocation de l'ancienne |

## 13. Autonomie par compte

Les preuves exigées pour chaque niveau sont dans `06` §17. Le tableau dit jusqu'où chaque compte **peut** aller.

| Compte | Aujourd'hui | Compatible avec le contrat actuel | Avec autorisation écrite (paper) | Avec autorisation écrite (argent réel) | Raison |
|---|---|---|---|---|---|
| PEA · Trade Republic (cœur) | aucune intégration | L2 : conseil et ticket d'ordre prêt à saisir ; L3 simulé | — | — | aucune API officielle ; bibliothèques privées révocables refusées (EX-10) |
| CTO · IBKR (cœur) | lecture Flex | L2–L3 : tickets humains et réconciliation | — | hors périmètre ; L7 (politiques mécaniques seulement) exigerait une **autorisation écrite distincte**, après les preuves du satellite | ~10 ordres par an : la passerelle ne se justifie pas pour le cœur seul |
| CTO · IBKR (satellite) | — | L3 simulé | L4 paper | L5 puis L6, par la seconde autorisation écrite | API officielle, paper, `whatIf`, annulation globale (EX-01 à EX-05) |
| Crypto (cœur) | lecture Binance, plateforme radiée | L2, Binance en sortie humaine seulement | — | — | la poche crypto du cœur reste humaine (EX-09, RG-02) |
| Crypto (satellite, si retenu) | — | L3 simulé | L4 démo sur une plateforme autorisée | L5–L6 après choix de la plateforme, par la seconde autorisation écrite | EX-08, RG-02 |
| Livrets, assurance-vie, PER | soldes | L2 : virements et versements humains | — | virements DSP2 entre comptes du propriétaire, en liste blanche, avec authentification forte (WC-15), sur **autorisation écrite distincte** (le contrat interdit aussi les transferts) | pas d'API d'ordre ; initiation de paiement à vérifier |

Une proposition issue d'un LLM ne dépasse jamais L2 ; aucune exécution réelle non supervisée sans autorisation explicite du propriétaire.

## 14. Mode démo

Toutes les surfaces (page Investissements, détail, thèses, Flash, rapport, Performance) ont une version démo **déterministe**, servie sans base, sans fournisseur et sans réseau, sur le modèle des fixtures introduites par le correctif de sécurité de cette étude. Aucune notification n'est émise en démo. Les réponses du propriétaire, les approbations et le kill switch n'existent qu'en admin. Les tests de frontière vérifient qu'aucune donnée admin n'atteint le HTML d'un visiteur démo.

## 15. De l'existant à la cible

| Existant (`01` §12) | Cible | Sort |
|---|---|---|
| `/investissements` (portefeuille sans recommandation) | décision par compte, portefeuille en dessous | réécrite |
| `/ia` (plan, Flash placeholder) | plan absorbé par `/investissements` ; `/ia` garde chat et recherche | déplacée |
| `/ia/chat` | réponses fondées sur l'épisode et le ledger ; zones de confiance de `05` §4 | backend réécrit |
| `/ia/memoire` (carte 3D d'une requête fixe) | explorateur as-of du graphe : entités, assertions, thèses, provenance | remplacée |
| `/ia/trading-lab` | laboratoire de recherche avec registre des essais | réorienté |
| `/radar` | observation, fraîcheur, états de régime | conservé |
| Cockpit | verdict du mois, alertes ouvertes, santé ; un endpoint en échec n'abat plus la page | adapté |
| — | `/performance`, `/rapports/AAAA-MM`, `/theses/:id`, `/decisions/:episodeId` | créés |
| `ops-alerts` | routeur de notifications (P0 système) | fusionné |
| Push PWA bouchon | Web Push réel (VAPID, RFC 8291) | réécrit |

## 16. Mesures produit

| Mesure | Définition | Usage |
|---|---|---|
| Délai d'action | publication → exécution réconciliée | friction du parcours |
| Taux de suivi | recommandations suivies / émises, par classe | **observé, jamais optimisé** : un système qui maximiserait l'adhésion apprendrait à persuader |
| Valeur des écarts | « tout suivi » − réel | qui avait raison, du propriétaire ou du système |
| Charge d'attention | notifications par semaine, taux d'acquittement, mises en sourdine | fatigue d'alertes (EX-22) |
| Rotation | turnover annuel | doit rester faible (EX-27) |
| Écart de comportement | TRI − TWR | HH-31 |
| Couverture des données | part des positions à jour | qualité |
| Fiabilité | écarts de réconciliation, notifications perdues | exploitation |

## 17. Risques produit et parades

| Risque | Parade |
|---|---|
| Fatigue d'alertes, trading induit par l'attention | budget de Flash, délai de réflexion, aucun Flash sur mouvement de prix seul (AR-17) |
| Hyperactivité | zone de non-transaction, rotation suivie, coût de chaque action affiché (EX-27) |
| Fausse précision | aucun pourcentage non calibré ; intervalles partout |
| Complaisance envers l'automatisation | niveaux séparés par fonction (EX-16), revue annuelle, réponses du propriétaire mesurées |
| Fuite de confidentialité | niveaux P0 à P2, aucun montant dans Discord (EX-20) |
| Faux messages (webhook fuité, hameçonnage) | l'application fait foi, identifiant d'épisode, aucun lien d'action (EX-18) |
| Interface compromise | confirmation hors bande des ordres au-delà d'un seuil (§11) |
| Mélange démo et admin | fixtures déterministes, tests de frontière (correctif de la partie A) |
| Narration trompeuse | nombres vérifiés, gabarit déterministe en repli |
| Dépendance à une plateforme | registre vérifié, Flash réglementaire, plan de migration |
