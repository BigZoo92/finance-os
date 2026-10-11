# Rapport final — Finance-OS Intelligence

> Fin du chantier autorisé le 2026-10-10 (« cœur certain, satellite prouvé, graphe d'états »). Branche `intelligence/v1`, 59 commits locaux depuis `b89dfdd`, rien n'est poussé ni déployé. Le journal détaillé reste `IMPLEMENTATION_STATUS.md` ; l'exploitation est décrite dans `docs/operations.md`.

## En bref

- Toutes les surfaces (page Investissements, Flash, rapport mensuel, Discord, chat, accueil) lisent les mêmes épisodes de décision, chaînés par hachage. Aucun canal ne calcule sa propre recommandation : les anciens canaux sont arrêtés, sans aucune donnée supprimée, et réactivables par un interrupteur de retour arrière.
- Le cœur est déterministe : allocation, liquidité, fiscalité française datée, statut réglementaire des plateformes. Il s'abstient plutôt que de deviner quand une donnée manque, et le dit.
- Le graphe temporel tourne réellement dans Neo4j : c'est une projection reconstructible du journal PostgreSQL, interrogeable « telle que connue » à n'importe quel instant.
- Aucune compétence prédictive n'est revendiquée : les tests pré-enregistrés sont en place et les preuves s'accumuleront mois après mois.
- Aucun ordre réel n'est possible : l'exécution est simulée, la base refuse tout autre environnement, et aucun connecteur de courtier n'existe.
- Bloqué faute d'accès : la production (déploiement, sauvegardes, exports avec les vrais identifiants). Tout ce qui pouvait être fait localement l'a été et vérifié.

## 1. Système implémenté

| Couche | Ce qui existe | Commits principaux |
|---|---|---|
| Sécurité | Jeton serveur jamais transmis aux appels SSR, en-têtes de sécurité, jeton privé limité aux routes de service déclarées, aucune requête en échec sérialisée dans le HTML, journaux sans paramètres SQL ni messages de base, aucune donnée de démo montrée à l'admin | `513e61f`, `b8c67f5`, `00d2052`, `efe81b8`, `43c2fce`, `c46e10f`, `d64bc3a`, `009f893` |
| Préservation des données | Exports complets en lecture seule (Binance, IBKR, Trade Republic), sauvegarde PostgreSQL avec restauration vérifiée, instantanés des registres avec fichiers bruts | `1034a85`, `d470ec2`, `97f9f2e` |
| Ledger « point-in-time » | Faits en ajout seul (déclencheurs) avec trois horloges (vrai quand, disponible quand, enregistré quand), double écriture depuis chaque synchro, rattrapage des tables historiques | `e093e77`, `2d058ea` |
| Moteur de décision | BUY, ADD, HOLD, WAIT, SELL, REDUCE, REBALANCE, DE_RISK, RAISE_CASH, PARK, MOVE, ABSTAIN (ne rien faire est une décision) ; quoi, combien, quel compte, quand, pourquoi, frais et impôts, risques, données, alternatives rejetées, invalidation | `54f02da`, `bf58f37`, `3884200`, `bb1a0cc` |
| Graphe temporel | Journal d'assertions du foyer après chaque décision ; bake-off Neo4j, FalkorDB et LadybugDB ; projection dans Neo4j, vérification quotidienne, reconstruction ; API et page d'exploration | `7fe27ee`, `35f2cbd`, `5bfd627`, `45379d7`, `6d78b06` |
| Produit | Page Investissements orientée décision, rapport mensuel, Performance honnête, Flash (dont annulation), simulation, laboratoire, réglages, graphe ; Discord sans montants (Flash, mensuel, système) ; démo déterministe | `8a5b2e9`, `20c808e`, `f169c48`, `933dd41`, `4644e9d` |
| Prévisions et preuves | Registre de modèles, référence contre challenger sur les flux du foyer, score CRPS, test séquentiel préenregistré, contrefactuels (« ne rien faire » contre « tout suivre ») | `5109659`, `45c265b`, `1d8049f` |
| Laboratoire fantôme | Hypothèses notées comme des prévisions (score de Brier), thèses, opportunités écartées ; isolé du cœur | `a67d456` |
| Rôles des modèles de langage | Narration vérifiée (aucun chiffre), chat qui reformule uniquement la décision enregistrée (contrôle de chaque chiffre et de chaque date, alias à la place des identifiants, protection contre l'injection) | `59f41c8`, `3da2cb0`, `009f893` |
| Automatisation | Simulation uniquement : intentions, contrôles avant ordre, approbation liée à l'empreinte de l'ordre, coupe-circuit, disjoncteur | `9469594`, `c46e10f` |

## 2. Fonctionnalités vérifiées

| Fonctionnalité | Comment c'est vérifié |
|---|---|
| Chaîne de décision intègre | Recalcul de la chaîne complète à chaque cycle quotidien ; falsification détectée en test d'intégration ; 72 épisodes recalculés sans anomalie sur une restauration |
| Pas de vente sans fiscalité connue | Une vente à impôt inconnu devient une REVIEW qui nomme la donnée manquante (tests du moteur) |
| Allocation prudente | Abstention tant qu'une ligne matérielle n'est ni classée ni valorisée (tests du moteur et de la page) |
| Statut réglementaire | Registre absent ou ancien de plus de 7 jours : la plateforme passe à « inconnu », jamais à « autorisé » ; dans le graphe, une plateforme sans statut est à risque |
| Flash | Budget de 4 par mois (exemptions : réglementaire, plateforme, liquidité), délai de 30 jours, heures calmes ; annulation quand une recommandation alertée est retirée |
| Discord | Textes sans montants ni noms ; une lettre morte `PRIVACY_GUARD` si un montant tentait de sortir |
| Suivi réel des recommandations | Rapprochement avec les transactions du ledger (même compte, même instrument, même sens, montant à ±25 %, fenêtre de dates) |
| Graphe « tel que connu » | Le test d'étanchéité compare Neo4j au journal à quatre instants. Il échoue quand on retire la borne de connaissance, ce qui prouve qu'il détecte bien les fuites d'information future |
| Simulation | Exécution en double : un seul remplissage ; ordre modifié après approbation : rejeté ; base : tout environnement autre que simulation refusé |
| Démo et admin | Chaque lecture admin refuse une réponse de démo (« session perdue ») ; la démo ne touche ni la base ni Neo4j |

## 3. Résultats des tests (2026-10-11, exacts)

| Suite | Résultat |
|---|---|
| API (`apps/api`, avec PostgreSQL) | 877 réussis, 0 échec |
| Worker (avec PostgreSQL) | 222 réussis, 0 échec |
| `packages/db` (avec PostgreSQL et Neo4j 5.26) | 38 réussis, 0 échec |
| Moteur (`finance-engine`) | 271 réussis |
| Autres paquets | external-investments 123, provider-runtime 77, ui 64, ai 48, env 31, provider-contract 16, redis 12, api-contract 8, prelude 5, powens 4 : tous réussis |
| Web (Vitest) | 107 fichiers, 719 réussis |
| E2E Playwright (démo, navigateur réel) | 70 réussis, 3 ignorés : les matrices visuelles, qui ne tournent qu'à la demande |
| Matrices visuelles (`VISUAL_REGRESSION=1`) | 3 réussies, sur des références locales régénérées après revue des écarts ; ces références ne sont pas versionnées |
| Services Python | knowledge-service 25, quant-service 78 : tous réussis |
| Scripts racine | Node 30, Bun 58 : tous réussis |
| Typage | 26 configurations TypeScript et le web : aucune erreur |
| Lint et format à l'échelle du dépôt | oxlint 0 erreur, 0 avertissement (1 268 fichiers) ; oxfmt conforme |
| Contrôles de build | Budget du bundle respecté (982,7 kB gzip sur 1 095 kB) ; aucun jeton interdit dans le bundle client ; parité compose et environnement ; manifeste Docker ; liens de documentation |
| Sauvegarde | Restauration vérifiée : 135 tables, 47 migrations, 35 déclencheurs, chaîne de 72 épisodes recalculée |

Échecs rencontrés pendant le chantier, tous corrigés et non masqués :
- Deux tests de registres dépendaient de l'ordre d'exécution sur une base partagée.
- La base de test locale était périmée (une migration avait été modifiée en cours de développement) : elle a été recréée depuis les migrations.
- Une régression de la démo Radar, que j'avais moi-même introduite.
- Un contournement du contrôle des chiffres du chat, trouvé par la revue de sécurité.
- Une erreur de lint.

Non exécuté, et pourquoi :
- Les appels réels aux modèles de langage (aucune clé, volontairement) : prompts, vérificateurs et repli sont testés avec de faux clients.
- Les fournisseurs réels (Powens, IBKR, Binance) et Discord réel : testés avec des doubles.
- Le lint repo complet via `pnpm` : Node local 22.17 alors que le dépôt exige au moins 24.21 ; les mêmes outils ont été lancés directement.

## 4. État du déploiement

- **Rien n'est déployé ni poussé.** Les commits sont sur `intelligence/v1`, en local.
- Tout est désactivé par défaut. Un déploiement ne change rien tant que les interrupteurs restent coupés, sauf l'arrêt des anciens canaux de recommandation, voulu, et réversible par `LEGACY_ADVISOR_RECOMMENDATIONS_ENABLED=true`.
- Ordre de mise en service (détail dans `docs/operations.md`) :
  1. Migrations 0039 à 0046.
  2. Données de référence (`intelligence-seeds`).
  3. Rattrapage du ledger, d'abord à blanc.
  4. Profil du foyer, politique et classification des lignes.
  5. Premier cycle, puis `DECISION_CYCLE_ENABLED`, `NOTIFICATION_RELAY_ENABLED`, `REGULATORY_REGISTERS_ENABLED`.
  6. `GRAPH_PROJECTION_ENABLED`, puis `bun scripts/graph-projection.ts rebuild`.
- À faire en même temps que le déploiement :
  - rotation du jeton et purge du cache CDN, conséquences du correctif SSR ;
  - mise à jour des fichiers `.env.example` ;
  - durcissement du rôle de base de données.

## 5. Preuves

- **Ledger** :
  - les déclencheurs refusent toute modification ou suppression (tests d'intégration) ;
  - les lectures se font « telles que connues » à une date ;
  - une synchro rejouée ne crée pas de doublon et versionne une transaction modifiée.
- **Moteur de décision** : 271 tests. Démo d'octobre 2026, entièrement fictive :
  - verdict URGENT : « Sortir de USDX (900 €) : convertir vers un stablecoin autorisé ou vendre contre euros, puis retirer » ;
  - réduire de 1 156 € la ligne Action A ;
  - acheter pour 4 100 € d'ETF obligataire (compte-titres) et pour 3 500 € d'ETF monde (PEA) ;
  - capacité d'investissement : 7 600 €, après un coussin de 6 600 € (3 mois de dépenses) ;
  - retirée depuis septembre : « Réduire l'exposition crypto de 712 € (Bitcoin) ».
- **Flash** : 6 alertes en démo, budget à 1 sur 4, dont une annulation. Texte Discord réel, sans montant : « [FLASH · RÉGLEMENTAIRE · CRYPTO] Sortie à organiser : une position n'est plus conforme à la réglementation. À faire avant le 31/12/2026. Détail dans Finance-OS (épisode demo-202). »
- **Rapport mensuel** :
  - octobre 2026 : 4 actions ;
  - septembre, côté suivi : 5 actions, 1 exécutée, 4 sans réponse ;
  - Discord : « [DÉCISION · OCTOBRE 2026] 4 actions ce mois-ci (CRYPTO, CTO, PEA). Aucun avantage prédictif démontré : le cœur suit la politique. … Empreinte du journal : 13cf465c53b5. »
- **Graphe** :
  - bake-off chiffré (`scripts/graph-bakeoff/RESULTS.md`) ;
  - projection dans Neo4j avec reprise après interruption sans doublon ;
  - reconstruction à l'identique (même empreinte), vérification enregistrée dans `graph_snapshot` ;
  - le graphe de démo compte 34 entités et 48 énoncés.
- **Performance** : « Aucune compétence démontrée » tant que le test séquentiel préenregistré ne rejette pas ; en démo, 2 épisodes et 9 actions, dont 1 exécutée.

## 6. Changements d'architecture et composants retirés

- **Une seule source de recommandations** : les épisodes de décision. Ce qui est retiré (arrêté, données conservées et lisibles comme historique) :
  - le plan d'action d'investissement et sa génération (réponse 410) ;
  - les recommandations quotidiennes de l'ancien conseiller, y compris l'ajustement de confiance par un modèle de langage ;
  - l'écriture dans l'ancien journal de décision (réponse 410) ;
  - les jobs `investment-action-plan` et `advisor-context` ;
  - le badge d'accueil fondé sur l'ancien système.
- **Le chat** répond désormais depuis la dernière décision enregistrée.
- **Graphe** : Neo4j Community 5.26 est retenu par la règle préenregistrée. Aucun moteur ne passe la porte à 13 M d'arêtes ; voir la décision consignée dans 04 §16. La projection partage la base Neo4j existante sous son propre label (`FoEntity`), sans toucher au graphe du service de connaissance.
- **Conservés volontairement** : le service de connaissance, le service quant et Qdrant. Le graphe du foyer ne remplace pas le corpus de recherche qu'ils servent, et je n'ai rien supprimé sans remplaçant vérifié.
- Les paramètres fiscaux vivent dans un jeu de règles versionné dans le code ; la table `reg_rule` ne garde que les taux d'épargne, les plafonds et les échéances.

## 7. Opérations externes bloquées

| Opération | Raison | Ce qui est prêt |
|---|---|---|
| Déploiement en production | Pas d'accès à Dokploy ni au VPS | Liste de mise en service (§4) |
| Sauvegarde de production, test de restauration, copie hors site, archivage WAL | Pas d'accès | `scripts/db-backup.ts`, vérifié localement |
| Exports historiques avec les vrais identifiants | Identifiants en production uniquement | Outils sous `scripts/exports`, testés avec des doubles |
| Rotation du jeton et purge du CDN | Pas d'accès | Correctifs commités |
| Fichiers `.env.example` | Lecture des `.env.*` interdite dans ce bac à sable | Variables documentées dans `docs/configuration.md` |
| Durcissement des rôles de base | Administration de la base de production | Procédure dans `docs/operations.md` |
| Bake-off du graphe sur le VPS | Pas d'accès | Harnais prêt et reproductible |
| Appels réels aux modèles de langage | Aucune clé, volontairement | Fonctions désactivées par défaut, vérificateurs testés |

## 8. Validations qui demandent du temps calendaire

| Validation | Mécanisme en place | Premier résultat utile |
|---|---|---|
| Compétence de prévision des flux du foyer | Deux modèles préenregistrés, émission et résolution mensuelles, test séquentiel (e-process) | Plusieurs années de mois résolus |
| Calibration du jugement du propriétaire | Hypothèses du laboratoire notées (Brier contre 0,5) | Quelques dizaines d'hypothèses résolues |
| Qualité des décisions contre une politique passive | Épisodes chaînés, rapprochement avec les transactions, contrefactuels à 30 jours | Plusieurs mois de cycles |
| Détecteur réglementaire | Instantanés quotidiens des registres et changements d'état | Premiers changements réels |
| Stabilité du graphe en production | Critère préenregistré de 30 jours sous plafond mémoire, vérification quotidienne | 30 jours après activation |

## 9. Guide d'exploitation simple

- **Sauvegarder** : `bun scripts/db-backup.ts backup …` puis `verify …`. Une sauvegarde ne compte qu'après « RESTORE VERIFIED ».
- **Restaurer** : restaurer la dernière sauvegarde vérifiée. Le graphe n'a pas besoin de sauvegarde : `bun scripts/graph-projection.ts rebuild` le reconstruit depuis le journal.
- **Contrôles courants** :
  - « Journal intègre » sur la page Investissements ;
  - lettres mortes de la file de notifications ;
  - `graph-projection.ts status` ;
  - dernières lignes de `graph_snapshot`.
- **Incidents** :
  - tempête de Flash : `NOTIFICATION_RELAY_ENABLED=false` (les messages restent en file) ;
  - Neo4j en panne : seul l'explorateur répond 503, les décisions continuent ;
  - registre cassé : les plateformes passent à « inconnu » après 7 jours ;
  - avis d'intégrité du journal : ne jamais « corriger » un hachage, comparer avec la dernière sauvegarde vérifiée.
- **Retour arrière** :
  - couper les interrupteurs (`DECISION_CYCLE_ENABLED`, `NOTIFICATION_RELAY_ENABLED`, `REGULATORY_REGISTERS_ENABLED`, `FORECASTS_ENABLED`, `GRAPH_PROJECTION_ENABLED`) avant de revenir à une image antérieure ;
  - `LEGACY_ADVISOR_RECOMMENDATIONS_ENABLED=true` réactive les anciens canaux ;
  - les nouvelles tables restent en place, non lues ; ne jamais les supprimer sans sauvegarde vérifiée.

## 10. Parcours utilisateur (démo, reproductible)

1. **Accueil** : « 4 actions à traiter », avec un lien « Voir la décision ».
2. **Investissements**. La décision d'octobre :
   - verdict URGENT et capital (patrimoine financier 71 800 €, liquidités 14 200 €, coussin visé 6 600 €, investissable 7 600 €) ;
   - les actions par compte, avec le moment, la priorité, l'alerte associée et le détail des raisons, des risques, des alternatives écartées et de l'invalidation ;
   - la recommandation annulée depuis septembre, les alertes Flash et la provenance (version du moteur, politique validée) ;
   - l'historique des deux décisions, avec le journal vérifié.
3. **Rapport** : le mois en une page, avec le suivi du mois précédent.
4. **Performance** : « Aucune compétence démontrée », les modèles préenregistrés et leur statut, le suivi des décisions.
5. **Flash** : toutes les alertes, la raison d'une retenue (budget, délai) et le budget du mois.
6. **Simulation** : « aucun ordre réel n'est jamais envoyé » sur tous les états ; en admin, proposer, approuver contre l'empreinte de l'ordre, exécuter en simulation.
7. **Graphe** : l'exposition par compte et par plateforme, puis une entité (par exemple la plateforme crypto) avec ses versions, ses sources et ses voisins, telle que connue à une date choisie.
8. **Réglages** : profil du foyer, politique, classification des instruments.
9. **Laboratoire** (IA) : hypothèses et thèses, isolées du cœur.
10. **Discord**, une fois activé : Flash et récapitulatif mensuel sans aucun montant.

Pour le reproduire : lancer l'API et le web en mode démo, comme dans `playwright.config.ts`, et ouvrir `/investissements`. Le test E2E `e2e/intelligence-demo.spec.ts` parcourt ces pages.
