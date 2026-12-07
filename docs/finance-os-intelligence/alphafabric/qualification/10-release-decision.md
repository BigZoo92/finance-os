# Décision de mise en production AlphaFabric (mise à jour 2026-12-04)

Ce document conclut la qualification. Il s'appuie sur :

- la [matrice de preuves](00-evidence-matrix.md) ;
- les rapports [01](01-data-path.md) à [09](09-vps-and-rollout.md) ;
- [`SETUP_REQUIRED.md`](../../../../SETUP_REQUIRED.md).

Rien n'a été déployé et aucun ordre n'a été transmis. Le trading réel n'est pas activé et n'est pas activable : il exigerait une nouvelle autorisation écrite, distincte, explicite et limitée.

**Depuis le 2026-11-06**, AlphaFabric tourne en « prod locale » sur les **vrais comptes du propriétaire** : Powens (banques, Trade Republic, Fortuneo), IBKR Flex, Binance, actifs manuels. Le propriétaire a aussi pris deux décisions qui changent les critères :

- **Pas d'historique payant.** L'offre EODHD Historian ne sera pas prise. Les ETF reposent sur un an d'historique et sur la référence « historique court » M0s.
- **Pas de critère de durée.** Les critères qui exigent des mois de résolutions prospectives (calibration, regret, alpha) ne bloquent plus. Ils restent affichés « en attente », jamais « validés ».

## 1. Verdict

| Cible | Décision | Pourquoi |
|---|---|---|
| **Staging privé en lecture seule** (étape 1 de [09](09-vps-and-rollout.md)) | **GO** | CI complet vert sur le code final. Retour arrière prouvé, pile Compose saine, restauration à un instant donné prouvée. Aucune fuite, aucune fausse promotion au-delà de 5 % en famille. Le conseiller tourne sur de vraies positions et s'abstient visiblement là où il manque une information. |
| **Production : déployer le code, fonctions AlphaFabric éteintes** | **GO conditionnel** | Les migrations 0047 à 0053 sont additives. **Condition :** répéter d'abord un déploiement et un retour arrière sur le staging Dokploy réel, jamais essayé à ce jour. |
| **Production : activer le conseiller** | **GO conditionnel** | Les conditions sont : (1) le propriétaire renseigne ses réglages (dépenses essentielles, politique validée, classement des deux supports d'assurance-vie), sinon le cycle s'abstient faute d'information ; (2) le staging tourne quelques jours sans incident ; (3) une restauration est faite sur un hôte séparé. Calibration, regret et alpha resteront « en attente » des mois, et l'interface le dit. |
| **Notifications Discord** (relais) | **NO-GO** | Webhooks par canal absents, et aucune semaine de notifications journalisées puis relues. |
| **Paper, live** | Hors périmètre | Paper : seulement avec la clé d'autorisation du propriétaire. Live : jamais sans nouvelle autorisation écrite. |

## 2. Défauts

### P0 : aucun

Aucun défaut ne permet de transmettre un ordre, de déplacer de l'argent, d'exposer un secret ou une donnée privée, ou de présenter une simulation comme une preuve.

### P1 corrigés pendant la qualification

| # | Défaut | Correctif | Preuve |
|---|---|---|---|
| 1 | Une prévision promue était présentée comme un **alpha démontré** | `270c500` : statut distinct (`forecastStatus`) | Tests API, contrat et web |
| 2 | **Fausses promotions non maîtrisées en famille** (somme des α 0,267) | `f69deaf` : registre d'α et e-process à bornes de perte prévisibles | Étude sous H0 : 17,1 % → 0,13 % [0,07 ; 0,26] ([02](02-promotion-gates.md)) |
| 3 | Contrôle de fuite **codé en dur** à « aucune fuite » | `a017006` : sonde à chaque cycle | Cycles réels : 0 modèle fautif ; un tricheur est rejeté |
| 4 | **Plus de simulations suffisaient à faire agir** | Méta-moteur 2.0, règle robuste ([03](03-decision-robustness.md)) | Grille d'invariance : 0/5 → 5/5 avant, 0/5 après |
| 5 | Indépendance des sources comptée par domaine | `b1aea3f` | Tests ([05](05-temporal-graph.md)) |
| 6 | Dépôts SEC **datés publics trop tôt** | `26b52b9`, `4b40ac9` | Rejeu réel : 0 version publique anticipée |
| 7 | Archive WAL brute, sans purge | `c102718` | 51 fois moins d'octets ; restauration à T exacte ([07](07-security-ops-audit.md)) |
| 8 | **La pile de production ne démarre pas** (`migrate` hors réseau) | `22636c9` | `compose up` sain |
| 9 | Erreurs de l'API en texte brut | `1606fac` | Pile réelle |
| 10 | `x-forwarded-for` du visiteur relayé au limiteur de connexions | `ec8973e` | Tests du proxy |
| 11 | **Plusieurs banques ajoutées d'un coup : seule la dernière était suivie** (Fortuneo perdue) | `4d6b788` : toutes les connexions de l'utilisateur Powens sont enregistrées ; une synchronisation retrouve les manquantes | Données réelles : 7 connexions |
| 12 | **Aucun moyen d'ajouter une deuxième banque** | `ac5a3c34` : bouton « Ajouter une banque » | Tests web |
| 13 | **PEA, CTO, assurance-vie et PER lus comme du cash** : le conseiller aurait proposé d'investir de l'argent déjà investi | `41de8df7` : lignes de titres Powens (ISIN, quantité, valeur) ; ligne opaque si le détail manque | Données réelles : le PEA est lu comme un ETF |
| 14 | **Assurance-vie lue à 0 €** : Powens donne des quantités nulles, que le registre jetait | `65a7d465` : ligne comptée en euros | Données réelles : 2 lignes au lieu de 0 |
| 15 | **IBKR invisible** : la réponse Flex sur 365 jours contient 261 relevés, et seul le plus ancien était lu | `ce914228` : dernier relevé pour les soldes, tous pour les mouvements | Données réelles : 1 position cash, 3 flux |
| 16 | **Lancement global de l'orchestration toujours en erreur 500** (date passée brute à la base) | `6893a5bb` | Reproduit puis corrigé sur une pile jetable |
| 17 | **Listes déroulantes inutilisables dans les fenêtres** (z-index 50 sous 70) : l'actif manuel ne pouvait pas être saisi | `fada17be` : couches flottantes à 75, ordre figé par un test | Tests UI |

### Bloquants ouverts (pas des défauts de code)

| # | Bloquant | Statut |
|---|---|---|
| B1 | Historique des ETF (M0 exige 2 ans) | **Levé par décision du propriétaire** : M0s sur un an, élargie ×1,4 (calibrage de recherche, [01](01-data-path.md)). Les ETF arrivent par rotation, 20 appels EODHD par jour. |
| B2 | Positions réelles jamais lues | **Levé** : prod locale sur les vrais comptes. |
| B3 | Aucune résolution prospective | **Hors critère par décision du propriétaire.** Le cycle tourne quand la machine tourne, et les premières résolutions arrivent à 7 jours. |
| B4 | Restauration sur un hôte séparé, copie hors site | **Ouvert** : il faut le serveur. |
| B5 | Déploiement et retour arrière sur Dokploy | **Ouvert** : il faut le staging. |

### P2

- **Corrigés :**
  - tests sensibles à la charge (`c8ae4980`) ;
  - `smoke-prod.mjs` vise l'API derrière la bordure (`b797e2a4`) ;
  - textes sans points-virgules (`3634e8bd`) ;
  - instantanés visuels régénérés (`2d535a98`) ;
  - E2E admin réel sur option (`a5c32d0f`) ;
  - gate de stratégie câblé, `NO_STRATEGY_REGISTERED` (`25eff058`) ;
  - classement des comptes Powens (`c76f4e71`) ;
  - vérification X : vraie raison affichée, refus non facturés (`df2c64af`) ;
  - fonds de l'univers classés automatiquement (`8a2db310`) ;
  - budget EODHD partagé entre tous les appelants (`6d6051c6`).
- **Ouverts :**
  - puissance réduite par le contrôle en famille (prix de l'erreur de type I maîtrisée) ;
  - promotion d'affirmations désactivée ;
  - une erreur affirmée du planificateur GraphRAG sur 10 ;
  - points médians et tirets cadratin dans quelques textes du moteur, interdits par la charte ;
  - OpenAI en HTTP 429 ;
  - Python 3.14 en local contre 3.12 épinglé.
- **Acceptés** ([07](07-security-ops-audit.md), § 5.4).

## 3. Reproductibilité

Voir [06](06-reproducibility.md). Le rejeu complet du workflow CI (validate, integration, e2e-smoke) passe sur le code final (`fada17be`), vérifié sur une copie propre de la branche.

| Contrôle | Résultat |
|---|---|
| moon-ci | 61 tâches, dont 783 tests web et 65 tests UI |
| Intégration | db 96, api 27, worker 21, reconstruction du graphe 9, restauration |
| E2E | 74 réussis |
| Autres | lint, format, contrôle des skills, scan de secrets (0 trouvaille sur 3 597 fichiers) |

## 4. Données et configuration

La liste complète est dans [`SETUP_REQUIRED.md`](../../../../SETUP_REQUIRED.md) ; la prod locale est décrite dans [`docs/local-dev.md`](../../../local-dev.md).

Au premier déploiement :

1. Sauvegarder, vérifier et copier hors site la base de production.
2. Laisser `migrate` appliquer les migrations 0047 à 0053.
3. Lancer une fois `bun scripts/graph-projection.ts rebuild` (projecteur en version 2).
4. Publier `WEB_PORT` vers la bordure seulement.
5. Régler les drapeaux de l'étape 1 de [09](09-vps-and-rollout.md).
6. Mettre `MARKET_DATA_EODHD_ENABLED=false`, pour que le rafraîchissement des cours n'épuise pas le quota gratuit.

## 5. Budget VPS, déploiement par étapes, retour arrière

Voir [09](09-vps-and-rollout.md) : 8 Go de RAM, 4 vCPU, 80 Go de SSD. Le retour arrière commence par couper les drapeaux, puis remet l'image précédente sur la base migrée. Aucune migration destructive.

## 6. Tableau de bord d'acceptation

`bun --env-file=.env scripts/qualification/acceptance-report.ts`, sur la base du propriétaire (vraies positions), le 2026-12-04 : **OK 9 · ATTENTE 5 · ÉCHEC 4**.

- **OK :**
  - titres détenus couverts par une série prévisible (1/1) ;
  - cryptos prévisibles et à jour ;
  - positions réelles présentes ;
  - 0 fuite, 0 fausse promotion ;
  - coûts (1 $ sur 30 jours, budget 10 $).
- **ATTENTE :** calibration M0 et M0s, alpha, regret, contrefactuels. Tous dépendent du temps.
- **ÉCHEC :** couverture et fraîcheur des ETF de l'univers **non détenus**. La rotation EODHD les comble en deux à trois semaines.

Premier épisode de décision réel : verdict d'**abstention**, score de qualité des données 0,68. Il manque les dépenses essentielles et la politique validée, et deux supports d'assurance-vie ne sont pas classés.

## 7. Ce que seul le propriétaire peut faire

1. **Renseigner ses réglages** dans `/investissements/reglages` : dépenses essentielles, validation d'une politique, classement de « GMO EUROS » (fonds euros) et de « GMO POSTE AVENIR ».
2. **Pousser la branche.** Les commits sont locaux.
3. **Décider du sort des outils installés hors du dépôt**, non suivis par git : skill impeccable, agents, hooks `.github/hooks` et `.codex/hooks.json`. Leur code tiers fait échouer lint, format et contrôle des skills sur le poste local, pas sur la branche.
4. **Ouvrir le staging** et une copie hors site des sauvegardes.
5. **Régénérer le webhook d'alertes**, partagé une fois en clair dans une conversation.
