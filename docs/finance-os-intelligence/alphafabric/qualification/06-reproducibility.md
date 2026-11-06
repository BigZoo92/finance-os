# Reproductibilité : le workflow CI rejoué en local (2026-10-23)

## Ce qui a été rejoué

Le workflow `.github/workflows/ci.yml` n'a pas été exécuté sur GitHub : aucun push n'est autorisé. Ses jobs ont été rejoués localement, étape par étape, avec les mêmes commandes, par un script qui donne à chaque étape un délai maximal et un journal séparé. L'arbre rejoué est `alphafabric/v1` au commit `2d2b654`.

| Job CI | Rejoué | Où |
|---|---|---|
| `validate` | Oui, les 23 étapes | Ce document |
| `integration` | Oui : base PostgreSQL neuve, Neo4j jetable dédié, migrations, 6 portes, exercice de restauration | Ce document |
| `e2e-smoke` | Oui : Playwright, Chromium, mode démo | Ce document |
| `docker-build-smoke` | Images construites une à une (5/5) au commit `aae2a1c` | `07-security-ops-audit.md` |
| `hypercube` (Rust, facultatif, hors chemin de production) | **Non** : la chaîne Rust locale n'est pas accessible depuis le bac à sable de cette session | — |

## Résultats (`2d2b654`)

| Job | Étape | Code | Durée | Détail |
|---|---|---|---|---|
| validate | secret-scan | 0 | 1 s | 1 950 fichiers suivis, 0 trouvaille |
| validate | install (`--frozen-lockfile`) | 0 | 1 s | 20 projets du workspace, lockfile inchangé |
| validate | root-tooling-tests | 0 | 4 s | |
| validate | skills-check, docs-check | 0 | 1 s | 130 fichiers Markdown, liens valides |
| validate | lint, format-check | 0 | 14 s | oxlint propre ; 1 638 fichiers bien formatés |
| validate | docker-manifest, env-parity, moon-validate | 0 | 3 s | parité d'environnement de `docker-compose.prod.yml` correcte |
| validate | db-schema-check | 0 | 3 s | 52 migrations à ce commit, aucune dérive |
| validate | **moon-ci** | **1** | 91 s | 59 tâches réussies, 2 en échec : 4 tests web et 2 tests moteur (voir ci-dessous) |
| validate | gate pit-leakage | 0 | 8 s | 47 tests |
| validate | gate security | 0 | 3 s | 190 tests |
| validate | gate ssr-privacy | 0 | 2 s | 41 tests |
| validate | gate graph-reconstruction | 0 | 1 s | 24 tests |
| validate | gate decision-replay | 0 | 2 s | 83 tests |
| validate | gate forecast-scoring | 0 | 8 s | 243 tests |
| validate | gate simulation-invariants | 0 | 1 s | 89 tests |
| validate | gate operations | 0 | 1 s | 17 tests |
| validate | python-check | 0 | 6 s | lint, format, 25 + 78 tests pytest |
| validate | client-bundle, bundle-budget | 0 | 1 s | 1 006,7 ko gzip sur 85 morceaux JS |
| integration | migrate | 0 | 3 s | base neuve `finance_os_ci_<horodatage>` |
| integration | gate db-integration | 0 | 16 s | 84 tests |
| integration | gate api-integration | 0 | 7 s | 22 tests |
| integration | gate worker-integration | 0 | 8 s | 16 tests |
| integration | gate leakage-canaries-db | 0 | 5 s | 2 tests |
| integration | gate graph-rebuild | 0 | 5 s | 9 tests (Neo4j réel) |
| integration | gate restore-drill, CLI de restauration | 0 | 15 s | 160 tables comparées ; une sauvegarde corrompue est bien rejetée |
| e2e-smoke | Playwright | 0 | 2,1 min | **74 réussis**, 3 ignorés (régression visuelle, activée seulement à la demande) |

### Les 6 échecs de `moon-ci` sont dus à la charge, pas au code

Pendant ce passage, la machine portait aussi quatre agents et une construction d'images Docker : charge moyenne de 28 à 50.

| Test | Symptôme sous charge | Rejoué au repos |
|---|---|---|
| web `-investissements.test.tsx` (2), `-graphe.test.tsx` (1), `-performance.test.tsx` (1) | élément introuvable avant le délai, ou délai de 5 s dépassé | **36/36 réussis** en 5,7 s |
| moteur : performance du moteur de régime (< 2 s exigées, 3,8 s mesurées) ; canari de fuite (délai de 5 s dépassé) | délai dépassé | **574/574 réussis** en 15 s |

Défaut **P2** : ces tests mesurent un temps de calcul réel avec un délai serré. Sur un exécuteur CI chargé, ils produiraient de faux échecs. Il faut leur donner un délai explicite plus large, ou séparer les tests de performance.

### Après les fusions de qualification

Arbre `27e0e87` (fusion du budget d'α et du correctif d'indépendance des sources) :

- moteur : **597/597** (`bun test --timeout 30000`, 13 s) ;
- `pnpm db:check` : **53 migrations, aucune dérive**.

Le passage complet sera rejoué sur l'arbre final avant la décision de mise en production.

## Installation propre

L'installation a été faite dans un clone neuf, avec un magasin pnpm neuf : `corepack pnpm@11.28.0 install --frozen-lockfile`.

| Commit | Durée | Paquets | `verify-workspace-install` |
|---|---|---|---|
| `aae2a1c` | 50 s | 896 | réussi |
| `2d2b654` | 168 s (machine chargée) | 896 | réussi |

## Écarts d'outillage constatés

| Outil | Épinglé | Utilisé localement | Conséquence |
|---|---|---|---|
| pnpm | 11.28.0 (`packageManager`) | 9.10.0 en global | Les scripts qui appellent `pnpm` en cascade cassent. Il faut mettre en tête du `PATH` une cale vers `corepack pnpm@11.28.0`. Sur CI, `pnpm/action-setup` lit `packageManager` : aucun impact. |
| Bun | 1.4.2 (`.bun-version`) | 1.3.13 | Aucun écart de comportement observé. CI utilise 1.4.2. |
| Node | 24.21.0 | 24.21.0 | — |
| Python | 3.12 (`.python-version`) | 3.14.4 (venv local) | Les tests passent sur les deux versions. Les images Docker utilisent la version épinglée. |

## Rejouer

```sh
# pnpm 11.28.0 d'abord dans le PATH (une cale vers corepack suffit)
corepack pnpm@11.28.0 install --frozen-lockfile
pnpm lint && pnpm format:check && pnpm docker:check && pnpm env:check:parity
pnpm moon:validate && pnpm db:check && pnpm moon:ci
for gate in pit-leakage security ssr-privacy graph-reconstruction decision-replay \
  forecast-scoring simulation-invariants operations; do pnpm ci:gate $gate; done
pnpm python:check && pnpm check:client-bundle && pnpm check:bundle-budget

# intégration : PostgreSQL et Neo4j jetables, base neuve
export TEST_DATABASE_URL=postgres://…/finance_os_ci_<horodatage> \
  TEST_NEO4J_URL=http://127.0.0.1:<port> TEST_NEO4J_PASSWORD=<jetable> TEST_PG_CONTAINER=<conteneur>
DATABASE_URL="$TEST_DATABASE_URL" pnpm db:migrate
for gate in db-integration api-integration worker-integration leakage-canaries-db \
  graph-rebuild restore-drill; do pnpm ci:gate $gate; done

# fumée E2E (mode démo)
pnpm test:e2e
```

## Rejeu sur un poste neuf (2026-11-06)

Le développement a changé de machine : macOS 27.2, Apple M5, 10 cœurs. Le dépôt est un clone neuf de `origin/alphafabric/v1`, et l'outillage est installé exactement aux versions épinglées :

| Outil | Version |
|---|---|
| Bun | 1.4.2 (installeur officiel) |
| Node | 24.21.0 (nvm) |
| pnpm | 11.28.0 (corepack) |

L'installation (`pnpm install --frozen-lockfile`) prend **32 s**. PostgreSQL 16 et Neo4j 5.26 tournent en conteneurs de test, réglés comme les services du workflow CI.

Le même rejeu complet (validate, integration, e2e-smoke) a trouvé **trois vrais défauts**. Aucun ne venait de la charge, car la machine était au repos.

| Étape | Cause | Correctif |
|---|---|---|
| lint | 3 assertions de type inutiles dans `scripts/research/decision-invariance.ts` (le lint typé ne parcourt pas les worktrees d'agents) | `243550d` |
| worker-integration | **Test dépendant du calendrier.** Les lignes sont horodatées par la base (`recorded_at` = `now()`), mais le test demandait ce qui était connu le 2026-11-02. Il ne pouvait donc réussir qu'avant cette date. | Les dates du test suivent maintenant l'horloge réelle (`243550d`) |
| api-integration, typecheck | Assertion périmée depuis la revue navigateur : garder les liquidités n'affiche plus de comparaison « +0 € ». Les tests PostgreSQL n'avaient pas été relancés, faute de Docker. | Le test vérifie l'abstention explicite et sa raison (`243550d`, `fa7d331`) |

Après correction, **toutes les étapes passent** :

- moon-ci : 61 tâches, dont 740 tests web ;
- intégration : 22 tests API et 18 tests worker ;
- E2E : 74 réussis, 3 ignorés.

Un faux échec purement local a aussi été observé. Un second rejeu sur le même répertoire trouve dans `apps/web/.output` les restes du build E2E, sous le build remis par le cache de moon : le budget du bundle compte alors 133 morceaux au lieu de 85. Un build propre repasse (85 morceaux, 1 011 ko gzip). En CI, chaque job part d'un clone neuf.

**Rejeu final**, sur l'arbre qui contient toutes les fusions de qualification (gates, ops) : les 33 étapes passent, en 232 s hors E2E.

- moon-ci : 751 tests web.
- Intégration : 87 tests db, 22 api, 18 worker, 9 de reconstruction du graphe, plus l'exercice de restauration.
- E2E : 74 réussis. Un seul test E2E a dû être mis à jour : il attendait encore « Moteur alpha opérationnel », un libellé retiré par la séparation entre prévision et alpha net.

**Perdu avec l'ancienne machine**, faute de push :

- le travail de deux agents de qualification (gates et ops), refait sur ce poste ;
- la base de recherche `finance_os_research`, avec ses 48 pré-inscriptions et les prévisions prospectives émises du 2026-10-21 au 2026-10-23. Aucune n'était encore résolue.

Le registre prospectif repart de zéro sur ce poste. Aucune preuve prospective n'est reprise de l'ancienne base.

## Ce qui n'a pas été exécuté

- **Le workflow sur GitHub lui-même** (aucun push). Le rejeu local suit les mêmes commandes, mais pas l'image `ubuntu-latest`.
- **Le job Rust `hypercube`.** Il est facultatif et hors du chemin de production.
- **La régression visuelle**, activée seulement à la demande (`pnpm test:e2e:visual`).
