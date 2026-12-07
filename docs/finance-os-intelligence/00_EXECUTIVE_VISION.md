# 00 — Vision exécutive

> **Étude Finance-OS Intelligence** · 2026-10-10 · commit `8dc6ebe` · statut : **étude — proposition, pas un contrat durable**. Synthèse pour décider ; le détail et les preuves sont dans les documents `01` à `08`, la synthèse complète dans `MASTER_BLUEPRINT.md`. Les constats sur l'existant sont étiquetés **[VERIFIED]** ou **[INFERRED]** dans `01` ; tout ce qui décrit la cible est **[PROPOSED]**.

## 1. En une page

**Aujourd'hui.** Finance-OS est un cockpit financier personnel bien outillé, doté d'un « Advisor » qui est surtout un moteur de six règles fixes habillé de narration LLM. Il ne produit aucune prévision mesurable, ne garde pas l'historique de ce qu'il savait, n'a ni sauvegarde ni référentiel d'instruments, et sa boucle « d'apprentissage » écrit des artefacts que rien ne relit (`01`). Une fuite de données privées vers les visiteurs anonymes a été trouvée et corrigée pendant cette étude (non commité).

**Demain.** Un système de décision patrimoniale qui dit chaque mois, compte par compte, **quoi faire, combien, où et quand** — et le plus souvent « rien », quand c'est la meilleure décision. Il repose sur :
- un **cœur certain** : liquidité, localisation fiscale, frais, impôt, échéances, discipline ; aucune prévision de rendement n'y décide ;
- un **satellite prouvé** : le seul endroit où une stratégie active peut exister, avec son capital plafonné, son hypothèse nulle et ses portes de preuve ;
- un **vrai graphe de connaissances temporel**, dont la mission première est de détecter les changements d'état (plateforme radiée, stablecoin non autorisé, loi, taux, échéance) et de les propager jusqu'aux décisions ;
- une **mesure honnête** : prévisions pré-enregistrées, règles de score propres, bras témoin, canari de compétence ; par défaut, « aucun avantage démontré ».

**Ce que cette étude ne promet pas** : battre le marché. La littérature et le calcul disent qu'un ménage gagne d'abord par la discipline, et qu'un avantage de prévision sur quelques décisions par an ne se prouve pas avant des siècles (`05` §0). Finance-OS sera ambitieux dans sa rigueur, et ne revendiquera un avantage que lorsqu'il l'aura démontré.

## 2. Étoile polaire

**Maximiser le résultat de long terme du ménage, après impôts, après frais et ajusté du risque**, sous les contraintes de liquidité, d'objectifs et de règles. Mesure : l'équivalent certain du patrimoine, comparé à la politique de référence du propriétaire, à une routine passive et au moteur minimal sans prévision (`06` §5).

## 3. Ce que le propriétaire verra

| Surface | Ce qu'elle répond | Détail |
|---|---|---|
| **Page Investissements** | « Que dois-je faire ce mois-ci, sur quel compte, pour combien, avant quand, et pourquoi ? » | `07` §2–4 |
| **Flash** | « Quelque chose a changé qui justifie d'agir avant le prochain mois » — une vente aussi naturellement qu'un achat | `07` §5 |
| **Lettre mensuelle** | « Que s'est-il passé, qu'ai-je bien ou mal fait, que faut-il surveiller, et quelles prédictions je fais pour le mois prochain ? » | `07` §6 |
| **Discord** | `#finance-flash`, `#finance-monthly`, `#finance-system`, sans montants | `07` §8 |
| **Page Performance** | « Finance-OS a-t-il un avantage, où, et depuis quand ? » | `07` §7 |

Exemple de verdict : « Versez 800 € dans le PEA. Rien d'autre à faire ce mois-ci. » Exemple de Flash : « Sortie à organiser : un stablecoin détenu n'est plus autorisé dans l'UE, à faire avant le 15/12. »

## 4. Les sept décisions d'architecture

1. **Socle de preuves dans PostgreSQL** : faits append-only à plusieurs horloges, épisodes de décision ancrés, file durable, sauvegardes testées (`03` TDR-01, TDR-07, TDR-08).
2. **Cœur à inclinaison nulle par construction**, avec un moteur minimal comme bras témoin permanent (`05` §0, §9).
3. **Vraie base de graphe temporelle** : Neo4j Community recommandé, sous réserve d'un bake-off pré-enregistré contre FalkorDB et LadybugDB ; projection reconstructible du journal d'assertions (`04`, `03` TDR-02).
4. **Prévisions par familles liées à des décisions**, la première étant les flux du ménage, seule famille où une compétence peut se prouver en quelques mois (`05` §5).
5. **Satellite de trading séparé**, vide au départ, sur hôte d'exécution séparé, sous autorisations écrites (`05` §10.9, `07` §9–13).
6. **LLM en quarantaine** : extraction, critique, narration ; jamais un chiffre, une limite ou une décision (`05` §4).
7. **Un seul système de décision** pour toutes les surfaces (`07` §0).

Neuf architectures ont été comparées, dont quatre proposées par une contre-expertise indépendante ; la recommandation et ses tests décisifs sont dans `03` §2–5.

## 5. Ce que Finance-OS ne fera pas

Pas d'agents de trading LLM ni de comités de LLM ; pas de « confiance 82 % » décorative ; pas d'alertes sur des mouvements de prix ; pas d'exécution depuis une notification ; pas de Black-Litterman sur le cœur ; pas de GNN ni de modèles de fondation pour prévoir des rendements ; pas d'automatisation sur Binance ; **aucune exécution réelle non supervisée sans autorisation écrite du propriétaire**.

## 6. D'où viendra la valeur

Ordres de grandeur issus de la littérature, à mesurer chez le propriétaire ; ce ne sont pas des promesses.

| Levier | Ordre de grandeur | Source |
|---|---|---|
| Localisation (PEA plutôt que CTO pour les actions de long terme) | ≈ +0,6 point par an sur 20 ans | HH-20 |
| Écart de comportement évité (achats et ventes à contretemps) | ≈ 1,2 point par an en moyenne chez les investisseurs en fonds (données américaines) | HH-31 |
| Échelle de liquidité (LEP 2,5 %, Livret A 1,7 % nets, contre un compte courant à 0 %) | quelques dizaines à centaines d'euros par an selon les montants | RG-10 |
| Fiscalité calculée et échéances (PER, appariement crypto, abattement de l'assurance-vie) | euros certains, montant propre au ménage | WC-02, WC-03 |
| Inclinaison active sur le cœur (compétence généreuse) | ≈ 0,06 % par an, impossible à prouver | `05` §0 |

## 7. Feuille de route

| Phase | Contenu | Durée indicative |
|---|---|---|
| 0 | sauvegardes, archive Binance et registres, budget mémoire, correctifs rapides, déploiement des correctifs de sécurité | semaines 0 à 2 |
| 1 | socle de preuves : ledger, identité, valorisation datée, lots fiscaux, file durable | semaines 2 à 8 |
| 2 | cœur déterministe et produit : page Investissements, Flash d'états, lettre mensuelle, Discord | semaines 6 à 12 |
| 3 | graphe temporel : bake-off, projection, changements d'état | semaines 8 à 14 |
| 4 | prévisions et évaluation : registre, canari, page Performance | semaines 10 à 20 |
| 5 | expériences sous porte (jumeau, bourse de prévisions, laboratoire) | mois 5 à 12 |
| 6 | satellite et automatisation, **seulement sur autorisation écrite** | à partir du mois 9 |

Détail, portes de validation et retours arrière : `08`.

## 8. Déjà fait pendant l'étude

Correctif de la fuite démo → admin (partie A) : plus aucun identifiant serveur dans les appels SSR, proxy public qui retire les en-têtes d'identifiants forgés, branches démo déterministes, jeton retiré du conteneur web et interdit par le contrôle de configuration. Tests ciblés passés ; rien n'est commité. Les étapes de déploiement sont dans `08` §9.

**Trouvé en fin d'étude, non corrigé** : les en-têtes de sécurité (CSP, anti-framing, HSTS) et le `no-store` prévus pour les pages SSR ne sont jamais appliqués, à cause d'un test de type devenu faux avec la version installée de TanStack Start (`01` §13.2). Le correctif minimal tient en une ligne et un test ; il attend l'autorisation du propriétaire.

## 9. Décisions attendues du propriétaire

1. Autoriser le correctif minimal des en-têtes de sécurité des pages SSR (`01` §13.2).
2. Approuver ou amender l'architecture et l'ordre des phases.
3. Fixer le plafond du satellite, ou y renoncer.
4. Choisir la plateforme crypto cible parmi les prestataires autorisés, ou sortir de la crypto.
5. Fournir objectifs, tolérance au risque, TMI, dates d'ouverture des enveloppes, éligibilité au LEP.
6. Plus tard et séparément : autorisations écrites pour le paper (L4) puis l'argent réel (L5), limitées au satellite ; une autorisation distincte pour toute automatisation du cœur ou de la trésorerie.

## 10. Guide de lecture

| Document | Pour qui, pour quoi |
|---|---|
| `01_CURRENT_STATE_FORENSICS.md` | ce que fait vraiment le code aujourd'hui, avec preuves |
| `02_RESEARCH_LEDGER.md` | 301 entrées de recherche datées, sources et décisions ; benchmark de graphes |
| `03_TARGET_ARCHITECTURE.md` | candidats comparés, recommandation, composants, fiches de décision technique |
| `04_FINANCIAL_KNOWLEDGE_GRAPH.md` | le graphe temporel : ontologie, temporalité, épistémique, moteurs, bake-off |
| `05_INTELLIGENCE_AND_DECISION_ENGINE.md` | comment Finance-OS décide : prévisions, ménage, routage, ventes, Flash, contrat |
| `06_EVALUATION_AND_LEARNING.md` | ce qu'apprendre veut dire, et comment le prouver |
| `07_PRODUCT_AND_AUTOMATION.md` | surfaces, notifications, préparation à l'automatisation |
| `08_MIGRATION_ROADMAP.md` | phases, portes, retours arrière |
| `MASTER_BLUEPRINT.md` | synthèse, contradictions résolues, index des questions, jokers |
