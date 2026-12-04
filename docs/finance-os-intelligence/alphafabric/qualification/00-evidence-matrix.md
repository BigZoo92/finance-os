# Matrice de preuves AlphaFabric (ré-audit indépendant, mise à jour 2026-12-04)

Cette matrice part du code, des tests et des services réels, pas du rapport final de la mission précédente. Chaque ligne cite ce qui a été réellement exécuté.

**Depuis le 2026-12-04**, une « prod locale » tourne sur les vrais comptes du propriétaire : Powens (dont Trade Republic et Fortuneo), IBKR Flex, Binance. Elle sert de terrain de vérification. Les lignes ci-dessous en tiennent compte. Décisions du propriétaire : un an d'historique pour les ETF (pas d'offre payante), et les critères qui ne dépendent que du temps ne bloquent plus.

Le 2026-11-06, le développement a changé de machine (voir [06-reproducibility.md](06-reproducibility.md)). Deux éléments ont été perdus avec l'ancienne :

- **le travail non poussé de deux agents** de qualification. Il a été refait et revérifié ici ;
- **la base de recherche**. Le registre prospectif a donc **repris de zéro le 2026-11-06**. Les mesures faites sur l'ancienne base sont marquées « ancienne machine ».

## Légende

| Code | Sens |
|---|---|
| **V** | Implémenté **et vérifié directement** : service réel, base réelle, ou intégration PostgreSQL / Neo4j exécutée |
| **T** | Implémenté, testé seulement par tests unitaires ou faux services, donc **insuffisamment** |
| **S** | Démonstration **synthétique** seulement |
| **R** | Preuve de **recherche ou backtest** seulement, jamais promotionnelle |
| **P** | Preuve **prospective** (aucune n'est encore résolue) |
| **M** | **Manquant ou bloqué** |
| **Prod / Stg** | Prêt pour la production, ou pour un staging en lecture seule seulement |

## Matrice

| Composant | Statut | Preuve exécutée | Prod / Stg | Ce qui manque |
|---|---|---|---|---|
| Branche et historique | V | `alphafabric/v1` : 268 commits au-dessus de `main`, `git fsck` propre | — | 70 commits locaux à pousser (le propriétaire pousse lui-même) |
| Installation reproductible | V | Clone neuf, outillage aux versions épinglées (Bun 1.4.2, Node 24.21.0, pnpm 11.28.0), `install --frozen-lockfile` en 32 s | Prod | — |
| CI | V (rejeu local, deux machines) | validate, integration et e2e-smoke rejoués étape par étape : tout vert après correction de trois défauts de tests (dont un test dépendant du calendrier) ; E2E 74/74 | Prod | Exécution sur l'exécuteur GitHub (aucun push n'avait été autorisé) ; job Rust facultatif non joué |
| Données BCE, Binance, Kraken | V | Historique complet rechargé le 2026-11-06 : 59 037 observations BCE, 7 953 barres Binance, 3 294 Kraken ; recoupement Binance/Kraken sur 720 séances (écart max 2,8 %, 1 séance au-delà de 2 %) | Prod | — |
| Données ETF EODHD | V (offre gratuite, 1 an) | 26/26 symboles confirmés ; rendement total reconstruit à 0,005 % près. Budget de 20 appels par jour partagé par tous les appelants, priorité aux titres détenus : l'ETF du PEA est chargé (255 séances) | Stg | Rotation des autres ETF (2 à 3 semaines). Désactiver le rafraîchissement des cours EODHD du tableau de bord, qui épuise le quota |
| Positions réelles du foyer | V (prod locale) | Powens (7 connexions, dont Trade Republic et Fortuneo), IBKR Flex (cash), Binance (vide), actifs manuels. Le PEA est lu comme un ETF avec son ISIN et l'assurance-vie comme 2 supports, plus comme du cash. 53 instantanés | Stg | Classement des deux supports d'assurance-vie par le propriétaire |
| Panneau point-in-time et canaris | V | Suite de canaris (moteur, PostgreSQL, Neo4j). **Sonde de fuite à l'exécution** dans le cycle réel du 2026-11-06 : 160 prévisions recalculées sur un magasin altéré après la date de coupure, 0 modèle fautif | Prod | — |
| M0 et challengers | T + R + P | Tests unitaires ; walk-forward crypto réel (recherche) ; registre prospectif repris le 2026-11-06 : 100 prévisions émises, 60 abstentions (ETF absents), 28 expériences ouvertes | Stg | Premières résolutions à 7 jours vers le 2026-11-13, à condition que le cycle tourne chaque jour |
| Challenger de langage | V (service) + P | Appels réels à Anthropic : 20/20 réponses valides le 2026-11-06, 0,15 $ | Stg | Preuve : des mois. OpenAI : HTTP 429 (quota) |
| Boucle d'apprentissage | S + R | Démonstration n° 2 (synthétique). Dans l'étude sous H0, 20 ans de propositions répétées : 0,010 % de fausses promotions | Stg | Preuve prospective |
| Gates de promotion | V (registre réel) + S | **Registre réel** : 28 inscriptions dans les emplacements 1 à 28 du registre d'α, somme des niveaux scellés 0,0233. **Étude sous H0** (synthétique, intervalles de Wilson) : catalogue de 28 inscriptions à 17,1 % de fausses promotions avec l'ancienne règle, contre 0,13 % [0,07 ; 0,26] avec la nouvelle. Voir [02-promotion-gates.md](02-promotion-gates.md) | Stg | Aucune résolution prospective. Puissance plus faible : prix du contrôle |
| Séparation des affirmations | T | Une prévision promue n'est jamais présentée comme un alpha : statut distinct (`forecastStatus`) dans le contrat, l'API, la page Performance et le rapport mensuel | Prod | Le gate de stratégie (seul habilité à dire « alpha net ») n'est appelé par aucun chemin de production |
| Intégrité des pré-inscriptions | V | `preregistration-audit.ts` sur le registre réel repris : 28 inscriptions, invariants tenus. Sur une copie reconstituée de l'ancien registre : 82 inscriptions, 52 amendements, invariants tenus | Prod | — |
| Méta-moteur de décision | V (vraies positions) + S | Règle robuste 2.0, voir [03-decision-robustness.md](03-decision-robustness.md) ; grille d'invariance 0/5 à toute taille. **Deux cycles réels** le 2026-12-04 : verdict d'abstention explicite, qualité des données 0,60 puis 0,68 après le classement automatique de l'ETF détenu. Référence M0s (historique court, élargie ×1,4 après calibrage de recherche) pour les ETF | Stg | Dépenses essentielles et politique à renseigner par le propriétaire ; sans elles, abstention |
| Page Investissements | T | Quatre natures de conseil (règle du foyer, suggestion expérimentale, stratégie promue, abstention), fourchettes, hypothèses, raisons d'erreur. Revue navigateur (ancienne machine) ; E2E démo 74/74 | Stg | Relecture par le propriétaire sur ses vraies positions |
| Décisions shadow et contrefactuels | T | Tests avec faux services et PostgreSQL | Stg | Aucun épisode réel avec méta-décision |
| Graphe : capture, projection, deux horloges | V (prod locale) | Le 2026-12-04, sur la base du propriétaire : graine du monde, 137 dépôts SEC (158 événements, 0 échec), 111 actualités extraites en quarantaine (0,90 $). Projection Neo4j vérifiée (319 relations, 252 nœuds, empreinte égale au journal). Voir [05-temporal-graph.md](05-temporal-graph.md) | Stg | Projecteur v2 : une reconstruction au déploiement |
| Promotion d'affirmations | T / **M** | Correctif d'indépendance des sources fusionné et testé | — | Toujours désactivée : aucune précision d'extracteur mesurée sur de vraies nouvelles |
| Valeur décisionnelle du graphe | **M** | 0 instrument atteint : aucune pondération fonds → sociétés n'est licite aujourd'hui (R : 0 sur 1 378 instruments-dates) | — | Fichiers de détentions licites (seuls les deux fonds Vanguard physiques), 2 ans de prix, positions réelles |
| GraphRAG | V (appels réels) | Planificateur à gabarits : 0/10, échec gardé visible. Planificateur par modèle : 9/10 sur le jeu réservé, 18/19 sur le jeu vierge figé avant toute exécution, 0,84 $. Une erreur affirmée (« géré depuis l'Irlande » lu comme « domicilié ») | Stg | Évaluation sur les événements SEC |
| Exécution paper | T | Tests avec passerelle factice et PostgreSQL | Stg | Jamais connecté à un compte IBKR paper (inutile pour le conseiller) |
| Live | V (impossible) | Revue de sécurité : aucun type, configuration ou drapeau ne l'atteint | — | — |
| Garde Discord et notifications | V | Cas de test de la garde ; webhook d'alertes réel en HTTP 204 ; tests qui figent relais, webhooks et push désactivés par défaut | Prod (alertes) / M (canaux) | Webhooks par canal absents ; relais éteint |
| Sauvegardes et restauration | V (local) | Exercice de restauration CI (160 tables). Archive WAL compressée : 51 fois moins d'octets sous la même charge. Purge après sauvegarde de base vérifiée. **Restauration à un instant T** depuis l'archive compressée, arrêtée exactement à l'état de T. Voir [07](07-security-ops-audit.md) | Stg | Restauration sur un hôte séparé ; copie hors site |
| Sécurité | V (serveurs réels) | Aucun P0. 4 P1 corrigés : erreurs de l'API, réseau de `migrate`, `x-forwarded-for` relayé, archive WAL. 11 P2 corrigés. Isolation de la démo : 118 routes GET anonymes, 0 connexion PostgreSQL. Frontière simulation/papier tenue. Voir [07](07-security-ops-audit.md) | Prod | `smoke-prod.mjs` à pointer vers `/api` (P2) |
| Retour arrière | V | Images api et worker d'avant la migration 0052 sur une base migrée à HEAD : saines (api 24/25, le seul écart étant un défaut corrigé depuis). Pile Compose de production saine en 29 s ; `docker:build:smoke` 5/5 | Prod | Répétition sur Dokploy |

## Ce qui n'est démontré nulle part

- **Aucun alpha net.** Aucun gate de stratégie n'a dit PROMOTE, et aucun chemin de production ne l'appelle.
- **Aucune prévision meilleure que M0** en prospectif : le registre a repris le 2026-11-06 et rien n'est encore résolu.
- **Aucune décision réelle notée** : deux épisodes réels existent (abstentions), mais aucune alternative écartée n'est encore arrivée à échéance.
- **Aucune valeur du graphe pour les décisions** : il n'atteint aucun instrument détenu.
