import type { GoldQuestion } from './retrieval'

/**
 * Untouched question set of the GraphRAG measurement, written by hand on
 * 2026-10-23 and committed before any planner (the frozen templates or the
 * language-model planner) was run on it. Answers are literals read from the
 * world seed's source tables (`apps/worker/src/knowledge/world-seed/data.ts`,
 * `packages/market-data/src/universe.ts`, the EIA quotes and their publication
 * dates), never computed by an engine under test. An empty answer means the
 * honest answer is "none known" (at the question's date).
 *
 * The phrasings are new: none reuses a template of `retrieval.ts`, several name
 * entities the way the owner would (a ticker, a brand, a French name) rather
 * than by their registered name, and three are temporal traps (a fact
 * published after the question's date must not be used). Once a planner has
 * been measured on this set it is no longer untouched: a later planner change
 * needs a new set.
 */

const NOW = '2026-10-23T00:00:00.000Z'

const isin = (...codes: string[]) => codes.map(code => `isin:${code}`)

export const RETRIEVAL_UNTOUCHED_SET_VERSION = 'retrieval-untouched-1'

export const RETRIEVAL_UNTOUCHED_SET: readonly GoldQuestion[] = [
  {
    id: 'u-bnp-manager',
    category: 'lookup',
    question: 'Quelle société de gestion est derrière BNP Paribas Easy S&P 500 UCITS ETF EUR C ?',
    asOf: NOW,
    answerType: 'LegalEntity',
    answers: ['lei:W51AX6427FJZJFPF8H34'],
  },
  {
    id: 'u-broadcom-domicile',
    category: 'lookup',
    question: 'Dans quel pays Broadcom est-il domicilié ?',
    asOf: NOW,
    answerType: 'Country',
    answers: ['country:US'],
  },
  {
    id: 'u-vwrl-venue-country',
    category: 'multi_hop',
    question: 'Dans quel pays se trouve la bourse où VWRL est coté ?',
    asOf: NOW,
    answerType: 'Country',
    answers: ['country:NL'],
  },
  {
    id: 'u-xetra-gold-issuer-country',
    category: 'multi_hop',
    question: 'Dans quel pays est établi l’émetteur de Xetra-Gold ?',
    asOf: NOW,
    answerType: 'Country',
    answers: ['country:DE'],
  },
  {
    id: 'u-usd-funds',
    category: 'list',
    question: 'Quels ETF ont des parts libellées en dollar américain ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('IE00B4L5Y983', 'IE00B5BMR087', 'IE00BK5BQT80', 'IE00B3RBWM25', 'IE00BKM4GZ66'),
  },
  {
    id: 'u-xetra-funds',
    category: 'multi_hop',
    question: 'Quels produits de l’univers sont cotés sur Xetra ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('IE00B5BMR087', 'IE00BK5BQT80', 'IE00BDBRDM35', 'LU0290358497', 'DE000A0S9GB0'),
  },
  {
    id: 'u-vanguard-ireland-funds',
    category: 'list',
    question: 'Quels fonds sont gérés par la société irlandaise de Vanguard ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('IE00B3RBWM25'),
  },
  {
    id: 'u-german-issuer-products',
    category: 'multi_hop',
    question: 'Quels produits sont émis par une société établie en Allemagne ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('DE000A0S9GB0'),
  },
  {
    id: 'u-amundi-sp500',
    category: 'multi_hop',
    question: 'Lequel des fonds S&P 500 est géré par Amundi ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('FR0011871128'),
  },
  {
    id: 'u-msci-world-paris',
    category: 'multi_hop',
    question: 'Parmi les ETF MSCI World, lesquels se négocient à Paris ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('LU1681043599', 'LU2655993207', 'FR001400U5Q4', 'IE0002XZSHO1'),
  },
  {
    id: 'u-gold-exposure',
    category: 'list',
    question: 'Quel produit me donne une exposition à l’or ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('DE000A0S9GB0'),
  },
  {
    id: 'u-red-sea-oil-share',
    category: 'lookup',
    question: 'Quelle part du pétrole transporté par mer passe par la mer Rouge ?',
    asOf: NOW,
    answerType: 'value',
    answers: ['0.12'],
  },
  {
    id: 'u-lng-routes-mid-2025',
    category: 'temporal',
    question: 'Au 1er juillet 2025, par quels passages maritimes savait-on que transite le GNL ?',
    asOf: '2025-07-01T00:00:00.000Z',
    answerType: 'Chokepoint',
    answers: ['chokepoint:red-sea-routes', 'chokepoint:strait-of-hormuz'],
  },
  {
    id: 'u-lng-routes-mid-2024',
    category: 'temporal',
    question: 'En juin 2024, par où savait-on que passait le gaz naturel liquéfié ?',
    asOf: '2024-06-01T00:00:00.000Z',
    answerType: 'Chokepoint',
    answers: ['chokepoint:red-sea-routes'],
  },
  {
    id: 'u-malacca-oil-2016',
    category: 'temporal',
    question:
      'Au 1er janvier 2016, que savait-on de la part du pétrole qui transite par le détroit de Malacca ?',
    asOf: '2016-01-01T00:00:00.000Z',
    answerType: 'value',
    answers: [],
  },
  {
    id: 'u-sp500-before-curation',
    category: 'temporal',
    question:
      'Au 1er octobre 2026, quels fonds suivaient le S&P 500 d’après les sources connues à cette date ?',
    asOf: '2026-10-01T00:00:00.000Z',
    answerType: 'Instrument',
    answers: [],
  },
  {
    id: 'u-cac40-trackers',
    category: 'negative',
    question: 'Quels fonds répliquent le CAC 40 ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: [],
  },
  {
    id: 'u-malacca-exposed-funds',
    category: 'negative',
    question:
      'Quels fonds sont exposés à une matière première qui passe par le détroit de Malacca ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: [],
  },
  {
    id: 'u-red-sea-lng-source',
    category: 'provenance',
    question: 'Quelle source donne la part du GNL qui passe par la mer Rouge ?',
    asOf: NOW,
    answerType: 'source',
    answers: ['source:eia-red-sea-2023'],
  },
]
