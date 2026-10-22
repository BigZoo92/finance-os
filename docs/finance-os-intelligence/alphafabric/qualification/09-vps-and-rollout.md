# Budget VPS, déploiement par étapes et retour arrière (2026-10-22)

## 1. Budget de ressources

Mesures locales du 2026-10-22, avec les réglages déclarés dans `docker-compose.prod.yml`. Aucune limite mémoire n'est déclarée par service : les chiffres ci-dessous sont des estimations à confirmer en staging par `docker stats`.

| Service | RAM visée | Fondement |
|---|---|---|
| PostgreSQL 16 | 0,5–0,8 Go | `shared_buffers=256MB`, `effective_cache_size=768MB` ; 83 Mo mesurés à vide en test |
| Neo4j 5 Community | 1,5–2 Go | Tas de 512 Mo à 1 Go, cache de pages de 512 Mo (Compose) ; 825 Mo mesurés en test ; le bake-off a validé 1,5 Go jusqu'à 1,3 M d'arêtes |
| Worker (Bun) | 0,4–0,6 Go en pointe | Le cycle quotidien charge tout le magasin de marché en mémoire (environ 250 000 barres pour 26 ETF sur 30 ans, plus la crypto) |
| API (Bun) et web (SSR Node) | 0,3 Go chacun | — |
| knowledge-service et quant-service (Python) | 0,3–0,4 Go chacun | numpy et pandas |
| Qdrant | 0,2–0,5 Go | — |
| Redis, ops-alerts | 0,1 Go | — |
| **Total** | **4 à 5,5 Go** | |

**Recommandation : 8 Go de RAM, 4 vCPU, 80 Go de SSD.** 4 Go ne suffit pas, à cause de Neo4j. Le calcul n'est pas un goulot : le cube de scénarios du foyer prend 38 ms, et le cycle avec challenger de langage environ 4 minutes par jour, surtout de l'attente réseau.

| Disque | Volume |
|---|---|
| Base | 36 Mo aujourd'hui. Environ 1 à 2 Mo par jour de registre une fois les ETF couverts (1,3 Ko par prévision, environ 900 prévisions par jour), soit moins de 1 Go par an. |
| Archive WAL | **Défaut P1** : copie brute de segments de 16 Mo, `archive_timeout=300`, sans purge automatique. Pire cas 4,6 Go par jour. Corrigé par la compression et la purge bornée (voir le rapport d'audit ops) ; sans correctif, il faut prévoir 50 Go et purger à la main. |
| Sauvegardes locales | 7 dumps quotidiens et 2 sauvegardes de base. La copie hors site est chiffrée. |
| Images Docker | 3 à 5 Go |

## 2. Déploiement par étapes

Chaque étape a un critère d'entrée et un critère de sortie mesurables. On ne passe à la suivante qu'avec le second.

### Étape 0 : prérequis (propriétaire)

- `SETUP_REQUIRED.md`, éléments 1, 7, 8, 9 et 10.
- Sauvegarde, vérification et copie hors site de la base de production **avant** toute migration. Les migrations 0047 à 0051 sont additives.

### Étape 1 : staging privé, lecture seule, aucun ordre, aucune notification

| Drapeau | Valeur |
|---|---|
| `FORECASTS_ENABLED` | `true` |
| `DECISION_META_ENGINE_ENABLED` | `true` |
| `DECISION_CYCLE_ENABLED` | `true` |
| `GRAPH_PROJECTION_ENABLED` | `true` |
| `PRODUCTION_HEALTH_ALERTS_ENABLED` | `true` |
| `ALERTS_ENABLED` | `true` |
| `NOTIFICATION_RELAY_ENABLED` | **`false`** |
| `KNOWLEDGE_PIPELINE_ENABLED` | **`false`** jusqu'à validation du correctif d'indépendance des sources |
| `MARKET_LLM_CHALLENGER_ENABLED` | `true` avec budget, ou `false` |
| `PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY` | absente |

**Critères de sortie, sur 2 à 4 semaines :**
- rapport d'acceptation sans ÉCHEC sur la couverture et la fraîcheur (ETF chargés) ;
- zéro fuite, zéro promotion non prospective ;
- `GET /ops/production-health` vert chaque jour ;
- `db-backup verify` vert chaque jour, et une restauration à un instant donné réussie sur un hôte séparé ;
- page Investissements relue par toi sur tes vraies positions : catégories distinctes, abstentions visibles, aucune précision inventée.

### Étape 2 : production, conseiller en lecture seule

- Mêmes drapeaux.
- **Critère de sortie** après un mois : aucune erreur 5xx en rafale, journal des décisions intègre, regret de décision mesuré dès que les premiers horizons échoient.

### Étape 3 : notifications

- `NOTIFICATION_RELAY_ENABLED=true`, avec les webhooks par canal (élément 6).
- Seulement après les tests de qualité des notifications et une semaine de notifications **journalisées mais non envoyées**, relues par toi.

### Étape 4 : facultative, paper

Seulement avec ta clé d'autorisation. **Jamais de live** : il exigerait une nouvelle autorisation écrite, distincte, explicite et limitée.

## 3. Retour arrière

1. **Désactiver avant tout** : `DECISION_META_ENGINE_ENABLED=false` rend la main au Wealth Core seul, sans redéploiement. Puis `FORECASTS_ENABLED`, `KNOWLEDGE_PIPELINE_ENABLED`, `MARKET_LLM_CHALLENGER_ENABLED`, `NOTIFICATION_RELAY_ENABLED`, `GRAPH_PROJECTION_ENABLED`.
2. **Image** : redéployer l'étiquette précédente (`APP_IMAGE_TAG`). Les tables ajoutées restent en place, sans lecture. La compatibilité d'une image ancienne avec la base migrée est vérifiée par l'audit ops (`07-security-ops-audit.md`).
3. **Données** : aucune migration destructive. En cas de corruption, restauration à un instant donné depuis la sauvegarde de base et l'archive WAL, puis comparaison de l'empreinte de la chaîne de décisions avec la dernière sauvegarde vérifiée.
4. **Jamais** : supprimer une table du registre, éditer une pré-inscription, « réparer » une empreinte.
