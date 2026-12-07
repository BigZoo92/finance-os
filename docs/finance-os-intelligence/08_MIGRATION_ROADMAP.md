# 08 — Feuille de route de migration

> **Étude Finance-OS Intelligence** · 2026-10-10 · commit `8dc6ebe` · statut : **étude — proposition, pas un contrat durable**. Tout ce document est **[PROPOSED]**. **Rien de cette feuille de route n'est engagé sans l'approbation du propriétaire** ; aucune phase n'introduit d'exécution réelle sans autorisation écrite. Les durées sont indicatives, pour un opérateur unique assisté d'agents de code.

## 0. Principes de séquencement

1. **Ne plus rien perdre d'abord** : sauvegardes et archives de ce qui ne se rachète pas, avant toute intelligence (WC-01).
2. **La vérité avant l'intelligence** : ledger point-in-time, identité, valorisation datée et fiscalité avant toute prévision.
3. **Le gain certain avant le gain hypothétique** : cœur déterministe (liquidité, localisation, impôt, échéances) avant le registre de prévisions, le registre avant le satellite.
4. **Supprimer avant d'ajouter** : chaque phase retire au moins autant de complexité morte qu'elle en introduit, jusqu'à l'assainissement du budget mémoire.
5. **Toute nouveauté passe par le shadow** ; toute option ambitieuse passe par son test décisif pré-enregistré (`03` §4).
6. **Chaque phase est réversible** jusqu'à sa porte de validation.

```mermaid
flowchart LR
  P0["Phase 0<br/>sauvegarder, archiver,<br/>assainir, sécuriser"] --> P1["Phase 1<br/>socle de preuves"]
  P1 --> P2["Phase 2<br/>cœur déterministe<br/>et produit"]
  P1 --> P3["Phase 3<br/>graphe temporel"]
  P2 --> P4["Phase 4<br/>prévisions<br/>et évaluation"]
  P3 --> P4
  P4 --> P5["Phase 5<br/>expériences<br/>sous porte"]
  P5 --> P6["Phase 6<br/>satellite et automatisation<br/>sur autorisation écrite"]
  P3 -->|"bascule du détecteur SQL vers le graphe"| P2
```

## 1. Décisions datées à examiner dès maintenant (hors code)

Ces faits ne demandent aucun développement ; ils demandent l'attention du propriétaire. Ce sont des faits datés à re-vérifier, pas des ordres (`02` §12).

| Date | Fait | Ce qu'il faut examiner |
|---|---|---|
| maintenant | correctif de sécurité de la partie A non commité | revue, commit et déploiement par le propriétaire (§9) |
| maintenant | Binance France radiée depuis le 2026-07-02 ; retraits ouverts selon la presse ; chaque synchro actuelle ne lit que les 500 derniers trades de 50 paires au plus | **exporter tout l'historique** (trades, dépôts, retraits depuis l'origine) avant une éventuelle désactivation : il conditionne le calcul fiscal crypto (RG-06, RG-08) |
| 2026-10-20 | vote du PLF 2027 (taxation des conversions crypto → stablecoin, PFU à 34,4 %, report des moins-values crypto) | re-vérifier les règles après le vote (RG-14) |
| ≈ janvier 2027 | fin de tolérance des services sur stablecoins non autorisés (ESMA, 2026-10-08) | plan de sortie d'un solde USDT éventuel et effet fiscal (RG-04) |
| avant le 2026-12-31 | versements PER, appariement des plus et moins-values crypto de l'année, abattement de l'assurance-vie | examen annuel des échéances (WC-03) |
| 2027-02-01 | révision des taux du Livret A, du LDDS et du LEP | échelle de liquidité (RG-10) |

## 2. Phases

### Phase 0 — Sauvegarder, archiver, assainir, sécuriser (semaines 0 à 2)

| Rubrique | Contenu |
|---|---|
| Objectif | ne plus perdre de données irremplaçables ; rendre le système restaurable ; libérer la mémoire ; clore la partie sécurité |
| Changements | sauvegardes PITR hors site et exercice de restauration (TDR-08) ; export complet et réconcilié de l'historique Binance (pagination par `fromId` ou fenêtres de temps, dépôts et retraits depuis l'origine) ; historique Flex IBKR sur la période maximale ; relevés Trade Republic, assurance-vie et PER archivés ; instantanés quotidiens des registres AMF et ESMA (CSV écrasés à la source) ; brut adressé par contenu (TDR-07) ; suppression de Qdrant et du miroir Neo4j actuel ; retrait des conteneurs knowledge et quant ; mesure de la mémoire réelle ; déploiement du correctif de la partie A ; correctif des en-têtes de sécurité et du `no-store` des pages SSR, **sur autorisation du propriétaire** (`01` §13.2) ; revue de la sémantique « jeton interne = admin » sur les lectures de l'API (`01` §12) |
| Correctifs rapides | FRED (tri descendant et date de début, ou vintages ALFRED) ; `valueAsOf` IBKR = date du rapport ; date de publication du fournisseur « FRED comme news » ; garde contre les sommes multi-devises ; filtre `last_seen_at` contre les positions fantômes ; suppression du repli démo dans les fetchers admin ; signaux X retirés des prompts ; timeouts des clients LLM ; `ops-alerts` qui bascule son état après l'envoi ; bandeau réglementaire Binance |
| Migrations de données | aucune destructive ; les archives sont additives |
| Ruptures | conteneurs Qdrant, Neo4j (miroir), knowledge et quant retirés |
| Parallèle | aucun |
| Porte de validation | restauration réussie avec empreintes identiques ; export Binance réconcilié aux soldes (écart inexpliqué = perte en cours, à traiter) ; pic mémoire mesuré sous 75 % de l'hôte ; HTML anonyme sans donnée admin et accès admin fonctionnel en production ; en-têtes de sécurité et `no-store` présents sur les pages SSR |
| Tests | script de restauration ; rapport de réconciliation ; tests de sécurité existants et ajoutés |
| Retour arrière | conteneurs réintroduits depuis l'historique de Compose ; les sauvegardes et archives sont additives |
| Critère de sortie | la porte de validation |
| Risque | faible ; le principal est un export Binance incomplet si l'accès disparaît avant |

### Phase 1 — Socle de preuves (semaines 2 à 8)

| Rubrique | Contenu |
|---|---|
| Objectif | une vérité point-in-time pour l'argent, les positions, les prix, les règles |
| Changements | schéma de faits append-only à trois horloges (TDR-01) ; `ingest_run` et manifeste du brut ; référentiel d'instruments (identifiant interne, alias datés ISIN, FIGI, LEI, MIC, CAIP-19 ; OpenFIGI, GLEIF) ; valorisation multidevise au taux de la date (historique BCE) ; lots fiscaux (prix moyen pondéré en CTO, portefeuille global en crypto) ; détentions du PEA, de l'assurance-vie et du PER par import de relevés ; file PostgreSQL et outbox (TDR-03) ; chaîne de hachage et ancrage (TDR-07) ; couche de règles réglementaires et fiscales versionnées avec TTL (`05` §10.8) ; montée vers PostgreSQL 18 si le calendrier le permet |
| Migrations de données | backfill depuis les archives de la phase 0 et les fenêtres encore ouvertes des fournisseurs ; historique FX ; prix bruts et opérations sur titres ; vintages macro |
| Ruptures | worker réécrit en jobs durables ; registre de refresh en mémoire retiré ; anciennes tables à upsert gelées en lecture |
| Parallèle | double écriture ancien schéma + ledger pendant 4 semaines ; comparaison nocturne des soldes et positions |
| Porte de validation | test d'étanchéité (reconstruction à 20 dates passées avec corrections rétroactives injectées) ; positions et soldes égaux aux relevés ; totaux en euros corrects ; recalcul des revenus imposables 2025 depuis les données brutes, tout écart de plus de 50 € expliqué (WC-02) |
| Tests | CI qui interdit les upserts sur les tables de faits ; tests de propriétés des vues as-of ; premières propriétés métamorphiques sur la valorisation et la fiscalité (WC-04) |
| Retour arrière | les lecteurs restent sur l'ancien schéma jusqu'à la porte ; bascule par configuration |
| Critère de sortie | toutes les lectures de positions et de soldes servies par le ledger ; ancien schéma gelé |
| Risque | moyen : périmètre, qualité des exports, formats de relevés |

### Phase 2 — Cœur déterministe et produit (semaines 6 à 12)

| Rubrique | Contenu |
|---|---|
| Objectif | dire chaque mois quoi faire, combien, où et quand, sans aucune prévision de rendement |
| Changements | modèle du ménage (flux, objectifs, tampon) ; échelle de liquidité ; routage entre enveloppes ; bandes et zone de non-transaction ; compilateur fiscal v1 (brouillons 2074, 2086, 3916 et 3916-bis, 2047) ; calendrier des échéances (WC-03) ; choix robuste de la politique et revue par le propriétaire (`05` §9) ; moteur de décision du cœur → `DecisionEpisode` ; porte de risque dans l'API ; page Investissements orientée décision ; réponses du propriétaire et réconciliation ; détecteur SQL des changements d'état directs, alimenté par les instantanés de registres de la phase 0 (le graphe prend le relais en phase 3, le SQL devient le secours) ; Flash des classes réglementaire, plateforme, risque, liquidité, excédent et annulation ; routeur de notifications et canaux ; lettre mensuelle v1 avec prédictions (WC-12) ; fixtures démo de toutes les surfaces |
| Migrations de données | profil, poches et politiques de stratégie → versions de politique ; anciens plans archivés en lecture seule |
| Ruptures | `/investissements` réécrite ; plan déplacé hors de `/ia` ; pipeline quotidien de l'advisor désactivé après le shadow |
| Parallèle | moteur en shadow (L1) pendant deux cycles mensuels, comparé au moteur minimal B3 et à l'ancien moteur B1 |
| Tests | épisodes figés rejoués à chaque modification, propriétés métamorphiques et mutants (WC-04) ; tests de contrat de l'API ; frontière démo/admin ; rejeu des Flash sur 24 mois ; concordance du détecteur SQL avec les événements réels rejoués |
| Porte de validation | deux cycles complets ; 100 % des épisodes rejouables au hash près ; mutants détectés à 80 % au moins ; revue par le propriétaire des premiers épisodes ; rejeu de 24 mois de Flash : au plus 1 par mois, moins de 10 % renversés sous 7 jours (WC-11) ; tests de frontière démo/admin |
| Retour arrière | interface ramenée au portefeuille en lecture ; épisodes conservés |
| Critère de sortie | niveau L2 atteint (conseil affiché et notifié) |
| Risque | moyen : justesse fiscale, lisibilité |

### Phase 3 — Graphe temporel (semaines 8 à 14)

| Rubrique | Contenu |
|---|---|
| Objectif | une vraie base de graphe temporelle en production, d'abord pour les changements d'état et les expositions |
| Changements | bake-off pré-enregistré sur le VPS (Neo4j Community, FalkorDB, LadybugDB ; `04` §16) ; journal d'assertions ; projecteur et changelog neutre ; ontologie v1 ; identité, registres et règles comme état du graphe ; transparence des ETF par relevés trimestriels (DA-08) ; détecteur de changements d'état du graphe (`04` §13), qui remplace le détecteur SQL de la phase 2 comme source des Flash ; explorateur as-of à la place de `/ia/memoire` ; récupération guidée par le graphe pour le critique et le narrateur |
| Migrations de données | les ~100 nœuds curés deviennent des assertions sourcées ; les données de l'ancien knowledge-service sont abandonnées après vérification qu'aucune n'est unique |
| Ruptures | knowledge-service supprimé s'il ne l'est pas déjà |
| Parallèle | détection SQL de secours des changements d'état critiques, qui doit concorder avec celle du graphe |
| Tests | suite du bake-off en CI ; contraintes de projection ; reconstruction déterministe aux empreintes identiques ; requêtes as-of sur données à corrections rétroactives ; concordance SQL/graphe |
| Porte de validation | critères du bake-off atteints ; reconstruction déterministe ; 0 violation de contrainte ; délai de détection mesuré sur des événements réels rejoués (radiation de Binance le 2026-07-02, déclaration de l'ESMA le 2026-10-08) ; évaluation de récupération sur 60 questions pour le seul rôle de récupération (`04` §12) |
| Retour arrière | supprimer et reconstruire la projection ; changer de moteur par adaptateur |
| Critère de sortie | expositions et changements d'état servis par le graphe en production |
| Risque | moyen : mémoire, moteur |

### Phase 4 — Prévisions et évaluation (semaines 10 à 20)

| Rubrique | Contenu |
|---|---|
| Objectif | des prévisions mesurables sur des familles rapides et une auto-évaluation honnête |
| Changements | registre de prévisions et familles 1 à 5 (`05` §5) ; notation (CRPS, Brier, QLIKE), CORP, e-processus ; canari (WC-09) ; références de marché (WC-05) ; propriétaire noté comme prévisionniste (WC-08) ; portefeuilles contrefactuels (P0, B0, B3, « tout suivi ») ; page Performance ; registre des modèles, champion/challenger et rollback ; durcissement de la passerelle LLM ; famille d'extraction LLM prospective dans le graphe de recherche (WC-19) |
| Migrations de données | aucune ; le dead code correct de notation (`prediction-journal.ts`, `01` §16) sert de point de départ |
| Ruptures | `advisor_calibration_snapshot`, `strategy_lesson` et post-mortems LLM retirés |
| Parallèle | tout en shadow ; rien ne change une décision avant promotion |
| Tests | notation exacte sur cas synthétiques ; taux de fausse promotion simulé sous H0 ; détection du canari ; page Performance en démo |
| Porte de validation | canari détecté au rythme théorique ± 30 % ; notation exacte sur des cas synthétiques ; trois lettres notées ; page Performance qui affiche correctement « aucun avantage démontré » |
| Retour arrière | registre additif ; désactivation par famille |
| Critère de sortie | boucle d'apprentissage opérationnelle ; verdict sur la famille « flux » |
| Risque | faible à moyen |

### Phase 5 — Expériences sous porte (mois 5 à 12)

| Rubrique | Contenu |
|---|---|
| Objectif | trancher, par des tests pré-enregistrés, l'entrée ou le rejet des options ambitieuses |
| Changements | aucun en production : expériences en shadow, hors ligne ou hors VPS |
| Migrations de données | aucune |
| Ruptures | aucune |
| Parallèle | chaque expérience tourne à côté du système en service, sans l'influencer |
| Porte de validation | le critère pré-enregistré de chaque expérience (tableau ci-dessous et `03` §4) |
| Tests | pré-enregistrement daté et ancré ; placebos et fuites implantées là où c'est pertinent |
| Retour arrière | abandon de l'expérience, sans effet sur la production |
| Critère de sortie | chaque expérience close par son critère, adoptée par une phase ultérieure ou rejetée |
| Risque | faible pour la production ; coût en temps de l'opérateur |

| Expérience | Protocole | Conséquence |
|---|---|---|
| Jumeau complet (A1) | tournoi sous mauvaise spécification (`03` §4) ; pré-test d'un soir | adoption ou maintien du jumeau léger |
| Bourse de prévisions (A2) | course de compétence implantée | pondération par la richesse ou poids égaux |
| Graphe système d'enregistrement (A3) | exercice de rétractation et de crash, seulement si un besoin apparaît | statu quo attendu (projection) |
| Laboratoire (A4) | semaine de calibration hors VPS, puis neuf mois prospectifs | stratégies candidates pour le satellite, ou abandon |
| Valeur du graphe | propagation de chocs contre 100 graphes placebo (`04` §13, WC-20) | usages analytiques gardés ou coupés |
| Alerte précoce plateformes et stablecoins | rejeu 2022–2026 (WC-21) | classe de Flash ajoutée ou non |
| Budget de risque crypto par régime | walk-forward 2017–2026 avec coûts et fiscalité (WC-22) | plafond dynamique ou statique |
| Modèle local de catégorisation | F1 sur gold set contre le modèle distant (WC-23) | données bancaires gardées sur place ou non |

### Phase 6 — Satellite et automatisation (à partir du mois 9, sur autorisation écrite)

| Rubrique | Contenu |
|---|---|
| Objectif | préparer, puis seulement si le propriétaire l'autorise, exécuter le satellite |
| Changements | L3 : portefeuille simulé du satellite ; avec une **première autorisation écrite** limitée au paper : hôte d'exécution séparé, ledger d'intentions, porte de risque doublée, approbation par passkey, IBKR paper (L4) ; avec une **seconde autorisation écrite** : canary en argent réel (L5) ; automatisation de trésorerie par initiation de paiement si elle est disponible et autorisée (WC-15), car le contrat actuel interdit aussi les transferts |
| Migrations de données | nouvelles tables du ledger d'intentions et des approbations ; aucune migration des données existantes |
| Ruptures | modification du contrat produit (`AGENTS.md`, `docs/product.md`) par une décision d'architecture écrite et limitée |
| Parallèle | portefeuille shadow du satellite comme témoin du canary |
| Tests | fautes injectées (timeouts, 5xx, 429), doublons, statuts inconnus ; kill switch chronométré ; shell root sur le VPS principal sans exécution possible ; réconciliation contre les relevés du courtier |
| Porte de validation | `06` §17 (30 jours sans doublon avec fautes injectées, kill switch < 60 s, test du shell root sur le VPS principal sans exécution possible) |
| Retour arrière | kill switch ; retrait des clés ; retour au niveau précédent |
| Critère de sortie | décidé par le propriétaire à chaque niveau |
| Risque | élevé par nature ; contenu par le capital plafonné et les portes |

## 3. Classement des chantiers

| Catégorie | Chantiers |
|---|---|
| **Gains rapides** (moins d'une semaine chacun) | sauvegardes PITR ; export Binance ; instantanés des registres ; correctifs FRED, IBKR et « FRED comme news » ; positions fantômes ; repli démo en admin ; garde multi-devises ; suppression de Qdrant ; signaux X hors des prompts ; timeouts LLM ; bandeau Binance ; bug de bascule d'`ops-alerts` |
| **Fondations** | ledger à horloges, identité, valorisation datée, lots fiscaux, file durable, outbox, chaîne de hachage, couche de règles, épisodes de décision |
| **Expériences** | tests décisifs de A1 à A4, valeur du graphe, WC-19 à WC-23 |
| **Paris à haut risque** | satellite, laboratoire, jumeau complet, bourse de prévisions, graphe système d'enregistrement |
| **Suppressions** | knowledge-service, quant-service (fusion), Qdrant, miroir Neo4j, `ops-alerts` (fusion), consommateur BLPOP, registre de refresh en mémoire, deux stores de recommandation, trois concepts d'hypothèse, `strategy_lesson`, instantanés de calibration, colonnes et tables mortes, configuration jamais lue, endpoints jamais appelés, commentaires de type journal, backtester sur la barre du signal, placeholder Flash, push factice, évals sur fixtures statiques |
| **Reports** | GraphRAG complet, GNN, modèles de fondation pour les rendements, apprentissage par renforcement, Black-Litterman (satellite seulement, jamais dans le cœur), couche fondamentale (ESEF, EDGAR) tant que l'allocation passe par des ETF, jeux géopolitiques (GTA, PortWatch), DuckLake, fonctionnalités de PostgreSQL 19, migration vers Saxo ou un PEA-PME (enquête seulement, WC-17), suppression de Redis (après la file) |

## 4. Sort de chaque élément existant

| Élément | Sort | Détail |
|---|---|---|
| `apps/web` | préserver, réécrire des pages | `07` §15 |
| Authentification et mode démo (`apps/api/src/auth`) | préserver, durcir | un seul mécanisme de mode ; jeton interne jamais admin pour les données utilisateur |
| Clients fournisseurs et politique d'opérations (`packages/provider-runtime`, Powens, IBKR Flex, Binance) | préserver | la politique d'opérations est saine : timeouts partout, retries pour Powens seulement (IBKR et Binance sont construits sans retry) ; ajouter la pagination Binance |
| `packages/finance-engine` | préserver les calculs sains, migrer | épargne de précaution, dérive, concentration, résolveur d'identité (à persister) |
| `packages/ai` | préserver, étendre | TDR-11 |
| Schéma `packages/db` | migrer | nouveau ledger, backfill, puis suppression de l'ancien |
| `apps/worker` | réécrire | jobs durables (TDR-03) |
| `apps/knowledge-service` | supprimer | remplacé par le graphe en projection et le noyau |
| `apps/quant-service` | fusionner | moteurs utiles repris dans le noyau, exécution corrigée |
| Moteur de stratégie et advisor quotidien | remplacer | après deux cycles de shadow |
| `prediction-journal.ts`, `investment-recommendation-contract.ts` | réutiliser | base de la notation et du contrat |
| `trading_lab_backtest_run` | préserver, durcir | registre implicite des essais, N du Deflated Sharpe ; ses lignes sont mises à jour après coup, donc à rendre append-only |
| `infra/docker/ops-alerts` | fusionner | routeur de notifications |
| `AGENTS.md`, `docs/product.md` | inchangés | jusqu'à décision écrite du propriétaire |

## 5. Parallèles, backfills, shadow et tests

| Mécanisme | Où | Durée | Critère d'arrêt |
|---|---|---|---|
| Double écriture | ancien schéma + ledger (phase 1) | 4 semaines | 0 écart inexpliqué sur 14 jours consécutifs |
| Backfill | archives de la phase 0, fenêtres des fournisseurs, FX, prix bruts, vintages | phase 1 | réconciliation aux relevés |
| Shadow du moteur | cœur contre B3 et l'ancien plan (phase 2) | 2 cycles | revue du propriétaire et portes |
| Shadow des prévisions | toutes les familles (phase 4) | jusqu'à promotion | `06` §12 |
| Détection de secours | SQL contre graphe (phase 3) | permanente | — |
| Shadow du satellite | portefeuille simulé (phase 6) | permanente | — |
| Tests | CI anti-upsert, étanchéité, propriétés métamorphiques et mutants, rejeu des épisodes, frontière démo/admin, fautes injectées pour l'exécution | permanents | — |

## 6. Décisions du propriétaire nécessaires

1. Autoriser ou non le correctif minimal des en-têtes de sécurité et du `no-store` des pages SSR (`01` §13.2).
2. Approuver ou amender l'architecture recommandée (`03`) et l'ordre des phases.
3. Fixer le plafond du satellite (par exemple 5 % du patrimoine financier) ou renoncer au satellite.
4. Choisir la plateforme crypto cible parmi les CASP autorisés (RG-02), ou sortir de la crypto.
5. Autoriser ou non Discord en niveau P2 (montants), désactivé par défaut (`07` §8).
6. Fournir les données que seul le propriétaire possède : objectifs, tolérance au risque, TMI, dates d'ouverture du PEA et de l'assurance-vie, éligibilité au LEP.
7. Plus tard, et séparément : autorisations écrites pour L4 (paper) puis L5 (argent réel), limitées au satellite ; toute automatisation du cœur (L7) ou de la trésorerie exigerait une autorisation distincte.

## 7. Mesures d'avancement

| Phase | Mesure de réussite |
|---|---|
| 0 | RPO ≤ 5 min et restauration hebdomadaire réussie ; 0 donnée irremplaçable non archivée |
| 1 | 100 % des positions et soldes réconciliés ; test d'étanchéité vert |
| 2 | verdict mensuel publié à l'heure ; décisions comprises par le propriétaire sans aide |
| 3 | changements d'état détectés avant le propriétaire sur les événements rejoués |
| 4 | canari détecté ; première famille notée ; page Performance honnête |
| 5 | chaque expérience close par son critère pré-enregistré |
| 6 | portes de `06` §17 |

## 8. Risques de la migration

| Risque | Parade |
|---|---|
| Perte de l'accès Binance avant l'export | phase 0 en priorité absolue |
| Migration du schéma trop longue | double écriture, phases chevauchantes, lecteurs basculés un par un |
| Fatigue de l'opérateur unique | suppressions d'abord, portes, un chantier ouvert à la fois par domaine |
| Divergence entre documents et code | les guides maintenus (`docs/architecture.md`, `docs/advisor.md`) sont mis à jour à chaque phase ; ce dossier d'étude reste daté |
| Glissement vers l'exécution | portes L4 et L5, autorisations écrites, hôte séparé |

## 9. Déploiement du correctif de sécurité de la partie A

1. Relire les fichiers modifiés (non commités) et les tests ajoutés ; committer.
2. Déployer le conteneur web **sans** `PRIVATE_ACCESS_TOKEN` (la parité Compose le refuse désormais).
3. Vérifier en production : le HTML de `/ia` vu par un visiteur anonyme ne contient ni stratégie ni plan admin ; un en-tête d'identifiant forgé envoyé au proxy `/api` n'est pas relayé ; la session admin fonctionne.
4. **Rotation du jeton** : recommandée par précaution, car elle coûte peu. Le jeton lui-même n'a jamais été exposé, mais l'ancien proxy permettait de l'essayer depuis Internet sans limite de débit. Elle devient indispensable si le jeton est court ou peu aléatoire.
5. **Cache** : contrairement à l'intention du code, les pages SSR ne sont **pas** servies en `no-store` (`01` §13.2). Le dépôt ne configure aucun cache partagé ; vérifier qu'aucun CDN ou proxy ne met en cache `/ia` (par exemple `curl -sI` sur la page, en cherchant `age`, `x-cache` ou `cf-cache-status`) et purger seulement si c'est le cas.
6. **En-têtes de sécurité** : appliquer le correctif minimal de `01` §13.2, après autorisation, puis vérifier la présence de la CSP, de `X-Frame-Options`, de HSTS et de `no-store` sur une page SSR.
