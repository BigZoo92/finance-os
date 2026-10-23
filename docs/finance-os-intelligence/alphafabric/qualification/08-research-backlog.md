# Programme de recherche d'alpha : backlog classé (2026-10-22)

**Principe.** On ne met pas tout en œuvre. Chaque hypothèse est classée par **valeur d'information par euro et par heure d'ingénierie**. Une hypothèse n'entre dans le registre que pré-inscrite et scellée, avec sa grille de recherche, son effet minimal et sa règle d'arrêt. Elle n'en sort que par un verdict du gate sur preuve prospective.

**Trois niveaux de preuve, jamais confondus.**

| Niveau | Gate | Ce qu'il établit |
|---|---|---|
| Meilleure prévision | Forecast gate PROMOTE (CRPS) | Les distributions sont meilleures. Ce n'est pas de l'alpha. |
| Meilleure décision | Tableau de score des décisions shadow et gate de décision | Les choix du moteur battent ce qu'il a écarté |
| Alpha net démontré | Strategy gate PROMOTE (net de frais et d'impôts, DSR, PBO, coûts sous stress) | Un gain net, prospectif |

**Coût marginal de chaque piste :**
- les heures d'ingénierie estimées ;
- les données (0 € si déjà licites et disponibles ; sinon l'abonnement, voir `01-data-path.md`) ;
- les appels de modèle.

## Piste 0, hors marché : le gain du foyer qui ne dépend d'aucune prévision

**Classement : 1, la plus forte valeur par euro.** Le Wealth Core le fait déjà en partie ; ce qui reste est surtout de la mesure.

| Champ | Contenu |
|---|---|
| Mécanisme | Les frais, la fiscalité (enveloppe PEA ou CTO, purge des plus-values, ordre de cession par lots), le rendement du cash (Livret A, LDDS, LEP, fonds €STR) et le tampon de sécurité dominent l'alpha attendu d'un particulier |
| Données | Ledger de production (positions, prix de revient, frais), taux réglementés datés (déjà dans les règles), €STR (BCE, licite) |
| Intégrité temporelle | Règles fiscales datées (`FRENCH_TAX_RULES_2026`), taux publiés avec leur date d'effet |
| Coûts | Frais de courtage, spreads, fiscalité de sortie, tous modélisés |
| Référence | Ne rien faire, et le plan passif de la politique |
| Falsification | Décisions shadow à 3 mois et 1 an : le choix du cœur bat-il l'alternative écartée, net ? |
| Effet minimal | Celui de la politique (`minActionGainEur`) |
| Capacité | Illimitée à l'échelle du foyer |
| Modes d'échec | Positions incomplètes, prix de revient inconnus (le moteur s'abstient alors) |
| Règle d'arrêt | Aucune : c'est le socle, mesuré en continu |
| Coût marginal | Environ 2 jours : métriques de regret, rapport mensuel des gains réalisés évités et obtenus |

## Pistes de marché, classées

| # | Hypothèse | Mécanisme | Données et licence | Intégrité temporelle | Coûts attendus | Référence | Falsification et effet minimal | Capacité | Modes d'échec | Règle d'arrêt | Coût marginal | Valeur d'info par € et par heure |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | **Prévision de volatilité convertie en valeur de portefeuille** : GARCH et HAR (et le challenger appris), qui battent M0 à 7 et 30 jours en recherche, pilotent la taille du satellite et la cible de risque | Regroupement de la volatilité : un risque mieux prévu donne de meilleurs équivalents certains | Crypto et BCE : déjà licites. ETF : EODHD Historian. | Panneau en mode replay, canaris | Rotation faible : seule la taille change | M0, puis la décision avec la volatilité de M0 | Forecast gate : CRPS (en cours). Strategy gate : équivalent certain net, coûts ×2. | Élevée (taille seulement) | Changement de régime ; erreur de taille sur un petit satellite | Règle d'arrêt pré-inscrite (4 à 12 ans selon l'horizon) | Environ 3 jours : brancher la volatilité promue dans le dimensionnement, pré-inscrire la stratégie | **Très haute** : les données existent, les challengers tournent déjà |
| 2 | **Tendance et momentum avec contrôle de rotation et de krach** : TSMOM sur 12 mois mis à l'échelle de la volatilité, filtre 200 jours, sur ETF larges et crypto | Sous-réaction et sur-réaction, prime de tendance documentée | ETF : 2 ans ou plus requis (EODHD Historian). Crypto : déjà là. | Idem | Rotation mensuelle ; frais Euronext et IBKR ; impôts en CTO (en PEA, aucun jusqu'au retrait) | Achat-conservation du cœur | Strategy gate net de frais et d'impôts, DSR avec le nombre total d'essais, PBO, coûts ×2 ; effet ≥ 0,5 % par an d'équivalent certain | Moyenne | Krachs de momentum ; faible nombre d'observations indépendantes (mensuelles) | Règle d'arrêt pré-inscrite ; arrêt anticipé si l'e-process de nuisance franchit 1/α | Environ 4 jours (une fois les données ETF disponibles) | Haute, mais conditionnée à l'abonnement |
| 3 | **Hypothèses propres à la crypto** : tendance et volatilité BTC/ETH, avec risques de structure de marché et d'exécution explicites | Marché de détail, régimes de liquidité | Binance et Kraken publics (licites, recoupés) | Barres disponibles à la clôture UTC, recoupement de deux sources | Spread et frais Binance (modèle de coûts) ; fiscalité crypto française (flat tax sur cessions en euros) | Ne rien faire, et le DCA passif | Gates comme la piste 2 ; coûts ×2 obligatoires (exécution incertaine) | Faible (satellite borné) | Contrepartie (plateforme), stablecoins (MiCA), queues extrêmes | Idem | Environ 2 jours | Haute : données et pipeline déjà en place |
| 4 | **Régime macro et inter-actifs** : courbe des taux (pente), taux réel, inflation, combinés au régime HMM pour incliner la part actions/obligations du cœur | Primes de risque variant avec le cycle | BCE (licite, millésimes) ; FRED exclu | Millésimes de séries BCE avec date de publication | Rotation trimestrielle | Allocation de la politique | Forecast gate sur les obligations et les actions, puis strategy gate | Élevée | Peu d'observations indépendantes (cycles) ; sur-apprentissage | Règle d'arrêt pré-inscrite de 6 à 12 ans : la piste est lente à prouver | Environ 4 jours | Moyenne : lente, mais quasi gratuite en données |
| 5 | **Surprises d'événements et exposition indirecte par le graphe** : successeur pré-inscrit du challenger événementiel, plus réactif, avec décroissance selon l'horizon | Information diffusée lentement par les liens de détention | SEC EDGAR (licite, User-Agent requis) ; pondérations de fonds : fichiers de détentions des émetteurs **si** leurs conditions autorisent le stockage privé ; indices exclus | Horloge « enregistré » sur tout le chemin | Faible (élargissement de distribution) | M0 et le challenger rejeté | Forecast gate puis strategy gate | Faible à moyenne | Pas de chemin vers les ETF sans pondérations licites ; démonstration n° 1 : gain sous l'effet minimal | Règle d'arrêt pré-inscrite | Environ 5 jours plus la question de licence | Moyenne-basse tant que les pondérations ne sont pas licites |
| 6 | **Challenger de langage** (en cours depuis le 2026-10-22) | Synthèse qualitative du contexte | Anthropic (clé fonctionnelle) | Contexte point-in-time haché ; preuve prospective seule | Environ 0,16 $ par jour | M0 | Forecast gate seulement : jamais d'alpha sans strategy gate | — | Coût, non-stationnarité du modèle (la version suit le modèle) | Règle d'arrêt pré-inscrite ; à couper si la nuisance est significative | 0 jour (en place) | Haute pour son coût dérisoire, mais faible a priori |
| 7 | **Qualité, valeur et révisions de bénéfices** | Primes factorielles | Fondamentaux **point-in-time** introuvables à coût raisonnable ; ceux d'EODHD (59,99 €/mois) sont retraités, donc fuite | **Non garantissable** | — | — | Non testable proprement | — | Biais d'anticipation par retraitement | — | — | **Bloquée** : ne pas financer |
| 8 | **Flux d'ETF, concentration, transparence** | Pression d'achat et de vente, risque de concentration | Flux : pas de source licite gratuite. Concentration : fichiers d'émetteurs (licence à vérifier). | — | — | — | Mesure de risque plutôt qu'alpha | — | — | — | — | Basse : sert le risque, pas l'alpha |

## Ordre d'exécution recommandé

1. **Piste 0**, la mesure du gain foyer. C'est immédiat et sans coût de données.
2. **Piste 1**, la volatilité vers la décision, en commençant par la crypto (données déjà là).
3. **Piste 3**, la crypto avec exécution explicite.
4. **Pistes 2 et 4**, seulement après décision sur l'abonnement EODHD Historian.
5. **Piste 5**, seulement si une source de pondérations de fonds licite est confirmée.
6. **Pistes 7 et 8** : ne pas financer.

**Rust ou GPU :** non. Le cube du foyer prend 38 ms sur CPU, et aucune de ces pistes n'est limitée par le calcul (`crates/hypercube/BENCHMARK.md`).
