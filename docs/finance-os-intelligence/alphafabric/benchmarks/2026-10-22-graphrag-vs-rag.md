# GraphRAG ou RAG ? Mesure sur le graphe du monde (2026-10-22)

Généré par `bun scripts/research/retrieval-benchmark.ts` (déterministe : pas de base, pas de modèle). Jeu de référence : `packages/finance-engine/src/knowledge/retrieval-gold.ts` ; monde : la graine `world-1` (sources datées du 2017-08-12 au 2026-10-21).

## Ce qui est comparé

- **rag** : chaque déclaration rendue en un court document (noms français et anglais, relation, mesure, citation exacte, source) et classée par BM25. Le lecteur garde toute entité du type attendu présente dans les k documents récupérés. C'est un lecteur généreux : un modèle pourrait faire mieux ou moins bien, et le « rappel d'un lecteur parfait » borne ce qu'il pourrait trouver.
- **rag_dated** : la même chose, en écartant les documents publiés après la date de la question.
- **graph** : un planificateur déterministe traduit la question en requête de graphe (un ou deux sauts, intersection, mesure), évaluée sur les déclarations publiques à la date de la question. Une question non comprise donne une abstention, jamais une supposition.
- **router** : le graphe quand le planificateur comprend la question, sinon `rag_dated`.

## Ce qu'on peut en conclure

1. **La structure paie quand la question est comprise.** Sur les questions que le planificateur comprend, le graphe répond juste aux compositions (F1 1,00 contre 0,49 en texte à k = 10), aux listes complètes (1,00 contre 0,94 à k = 10 et 0,84 à k = 5) et aux questions « que savait-on à telle date » (1,00 contre 0,38 en texte brut et 0,75 en texte daté). Il n'invente rien quand la réponse honnête est « aucun ».
2. **Le texte brut regarde l'avenir.** Sans filtre de date, le RAG répond trois fois avec une source publiée *après* la date de la question. Le filtre de date supprime la fuite, mais il ne fait pas les compositions (« fonds gérés par une société domiciliée en Irlande »), que le texte ne sait pas faire.
3. **Le goulot est le planificateur, pas le graphe.** Les 21/23 du graphe sont en échantillon : les gabarits ont été écrits avec le jeu de référence. Sur 10 formulations écrites *après* le gel des gabarits, le planificateur n'en comprend **aucune**, et le routeur retombe proprement sur le texte daté (F1 0,64, aucune fuite). C'est le résultat honnête.
4. **Le texte reste nécessaire.** Les questions de provenance (« quelle source dit que… ») relèvent du texte : le graphe s'abstient et le routeur les envoie au RAG, qui les réussit.

## Décision

- **Architecture retenue : le routeur.** Le graphe pour la structure et le temps, le texte daté pour la provenance et en secours.
- **Jamais de RAG sans date** dans un chemin de décision : la fuite temporelle y est mesurée.
- **Étape suivante : un planificateur par modèle de langage.** Il émettrait le JSON de `GraphQueryPlan`, validé contre l'ontologie avant exécution (aucune requête libre). Il se branche par l'option `planner` de `runRetrievalBenchmark` et se mesure sur les mêmes questions, réservées comprises, dès qu'une clé API existe ; aucune clé n'est configurée dans cet environnement. Tant qu'il n'est pas mesuré, le routeur à gabarits reste en place et ses abstentions restent visibles.

## Limites

- 23 + 10 questions sur un monde de 160 déclarations : un premier point de mesure, pas une estimation précise. Les écarts par catégorie reposent sur 2 à 5 questions chacune.
- Le lecteur du RAG est mécanique (toutes les entités du type attendu). Un lecteur par modèle améliorerait la précision des réponses ponctuelles, pas le rappel, que la récupération borne : 75 % à k = 5, 86 % à k = 10, 88 % à k = 20.
- Les réponses de référence ont été écrites à la main à partir des tables sources de la graine (GLEIF, univers de recherche, EIA, page de l'émetteur), pas calculées par un moteur mesuré.

## Résultats

Monde : 110 entités, 160 déclarations ; jeu de référence `retrieval-gold-1`, 23 questions.

### k = 5 documents

| Moteur | F1 moyen | Exactes | Abstentions | Réponses avec fuite temporelle | lookup | list | multi_hop | temporal | provenance | negative |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| rag | 0.71 | 13/23 | 0 | 3 | 1.00 | 0.84 | 0.33 | 0.38 | 1.00 | 1.00 |
| rag_dated | 0.78 | 15/23 | 0 | 0 | 1.00 | 0.84 | 0.33 | 0.75 | 1.00 | 1.00 |
| graph | 0.91 | 21/23 | 2 | 0 | 1.00 | 1.00 | 1.00 | 1.00 | 0.00 | 1.00 |
| router | 1.00 | 23/23 | 0 | 0 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |

Rappel d'un lecteur parfait sur les documents récupérés (RAG, questions à réponse non vide) : 75 %.

### k = 10 documents

| Moteur | F1 moyen | Exactes | Abstentions | Réponses avec fuite temporelle | lookup | list | multi_hop | temporal | provenance | negative |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| rag | 0.71 | 13/23 | 0 | 3 | 0.75 | 0.94 | 0.49 | 0.38 | 1.00 | 1.00 |
| rag_dated | 0.78 | 15/23 | 0 | 0 | 0.75 | 0.94 | 0.49 | 0.75 | 1.00 | 1.00 |
| graph | 0.91 | 21/23 | 2 | 0 | 1.00 | 1.00 | 1.00 | 1.00 | 0.00 | 1.00 |
| router | 1.00 | 23/23 | 0 | 0 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |

Rappel d'un lecteur parfait sur les documents récupérés (RAG, questions à réponse non vide) : 86 %.

| Question | Catégorie | rag | rag_dated | graph | router |
|---|---|---:|---:|---:|---:|
| lookup-domicile | lookup | 0.67 | 0.67 | 1.00 | 1.00 |
| lookup-index | lookup | 0.40 | 0.40 | 1.00 | 1.00 |
| lookup-manager | lookup | 1.00 | 1.00 | 1.00 | 1.00 |
| lookup-currency | lookup | 0.67 | 0.67 | 1.00 | 1.00 |
| lookup-manager-domicile | lookup | 1.00 | 1.00 | 1.00 | 1.00 |
| list-msci-world | list | 1.00 | 1.00 | 1.00 | 1.00 |
| list-luxembourg | list | 1.00 | 1.00 | 1.00 | 1.00 |
| list-pea | list | 0.70 | 0.70 | 1.00 | 1.00 |
| list-sp500 | list | 1.00 | 1.00 | 1.00 | 1.00 |
| list-amundi | list | 1.00 | 1.00 | 1.00 | 1.00 |
| multi-irish-managers | multi_hop | 0.43 | 0.43 | 1.00 | 1.00 |
| multi-pea-msci-world | multi_hop | 1.00 | 1.00 | 1.00 | 1.00 |
| multi-sp500-venues | multi_hop | 0.00 | 0.00 | 1.00 | 1.00 |
| multi-gold | multi_hop | 0.00 | 0.00 | 1.00 | 1.00 |
| multi-hormuz-commodities | multi_hop | 1.00 | 1.00 | 1.00 | 1.00 |
| temporal-hormuz-2025 | temporal | 0.00 ⚠ | 0.00 | 1.00 | 1.00 |
| temporal-red-sea-2024 | temporal | 1.00 | 1.00 | 1.00 | 1.00 |
| temporal-chokepoints-2017 | temporal | 0.00 ⚠ | 1.00 | 1.00 | 1.00 |
| temporal-chokepoints-2020 | temporal | 0.50 ⚠ | 1.00 | 1.00 | 1.00 |
| provenance-hormuz | provenance | 1.00 | 1.00 | 0.00 (abst.) | 1.00 |
| provenance-xetra-gold | provenance | 1.00 | 1.00 | 0.00 (abst.) | 1.00 |
| negative-nikkei | negative | 1.00 | 1.00 | 1.00 | 1.00 |
| negative-hormuz-funds | negative | 1.00 | 1.00 | 1.00 | 1.00 |

⚠ : la réponse repose sur une déclaration publiée après la date de la question.

### k = 20 documents

| Moteur | F1 moyen | Exactes | Abstentions | Réponses avec fuite temporelle | lookup | list | multi_hop | temporal | provenance | negative |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| rag | 0.65 | 9/23 | 0 | 3 | 0.54 | 0.91 | 0.43 | 0.38 | 1.00 | 1.00 |
| rag_dated | 0.71 | 11/23 | 0 | 0 | 0.54 | 0.91 | 0.43 | 0.75 | 1.00 | 1.00 |
| graph | 0.91 | 21/23 | 2 | 0 | 1.00 | 1.00 | 1.00 | 1.00 | 0.00 | 1.00 |
| router | 1.00 | 23/23 | 0 | 0 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |

Rappel d'un lecteur parfait sur les documents récupérés (RAG, questions à réponse non vide) : 88 %.

### Formulations réservées (10 questions écrites après le gel du planificateur, k = 10)

| Moteur | F1 moyen | Exactes | Abstentions | Réponses avec fuite temporelle |
|---|---:|---:|---:|---:|
| rag | 0.64 | 4/10 | 0 | 1 |
| rag_dated | 0.64 | 4/10 | 0 | 0 |
| graph | 0.00 | 0/10 | 10 | 0 |
| router | 0.64 | 4/10 | 0 | 0 |

| Question | rag | rag_dated | graph | router |
|---|---:|---:|---:|---:|
| held-domicile | 0.67 | 0.67 | 0.00 (abst.) | 0.67 |
| held-benchmark | 0.40 | 0.40 | 0.00 (abst.) | 0.40 |
| held-msci-world | 1.00 | 1.00 | 0.00 (abst.) | 1.00 |
| held-pea | 0.70 | 0.70 | 0.00 (abst.) | 0.70 |
| held-irish-managers | 0.67 | 0.67 | 0.00 (abst.) | 0.67 |
| held-venue | 0.00 | 0.00 | 0.00 (abst.) | 0.00 |
| held-lng-share | 1.00 | 1.00 | 0.00 (abst.) | 1.00 |
| held-red-sea-2023 | 0.00 ⚠ | 0.00 | 0.00 (abst.) | 0.00 |
| held-nikkei | 1.00 | 1.00 | 0.00 (abst.) | 1.00 |
| held-corp-bond-manager | 1.00 | 1.00 | 0.00 (abst.) | 1.00 |


## Suite (2026-10-23) : le planificateur par modèle de langage

Les résultats ci-dessus restent tels quels : les gabarits ne comprennent aucune des 10 formulations réservées.

Le planificateur par modèle de langage est mesuré dans [`qualification/05-temporal-graph.md`](../qualification/05-temporal-graph.md) (section 5) :

- il produit le JSON de `GraphQueryPlan`, validé contre l'ontologie avant exécution ;
- il a été développé sur le seul jeu en échantillon ;
- son prompt a été figé dans un commit avant son unique passage sur les 10 formulations réservées et sur un jeu intouché de 19 questions (`retrieval-untouched-1`).

| Jeu | Graphe, gabarits | Graphe, modèle | Routeur, modèle |
|---|---:|---:|---:|
| Réservées (10) | 0/10 (10 abstentions) | 9/10, F1 0,95 | 9/10, F1 0,95 |
| Intouché (19) | 1/19 (18 abstentions) | 18/19, F1 0,95 | 19/19, F1 1,00 |

Le planificateur par modèle commet une erreur avec assurance sur `held-irish-managers` : il confond les fonds domiciliés en Irlande avec les fonds gérés depuis l'Irlande. Aucune réponse ne repose sur une source publiée après la date de la question. Les 75 appels, développement compris, ont coûté 0,84 USD au total.
