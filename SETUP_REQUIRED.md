# SETUP_REQUIRED : ce que seul le propriétaire peut fournir

Mis à jour le 2026-10-22, branche `alphafabric/v1`. Ce fichier ne contient **aucun secret** : les valeurs se placent dans l'environnement du serveur (secrets Dokploy) ou dans un `.env` local non versionné, jamais dans git, un ticket ou un message.

**Règles communes pour chaque secret :**
- Il se saisit dans les variables secrètes de Dokploy (production) ou dans `.env` (local), puis on redémarre le service concerné.
- On ne le colle jamais dans un chat, un commit, un rapport ou un journal.
- Les tests ci-dessous n'affichent jamais la valeur.
- Un secret exposé se régénère chez le fournisseur.

**Statut des tests réels faits le 2026-10-22 :**

| Élément | Résultat |
|---|---|
| EODHD | Clé valide, **offre gratuite** : 26 symboles confirmés, 1 an d'historique |
| Anthropic | Appel réel réussi |
| OpenAI | **HTTP 429** (quota du compte) |
| Webhook d'alertes Discord | HTTP 204, message livré |
| SEC EDGAR | Voir la ligne 3 du tableau ci-dessous |

## Tableau récapitulatif

| # | Élément | Staging lecture seule | Production | Coût |
|---|---|---|---|---|
| 1 | Historique de prix des ETF (EODHD Historian) | **Obligatoire** pour prévoir les ETF du PEA et du CTO | **Obligatoire** | 199,90 €/an ou 19,99 €/mois |
| 2 | CSV de VL d'émetteurs (repli gratuit) | Facultatif | Facultatif | 0 € |
| 3 | User-Agent SEC EDGAR | Facultatif (graphe du monde) | Facultatif | 0 € |
| 4 | Clé Anthropic | Facultatif (challenger de langage, extraction) | Facultatif | à l'usage, environ 0,16 $/jour pour le challenger |
| 5 | Clé OpenAI (secours) | Facultatif | Facultatif | à l'usage |
| 6 | Webhooks Discord par canal | **Non** : rester éteint | Facultatif, après les tests de qualité des notifications | 0 € |
| 7 | Webhook d'alertes ops | Recommandé | **Obligatoire** | 0 € |
| 8 | Accès production (VPS, Dokploy, GHCR) | **Obligatoire** pour déployer | **Obligatoire** | celui du VPS |
| 9 | Stockage hors site chiffré des sauvegardes | Recommandé | **Obligatoire** | quelques €/mois |
| 10 | Données réelles du foyer (Powens, IBKR Flex, Binance) | **Obligatoire** pour des recommandations réelles | **Obligatoire** | selon les abonnements existants |
| 11 | Clé d'autorisation paper (IBKR paper) | Non | Facultatif, jamais live | 0 € |

---

## 1. Historique de prix des ETF : EODHD « Historian »

- **Utilité :** les prévisions et décisions informées sur le cœur du patrimoine (PEA, CTO). La référence M0 exige **504 séances, soit environ 2 ans**. L'offre gratuite n'en donne qu'un an, donc les ETF s'abstiennent aujourd'hui.
- **ETF à couvrir :** les 26 fonds de `packages/market-data/src/universe.ts`.
  - **PEA (13) :** CW8.PA, EWLD.PA, DCAM.PA, WPEA.PA, PSP5.PA, ESE.PA, PUST.PA, PAEEM.PA, PAASI.PA, PTPXE.PA, MSE.PA, C40.PA, RS2K.PA.
  - **CTO (13) :** MEUD.PA, IWDA.AS, SXR8.XETRA, VWCE.XETRA, VWRL.AS, EMIM.AS, IPRP.AS, EUNA.XETRA, IEGA.AS, IBGS.AS, IEAC.AS, XEON.XETRA, 4GLD.XETRA.
  - Les 26 symboles sont confirmés contre EODHD (2026-10-22 et 2026-10-23).
  - **À vérifier par toi :** que les ETF réellement détenus figurent bien dans cette liste. Sinon, il faut les ajouter à l'univers, et une ligne manquante reste visible comme abstention.
- **Pourquoi ce choix :** voir `docs/finance-os-intelligence/alphafabric/qualification/01-data-path.md`. Les conditions d'EODHD permettent à un utilisateur non professionnel de stocker et d'analyser les données à des fins privées ; elles interdisent la redistribution. Yahoo et FRED sont exclus par leurs conditions.
- **Lien :** https://eodhd.com/pricing (offre « EOD Historical All-World »).
- **Coût :** 199,90 €/an (soit 16,66 €/mois) ou 19,99 €/mois. **Rien n'a été acheté.**
- **Variable :** `EODHD_API_KEY`, la même clé : l'abonnement s'applique au compte.
- **Procédure :**
  1. Souscrire l'offre sur le compte EODHD existant.
  2. La clé reste la même : rien à changer dans `.env` ni dans Dokploy.
  3. Lancer le chargement :
     ```sh
     bun scripts/market-data/fetch-history.ts --only=eodhd
     bun scripts/market-data/load-cache.ts
     ```
     avec `DATABASE_URL` pointant sur la base cible. Cela fait 3 appels par fonds, soit 78 appels.
- **Test de validation :**
  ```sh
  bun --env-file=.env scripts/qualification/eodhd-validation.ts --symbols=CW8.PA,EMIM.AS,4GLD.XETRA --max-calls=3
  ```
  **Attendu :** `status: ok`, et un `first` antérieur d'au moins 2 ans à aujourd'hui (l'offre gratuite donne le 2025-10-22). Ensuite, `scripts/qualification/acceptance-report.ts` doit passer la couverture PEA/CTO en OK.

## 2. CSV de VL des émetteurs : repli gratuit, manuel

- **Utilité :** compléter l'historique sans abonnement. L'offre EODHD gratuite assure ensuite la mise à jour quotidienne de 15 fonds au plus (20 appels par jour).
- **Statut :** facultatif. C'est fragile : téléchargement manuel, et une VL n'est pas le prix de marché, même si l'écart est faible pour un ETF liquide.
- **Liens :** les pages produit des émetteurs (Amundi ETF, iShares de BlackRock, Vanguard, Xtrackers), rubrique historique des VL. **Lis les conditions d'utilisation de chaque site avant de télécharger** : elles n'ont pas été vérifiées ici.
- **Coût :** 0 €.
- **Variable :** aucune.
- **Procédure :**
  ```sh
  bun scripts/market-data/import-csv.ts <fichier.csv> --instrument=isin:<ISIN> --kind=bars \
    --origin="<émetteur, page, date>" --delimiter=semicolon --decimal=comma --date-format=DD/MM/YYYY
  ```
  Le fichier est rejeté en bloc à la moindre anomalie ; c'est voulu.
- **Test de validation :** code de sortie 0, puis le rapport d'acceptation (couverture de l'instrument ≥ 504 séances).

## 3. User-Agent SEC EDGAR

- **Utilité :** capturer les dépôts 8-K, 10-K et 10-Q des sociétés suivies, qui alimentent le graphe du monde et le challenger événementiel. La politique d'accès de la SEC exige un User-Agent déclaré.
- **Statut :** facultatif. Pipeline éteint par défaut (`KNOWLEDGE_PIPELINE_ENABLED=false`). **Testé le 2026-10-23 : fonctionne.** 40 requêtes, 0 échec ; 131 dépôts sur un an, soit 152 événements, dans une base dédiée. Le User-Agent a été passé seulement sur la ligne de commande.
- **Lien :** https://www.sec.gov/os/accessing-edgar-data.
- **Coût :** 0 €.
- **Variable :** `SEC_EDGAR_USER_AGENT`, au format `NomApplication contact@domaine`. Utilise celui que tu as indiqué, saisi **uniquement** dans l'environnement du serveur.
- **Procédure :** l'ajouter dans les secrets Dokploy du worker. Le correctif d'indépendance des sources est fusionné (`b1aea3f`). `KNOWLEDGE_PIPELINE_ENABLED=true` capte les dépôts SEC (extraction déterministe). Il capte aussi les nouvelles déjà stockées, extraites par modèle **en quarantaine** dans la limite des budgets d'extraction. Aucune affirmation de recherche n'est promue tant que la précision des extracteurs n'est pas mesurée.
- **Test de validation :** dans une base jetable dont le nom commence par `finance_os_graph_`, `DATABASE_URL=… SEC_EDGAR_USER_AGENT='…' bun scripts/research/graph-real-records.ts ingest`. Attendu : 0 échec EDGAR, au moins un dépôt capté, et une deuxième exécution qui ne crée rien. Le détail est dans `qualification/05-temporal-graph.md`, section 2.

## 4. Clé Anthropic

- **Utilité :** le challenger de langage (prévisions shadow, jamais une décision), l'extraction de nouvelles en quarantaine, et le planificateur de questions du graphe.
- **Statut :** facultatif. **Testée le 2026-10-22 : fonctionne** (`claude-sonnet-4-6`, 0,008 $ par appel).
- **Lien :** https://console.anthropic.com/settings/keys.
- **Coût :** à l'usage. Environ 20 appels par jour pour le challenger (≈ 0,16 $/jour), plafonnés par les budgets ci-dessous.
- **Variables :** `AI_ANTHROPIC_API_KEY`, `KNOWLEDGE_EXTRACTION_DAILY_BUDGET_USD`, `KNOWLEDGE_EXTRACTION_MONTHLY_BUDGET_USD`, et `MARKET_LLM_CHALLENGER_ENABLED=true` pour activer le challenger.
- **Procédure :** clé dans les secrets du worker, budgets explicites, puis le drapeau.
- **Test de validation :**
  ```sh
  QUALIFICATION_DATABASE_URL=<base avec données crypto> bun --env-file=.env scripts/qualification/llm-ping.ts --provider=anthropic
  ```
  **Attendu :** `anthropic: ok` et des quantiles croissants.

## 5. Clé OpenAI (secours)

- **Utilité :** fournisseur de secours, utilisé seulement si la clé Anthropic est absente.
- **Statut :** facultatif. **Testée le 2026-10-22 : HTTP 429** (quota ou facturation du compte).
- **Lien :** https://platform.openai.com/settings/organization/billing.
- **Coût :** à l'usage.
- **Variable :** `AI_OPENAI_API_KEY`.
- **Procédure :** vérifier le crédit et la facturation du compte. Sinon, la retirer : Anthropic suffit.
- **Test de validation :** `… llm-ping.ts --provider=openai`, attendu `openai: ok`.

## 6. Webhooks Discord par canal (Flash, rapport mensuel, système)

- **Utilité :** notifications Flash, rapport mensuel court et messages système. Tous passent par la garde de confidentialité (aucun montant).
- **Statut :**
  - **staging : rester éteint** (`NOTIFICATION_RELAY_ENABLED=false`) ;
  - production : facultatif, et seulement après les tests de qualité des notifications.
- **Lien :** https://support.discord.com/hc/en-us/articles/228383668 (créer un webhook par salon).
- **Coût :** 0 €.
- **Variables :** `DISCORD_WEBHOOK_FLASH_URL`, `DISCORD_WEBHOOK_MONTHLY_URL`, `DISCORD_WEBHOOK_SYSTEM_URL`. **Absentes aujourd'hui.**
- **Procédure :** un salon privé par canal, puis les URL dans les secrets du worker, puis `NOTIFICATION_RELAY_ENABLED=true` en dernier.
- **Test de validation :**
  ```sh
  bun --env-file=.env scripts/qualification/discord-ping.ts --var=DISCORD_WEBHOOK_SYSTEM_URL
  ```
  **Attendu :** `HTTP 204 delivered`.

## 7. Webhook d'alertes ops

- **Utilité :** alertes du moniteur (erreurs 5xx, santé, battement de cœur du worker, disque, âge des sauvegardes).
- **Statut :** obligatoire en production. **Testé le 2026-10-22 : HTTP 204.**
- **Variable :** `ALERTS_WEBHOOK_URL` (déjà présente localement), avec `ALERTS_ENABLED=true` en production.
- **Hygiène :** cette URL a été collée en clair dans une conversation. **Régénère ce webhook** dans Discord (paramètres du salon, Intégrations, Webhooks), puis remplace la valeur.
- **Test de validation :** `bun --env-file=.env scripts/qualification/discord-ping.ts`, attendu `HTTP 204 delivered`.

## 8. Accès production

- **Utilité :** déployer, appliquer les migrations (toutes additives), exécuter les sauvegardes, les restaurations vérifiées et les smoke tests.
- **Statut :** obligatoire pour toute mise en ligne. **Aucun accès n'a été utilisé ni demandé.**
- **Procédure :** `docs/deployment.md` et le plan de déploiement par étapes (`qualification/09-vps-and-rollout.md`). Au premier déploiement :
  - publier `WEB_PORT` vers la bordure seulement (par exemple `127.0.0.1:3000`) ;
  - lancer une fois `bun scripts/graph-projection.ts rebuild` (projecteur version 2) ;
  - répéter un retour arrière sur le staging avant la production (`qualification/10-release-decision.md`).
- **Test de validation :**
  - `pnpm smoke:prod --base https://<domaine>/api` : le script vise l'API, pas la racine du web ;
  - puis `GET /ops/production-health` (admin) ;
  - puis le rapport d'acceptation sur la base de production.

## 9. Stockage hors site des sauvegardes

- **Utilité :** survivre à la perte du VPS. Les sauvegardes contiennent des données financières personnelles.
- **Statut :** obligatoire en production.
- **Choix :** un stockage objet compatible S3 ou un second serveur, au choix du propriétaire. Chiffrer avant copie, avec `age` et une clé privée hors du serveur.
- **Coût :** quelques euros par mois.
- **Procédure :** `docs/operations.md`, section « Backup and verified restore » : `backup`, `verify`, puis copie chiffrée, quotidiennement.
- **Test de validation :** `bun scripts/db-backup.ts verify …`, qui doit imprimer `RESTORE VERIFIED` sur une copie restaurée **depuis le stockage hors site**.

## 10. Données réelles du foyer

- **Utilité :** positions, prix de revient, lots fiscaux, enveloppes et trésorerie. Sans elles, aucune recommandation réelle : le moteur s'abstient visiblement et n'invente rien.
- **Statut :** obligatoire pour l'usage réel. Ces données ne vivent qu'en production : aucune donnée réelle du foyer n'a été lue pendant la qualification.
- **Procédure :** connexions Powens et IBKR Flex, et export Binance, déjà gérés par l'application (`docs/integrations.md`), en lecture seule.
- **Test de validation :** le rapport d'acceptation sur la base de production montre « Positions réelles du foyer » en OK, et la couverture des positions par les données de marché.

## 11. Autorisation paper (facultatif, jamais live)

- **Utilité :** exécuter des ordres **fictifs** sur un compte IBKR paper (`DU…`).
- **Statut :** facultatif, sans intérêt pour le conseiller en lecture seule.
- **Variable :** `PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY`. La clé privée Ed25519 reste hors ligne, chez toi.
- **Le trading réel est impossible dans ce code.** Il exigerait une nouvelle autorisation écrite, distincte, explicite et limitée.
