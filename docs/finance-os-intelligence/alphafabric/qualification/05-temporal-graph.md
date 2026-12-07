# Graphe de connaissance temporel : qualification sur données réelles (2026-10-23)

**Question.** Le graphe temporel tient-il sur de vrais enregistrements (graine réelle, dépôts SEC réels), sans fuite temporelle, avec une provenance complète ? Une affirmation peut-elle sortir de la quarantaine sur la foi de sources qui ne sont pas indépendantes ? Le graphe apporte-t-il un signal ou une valeur de décision mesurable ? Et le planificateur GraphRAG généralise-t-il au-delà de ses gabarits ?

**Étiquettes.** Chaque affirmation porte une étiquette :

- **V** : vérifiée contre le vrai service ou de vrais enregistrements (EDGAR, PostgreSQL, Neo4j, API Anthropic) ;
- **T** : couverte par des tests unitaires ou d'intégration (PostgreSQL et Neo4j de test) ;
- **S** : établie sur des données synthétiques ;
- **R** : preuve de recherche, sur un historique enregistré après coup ; elle ne peut jamais promouvoir un modèle.

## En bref

| # | Constat | Étiquette |
|---|---|---|
| 1 | Deux domaines ne valent plus deux sources. La corroboration compte des grappes d'indépendance : copie syndiquée, copie légèrement retouchée, communiqué republié, article qui relaie un autre média, même groupe de presse. | T, S |
| 2 | Sur de vrais enregistrements, la projection Neo4j est identique au journal : 105 comparaisons sur les deux horloges, 0 écart. Après un rattrapage incrémental, l'empreinte est égale à celle d'une reconstruction complète. | V |
| 3 | Trois défauts trouvés sur données réelles, corrigés et testés. Les alias étaient réinsérés à chaque passage. Pour 5 dépôts EDGAR sur 131, l'heure publique tombait 4 heures trop tôt. Enfin, une heure publique corrigée restait visible sur l'horloge publique. | V, T |
| 4 | Aucun instrument de l'univers n'est atteint par un événement réel. Aucune pondération licite ne relie un fonds à une société. | V |
| 5 | La comparaison graphe activé contre graphe désactivé ne peut pas encore produire de résultat. Il manque des pondérations licites et deux ans de prix. 0 couple instrument-date sur 1 378 où le challenger parlerait. | R |
| 6 | Le planificateur par modèle de langage répond juste à 9 formulations réservées sur 10, contre 0 pour les gabarits. Sur le jeu intouché, 18 réponses exactes sur 19, contre 1. Coût total 0,84 USD. Il peut se tromper avec assurance : 1 cas sur 29. | V |

## 1. Indépendance des sources (constat de sécurité)

**Le défaut.** `newsIndependenceGroup` (capture) et `decidePromotion` (règles) comptaient deux domaines d'éditeur comme deux corroborations. Une dépêche Reuters reprise par deux sites suffisait donc à faire sortir de la quarantaine une affirmation extraite par un modèle.

**La correction** (commit `b1aea3f`, module `packages/finance-engine/src/knowledge/independence.ts`). Chaque épisode reçoit à la capture une empreinte, stockée dans `graph_episode.independence` (migration additive 0052). L'épisode reste en ajout seul. L'empreinte contient :

- l'éditeur ou le groupe de presse ;
- l'URL canonique ;
- les origines que nomme le texte : ligne de date d'agence, diffuseur de communiqués, « according to <média> », déclaration de l'entreprise, dépôt SEC, liens ;
- deux signatures MinHash, l'une sur les triplets de mots (copies quasi verbatim), l'autre sur les mots pleins (copies retouchées).

La promotion compte des grappes (union-find). Deux sources sont réunies si elles partagent un groupe ou une clé d'origine, ou si leurs textes ou titres sont quasi identiques. Une source d'actualité sans empreinte, ou un agrégateur dont l'origine n'est pas résolue, ne compte jamais. Les épisodes antérieurs à 0052 ne peuvent pas recevoir d'empreinte (table en ajout seul) : leurs affirmations ne corroborent rien. La règle s'appelle désormais `promotion:corroboration-v2`.

**Tests** (T, textes **synthétiques**). Ne promeuvent pas :

- une dépêche Reuters reprise sur deux domaines ;
- une copie dont l'URL canonique pointe vers l'original ;
- une copie retouchée (12 substitutions) ;
- un communiqué republié mot pour mot sans sa ligne de date ;
- un article qui relaie Bloomberg ;
- WSJ et MarketWatch ;
- une source non évaluable ;
- un agrégateur sans origine.

Deux sources réellement indépendantes promeuvent toujours. Un essai PostgreSQL (capture, extraction, promotion) vérifie qu'une dépêche syndiquée reste en quarantaine (`1 source(s) indépendante(s), 2 requises (reprises fusionnées)`).

**Calibrage** (S). Sur les textes de test :

| Paire | Jaccard des mots pleins | Jaccard des triplets |
|---|---:|---:|
| Paraphrase | 0,60 | — |
| Retouche légère | 0,74 | — |
| Articles indépendants | 0,06 à 0,07 | 0,01 à 0,03 |

Les seuils retenus sont 0,5 (mots pleins) et 0,5 (triplets). Aucun taux d'erreur n'est mesuré sur de vraies actualités : aucune actualité réelle n'a été capturée dans cette base.

**Limites.**

- Les attributions ne sont détectées que pour les médias connus de la table.
- Deux articles indépendants qui citent tous deux « a déclaré dans un communiqué » sont fusionnés (choix conservateur).

## 2. Données réelles de bout en bout

**Base.** `finance_os_graph_real_20261023` (PostgreSQL de test), créée vide le 2026-10-23. EDGAR a été interrogé avec le User-Agent autorisé, passé en ligne de commande et jamais écrit. Neo4j de test.

### Ingestion (V)

| Passage | Résultat | Durée |
|---|---|---|
| Migrations | Schéma complet | 3,3 s |
| Graine du monde | 9 épisodes, 109 entités, 121 alias, 160 déclarations | 1,1 s |
| Capture SEC (`SEC_WATCHLIST`, 8 sociétés, fenêtre de 365 jours) | 8 requêtes EDGAR, 0 échec. 131 dépôts du 2025-10-23 au 2026-10-22 : 95 8-K, 1 8-K/A, 26 10-Q, 8 10-K, 1 10-K/A. | 2,9 s |
| Extraction déterministe 8-K | 152 événements, 0 item inconnu | 2,2 s |
| Promotion | 0 affirmation en quarantaine | 18 ms |
| 2ᵉ passage | **Défaut** : 121 alias réinsérés (280 lignes pour 124 distinctes). Corrigé en `42d4194`, sans migration (table en ajout seul). | — |
| 3ᵉ passage | Rien de créé | — |
| 4ᵉ passage (après correction de l'horloge EDGAR, voir plus bas) | 31 épisodes corrigés, 40 versions d'événements redatées de +4 h (28) ou +5 h (12) | — |
| 5ᵉ passage (fenêtre de 450 jours) | 154 dépôts (+23, à partir du 2025-07-30), 177 événements (+25) | 2,0 s |

Au total, 40 requêtes EDGAR, espacées d'au moins 150 ms par le client existant.

**Les 177 événements, par type :**

| Type | Nombre |
|---|---:|
| results_of_operations | 45 |
| other_event | 33 |
| quarterly_report | 31 |
| officer_director_change | 28 |
| annual_report | 10 |
| material_agreement | 8 |
| regulation_fd_disclosure | 8 |
| shareholder_vote | 8 |
| direct_financial_obligation | 3 |
| agreement_terminated | 1 |
| charter_or_fiscal_year_change | 1 |
| security_holder_rights_modified | 1 |

Aucun n'est de sévérité « haute » au sens du challenger.

### Horloge EDGAR : 5 dépôts sur 131 dataient trop tôt (V, T)

**Le défaut.** Le champ JSON `acceptanceDateTime` était lu avec un décalage oriental retiré, sur la foi de 11 en-têtes SGML. Sur les 131 dépôts réels, cette lecture rend 5 acceptations impossibles :

- quatre entre 04 h 00 et 05 h 07 (heure de New York), avant l'ouverture d'EDGAR ;
- un 10-Q de Broadcom daté du 2026-09-10, accepté à 13 h 56 la veille.

La lecture brute (UTC), elle, s'accorde avec la date de dépôt pour les 131, mais place 23 dépôts hors des heures d'EDGAR. Le doublement est donc réel, mais pas universel.

**La correction** (`26b52b9`).

- **Règle de lecture.** On garde la lecture la plus tardive dès qu'elle est une acceptation possible : de 06 h à 22 h, compatible avec la date de dépôt et la coupure de 17 h 30 des 8-K, 10-K et 10-Q. On ne retire le décalage que lorsqu'elle est impossible. Un dépôt n'est jamais daté public avant qu'il ait pu l'être ; au pire, il l'est 4 h trop tard.
- **Effet.** 31 dépôts reculent de 4 à 5 h.
- **Propagation au graphe.** Un dépôt recapturé avec un enregistrement corrigé devient un nouvel épisode. Ses événements sont redéclarés avec leur heure publique, sous forme de nouvelle version. L'ancienne reste dans l'historique.

**Tests.** Valeurs réelles (8-K 0001193125-26-266777, 10-Q 0001730168-26-000080) et essai PostgreSQL de la redéclaration.

**Non vérifié.** Les en-têtes SGML de ces 5 dépôts n'ont pas été relus : l'appel direct à EDGAR hors du client a été refusé. Pour les dépôts où les deux lectures sont possibles, la vérité n'est pas connue. La règle choisit la plus prudente.

### Horloge publique : une heure corrigée ne répond plus (V, T)

Après la correction, l'ancienne version d'un événement redaté restait « connue publiquement » entre l'ancienne et la nouvelle heure. 40 événements réels étaient concernés.

Désormais, une version qui ne fait que redater sa devancière (même statut, partition, validité, propriétés) lui donne un intervalle public vide. La règle est appliquée à l'identique dans le modèle en mémoire et dans le Cypher du projecteur (`4b40ac9`, projecteur version 2). L'horloge « enregistré » montre toujours ce que Finance-OS savait, dans l'ordre.

Mesure sur données réelles : au milieu de leurs deux heures publiques, **0 des 40** événements corrigés n'est connu, ni dans le journal ni dans Neo4j.

### Projection Neo4j (V)

Toutes les commandes sont lancées via `scripts/graph-projection.ts`, avec `--without-lock`.

| Étape | Résultat | Durée |
|---|---|---|
| `status` | Retard de 312 | 0,9 s |
| `catch-up` | 312 arêtes projetées | 1,2 s |
| `verify` | ok : 312/312 arêtes, 244 nœuds, empreinte `5e6954ea…` | 0,9 s |
| `rebuild` puis `verify` | Même empreinte `5e6954ea…` (réconciliation) | 2,0 s |
| `status` (projection d'un test restée dans Neo4j) | `rebuildRequired: true`. `catch-up` refuse de continuer (`rebuild_required`), `verify` répond ok=false. Le garde-fou contre une projection étrangère fonctionne. | — |
| `rebuild` (projecteur v2) | 352 arêtes, empreinte `148a077a…`. `catch-up` suivant : `up_to_date` | 1,7 s |
| Rattrapage incrémental (+25 événements réels) | 25 projetés, empreinte `e0166d37…`. `rebuild` donne la **même** empreinte `e0166d37…` (377 arêtes, 269 nœuds). | 0,7 s puis 1,2 s |

### Lectures sur les deux horloges (V)

Les lectures sont faites par `scripts/research/graph-real-records.ts read`, sur 377 versions et 192 épisodes, chargés en 44 ms.

| Instant | Horloge « enregistré » | Horloge publique |
|---|---:|---:|
| Maintenant | 337 déclarations (177 événements) | 337 (177) |
| Juste avant le premier enregistrement | 0 | 337 (177) |
| 2026-07-01 | 0 | 142 (137) |
| 2026-01-01 | 0 | 57 (52) |

Une décision prise à une date passée n'aurait rien pu lire : tout a été enregistré le 2026-10-23. L'horloge publique sert la recherche.

Neo4j contre journal : 105 comparaisons, 0 écart, en 831 ms. Elles se répartissent ainsi :

- voisinage de chaque société sur 2 sauts, aux 4 instants, sur les 2 horloges ;
- changements des 7 derniers jours ;
- les 40 contrôles de mi-parcours.

**Provenance** (V). Sept contrôles sur chacun des 177 événements courants :

1. épisode présent ;
2. URL EDGAR ;
3. octets bruts conservés (`raw_artifact`) ;
4. public avant d'être enregistré ;
5. validité qui ne dépasse pas la date de dépôt ;
6. heure publique compatible avec la date de dépôt ;
7. empreinte de source primaire.

Aucun échec. Avant la correction de l'horloge, le contrôle 6 échouait sur le 10-Q de Broadcom : c'est lui qui a révélé le défaut. Exemple : `event:sec:0001628280-26-066775` (10-Q de Tesla du 2026-10-22, public le 2026-10-22T00:12:41Z) → `https://www.sec.gov/Archives/edgar/data/1318605/000162828026066775/tsla-20260930.htm`.

**Quarantaine** (V et T). Sur ces données, la partition `research` est vide : aucune actualité ni affirmation de modèle n'a été capturée. Les lecteurs l'excluent par défaut. Le chemin de quarantaine (résolution, contradiction, promotion, rétractation, cascade, grappes d'indépendance) n'est vérifié que par les tests d'intégration PostgreSQL, sur des actualités synthétiques.

### Ce que les événements réels atteignent aujourd'hui (V)

`loadEventExposures` (journal, horloge « enregistré », fenêtre de 30 jours) renvoie :

- 0 exposition ;
- 0 instrument ;
- 0 chemin de poids inconnu ;
- 10 événements dans la fenêtre.

Sur n'importe quelle fenêtre, aucun instrument n'est atteignable. Il y a 0 arête `EXPOSED_TO`, `HOLDS` ou `DEPENDS_ON` vers une entité `cik:`.

Raison : un événement `AFFECTS` une société (`cik:…`). La propagation remonte `EXPOSED_TO`, `TRACKS`, `HOLDS`, `TRANSITS` et `DEPENDS_ON` jusqu'à un instrument. La graine relie bien chaque fonds à son indice (`TRACKS`), mais aucun indice ni aucun fonds à une société. Les pondérations d'indice (MSCI, S&P, FTSE, STOXX) ne sont pas licites à stocker.

Ces liens seraient créés par :

- un fichier de détentions d'émetteur dont les conditions autorisent le stockage privé (`Instrument EXPOSED_TO LegalEntity`, poids daté, méthode `issuer_file`) ;
- ou une action détenue en direct (une action est exposée à 100 % à son émetteur, règle déterministe).

## 3. Fichiers de détentions des émetteurs (licence)

Les conditions ont été lues en ligne le 2026-10-22 (V). Aucun fichier de détentions n'a été téléchargé et aucun importeur n'a été construit.

| Émetteur | Conditions lues | Verdict pour un stockage privé, non commercial |
|---|---|---|
| iShares Europe (BlackRock, `ishares.com/uk/individual/en/compliance/terms-and-conditions`) | « Any copying of information or data … requires the prior approval of BAUL » | **Interdit** sans accord |
| iShares États-Unis (`blackrock.com/corporate/compliance/terms-and-conditions`) | « You may download material … for your personal use », mais « you agree that you will not copy it ». Robots interdits. | **Incertain** |
| Amundi (`amundietf.fr/fr/particuliers/mentions-legales`, mise à jour du 21/11/2025) | « rapatrier ou imprimer … strictement pour votre usage personnel ». « Usage excessif » interdit. | **Autorisé, étroitement** |
| Vanguard (`vanguard.co.uk/professional/terms-and-conditions`, `nl.vanguard`) | Licence « to use, view, store … download … solely for your personal, informational and non-commercial use ». Le site particuliers `vanguardinvestor.co.uk` n'accorde aucune licence. | **Autorisé** sur les sites professionnels, **incertain** ailleurs |
| Xtrackers (DWS) | Page en JavaScript, non lue en direct. Un extrait de moteur de recherche indique « prior written consent of DWS ». | **Interdit ou incertain** |
| BNP Paribas AM | Page derrière un sas investisseur, non lue | **Incertain** |

Réserves sur les fournisseurs d'indices. FTSE revendique un droit de base de données sur la liste des constituants. Ce point concerne les fonds Vanguard FTSE All-World. Le droit des bases de données (CPI, art. L.342-1 et suivants) n'a pas été analysé.

**Réserve sur les fonds synthétiques** (constat de structure, pas de mesure). Un ETF éligible au PEA doit détenir au moins 75 % de titres européens. Ceux de l'univers qui suivent un indice non européen détiennent donc un **panier de substitution** et obtiennent l'exposition par un swap :

- MSCI World : LU1681043599, LU2655993207, IE0002XZSHO1, FR001400U5Q4 ;
- S&P 500 : FR0011871128, FR0011550185 ;
- Nasdaq-100 : FR0011871110 ;
- TOPIX : FR0013411980 ;
- émergents : FR0013412020, FR0013412012 ;
- Russell 2000 : LU1681038672.

Leur fichier de détentions décrit ce panier, pas l'exposition économique. Un importeur devrait **refuser** d'en tirer des poids `EXPOSED_TO`. Ainsi, même le cas Amundi « autorisé » ne fournit pas les bons poids.

**Conséquence.** Le seul chemin licite et économiquement juste vers des poids de fonds sur l'univers actuel serait les deux Vanguard FTSE All-World (physiques). Il faudrait télécharger à la main depuis le site professionnel, sous réserve du droit de FTSE. La décision revient au propriétaire.

## 4. Graphe activé contre graphe désactivé

### Protocole (à pré-inscrire avant toute donnée)

- **Bras.** M0, la référence, sans graphe, contre `market.event.exposure_vol` 1.0.0. Le second est M0 élargi de 1 + 0,25 × score, où le score est la sévérité décroissante et pondérée par l'exposition que donne le graphe.
- **Conditions communes.** Mêmes instruments, mêmes dates de coupure, mêmes horizons (21, 63 et 252 séances), même score (CRPS normalisé), même gate. On garde la pré-inscription scellée : effet minimal de 0,01, règle d'arrêt. Coûts identiques : nuls au niveau des prévisions ; frais et fiscalité du moteur au niveau des décisions.
- **Appariement.** Par (instrument, date de coupure, horizon), seulement là où le challenger parle. Il s'abstient sans exposition.
- **Contrôle placebo, pour isoler le graphe de l'élargissement.** Même challenger, mais :
  - avec des liens événement → fonds permutés au hasard ;
  - avec le score moyen donné à tous les instruments.

  Le graphe n'apporte quelque chose que s'il bat ces placebos, pas seulement M0.
- **Horloges.** « Enregistré » pour la preuve prospective. Horloge publique seulement en recherche (R), sans promotion possible.
- **Valeur de décision.** Tableau de score des décisions shadow : le plan du méta-moteur avec et sans la variable du graphe, sur les positions réelles du foyer, net de frais et d'impôts.

### Ce qui a pu tourner (R)

Sur les enregistrements réels, horloge publique, 53 dates de coupure hebdomadaires sur un an :

| Mesure | Résultat |
|---|---:|
| Couples instrument × date où le challenger parlerait | **0 / 1 378** (26 instruments) |
| Couples société × date avec au moins un événement dans la fenêtre de 30 jours | 290 / 424 |
| Dont au moins un événement de sévérité moyenne ou haute | 111 / 424 |

Le challenger s'abstiendrait partout : aucune comparaison n'est définie. La démonstration n° 1 (`demos/01-world-event.md`) reste la seule mesure, et elle est **synthétique** (S).

### Ce qui manque, exactement

1. **Des pondérations licites fonds → société** (section 3).
2. **Deux ans de prix par instrument.** M0 exige 504 rendements ; l'offre gratuite d'EODHD en donne un an (`01-data-path.md`). L'abonnement n'est pas souscrit.
3. **Les positions réelles du foyer**, pour la valeur de décision. Elles n'ont pas été lues.
4. **Des mois de prévisions prospectives** sur l'horloge « enregistré », pipeline actif.

**Puissance attendue** (calcul à partir de la configuration figée, ce n'est pas une mesure). Une société pèse quelques pour cent d'un indice mondial. Le score reste donc de l'ordre de poids × sévérité, soit environ 0,05 × 0,5. L'élargissement ne dépasse pas environ 1 %, très en deçà de ce que l'effet minimal de 0,01 demanderait.

Sur des fonds indiciels diversifiés, le challenger actuel est voué au REJECT ou au CONTINUE, quelle que soit la donnée. Le graphe a plus de chances d'apporter quelque chose sur des expositions concentrées : actions détenues en direct (poids 1) ou Nasdaq-100. Ce serait une **nouvelle** hypothèse, à pré-inscrire (backlog `08-research-backlog.md`, piste 5).

## 5. Planificateur GraphRAG

**Historique conservé.** Le 2026-10-22, le planificateur à gabarits ne comprenait **aucune** des 10 formulations réservées (`benchmarks/2026-10-22-graphrag-vs-rag.md`). Ce résultat reste tel quel.

**Le nouveau planificateur** (`e9e6dfe`).

- Un modèle de langage (claude-sonnet-4-6, tier medium) émet le JSON `GraphQueryPlan` existant. Il passe par la tâche `graph_query_plan` du routeur (cache, plafond de budget, journal des coûts).
- Il ne lit que la grammaire, les prédicats avec domaine et portée, le catalogue des noms d'entités et la question. Jamais une déclaration ni une date.
- `validateGraphQueryPlan` vérifie avant exécution les prédicats, le sens, la cohérence des types, les noms et la profondeur. Un plan invalide est une abstention.
- Il se branche par l'option `planner` (plans précalculés).

**Protocole.**

1. Jeu intouché de 19 questions écrit et commité **avant** tout planificateur (`e4aee19`).
2. Développement sur le seul jeu en échantillon (23 questions, 2 passages). La révision v2 visait `negative-nikkei` et ne l'a pas corrigé.
3. Prompt figé et commité.
4. Un seul passage sur les 10 réservées et les 19 intouchées.

Rien n'a été ajusté après.

### Résultats (V : appels réels à l'API, réponses notées contre des réponses de référence écrites à la main)

| Jeu | Moteur | F1 moyen | Exactes | Abstentions | Fuites |
|---|---|---:|---:|---:|---:|
| Réservées (10) | graphe, gabarits | 0,00 | 0/10 | 10 | 0 |
| | graphe, modèle | 0,95 | **9/10** | 0 | 0 |
| | routeur, gabarits | 0,64 | 4/10 | 0 | 0 |
| | routeur, modèle | 0,95 | 9/10 | 0 | 0 |
| Intouché (19) | graphe, gabarits | 0,05 | 1/19 | 18 | 0 |
| | graphe, modèle | 0,95 | **18/19** | 1 (provenance, abstention correcte) | 0 |
| | routeur, gabarits | 0,66 | 7/19 | 0 | 0 |
| | routeur, modèle | 1,00 | **19/19** | 0 | 0 |
| | texte daté seul | 0,66 | 7/19 | 0 | 0 |
| En échantillon (23, développement) | graphe, modèle | 0,87 | 20/23 | 3 | 0 |

**Échecs.**

- **`held-irish-managers`** (« Quels fonds sont gérés depuis l'Irlande ? »). Le plan cherche les fonds domiciliés en Irlande au lieu des fonds dont la société de gestion y est domiciliée. Réponse fausse donnée avec assurance (F1 0,53, 11 fonds pour 4 attendus). Le routeur ne peut pas la rattraper : le graphe ne s'est pas abstenu.
- **`negative-nikkei`** (en échantillon). Le modèle s'abstient parce qu'il « prévoit » un résultat vide.

Sur l'intouché, les compositions passent toutes : quatre jointures à 2 ou 3 sauts, deux intersections, trois questions temporelles et deux négatives.

**Coût.**

| Passage | Appels | Jetons d'entrée | Jetons de sortie | Coût |
|---|---:|---:|---:|---:|
| Final | 29 | 86 380 | 4 403 | 0,33 USD |
| Développement | 46 | — | — | 0,51 USD |
| **Total** | **75** | | | **0,84 USD** |

Le plafond de 2 USD est appliqué par la porte budgétaire du routeur. Latence médiane : 3,4 s.

**Limites.**

- 29 questions : un point de mesure, pas une estimation précise.
- Le jeu intouché et le planificateur ont le même auteur. Le jeu a été commité avant, mais en connaissant la grammaire.
- Les réponses de référence sont écrites à la main ; un test vérifie seulement leur type.
- Le planificateur n'est mesuré que sur le monde de la graine (110 entités), pas sur les événements SEC.
- **Décision proposée.** Routeur avec le planificateur par modèle en premier, gabarits et texte daté en secours. Un planificateur qui se trompe sans s'abstenir reste possible : le chemin de décision doit afficher le plan exécuté.

## Reproduire

Les secrets restent des placeholders.

```sh
# Base de travail vide, puis ingestion réelle (le User-Agent n'est jamais écrit)
DATABASE_URL=postgres://<user>:<password>@127.0.0.1:55432/finance_os_graph_<run> \
SEC_EDGAR_USER_AGENT='<nom> <contact>' \
  bun scripts/research/graph-real-records.ts ingest --lookback-days=365 --raw-dir=<dir>

# Projection, vérification, reconstruction
DATABASE_URL=… GRAPH_PROJECTION_HTTP_URL=http://127.0.0.1:57474 NEO4J_USERNAME=neo4j NEO4J_PASSWORD=<password> \
  bun scripts/graph-projection.ts catch-up --without-lock   # puis verify, rebuild --without-lock, verify, status

# Lectures sur les deux horloges, provenance, quarantaine, expositions, faisabilité de la comparaison
DATABASE_URL=… GRAPH_PROJECTION_HTTP_URL=… NEO4J_USERNAME=neo4j NEO4J_PASSWORD=<password> \
  bun scripts/research/graph-real-records.ts read --report=<fichier>.json

# Planificateur (clé lue dans un fichier d'environnement, jamais affichée ; budget plafonné)
bun --env-file=<.env avec AI_ANTHROPIC_API_KEY> scripts/research/graphrag-planner.ts \
  --set=final --state=<dir> --budget-usd=2 --report=<fichier>.json
```
