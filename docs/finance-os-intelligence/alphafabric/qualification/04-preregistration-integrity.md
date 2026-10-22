# Intégrité des pré-inscriptions (audit du 2026-10-22)

**Question.** Les 22 inscriptions amendées le 2026-10-22 (ajout des paliers séquentiels) et leurs 22 originaux du 2026-10-21 ont-elles été utilisées avec des prévisions antérieures à leur spécification de test finalisée ?

**Méthode.** Le script `scripts/qualification/preregistration-audit.ts` lit le registre réel (`finance_os_research`) en lecture seule. Pour chaque inscription, il compte :

- les prévisions de son modèle, de sa version et de son horizon émises **au plus tard** à l'instant d'inscription ;
- celles émises **après** cet instant ;
- la première résolution.

Le gate (`evaluateForecastPromotion`, contrôle `prospective_evidence`) ne compte que les tours émis **strictement après** `max(registeredAt, datasetWatermark)`. La gouvernance évalue la **dernière** inscription d'une expérience (`findLast`).

Le script échoue (code 1) si l'un de ces invariants est violé :

1. Le `registeredAt` scellé égale celui de la ligne du registre.
2. Un amendement désigne une inscription du même modèle et de la même métrique.
3. Aucun amendement n'est postérieur à une résolution de l'inscription qu'il remplace.

## Résultat

- **Les trois invariants tiennent.**
- **Aucune résolution n'existait** au moment des amendements : la première est attendue le 2026-10-28.
- **Les prévisions émises dans le même cycle que leur inscription** (même horodatage, émises juste avant l'étape de gouvernance) sont exclues de la preuve confirmatoire par l'inégalité stricte. C'est le cas pour les originaux comme pour les amendements.
- **Les 6 prévisions de chaque challenger appris** émises entre son inscription d'origine (2026-10-21 21:07) et son amendement (2026-10-22 15:23) ne comptent pour aucune inscription active. Elles sont **exploratoires**, conservées dans le registre et exclues de la preuve confirmatoire.
- **Rien n'a été supprimé ni modifié :** originaux, amendements et prévisions sont en ajout seul.

## Ce qui reste exploratoire

| Élément | Statut |
|---|---|
| Prévisions du 2026-10-21 de tous les modèles | Exploratoires : émises à l'instant même de l'inscription d'origine |
| Prévisions du 2026-10-22 de tous les modèles | Exploratoires : émises à l'instant même de l'amendement |
| Challengers appris `crypto 7d ×1,40` et `crypto 30d ×1,35` | Hypothèses nées d'un walk-forward de **recherche** (étiqueté `research_backtest`). Seules leurs prévisions émises après l'amendement seront confirmatoires. |

## Reproduire

```sh
DATABASE_URL=postgres://…/finance_os_research bun scripts/qualification/preregistration-audit.ts --markdown
```

## Détail

| Model | Horizon | Kind | Looks | Registered | Excluded (issued ≤ registration) | Eligible | First resolution |
|---|---|---|---|---|---:|---:|---|
| market.event.exposure_vol | 30d | original | yes | 2026-10-22T15:23:10 | 0 | 0 | — |
| market.event.exposure_vol | 365d | original | yes | 2026-10-22T15:23:10 | 0 | 0 | — |
| market.event.exposure_vol | 7d | original | yes | 2026-10-22T15:23:10 | 0 | 0 | — |
| market.event.exposure_vol | 90d | original | yes | 2026-10-22T15:23:10 | 0 | 0 | — |
| market.learned.vol_scale.crypto.30d | 30d | original | no | 2026-10-21T21:07:56 | 0 | 6 | — |
| market.learned.vol_scale.crypto.30d | 30d | amendment of e97dc612 | yes | 2026-10-22T15:23:10 | 6 | 0 | — |
| market.learned.vol_scale.crypto.7d | 7d | original | no | 2026-10-21T21:07:56 | 0 | 6 | — |
| market.learned.vol_scale.crypto.7d | 7d | amendment of 698bfd94 | yes | 2026-10-22T15:23:10 | 6 | 0 | — |
| market.regime.vol_scaled | 30d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.regime.vol_scaled | 30d | amendment of 68675825 | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.regime.vol_scaled | 365d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.regime.vol_scaled | 365d | amendment of f54374a3 | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.regime.vol_scaled | 7d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.regime.vol_scaled | 7d | amendment of 522efdea | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.regime.vol_scaled | 90d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.regime.vol_scaled | 90d | amendment of 68742132 | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.trend.tsmom_12m | 30d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.trend.tsmom_12m | 30d | amendment of 3f2ffd83 | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.trend.tsmom_12m | 365d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.trend.tsmom_12m | 365d | amendment of f40b960d | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.trend.tsmom_12m | 7d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.trend.tsmom_12m | 7d | amendment of 4f2a0bd4 | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.trend.tsmom_12m | 90d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.trend.tsmom_12m | 90d | amendment of fd75067e | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.vol.garch11 | 30d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.vol.garch11 | 30d | amendment of 9ec2f97e | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.vol.garch11 | 365d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.vol.garch11 | 365d | amendment of 386633ef | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.vol.garch11 | 7d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.vol.garch11 | 7d | amendment of 3dfe7c4e | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.vol.garch11 | 90d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.vol.garch11 | 90d | amendment of 9e17435f | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.vol.har | 30d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.vol.har | 30d | amendment of 19081ef6 | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.vol.har | 365d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.vol.har | 365d | amendment of ee55c246 | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.vol.har | 7d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.vol.har | 7d | amendment of 2609b974 | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.vol.har | 90d | original | no | 2026-10-21T20:48:10 | 4 | 4 | — |
| market.vol.har | 90d | amendment of f178df03 | yes | 2026-10-22T15:23:10 | 8 | 0 | — |
| market.xsmom.12_1 | 30d | original | no | 2026-10-21T20:48:10 | 0 | 0 | — |
| market.xsmom.12_1 | 30d | amendment of 4018af59 | yes | 2026-10-22T15:23:10 | 0 | 0 | — |
| market.xsmom.12_1 | 365d | original | no | 2026-10-21T20:48:10 | 0 | 0 | — |
| market.xsmom.12_1 | 365d | amendment of 03838837 | yes | 2026-10-22T15:23:10 | 0 | 0 | — |
| market.xsmom.12_1 | 7d | original | no | 2026-10-21T20:48:10 | 0 | 0 | — |
| market.xsmom.12_1 | 7d | amendment of d7a6ea72 | yes | 2026-10-22T15:23:10 | 0 | 0 | — |
| market.xsmom.12_1 | 90d | original | no | 2026-10-21T20:48:10 | 0 | 0 | — |
| market.xsmom.12_1 | 90d | amendment of d6ed45df | yes | 2026-10-22T15:23:10 | 0 | 0 | — |

48 registrations, 22 amendments; all invariants hold
