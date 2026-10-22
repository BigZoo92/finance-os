# Données réelles du portefeuille : le chemin licite le plus court (2026-10-22)

## Ce qui a été vérifié contre le vrai service

Toutes les mesures ci-dessous viennent d'appels réels à EODHD, faits le 2026-10-22 avec la clé du propriétaire, via `scripts/qualification/eodhd-validation.ts`. Le script plafonne le nombre d'appels et n'affiche jamais la clé.

| Point vérifié | Résultat |
|---|---|
| Offre de la clé | **Gratuite** : 20 appels par jour, endpoint `user` d'EODHD |
| Profondeur d'historique EOD | **1 an** : la première barre est du 2025-10-22, soit 254 à 256 séances |
| Symboles de l'univers | **18 sur 26 confirmés**, tous ceux interrogés (Euronext Paris, Amsterdam, Xetra) : CW8.PA, EWLD.PA, DCAM.PA, WPEA.PA, PSP5.PA, ESE.PA, PUST.PA, PAEEM.PA, PAASI.PA, PTPXE.PA, MSE.PA, C40.PA, RS2K.PA, MEUD.PA, IWDA.AS, SXR8.XETRA, VWCE.XETRA, VWRL.AS. Ils sont enregistrés dans `RESEARCH_UNIVERSE` (`verified.eodhdSymbol`). |
| Symboles restants | EMIM.AS, IPRP.AS, EUNA.XETRA, IEGA.AS, IBGS.AS, IEAC.AS, XEON.XETRA, 4GLD.XETRA : non interrogés, faute de quota du jour |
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
