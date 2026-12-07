# Robustesse de la règle de décision (2026-10-23)

**Question.** La règle qui retient une action face à « ne rien faire » mesure-t-elle une certitude économique, ou seulement le bruit de la simulation ? Et si c'est le bruit, plus de scénarios suffisent-ils à transformer « ne rien faire » en « agir » ?

**Réponse courte.** Oui, c'était du bruit seul. Sur un ménage à marge étroite, la règle d'avant (meta-engine 1.0) faisait passer les 5 graines de « garder les liquidités » à 1 000 scénarios à « investir » à partir de 10 000 scénarios, sans qu'aucune donnée économique ne change. La règle robuste (meta-engine 2.0) garde ce ménage en abstention à toutes les tailles, avec sa raison, et son seuil ne descend plus vers le gain minimal quand N grandit.

## 1. Audit de `max(minActionGainEur, 2·SE)`

La règle d'avant retenait un candidat si son ΔCE (gain d'équivalent certain sur « ne rien faire », à l'horizon 1 an, après frais et impôts) dépassait `max(minActionGainEur, significanceMultiplier × deltaCeStdErrEur)`, avec `significanceMultiplier = 2`.

`deltaCeStdErrEur` vient de `packages/finance-engine/src/decision/meta/scenario-cube.ts`, passe 4 de `reduceHorizon` :

- ψ_s = dCE/d(moyenne) · (v_s − v̄) est la valeur d'influence du scénario s (méthode delta) ;
- l'erreur appariée est `sqrt(Σ_s (ψ_c,s − ψ_baseline,s)² / (S − 1) / S)`.

C'est **l'erreur-type Monte Carlo du ΔCE apparié sur les S scénarios**, et rien d'autre :

- elle décroît en 1/√S (≈ 38 € à 1 000 scénarios, 3 € à 200 000 sur le ménage de base) ;
- elle suppose connus les rendements attendus et les volatilités de la distribution de référence M0 (plug-in) ;
- elle ignore le désaccord entre modèles de prévision ;
- quand S grandit, le seuil retombe sur `minActionGainEur` (20 € dans les ménages d'essai), quelle que soit l'incertitude économique.

La prime actions de la référence M0 est pourtant incertaine : son écart-type a priori est de 2 %/an (`REFERENCE_MODEL_CONFIG.premiumPriorSd.equity`, d'après Dimson, Marsh et Staunton), à peu près autant que la prime elle-même sur un an. Pour 10 000 € d'actions, cela fait déjà ±200 € de gain plausible, soit dix fois le gain minimal.

## 2. Expérience d'invariance

**Méthode.** Le script `scripts/research/decision-invariance.ts` lance le vrai `runMetaDecision` sur quatre ménages fictifs fixes (`meta-engine/fixtures.ts`). La grille croise :

- N = 1 000, 5 000, 10 000, 50 000, 100 000 et 200 000 scénarios ;
- 5 graines (1 à 5), qui changent les scénarios et les tirages de paramètres ;
- les deux règles : plug-in (avant) et robuste (après).

Les quatre ménages :

| Ménage | Situation |
|---|---|
| `base` | Celui des tests du moteur : 18 k€ de liquidités, PEA monde 40 k€, obligations 10 k€, aversion au risque déduite de la politique. |
| `thin-margin` | Livret A et LDDS pleins, 12,5 k€ sur le compte courant, aversion au risque déclarée γ = 4. Le meilleur placement ne rapporte que quelques dizaines d'euros. |
| `overweight-sale` | PEA monde 90 k€ (plus-value latente de 40 %) pour 5 k€ d'obligations. Le cœur propose une vente de rééquilibrage. |
| `model-disagreement` | Le ménage de base, plus un challenger préinscrit (SHADOW) qui prévoit −1 %/an d'excès sur les actions monde et un modèle non inscrit (NONE) qui prévoit +15 %/an. |

**Résultats.** « Graines qui agissent » compte, à chaque N, les graines dont le choix est une action (et non garder les liquidités ou conserver).

| Ménage | Règle | Graines qui agissent (1k → 200k) | Choix identique à tout N | Dérive vers l'action |
|---|---|---|---|---|
| base | plug-in | 5 → 5 → 5 → 5 → 5 → 5 | 4/5 graines | 0 |
| base | robuste | 5 → 5 → 5 → 5 → 5 → 5 | 4/5 graines | 0 |
| **thin-margin** | **plug-in** | **0 → 3 → 5 → 5 → 5 → 5** | **0/5 graines** | **+5** |
| thin-margin | robuste | 0 → 0 → 0 → 0 → 0 → 0 | 5/5 graines | 0 |
| overweight-sale (ligne) | plug-in | 5 → 5 → 5 → 5 → 5 → 5 | 5/5 graines | 0 |
| overweight-sale (ligne) | robuste | 5 → 5 → 5 → 5 → 5 → 5 | 5/5 graines | 0 |
| model-disagreement | plug-in | 5 → 5 → 5 → 5 → 5 → 5 | 4/5 graines | 0 |
| model-disagreement | robuste | 5 → 5 → 5 → 5 → 5 → 5 | 0/5 graines | 0 |

Le seuil effectif pour la meilleure option (moyenne des 5 graines, en euros d'équivalent certain à 1 an) :

| Ménage, option | Règle | 1 000 | 5 000 | 10 000 | 50 000 | 100 000 | 200 000 |
|---|---|---:|---:|---:|---:|---:|---:|
| thin-margin, plan étalé | plug-in : seuil | 98 | 45 | 31 | 20 | 20 | 20 |
| thin-margin, plan étalé | plug-in : ΔCE | 58 | 54 | 66 | 68 | 66 | 63 |
| thin-margin, plan étalé | robuste : seuil | 291 | 293 | 292 | 291 | 291 | 292 |
| thin-margin, plan étalé | robuste : ΔCE prédictif | 36 | 32 | 44 | 46 | 44 | 41 |
| thin-margin, plan étalé | robuste : borne basse | −236 | −242 | −228 | −225 | −227 | −230 |
| base, plan du cœur | plug-in : seuil | 76 | 38 | 27 | 20 | 20 | 20 |
| base, plan du cœur | robuste : seuil | 217 | 240 | 239 | 239 | 239 | 239 |
| base, plan du cœur | robuste : borne basse | −43 | −66 | −57 | −55 | −57 | −59 |

**Lecture.**

- **thin-margin, plug-in.** Le plan étalé rapporte environ 60 € en plug-in. Il est refusé à 1 000 scénarios (seuil de 98 €), puis retenu dès 10 000 (seuil de 31 €, puis 20 €). Seul le nombre de scénarios a changé : c'est exactement la certitude fabriquée par la simulation.
- **thin-margin, robuste.** Le gain prédictif est de 40 € environ, mais il tombe à −230 € dans le cas plausible défavorable. Le seuil reste à environ 290 € pour tout N, et le ménage est en abstention à toutes les tailles. L'abstention est **nommée** (PARAMETER_UNCERTAINTY) dès que le gain prédictif dépasse lui-même le minimum : 3 graines sur 5 à 1 000 scénarios, 5 sur 5 dès 10 000. En dessous, c'est un simple « ne rien faire ».
- **base, robuste.** Le plan complet n'est pas robuste (borne basse de −57 €). La moitié du plan, le reste placé sur l'épargne réglementée, est retenue sur 5 graines sur 5 dès 5 000 scénarios. À 1 000 scénarios, une graine sur cinq retient le plan étalé.
- **model-disagreement, robuste.** Le challenger préinscrit pessimiste met son veto sur le plan complet et sur la moitié du plan. Le modèle non inscrit, optimiste, est ignoré et n'incline rien. Le plan étalé reste juste au-dessus du minimum sous le modèle pessimiste (≈ 22 € pour 20 €). C'est un cas limite : jusqu'à 10 000 scénarios, certaines graines retiennent le placement sur livret à sa place. Les deux options sont des actions : il n'y a pas de dérive de « ne rien faire » vers « agir », et le choix est stable sur 5 graines sur 5 dès 50 000 scénarios.

**Sensibilité au quantile** (N = 10 000, 5 graines, règle robuste) :

| Quantile α | base | thin-margin | overweight-sale (ligne) |
|---|---|---|---|
| 5 % | Plan étalé 4/5, moitié du plan 1/5 | Abstention 5/5 | Vente 5/5 |
| **10 % (défaut)** | **Moitié du plan 5/5** | **Abstention 5/5** | **Vente 5/5** |
| 20 % | Moitié du plan 3/5, plan complet 2/5 | Abstention 5/5 | Vente 5/5 |
| 30 % | Plan complet 5/5 | Abstention 5/5 | Vente 5/5 |

## 3. La règle robuste (meta-engine 2.0.0)

Code : `packages/finance-engine/src/decision/meta-engine/robustness.ts` et `engine.ts`.

**Incertitude des paramètres : distribution prédictive, pas plug-in.**

- Il y a 32 tirages de paramètres, en paires antithétiques et ajustés sur les moments : leur covariance d'échantillon est exactement l'identité. Une grandeur linéaire en paramètres reçoit donc sa vraie dispersion.
- Chaque tirage décale le rendement log excédentaire annuel de chaque classe d'actifs de `sd_classe × z`. `sd_classe` vaut l'écart-type a priori de M0, une borne supérieure de son a posteriori. Un même indice détenu dans deux enveloppes bouge d'un bloc.
- Chaque tirage multiplie aussi la dispersion autour de la médiane par `exp(0,15 × z_v)`, un niveau de volatilité commun à tous les actifs risqués.
- Tous les tirages sont évalués sur les **mêmes scénarios** (nombres aléatoires communs). L'écart entre tirages est donc économique et non numérique.
- Le gain prédictif est l'équivalent certain du **mélange** des tirages : `CE = W0 · U⁻¹(moyenne_k U(CE_k / W0))`.

**Désaccord entre modèles.**

- Chaque source de prévision disponible (un modèle à un horizon) est évaluée comme une vue complète, sur les mêmes scénarios (`modelViewsFrom`, `MetaDecisionInput.modelViews`).
- Une vue **plausible** (préinscrite et non rétrogradée : BACKTEST_ONLY, SHADOW ou PROMOTED) peut seulement **opposer un veto** : la borne basse vaut le minimum entre le quantile 10 % des tirages et la pire vue plausible.
- Un modèle non inscrit, rétrogradé ou canari est ignoré.
- Aucune vue n'incline le cœur : l'inclinaison reste réservée aux stratégies promues par le test de stratégie.

**Seuil.** On compare le gain prédictif à `gain minimal + max(marge économique, 2 erreurs-types)`, où la marge économique vaut `prédictif − borne basse`.

- La marge économique **ne décroît pas avec N**.
- La marge numérique décroît en 1/√N et ne compte que si l'incertitude économique est négligeable : par exemple, placer sur un livret à taux connu garde un seuil de 20 €.

**Frais, impôts et queue de distribution.**

- La richesse de chaque scénario est déjà nette des frais et des impôts : immédiats, puis latents par enveloppe.
- Un candidat est en plus refusé s'il **aggrave** la CVaR 95 % pessimiste (quantile 10 % des tirages) au-delà de la tolérance de perte déclarée.
- La porte de risque du plan lit cette même CVaR pessimiste.

**Abstention explicite.** Quand une option montre un gain prédictif supérieur au minimum mais échoue au test robuste, sans autre action retenue, la ressource reste en l'état. Le moteur enregistre alors une abstention avec :

- son code : PARAMETER_UNCERTAINTY, MODEL_DISAGREEMENT ou TAIL_RISK ;
- sa raison ;
- le gain prédictif, la borne basse, le seuil et le gain minimal.

`applyMetaDecision` en fait une recommandation `ABSTAIN`. Elle garde la proposition du cœur et ses raisons (par exemple l'impôt calculé au PMP) et une condition de réexamen.

**Ce que la page et l'API reçoivent :**

- par candidat, et pour le plan, l'objet `robustness` : gain prédictif, fourchette 10–90 %, pire modèle, CVaR pessimiste, marges, seuil et contrainte limitante ;
- au niveau de la décision : `rule` et `abstentions` ;
- par recommandation : `expectedImpact.range`, `robustLowerEur` et `basis`.

Les épisodes enregistrés avant 2.0 se lisent avec `rule: null`, sans abstention et sans robustesse inventée.

## 4. Repli sur le Wealth Core

- `DECISION_META_ENGINE_ENABLED=false` (API) publie la décision du Wealth Core seule, déterministe et sans prévision. C'est le retour arrière sans redéploiement, inchangé.
- Sans données de marché, sans prévision, ou en cas d'erreur du moteur, le cycle garde aussi la décision du cœur et le dit (`create-intelligence-use-cases.ts`).
- `config.robustness = null` rétablit la règle plug-in. Ce n'est pas un réglage de production : il sert uniquement à reproduire la colonne « avant » de cette étude.

## 5. Conséquence pour le produit

**Les achats d'actions en une fois s'abstiennent plus souvent, et les plans étalés ou partiels sont favorisés.**

À l'horizon de décision d'un an, l'incertitude sur la prime actions (±2 %/an) est du même ordre que le gain attendu d'un versement en une fois. Ce dernier passe donc rarement le quantile 10 %. Un tiers ou une moitié du montant, le reste placé sans risque, le passe plus souvent.

Sur la démo d'octobre, l'excédent passe du plan complet (+71 € attendus, −20 € dans le cas défavorable) au plan étalé sur 3 mois. La vente de concentration de l'« Action A » (+43 € attendus, +19 € dans le cas défavorable, pour un minimum de 20 €) devient une abstention qui garde la proposition visible.

C'est voulu : à cet horizon, un gain qui dépend d'une prime mal connue n'est pas une certitude. Cela reste une limite de l'horizon à un an, qui est plus myope qu'un plan d'épargne de long terme. La politique du propriétaire fixe toujours l'allocation stratégique du cœur.

## 6. Limites

- **Les écarts-types des primes sont ceux de l'a priori de M0**, une borne supérieure de son a posteriori : les prévisions stockées ne portent pas la longueur d'historique qui les resserrerait. Il y a un facteur par classe d'actifs, pas de prime propre à une ligne : l'incertitude d'une action isolée est donc sous-estimée.
- **Le niveau de volatilité (±15 % en log) est fixé a priori.** Il s'ajoute au mélange de volatilité propre à M0, qui élargit déjà les queues scénario par scénario.
- **Le quantile 10 % utilise une approximation normale** sur des tirages ajustés sur les moments : il est exact pour une dépendance linéaire et approché pour la courbure de l'utilité.
- **Les cas limites restent décidés par le bruit.** Quand la borne basse ou la pire vue tombe à environ une erreur-type du minimum, le choix peut varier d'une graine à l'autre ou d'un N à l'autre, sans dériver vers l'action. La recommandation est d'au moins 10 000 scénarios (défaut).
- **Coût de calcul :** 32 tirages, plus une évaluation par vue plausible, à l'horizon de décision seul. À 10 000 scénarios, cela fait 0,2 à 0,3 s par décision pour ces ménages, contre 15 à 25 ms en plug-in. À 200 000, il faut 4 à 5 s.
- **Ce sont des ménages fictifs.** Aucune donnée réelle, détention ni rendement n'est utilisé dans cette étude.

## Reproduire

```sh
# Grille complète, deux règles, 5 graines (≈ 5 min)
bun scripts/research/decision-invariance.ts --report=decision-invariance.md
# Sensibilité au quantile
bun scripts/research/decision-invariance.ts --rules=robust --ns=10000 --quantile=0.2
# Tests du moteur
cd packages/finance-engine && bun test src/decision/meta-engine
```
