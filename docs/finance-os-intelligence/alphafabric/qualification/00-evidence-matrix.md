# Matrice de preuves AlphaFabric (ré-audit indépendant, 2026-10-23)

Cette matrice part du code, des tests et des services réels, pas du rapport final de la mission précédente. Chaque ligne cite ce qui a été réellement exécuté.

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
| Branche et historique | V | 168 commits, `git fsck` propre, étiquette `alphafabric-v1-qualification-start`, bundle vérifié (`.git/backups/`) | — | — |
| Installation reproductible | V | pnpm 11.28.0 via corepack, `install --frozen-lockfile --force`, `verify-workspace-install` sur 20 paquets | Prod | Installation propre dans un clone neuf : en cours (agent ops) |
| Données BCE, Binance, Kraken | V | Chargements réels quotidiens dans `finance_os_research` (2026-10-21 à 23), recoupement Binance/Kraken | Prod | — |
| Données ETF EODHD | V (symboles, sémantique) / **M** (profondeur) | 26/26 symboles confirmés, rendement total reconstruit à 0,005 % près de l'`adjusted_close` | Stg | Historique de 2 ans exigé par M0 : offre Historian (décision du propriétaire) |
| Positions réelles du foyer | **M** | Aucune lue : seule la base de production les contient | — | Ledger de production |
| Panneau point-in-time et canaris | V | Suite de canaris (moteur, PostgreSQL, Neo4j) ; contexte du challenger de langage : canari par marché tronqué | Prod | — |
| M0 et challengers | T + R + P | Tests unitaires ; walk-forward crypto réel (recherche) ; 300+ prévisions prospectives depuis le 2026-10-21 | Stg | Aucune résolution avant le 2026-10-28 |
| Challenger de langage | V (service) + P | Appels réels à Anthropic (20/20 valides le 2026-10-22) ; prévisions prospectives émises | Stg | Preuve : des mois. OpenAI : HTTP 429 |
| Boucle d'apprentissage | S + R | Démonstration n° 2 (synthétique) ; deux challengers réels nés d'un walk-forward de recherche | Stg | Preuve prospective |
| Gates de promotion | T + S | Étude sous H0 (synthétique, 6 000 à 20 000 expériences par scénario, intervalles de Wilson) : l'ancienne règle dépassait 5 % en famille (catalogue de 28 inscriptions 17,1 %) ; nouvelle règle (registre d'α, e-process à bornes prévisibles) 0,13 % [0,07 ; 0,26]. Sonde de fuite à chaque cycle, contrôle de coûts doublés. Voir [02-promotion-gates.md](02-promotion-gates.md) | Stg | Registre réel à reconstruire puis ré-amender au premier cycle ; aucune résolution prospective |
| Intégrité des pré-inscriptions | V | `scripts/qualification/preregistration-audit.ts` sur le registre réel : 48 inscriptions, 22 amendements, invariants tenus | Prod | — |
| Méta-moteur de décision | T | Tests unitaires et d'intégration | — | **En cours** : l'erreur-type est une erreur Monte-Carlo, donc une règle robuste à l'incertitude épistémique est nécessaire (agent décision) |
| Décisions shadow et contrefactuels | T | Tests avec faux services et PostgreSQL | Stg | Aucun épisode réel avec méta-décision |
| Graphe : graine, projection, requêtes au moment de | V (intégration) | Graine réelle appliquée ; Neo4j : projection, vérification, deux horloges (tests d'intégration) | Stg | **En cours** : capture SEC réelle, reconstruction et rapprochement sur enregistrements réels (agent graphe) |
| Promotion d'affirmations | **M** | Désactivée (aucune précision d'extracteur mesurée) | — | **En cours** : correctif d'indépendance des sources (agent graphe, commit `b1aea3f`) |
| Valeur décisionnelle du graphe | S | Démonstration n° 1 : gain réel mais sous l'effet minimal, challenger rejeté | — | Pondérations de fonds licites : à rechercher (agent graphe) |
| GraphRAG | S (en échantillon) | Planificateur à gabarits : 0/10 sur les formulations réservées | — | **En cours** : planificateur par modèle sur un jeu vierge (agent graphe) |
| Exécution paper | T | Tests avec passerelle factice et PostgreSQL | Stg | Jamais connecté à un compte IBKR paper (inutile pour le conseiller) |
| Live | V (impossible) | Revue de sécurité : aucun type, configuration ou drapeau ne l'atteint | — | — |
| Garde Discord | V | 89 cas de test ; webhook d'alertes réel en HTTP 204 | Prod (alertes) / M (canaux) | Webhooks par canal absents ; relais éteint |
| Sauvegardes et restauration | T | Exercice de restauration local | — | **En cours** : restauration réelle à un instant donné, et correctif P1 de l'archive WAL (agent ops) |
| CI | T | Portes exécutées localement par le lot ops précédent | — | **En cours** : workflow complet, Docker, Python, E2E admin (agent ops) |
| Retour arrière | T | Migrations additives (par conception) | — | **En cours** : image ancienne sur base migrée (agent ops) |

## Ce qui n'est démontré nulle part

- **Aucun alpha net.** Aucun gate de stratégie n'a dit PROMOTE.
- **Aucune prévision meilleure que M0** en prospectif : aucune résolution n'existe encore.
- **Aucune décision réelle notée** : pas d'épisode de production avec méta-décision.
