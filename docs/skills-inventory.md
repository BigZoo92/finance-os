# Inventaire des skills Finance-OS

_État au 4 décembre 2026 (branche `alphafabric/v1`, commit `577c5dc0`)._

Le repo contient **20 skills**. Chaque skill tient en un seul `SKILL.md`, sans fichiers annexes.

| Emplacement | Rôle |
|---|---|
| `.agentic/source/skills/` | **Source** : le seul endroit où on les modifie |
| `.claude/skills/` | Copie générée pour Claude Code |
| `.agents/skills/` | Copie générée pour Codex |

Dernière vérification : `pnpm agent:skills:check` → 20 ok, 0 drifted, 0 missing, 0 extra sur les deux cibles.

## Socle et transverse

| Skill | Lignes | Rôle | Quand l'utiliser |
|---|---|---|---|
| `finance-os-core` | 35 | Garde-fous démo/admin, vie privée, traçage des requêtes, fail-soft, finance en lecture seule | Avant de toucher à l'auth, aux routes, à l'accès aux données, aux variables d'env, aux logs ou aux intégrations externes |
| `finance-os-change-verification` | 32 | Vérifier un changement : contrats, tests, docs, flux dépendants | Planification, revue de code, couverture de régression, validation finale, résumé de PR |
| `finance-os-engineering-optimization` | 81 | Choisir l'implémentation la plus simple et efficace (TS, React, Bun, async, build) et corriger le code sous-optimal touché, sans sortir du périmètre de la tâche | Création ou refacto TS, design de modules, code worker/back, perf runtime, bundle ou Vite |
| `finance-os-security-review` | 27 | Revue orientée menaces : auth, secrets, providers, logs, stockage, SSR, dépendances | Quand une frontière de confiance ou une donnée financière sensible change, ou sur demande |
| `finance-os-observability-ops` | 29 | Fail-soft, télémétrie sûre, sondes de santé, alertes utiles | Gestion d'erreurs, UI dégradée, logs structurés, request IDs, routes health, ops-alerts |
| `gitnexus-workflow` | 28 | Utiliser le graphe GitNexus : découverte, analyse d'impact, debug, refacto, vérification du périmètre | Avant d'éditer un symbole ou pour tracer un comportement réparti sur plusieurs fichiers |

## Données, backend, intégrations

| Skill | Lignes | Rôle | Quand l'utiliser |
|---|---|---|---|
| `finance-os-data` | 23 | Faire évoluer PostgreSQL et Drizzle sans risque | Schémas `packages/db`, repositories, migrations, index, contraintes, précision financière, perf des requêtes |
| `finance-os-worker-ingestion` | 27 | Queues worker et orchestration d'ingestion, en gardant idempotence, isolation et observabilité | `apps/worker`, jobs Redis, plannings des providers, locks, heartbeats, retries |
| `finance-os-powens` | 29 | Frontière d'agrégation bancaire Powens | Connect/callback, state signé, callback codes, tokens chiffrés, cycle de vie des connexions, sync Powens |
| `finance-os-external-investments` | 31 | Ingestion IBKR Flex et Binance, strictement en lecture seule | Credentials, adapters, sync, normalisation, valorisation, diagnostics, statut UI, entrées Advisor |
| `finance-os-advisor-knowledge` | 33 | AI Advisor et couche de connaissance temporelle, sans confondre la sortie du modèle avec la vérité financière | Entrées du finance-engine, orchestration LLM, GraphRAG, mémoire, provenance, evals, recommandations, UI Advisor |
| `finance-os-deploy` | 29 | CI, Docker, release GHCR, Dokploy, migrations, sondes, rollback | Workflows, Dockerfiles, Compose, tags de release, env de prod, échecs de déploiement |

## Web (TanStack, SSR)

| Skill | Lignes | Rôle | Quand l'utiliser |
|---|---|---|---|
| `finance-os-web-stack` | 30 | React et TanStack Start/Router/Query selon les vrais patterns SSR et data du repo | Routes, loaders, query factories, composition, cache, perf web |
| `finance-os-web-auth` | 31 | Préserver l'auth SSR et l'hydratation démo/admin | Root loaders, auth queries, login/logout, routes protégées, résolution de l'URL de l'API, cache SSR dans `apps/web` |
| `finance-os-browser-qa` | 27 | Tester les parcours dans un vrai navigateur (Playwright et scripts du repo) | Régressions E2E, interactions visuelles, problèmes SSR/hydratation, responsive, debug console/réseau |

## UI et design system

| Skill | Lignes | Rôle | Quand l'utiliser |
|---|---|---|---|
| `finance-os-command-pixel` | 31 | Construire l'UI dans le design system Command Pixel | Toute page, shell, navigation, surface partagée, chart, typo, token, layout ou style |
| `panda-css` | 130 | Écrire le style en Panda CSS : `styled()`, recipes, slot recipes, tokens, semantic tokens, patterns | Styles de composants, tokens, theming, dark mode, reset, CSS global, `styled-system` |
| `finance-os-icon-system` | 132 | Choisir et intégrer les icônes selon 3 niveaux : Pixel Icon par défaut, Phosphor en repli, Pxlkit rarement | Tout ajout ou changement d'icône, bouton-icône, icône de nav ou de statut, intégration d'une lib d'icônes |
| `finance-os-ui-motion` | 22 | Animations utiles, sans nuire à la lisibilité, à la perf ni aux utilisateurs en reduced-motion | Transitions, charts animés, loaders, gestes, micro-interactions, tokens de motion |
| `finance-os-ui-review` | 24 | Auditer une UI : fidélité à Command Pixel, clarté financière, a11y, responsive, perf, états complets | Après une implémentation UI ou pour une QA visuelle sur captures d'écran |

## Format des skills

La plupart des skills sont des checklists courtes (20 à 35 lignes) : frontières à respecter, étapes de travail, vérifications. Trois sont plus détaillées :

- `panda-css` (130 lignes) : où vivent les styles, convention d'écriture, theming, cascade et reset, tests.
- `finance-os-icon-system` (132 lignes) : algorithme de choix, règles par niveau, perf, accessibilité, migration.
- `finance-os-engineering-optimization` (81 lignes) : règle de décision, TypeScript, modules et bundles, React et async, anti-patterns.

## Modifier une skill

1. Éditer uniquement `.agentic/source/skills/<nom>/SKILL.md`.
2. Lancer `pnpm agent:skills:sync` pour régénérer `.claude/skills` et `.agents/skills`.
3. Lancer `pnpm agent:skills:check` pour confirmer qu'il n'y a pas de dérive.

`pnpm agent:skills:list` liste les skills. Ne jamais éditer les copies générées à la main.
