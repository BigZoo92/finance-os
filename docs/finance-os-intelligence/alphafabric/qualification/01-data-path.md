# Données réelles du portefeuille : le chemin licite le plus court (2026-10-22)

## Ce qui a été vérifié contre le vrai service

Toutes les mesures ci-dessous viennent d'appels réels à EODHD, faits le 2026-10-22 avec la clé du propriétaire, via `scripts/qualification/eodhd-validation.ts`. Le script plafonne le nombre d'appels et n'affiche jamais la clé.

| Point vérifié | Résultat |
|---|---|
| Offre de la clé | **Gratuite** : 20 appels par jour, endpoint `user` d'EODHD |
| Profondeur d'historique EOD | **1 an** : la première barre est du 2025-10-22, soit 254 à 256 séances |
| Symboles de l'univers | **26 sur 26 confirmés** (Euronext Paris, Amsterdam, Xetra) : 18 le 2026-10-22, puis EMIM.AS, IPRP.AS, EUNA.XETRA, IEGA.AS, IBGS.AS, IEAC.AS, XEON.XETRA et 4GLD.XETRA le 2026-10-23. Ils sont enregistrés dans `RESEARCH_UNIVERSE` (`verified.eodhdSymbol`). |
| Base de prix | Pour les ETF capitalisants, `close` = `adjusted_close` sur 100 % des séances, ce qui est cohérent : pas de distribution. Pour VWRL (distribuant), seulement 10 %. Finance-OS lit `close` (brut) et ne stocke jamais `adjusted_close`, qu'EODHD recalcule dans le temps. |
| Reconstruction du rendement total | Sur VWRL.AS sur un an : rendement reconstruit à partir des clôtures brutes et des dividendes payés (`unadjustedValue`) **+18,967 %**, contre **+18,971 %** pour l'`adjusted_close` d'EODHD. Écart quotidien maximal de 0,0047 %. Les dividendes remontent sur tout l'historique du fonds, pas seulement l'année de l'offre gratuite. |

## Pourquoi l'offre gratuite ne suffit pas

La référence M0 exige **504 rendements quotidiens, soit environ 2 ans** (`REFERENCE_MODEL_CONFIG.minHistory`). Avec un an d'historique, M0 et tous les challengers **s'abstiennent** sur les ETF du PEA et du CTO. L'abstention est visible et honnête, mais il n'y a alors aucune prévision ni décision informée sur le cœur du patrimoine.

## Les options, comparées

| Source | Coût | Historique | Licence pour Finance-OS (privé, mono-utilisateur) | Automatisable | Verdict |
|---|---|---|---|---|---|
| **EODHD Historian** (« EOD Historical All-World ») | 19,99 €/mois ou **199,90 €/an** | 30 ans et plus, dividendes et splits | Oui. Les conditions autorisent un utilisateur non professionnel à « store, manipulate, and analyze the data for private, non-commercial purposes ». Redistribution, affichage à des tiers et partage de compte sont interdits. | Oui (100 000 appels par jour) | **Recommandé** |
| EODHD gratuit | 0 € | 1 an | Idem | 20 appels par jour | Utile seulement pour la mise à jour quotidienne de 15 ETF au plus, une fois l'historique obtenu ailleurs |
| CSV de VL des émetteurs (Amundi, iShares, Vanguard), avec `scripts/market-data/import-csv.ts` | 0 € | Selon l'émetteur | **Non vérifiée** : les conditions de chaque site émetteur doivent être lues par le propriétaire avant de télécharger | Non (téléchargement manuel) | Solution de repli gratuite mais fragile. La VL n'est pas le prix de marché, mais l'écart est faible pour un ETF liquide. |
| Twelve Data (gratuit, 800 appels par jour) | 0 € | Variable | Personnel, non commercial | Oui | La couverture d'Euronext Paris en offre gratuite n'est **pas confirmée** : la page des places doit être vérifiée avant tout essai |
| Yahoo Finance, FRED | — | — | **Interdits** : collecte automatisée ou stockage proscrits par leurs conditions | — | Exclus (décision AF-03) |
| Stooq | — | — | — | Accès refusé (HTTP 403) le 2026-10-21 | Exclu |

**Recommandation.** Prendre l'offre **EODHD Historian annuelle (199,90 €)**. C'est le plus petit chemin licite, automatisé et vérifié. Les symboles fonctionnent et la sémantique des prix est validée ; seule la profondeur manque. Rien n'a été acheté : la décision revient au propriétaire.

## Ce que le système sait déjà faire sans abonnement

- **Panneau point-in-time** : barres, dividendes, splits, radiations, change BCE et horloges de publication.
- **Abstention visible** quand l'historique, le prix ou la classification manquent.
- **Import CSV strict** (`import-csv.ts`) : un fichier non conforme est rejeté en bloc. Testé sur des données de test identifiées comme telles.

## Mode historique court (2026-12-04)

Le propriétaire ne prendra pas l'offre Historian. Les ETF du PEA et du CTO restent donc à un an d'historique, et M0 continue de s'abstenir sur eux. Le mode historique court leur donne une prévision honnête, plus large, et étiquetée comme telle partout.

### La référence `market.m0s.short_history` (M0s)

- **Domaine.** De 120 à 503 rendements quotidiens. À 504 et au-delà, M0s s'abstient et M0 s'applique : elle ne remplace jamais M0. En dessous de 120, abstention visible.
- **Méthode.** Même squelette que M0 : simulation historique filtrée, volatilité EWMA qui revient vers un niveau de long terme, forme de Cornish-Fisher, erreur de prévision de volatilité.
  - La variance de long terme est ramenée vers un a priori de classe (actions 16 %, obligations 6 %, crypto 70 %), en log, au prorata des précisions : la variance d'échantillonnage du log d'une variance vaut (κ − 1)/n.
  - La forme est ramenée vers la loi normale, avec le poids m / (m + 250).
  - La prime vient des mêmes a priori que M0.
  - **Bootstrap paramétrique.** Chaque tirage prend sa propre prime et sa propre variance de long terme dans leurs lois a posteriori. Les quantiles s'élargissent exactement de l'incertitude qu'un échantillon court laisse.
  - Le tout est enfin élargi d'un facteur 1,4 : voir le contrôle de calibration ci-dessous.
- **Étiquette.** « historique court (1 an) » dans le contrat (`forecast_short_history`), l'API (point à vérifier lisible) et la page Investissements (« Rendements utilisés »). Rien n'y revendique une compétence ni un alpha.
- **Gouvernance.** M0s est une référence, pas un challenger. Elle n'est jamais inscrite, ne prend aucun emplacement du registre d'α et ne peut pas être promue : le niveau en famille du registre (règle v2) est inchangé. Les challengers restent scellés contre M0. Un futur challenger des instruments à un an serait scellé contre M0s et prendrait son propre emplacement.
- **Fuites.** M0s passe dans les canaris de fuite (fenêtre d'un an) et dans la sonde de fuite exécutée à chaque cycle. Une M0s qui fuit fait échouer toutes les gates, comme M0.
- **Décision.** Le méta-moteur (règle robuste 2.0) prend M0s quand M0 n'a pas émis. Ses intervalles plus larges entrent dans les scénarios et dans la borne robuste. La décision continue de s'abstenir quand cette borne échoue (test sur le cas à marge étroite).

### Contrôle de calibration (statut R : recherche seulement)

`scripts/research/short-history-calibration.ts` découpe BTC, ETH et SOL (données Binance et Kraken jusqu'au 2026-12-03) en fenêtres d'un an. M0s ne voit que les 252 ou 365 derniers rendements, M0 voit tout l'historique. Les dates de coupure sont espacées de l'horizon. Les deux modèles sont notés sur les mêmes réalisations.

> **Backtest sur un historique enregistré après coup : jamais une preuve prospective.** Les trois cryptos bougent ensemble : l'échantillon effectif est plus petit que n et les intervalles de Wilson sont optimistes.

M0s brute (sans élargissement), sur toutes les dates :

| Fenêtre | Horizon | n | Couverture 90 % M0s [Wilson 95 %] | Couverture 90 % M0 [Wilson 95 %] | CRPS M0s / M0 |
|---|---|---|---|---|---|
| 252 | 7 j | 645 | 80,3 % [77,1 ; 83,2] | 81,1 % [77,9 ; 83,9] | 0,999 |
| 252 | 30 j | 150 | 80,7 % [73,6 ; 86,2] | 80,0 % [72,9 ; 85,6] | 0,993 |
| 252 | 90 j | 48 | 77,1 % [63,5 ; 86,7] | 83,3 % [70,4 ; 91,3] | 1,011 |
| 365 | 7 j | 645 | 80,0 % [76,7 ; 82,9] | 81,1 % [77,9 ; 83,9] | 1,001 |
| 365 | 30 j | 150 | 81,3 % [74,3 ; 86,8] | 80,0 % [72,9 ; 85,6] | 0,991 |
| 365 | 90 j | 48 | 77,1 % [63,5 ; 86,7] | 83,3 % [70,4 ; 91,3] | 0,999 |

**Verdict : trop étroite**, comme M0 sur ces séries. La règle, fixée avant l'exécution, était la suivante :

1. choisir le plus petit facteur d'une grille (1 à 2) qui atteint 90 % sur la première moitié des dates ;
2. prendre le plus grand de ces choix à 252 rendements, soit **1,4** ;
3. le vérifier sur la seconde moitié seulement.

Résultat sur la seconde moitié, avec le facteur 1,4 :

| Fenêtre | Horizon | n | Couverture 90 % M0s [Wilson 95 %] | Couverture 90 % M0 [Wilson 95 %] | CRPS M0s / M0 | Verdict |
|---|---|---|---|---|---|---|
| 252 | 7 j | 324 | 92,9 % [89,6 ; 95,2] | 83,3 % [78,9 ; 87,0] | 0,990 | calibrée |
| 252 | 30 j | 75 | 89,3 % [80,3 ; 94,5] | 76,0 % [65,2 ; 84,2] | 0,987 | calibrée |
| 252 | 90 j | 24 | 100 % [86,2 ; 100] | 87,5 % [69,0 ; 95,7] | 0,960 | calibrée |
| 365 | 7 j | 324 | 92,9 % [89,6 ; 95,2] | 83,3 % [78,9 ; 87,0] | 0,989 | calibrée |
| 365 | 30 j | 75 | 90,7 % [82,0 ; 95,4] | 76,0 % [65,2 ; 84,2] | 0,987 | calibrée |
| 365 | 90 j | 24 | 100 % [86,2 ; 100] | 87,5 % [69,0 ; 95,7] | 0,960 | calibrée |

`SHORT_HISTORY_CONFIG.estimationWidening` vaut donc **1,4**. Plusieurs limites restent :

- **Horizon d'un an.** Il n'est pas mesurable : 12 fenêtres seulement, Wilson [64,6 % ; 98,5 %].
- **Crypto contre ETF.** Le facteur est choisi sur de la crypto. Sur des ETF plus calmes, il pèche par excès de largeur, ce qui ne fait que pousser la décision à s'abstenir plus souvent.
- **CRPS.** Le CRPS de M0s est proche de celui de M0, ce qui n'est pas une preuve de compétence.
- **M0 elle-même.** Sur la crypto, M0 couvre 76 à 87 % au lieu de 90 %. C'est à surveiller dans le tableau d'acceptation, qui suit désormais M0s à part.

### Budget EODHD et rotation quotidienne

- **Plafond.** `EODHD_DAILY_CALL_BUDGET` (20 par défaut) plafonne les appels par jour UTC, dans la table partagée `provider_call_budget` (migration 0053). Le rafraîchissement des cotations, le laboratoire et la récupération d'historique y réservent chaque appel avant de l'envoyer. Un appel refusé n'est jamais retenté, un appel échoué reste compté, et la requête EODHD ne fait qu'une tentative.
- **Ordre.** D'abord les ETF détenus (dernier instantané complet du ledger, ISIN et alias ISIN), puis les plus anciens.
- **Coût.** Un appel par ETF pour les cours. Les dividendes et les fractionnements coûtent deux appels de plus et ne sont repris que lorsqu'ils sont dus : chaque semaine pour un fonds distribuant, chaque mois sinon. La première semaine, ces événements sont dus pour tous (environ six ETF par jour, les détenus d'abord). Ensuite, les 20 appels couvrent 20 ETF par jour.
- **Cotations du tableau de bord.** Sur l'offre gratuite, mettre `MARKET_DATA_EODHD_ENABLED=false` : le rafraîchissement des cotations laisse alors le budget aux ETF détenus.

```sh
pnpm --filter @finance-os/db db:migrate   # migration 0053 (additive)
D=data/market-cache/eodhd-$(date -u +%F)
bun --env-file=.env scripts/market-data/fetch-history.ts "$D" --only=eodhd
bun --env-file=.env scripts/market-data/load-cache.ts "$D"
bun --env-file=.env scripts/market-data/forecast-cycle.ts
```

Options : `--isins=` ou `--symbols=` pour cibler, `--max-calls=N` pour plafonner un passage, `--no-ledger` pour ne pas lire la base. Le dernier passage de chaque symbole est conservé dans `data/market-cache/eodhd-state.json`.

## Ce qui ne peut pas être vérifié localement

- **Les positions réelles du foyer** (positions, prix de revient, lots fiscaux, enveloppes, soldes de trésorerie). Elles viennent du ledger de production (Powens, IBKR Flex, imports Trade Republic et Binance). Aucune base contenant les positions réelles n'a été lue. Tant qu'elles manquent, le moteur s'abstient : il n'invente ni position, ni prix de revient, ni pondération.
- **Le recouvrement exact** entre les ETF détenus et l'univers. Le contrôle de couverture (`coverage` dans les métriques d'acceptation) le mesurera en production.

## Reproduire

```sh
# coûte un appel par symbole, plus un par « :div » ; jamais de réessai
bun --env-file=.env scripts/qualification/eodhd-validation.ts \
  --symbols=CW8.PA,VWRL.AS:div --max-calls=3
```

**Sources** (consultées le 2026-10-22) : [tarifs EODHD](https://eodhd.com/pricing), [conditions EODHD](https://eodhd.com/financial-apis/terms-conditions), [tarifs Twelve Data](https://twelvedata.com/pricing-business), [données EOD de Twelve Data](https://support.twelvedata.com/en/articles/12682324-end-of-day-pricing-market-data).
