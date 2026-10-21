# Walk-forward de recherche — catalogue de marché

> **PREUVE DE RECHERCHE (BACKTEST), PAS UNE PREUVE PROSPECTIVE.** Historique enregistré après coup ; mode research (publiquement disponible à chaque date de coupure). Aucun modèle ne peut être promu sur ce résultat.

- Instruments : crypto:BTC, crypto:ETH, crypto:SOL
- Dates de coupure : 64 fins de mois, 2021-06-30 → 2026-09-30 ; résolution sur les données connues au 2026-10-21
- Modèles : market.m0.fhs_shrunk, market.trend.tsmom_12m, market.xsmom.12_1, market.vol.garch11, market.vol.har, market.regime.vol_scaled
- Prévisions : 4608 (dont 3184 résolues)

## Horizon 7d

| Modèle | émises | abstentions | résolues | CRPS moyen | Brier P(r>0) | couverture 90 % | PIT KS (p) |
|---|---:|---:|---:|---:|---:|---:|---:|
| market.m0.fhs_shrunk | 176 | 16 | 176 | 0.05308 | 0.2500 | 79.0 % | 0.131 (0.035) |
| market.trend.tsmom_12m | 176 | 16 | 176 | 0.05308 | 0.2503 | 78.4 % | 0.133 (0.035) |
| market.xsmom.12_1 | 0 | 192 | 0 | — | — | — | — |
| market.vol.garch11 | 176 | 16 | 176 | 0.05252 | 0.2497 | 84.1 % | 0.119 (0.076) |
| market.vol.har | 176 | 16 | 176 | 0.05240 | 0.2494 | 84.1 % | 0.123 (0.053) |
| market.regime.vol_scaled | 155 | 37 | 155 | 0.05636 | 0.2524 | 64.5 % | 0.198 (0.002) |

| Challenger | cutoffs appariés | ΔCRPS moyen (M0 − challenger) | DM HLN | p (challenger meilleur) | p bilatéral |
|---|---:|---:|---:|---:|---:|
| market.trend.tsmom_12m | 64 | 2.40e-5 | 0.26 | 0.396 | 0.792 |
| market.xsmom.12_1 | 0 | — | — | — | — |
| market.vol.garch11 | 64 | 5.39e-4 | 2.59 | 0.006 | 0.012 |
| market.vol.har | 64 | 6.32e-4 | 2.75 | 0.004 | 0.008 |
| market.regime.vol_scaled | 56 | -2.46e-3 | -5.51 | 1.000 | 0.000 |

Ensemble de confiance des modèles (MCS, α = 0,10, 56 cutoffs) : market.vol.garch11, market.vol.har

p-values MCS : market.m0.fhs_shrunk 0.012 ; market.trend.tsmom_12m 0.023 ; market.vol.garch11 0.221 ; market.vol.har 1.000 ; market.regime.vol_scaled 0.000

## Horizon 30d

| Modèle | émises | abstentions | résolues | CRPS moyen | Brier P(r>0) | couverture 90 % | PIT KS (p) |
|---|---:|---:|---:|---:|---:|---:|---:|
| market.m0.fhs_shrunk | 176 | 16 | 173 | 0.12972 | 0.2499 | 78.6 % | 0.144 (0.017) |
| market.trend.tsmom_12m | 176 | 16 | 173 | 0.12966 | 0.2498 | 78.6 % | 0.146 (0.011) |
| market.xsmom.12_1 | 0 | 192 | 0 | — | — | — | — |
| market.vol.garch11 | 176 | 16 | 173 | 0.12819 | 0.2497 | 83.2 % | 0.127 (0.048) |
| market.vol.har | 176 | 16 | 173 | 0.12815 | 0.2498 | 83.2 % | 0.129 (0.035) |
| market.regime.vol_scaled | 155 | 37 | 152 | 0.12351 | 0.2526 | 75.0 % | 0.177 (0.006) |

| Challenger | cutoffs appariés | ΔCRPS moyen (M0 − challenger) | DM HLN | p (challenger meilleur) | p bilatéral |
|---|---:|---:|---:|---:|---:|
| market.trend.tsmom_12m | 63 | 6.95e-5 | 0.17 | 0.432 | 0.864 |
| market.xsmom.12_1 | 0 | — | — | — | — |
| market.vol.garch11 | 63 | 1.50e-3 | 2.44 | 0.009 | 0.017 |
| market.vol.har | 63 | 1.53e-3 | 2.29 | 0.013 | 0.026 |
| market.regime.vol_scaled | 55 | -3.56e-3 | -3.13 | 0.999 | 0.003 |

Ensemble de confiance des modèles (MCS, α = 0,10, 55 cutoffs) : market.m0.fhs_shrunk, market.trend.tsmom_12m, market.vol.garch11, market.vol.har

p-values MCS : market.m0.fhs_shrunk 0.147 ; market.trend.tsmom_12m 0.159 ; market.vol.garch11 0.689 ; market.vol.har 1.000 ; market.regime.vol_scaled 0.005

## Horizon 90d

| Modèle | émises | abstentions | résolues | CRPS moyen | Brier P(r>0) | couverture 90 % | PIT KS (p) |
|---|---:|---:|---:|---:|---:|---:|---:|
| market.m0.fhs_shrunk | 176 | 16 | 167 | 0.23163 | 0.2490 | 92.2 % | 0.098 (0.418) |
| market.trend.tsmom_12m | 176 | 16 | 167 | 0.23220 | 0.2497 | 92.2 % | 0.105 (0.377) |
| market.xsmom.12_1 | 0 | 192 | 0 | — | — | — | — |
| market.vol.garch11 | 176 | 16 | 167 | 0.23046 | 0.2490 | 94.0 % | 0.092 (0.472) |
| market.vol.har | 176 | 16 | 167 | 0.23082 | 0.2489 | 92.2 % | 0.101 (0.423) |
| market.regime.vol_scaled | 155 | 37 | 146 | 0.24334 | 0.2498 | 85.6 % | 0.115 (0.370) |

| Challenger | cutoffs appariés | ΔCRPS moyen (M0 − challenger) | DM HLN | p (challenger meilleur) | p bilatéral |
|---|---:|---:|---:|---:|---:|
| market.trend.tsmom_12m | 61 | -3.40e-4 | -0.20 | 0.579 | 0.841 |
| market.xsmom.12_1 | 0 | — | — | — | — |
| market.vol.garch11 | 61 | 1.12e-3 | 0.61 | 0.271 | 0.543 |
| market.vol.har | 61 | 9.06e-4 | 0.47 | 0.321 | 0.642 |
| market.regime.vol_scaled | 53 | -4.47e-3 | -2.29 | 0.987 | 0.026 |

Ensemble de confiance des modèles (MCS, α = 0,10, 53 cutoffs) : market.m0.fhs_shrunk, market.trend.tsmom_12m, market.vol.garch11, market.vol.har

p-values MCS : market.m0.fhs_shrunk 0.595 ; market.trend.tsmom_12m 0.533 ; market.vol.garch11 1.000 ; market.vol.har 0.635 ; market.regime.vol_scaled 0.094

## Horizon 365d

| Modèle | émises | abstentions | résolues | CRPS moyen | Brier P(r>0) | couverture 90 % | PIT KS (p) |
|---|---:|---:|---:|---:|---:|---:|---:|
| market.m0.fhs_shrunk | 176 | 16 | 140 | 0.72883 | 0.2485 | 94.3 % | 0.095 (0.660) |
| market.trend.tsmom_12m | 176 | 16 | 140 | 0.75295 | 0.2626 | 94.3 % | 0.085 (0.745) |
| market.xsmom.12_1 | 0 | 192 | 0 | — | — | — | — |
| market.vol.garch11 | 176 | 16 | 140 | 0.72343 | 0.2485 | 95.7 % | 0.102 (0.624) |
| market.vol.har | 164 | 28 | 128 | 0.67034 | 0.2485 | 96.9 % | 0.089 (0.682) |
| market.regime.vol_scaled | 155 | 37 | 119 | 0.74655 | 0.2498 | 94.1 % | 0.112 (0.567) |

| Challenger | cutoffs appariés | ΔCRPS moyen (M0 − challenger) | DM HLN | p (challenger meilleur) | p bilatéral |
|---|---:|---:|---:|---:|---:|
| market.trend.tsmom_12m | 52 | -2.45e-2 | -3.28 | 0.999 | 0.002 |
| market.xsmom.12_1 | 0 | — | — | — | — |
| market.vol.garch11 | 52 | 4.84e-3 | 0.65 | 0.258 | 0.516 |
| market.vol.har | 48 | 1.07e-2 | 1.21 | 0.117 | 0.234 |
| market.regime.vol_scaled | 44 | -5.46e-3 | -0.79 | 0.784 | 0.431 |

Ensemble de confiance des modèles (MCS, α = 0,10, 40 cutoffs) : market.m0.fhs_shrunk, market.vol.garch11, market.vol.har, market.regime.vol_scaled

p-values MCS : market.m0.fhs_shrunk 0.158 ; market.trend.tsmom_12m 0.010 ; market.vol.garch11 0.295 ; market.vol.har 1.000 ; market.regime.vol_scaled 0.295

Durée : 12073 ms. Essais enregistrés : oui.
