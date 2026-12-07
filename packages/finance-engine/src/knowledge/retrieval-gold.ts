import type { GoldQuestion } from './retrieval'

/**
 * Gold set of the GraphRAG-versus-RAG measurement on the world seed
 * (`apps/worker/src/knowledge/world-seed`, sources dated 2017-08-12 to
 * 2026-10-21). Answers are literals written by hand from the seed's source
 * tables (GLEIF golden copy of 2026-10-21, the research universe, EIA Today in
 * Energy articles, the Xetra-Gold issuer page), never computed by an engine
 * under test. An empty answer means the honest answer is "none known".
 * Questions are in French, as the owner asks them.
 */

const NOW = '2026-10-22T00:00:00.000Z'

const isin = (...codes: string[]) => codes.map(code => `isin:${code}`)

export const RETRIEVAL_GOLD_SET_VERSION = 'retrieval-gold-1'

export const RETRIEVAL_GOLD_SET: readonly GoldQuestion[] = [
  // One statement, one answer.
  {
    id: 'lookup-domicile',
    category: 'lookup',
    question: 'Où est domicilié le fonds iShares Core S&P 500 UCITS ETF USD (Acc) ?',
    asOf: NOW,
    answerType: 'Country',
    answers: ['country:IE'],
  },
  {
    id: 'lookup-index',
    category: 'lookup',
    question: 'Quel indice suit le fonds Amundi PEA Japon (TOPIX) UCITS ETF EUR Acc ?',
    asOf: NOW,
    answerType: 'Index',
    answers: ['index:topix'],
  },
  {
    id: 'lookup-manager',
    category: 'lookup',
    question: 'Qui gère le fonds Vanguard FTSE All-World UCITS ETF USD Distributing ?',
    asOf: NOW,
    answerType: 'LegalEntity',
    answers: ['lei:549300PF53NS4QZ3OH06'],
  },
  {
    id: 'lookup-currency',
    category: 'lookup',
    question: 'Dans quelle devise est libellé le fonds BNP Paribas Easy S&P 500 UCITS ETF EUR C ?',
    asOf: NOW,
    answerType: 'Currency',
    answers: ['currency:EUR'],
  },
  {
    id: 'lookup-manager-domicile',
    category: 'lookup',
    question:
      'Où est domiciliée la société de gestion BLACKROCK ASSET MANAGEMENT IRELAND LIMITED ?',
    asOf: NOW,
    answerType: 'Country',
    answers: ['country:IE'],
  },
  // One relation, every answer.
  {
    id: 'list-msci-world',
    category: 'list',
    question: 'Quels fonds suivent le MSCI World ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('FR001400U5Q4', 'IE0002XZSHO1', 'IE00B4L5Y983', 'LU1681043599', 'LU2655993207'),
  },
  {
    id: 'list-luxembourg',
    category: 'list',
    question: 'Quels fonds sont domiciliés au Luxembourg ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin(
      'LU0290358497',
      'LU0908500753',
      'LU1681038672',
      'LU1681043599',
      'LU1681046931',
      'LU2655993207'
    ),
  },
  {
    id: 'list-pea',
    category: 'list',
    question: 'Quels fonds sont éligibles au PEA ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin(
      'FR0007054358',
      'FR0011550185',
      'FR0011871110',
      'FR0011871128',
      'FR0013411980',
      'FR0013412012',
      'FR0013412020',
      'FR001400U5Q4',
      'IE0002XZSHO1',
      'LU1681038672',
      'LU1681043599',
      'LU1681046931',
      'LU2655993207'
    ),
  },
  {
    id: 'list-sp500',
    category: 'list',
    question: 'Quels fonds suivent le S&P 500 ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('FR0011550185', 'FR0011871128', 'IE00B5BMR087'),
  },
  {
    id: 'list-amundi',
    category: 'list',
    question: 'Quels fonds sont gérés par AMUNDI ASSET MANAGEMENT ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin(
      'FR0007054358',
      'FR0011871110',
      'FR0011871128',
      'FR0013411980',
      'FR0013412012',
      'FR0013412020',
      'FR001400U5Q4'
    ),
  },
  // Two relations composed.
  {
    id: 'multi-irish-managers',
    category: 'multi_hop',
    question: 'Quels fonds sont gérés par une société de gestion domiciliée en Irlande ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('IE00B3F81R35', 'IE00B3RBWM25', 'IE00B4WXJJ64', 'IE00B5BMR087'),
  },
  {
    id: 'multi-pea-msci-world',
    category: 'multi_hop',
    question: 'Quels fonds éligibles au PEA suivent le MSCI World ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('FR001400U5Q4', 'IE0002XZSHO1', 'LU1681043599', 'LU2655993207'),
  },
  {
    id: 'multi-sp500-venues',
    category: 'multi_hop',
    question: 'Sur quelles places de cotation se négocient les fonds qui suivent le S&P 500 ?',
    asOf: NOW,
    answerType: 'Venue',
    answers: ['venue:XETR', 'venue:XPAR'],
  },
  {
    id: 'multi-gold',
    category: 'multi_hop',
    question: 'Quels fonds sont exposés à l’or ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('DE000A0S9GB0'),
  },
  {
    id: 'multi-hormuz-commodities',
    category: 'multi_hop',
    question: 'Quelles matières premières transitent par le détroit d’Ormuz ?',
    asOf: NOW,
    answerType: 'Commodity',
    answers: ['commodity:lng', 'commodity:petroleum-liquids'],
  },
  // As known at a date: nothing published later may be used.
  {
    id: 'temporal-hormuz-2025',
    category: 'temporal',
    question:
      'Au 1er janvier 2025, que savait-on de la part du pétrole qui transite par le détroit d’Ormuz ?',
    asOf: '2025-01-01T00:00:00.000Z',
    answerType: 'value',
    answers: [],
  },
  {
    id: 'temporal-red-sea-2024',
    category: 'temporal',
    question:
      'Au 1er janvier 2024, quelle part du pétrole transitait par la mer Rouge selon les sources connues ?',
    asOf: '2024-01-01T00:00:00.000Z',
    answerType: 'value',
    answers: ['0.12'],
  },
  {
    id: 'temporal-chokepoints-2017',
    category: 'temporal',
    question:
      'Au 1er janvier 2017, par quels points de passage savait-on que transite le pétrole ?',
    asOf: '2017-01-01T00:00:00.000Z',
    answerType: 'Chokepoint',
    answers: [],
  },
  {
    id: 'temporal-chokepoints-2020',
    category: 'temporal',
    question:
      'Au 1er janvier 2020, par quels points de passage savait-on que transite le pétrole ?',
    asOf: '2020-01-01T00:00:00.000Z',
    answerType: 'Chokepoint',
    answers: ['chokepoint:strait-of-malacca'],
  },
  // Where a statement comes from.
  {
    id: 'provenance-hormuz',
    category: 'provenance',
    question:
      'Quelle source indique qu’environ 20 % de la consommation mondiale de pétrole transite par le détroit d’Ormuz ?',
    asOf: NOW,
    answerType: 'source',
    answers: ['source:eia-hormuz-2025'],
  },
  {
    id: 'provenance-xetra-gold',
    category: 'provenance',
    question:
      'D’où vient l’information que Xetra-Gold donne droit à la livraison de lingots d’or ?',
    asOf: NOW,
    answerType: 'source',
    answers: ['source:xetra-gold-issuer'],
  },
  // The honest answer is none.
  {
    id: 'negative-nikkei',
    category: 'negative',
    question: 'Quels fonds suivent le Nikkei 225 ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: [],
  },
  {
    id: 'negative-hormuz-funds',
    category: 'negative',
    question:
      'Quels fonds sont exposés à une matière première qui transite par le détroit d’Ormuz ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: [],
  },
]

/**
 * Held-out phrasings, written on 2026-10-22 after the planner's templates were
 * frozen (`retrieval.ts`), and never used to change them: how the planner
 * generalises, and how the router degrades when it does not parse.
 */
export const RETRIEVAL_HELD_OUT_SET: readonly GoldQuestion[] = [
  {
    id: 'held-domicile',
    category: 'held_out',
    question: 'Dans quel pays le fonds iShares Core S&P 500 UCITS ETF USD (Acc) est-il domicilié ?',
    asOf: NOW,
    answerType: 'Country',
    answers: ['country:IE'],
  },
  {
    id: 'held-benchmark',
    category: 'held_out',
    question: 'Quel est l’indice de référence d’Amundi PEA Japon (TOPIX) UCITS ETF EUR Acc ?',
    asOf: NOW,
    answerType: 'Index',
    answers: ['index:topix'],
  },
  {
    id: 'held-msci-world',
    category: 'held_out',
    question: 'Liste des ETF qui répliquent le MSCI World',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('FR001400U5Q4', 'IE0002XZSHO1', 'IE00B4L5Y983', 'LU1681043599', 'LU2655993207'),
  },
  {
    id: 'held-pea',
    category: 'held_out',
    question: 'Quels ETF peut-on mettre dans un PEA ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin(
      'FR0007054358',
      'FR0011550185',
      'FR0011871110',
      'FR0011871128',
      'FR0013411980',
      'FR0013412012',
      'FR0013412020',
      'FR001400U5Q4',
      'IE0002XZSHO1',
      'LU1681038672',
      'LU1681043599',
      'LU1681046931',
      'LU2655993207'
    ),
  },
  {
    id: 'held-irish-managers',
    category: 'held_out',
    question: 'Quels fonds sont gérés depuis l’Irlande ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: isin('IE00B3F81R35', 'IE00B3RBWM25', 'IE00B4WXJJ64', 'IE00B5BMR087'),
  },
  {
    id: 'held-venue',
    category: 'held_out',
    question: 'Où se négocie le fonds iShares Core S&P 500 UCITS ETF USD (Acc) ?',
    asOf: NOW,
    answerType: 'Venue',
    answers: ['venue:XETR'],
  },
  {
    id: 'held-lng-share',
    category: 'held_out',
    question: 'Quelle part du GNL passe par le détroit d’Ormuz ?',
    asOf: NOW,
    answerType: 'value',
    answers: ['0.20'],
  },
  {
    id: 'held-red-sea-2023',
    category: 'held_out',
    question: 'Que savait-on début 2023 de la part du pétrole passant par la mer Rouge ?',
    asOf: '2023-01-01T00:00:00.000Z',
    answerType: 'value',
    answers: [],
  },
  {
    id: 'held-nikkei',
    category: 'held_out',
    question: 'Y a-t-il des fonds qui suivent le Nikkei 225 ?',
    asOf: NOW,
    answerType: 'Instrument',
    answers: [],
  },
  {
    id: 'held-corp-bond-manager',
    category: 'held_out',
    question: 'Qui est le gestionnaire du fonds iShares Core € Corp Bond UCITS ETF EUR (Dist) ?',
    asOf: NOW,
    answerType: 'LegalEntity',
    answers: ['lei:5493004330BCAPB3GT42'],
  },
]

/**
 * French names of seed entities, given to both engines (document rendering
 * and entity linking alike), so that neither is penalised for the language of
 * the questions.
 */
export const RETRIEVAL_FRENCH_ALIASES: Readonly<Record<string, readonly string[]>> = {
  'country:IE': ['Irlande'],
  'country:LU': ['Luxembourg'],
  'country:FR': ['France'],
  'country:DE': ['Allemagne'],
  'country:NL': ['Pays-Bas'],
  'country:US': ['États-Unis'],
  'country:JP': ['Japon'],
  'country:GB': ['Royaume-Uni'],
  'country:IT': ['Italie'],
  'commodity:gold': ['or'],
  'commodity:petroleum-liquids': ['pétrole'],
  'commodity:lng': ['gaz naturel liquéfié', 'GNL'],
  'chokepoint:strait-of-hormuz': ['détroit d’Ormuz', 'Ormuz'],
  'chokepoint:red-sea-routes': ['mer Rouge'],
  'chokepoint:strait-of-malacca': ['détroit de Malacca', 'Malacca'],
}
