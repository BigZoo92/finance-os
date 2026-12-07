import { describe, expect, it } from 'bun:test'
import { findPrivacyViolation, type PrivacyRule, violatesPrivacy } from './privacy-guard'

const NBSP = ' '
const NARROW_NBSP = ' '

/** Text that must never reach Discord at P0 nor at P1, with the rule that refuses it. */
const PRIVATE_AT_EVERY_LEVEL: Array<[string, PrivacyRule]> = [
  // Figures hidden by fullwidth digits or invisible characters.
  ['Réduire de ９００ €', 'currency_amount'],
  ['Réduire de 900\u200b€', 'currency_amount'],
  ['Réduire de 9\u200d0\u200d0 €', 'currency_amount'],
  // Digits of other scripts (Arabic-Indic, Extended Arabic-Indic, Devanagari, Bengali).
  ['Réduire de ٩٠٠ €', 'currency_amount'],
  ['Réduire de ۹۰۰ EUR', 'currency_amount'],
  ['Réduire de € ९००', 'currency_amount'],
  ['Une ligne de ১২০k dépasse', 'magnitude_amount'],
  // Punctuation or markup between the figure and its currency.
  ['Réduire de €:900', 'currency_amount'],
  ['Réduire de EUR: 900', 'currency_amount'],
  ['Réduire de 900 *€*', 'currency_amount'],
  ['Réduire de **900** €', 'currency_amount'],
  ['Réduire de 900   €', 'currency_amount'],
  ['Réduire de 900 · EUR', 'currency_amount'],
  // Brokerage account ids on their own.
  ['U1234567 à revoir', 'account_number'],
  ['Ordre paper sur DU7654321', 'account_number'],
  // Amounts with a currency, in every written form.
  ['Vendre 1 156 € de X', 'currency_amount'],
  ['Réduire de 900 EUR', 'currency_amount'],
  ['Réduire de 900 euros', 'currency_amount'],
  ['Réduire de 900 EUROS', 'currency_amount'],
  ['Réduire de 900 euro', 'currency_amount'],
  ['Réduire de 900€', 'currency_amount'],
  [`Réduire de 900${NBSP}€`, 'currency_amount'],
  [`Réduire de 1${NARROW_NBSP}200${NARROW_NBSP}€`, 'currency_amount'],
  ['Réduire de €900', 'currency_amount'],
  ['Réduire de € 900', 'currency_amount'],
  ['Réduire de EUR 900', 'currency_amount'],
  ['Réduire de EUR900', 'currency_amount'],
  ['Une ligne de 7,6 k€ dépasse', 'currency_amount'],
  ['Une ligne de 7,6 K€ dépasse', 'currency_amount'],
  ['Une ligne de 7.6k EUR dépasse', 'currency_amount'],
  ['Une ligne de 7.6kEUR dépasse', 'currency_amount'],
  ['Solde 1 200,50 € disponible', 'currency_amount'],
  ['Solde 12.000,50EUR disponible', 'currency_amount'],
  ['Patrimoine de 1,2 M€', 'currency_amount'],
  ["Patrimoine de 2 millions d'euros", 'currency_amount'],
  ['Patrimoine de 2 millions d’euros', 'currency_amount'],
  ['Prévoir mille euros', 'currency_amount'],
  ['Achat USD 50', 'currency_amount'],
  ['Achat de 50 USD', 'currency_amount'],
  ['Achat de $50', 'currency_amount'],
  ['Achat de US$50', 'currency_amount'],
  ['Achat de 50 $', 'currency_amount'],
  ['Achat de 50 dollars', 'currency_amount'],
  ['Achat de £50', 'currency_amount'],
  ['Achat de 50 GBP', 'currency_amount'],
  ['Achat de CHF 1200', 'currency_amount'],
  ['Achat de ₿0.5', 'currency_amount'],
  // Thousands or millions without a currency.
  ['Une ligne de 120k dépasse', 'magnitude_amount'],
  ['Une ligne de 7,6 k dépasse', 'magnitude_amount'],
  ['Patrimoine de 1,2 M', 'magnitude_amount'],
  ['Patrimoine de 3 Md', 'magnitude_amount'],
  // Money formatting without a currency.
  ['Solde 1 200,50 disponible', 'money_format'],
  ['Solde 1,200.50 disponible', 'money_format'],
  // Crypto quantities are positions.
  ['Vendre 12 BTC', 'crypto_quantity'],
  ['Vendre 0,5 btc', 'crypto_quantity'],
  ['Vendre BTC 0.25', 'crypto_quantity'],
  ['Vendre 3 SOL', 'crypto_quantity'],
  ['Vendre 1 000 USDC', 'crypto_quantity'],
  ['Vendre 150 000 sats', 'crypto_quantity'],
  ['Vendre 2 ETH', 'crypto_quantity'],
  // Security quantities are positions.
  ['Vendre 12 titres', 'security_quantity'],
  ['Vendre 30 parts du fonds', 'security_quantity'],
  // Bank identifiers.
  ['Virement depuis FR76 3000 6000 0112 3456 7890 189', 'iban'],
  ['Virement depuis FR7630006000011234567890189', 'iban'],
  ['Virement depuis GB82 WEST 1234 5698 7654 32', 'iban'],
  ['Compte n° 12345678901 à vérifier', 'account_number'],
  ['RIB 30006 00001 12345678901 89', 'account_number'],
  ['Carte 4970101234567890', 'account_number'],
  ['Paiement 4970 1012 3456 7890', 'account_number'],
  ['Paiement 4970-1012-3456-7890', 'account_number'],
  ['Référence 00012345678 à vérifier', 'account_number'],
  // A held line named by its ISIN, alone or with an amount.
  ['Vendre FR0000120271', 'isin'],
  ['Vendre US0378331005 (Apple)', 'isin'],
]

/** Text every P0/P1 producer writes today, or must be able to write: always allowed. */
const ALLOWED_AT_EVERY_LEVEL = [
  // The API's P1 templates (flash-policy.ts), verbatim.
  '[FLASH · RISQUE · CTO] Réduction recommandée : une ligne dépasse son plafond de concentration. À faire avant le 31/12/2026. Détail dans Finance-OS (épisode 3f2a9c1d).',
  '[FLASH · RÉGLEMENTAIRE · CRYPTO] Sortie à organiser : une position n’est plus conforme à la réglementation. Détail dans Finance-OS (épisode demo-202).',
  '[FLASH · ANNULATION · PEA-PME] Ne faites pas ce qui était prévu : la décision précédente est caduque. Détail dans Finance-OS (épisode 0192-7c).',
  '[DÉCISION · OCTOBRE 2026] 4 actions ce mois-ci (PEA, CRYPTO, ASSURANCE-VIE). Aucun avantage prédictif démontré : le cœur suit la politique. Détail dans Finance-OS (épisode 3f2a9c1d). Empreinte du journal : 13cf465c53b5.',
  '[DÉCISION · JANVIER 2027] Rien à faire ce mois-ci. Aucun avantage prédictif démontré : le cœur suit la politique. Détail dans Finance-OS (épisode 12345678). Empreinte du journal : 123456789012.',
  '[SYSTÈME] Journal des décisions : 3 anomalies détectées sur 120 épisodes (chaînage des empreintes). Vérifiez l’historique dans Finance-OS.',
  // Dates, times, ids, hashes and counts.
  'À faire avant le 31/12/2026.',
  'À faire avant le 2026-12-31.',
  'À faire avant le 15/12 à 07:30.',
  'épisode demo-202',
  'Empreinte : 13cf465c53b5',
  'hash 1234567890abcdef1234567890abcdef',
  '4 actions',
  '1 action',
  '2 heures de retard',
  '1 challenger en shadow (J+41), 0 violation',
  'Disque à 5 Mo, latence 100 km',
  // Currencies, indices and asset classes without a figure.
  'Exposition USD à réduire.',
  'Fonds euros, Euro Stoxx 50 et CAC 40 : pas d’action.',
  'Un malheur 9 fois sur 10 évité.',
  'Classe d’actif : obligations, actions, crypto.',
]

describe('Discord privacy guard', () => {
  for (const [text, expectedRule] of PRIVATE_AT_EVERY_LEVEL) {
    it(`refuses "${text}" (${expectedRule})`, () => {
      expect(findPrivacyViolation('P1', text)).toBe(expectedRule)
      expect(findPrivacyViolation('P0', text)).toBe(expectedRule)
      expect(violatesPrivacy('P1', text)).toBe(true)
    })
  }

  for (const text of ALLOWED_AT_EVERY_LEVEL) {
    it(`allows "${text}"`, () => {
      expect(findPrivacyViolation('P1', text)).toBeNull()
      expect(findPrivacyViolation('P0', text)).toBeNull()
    })
  }

  it('refuses a percentage in a decision (P1) but allows a technical one in a system message (P0)', () => {
    for (const text of [
      'La poche crypto pèse 12 % du patrimoine.',
      'La poche crypto pèse 12% du patrimoine.',
      'Baisse de 12,5 % depuis le pic.',
      'Rendement de 3 pour cent.',
      'Rendement de 3 pourcents.',
      'Frais de 5 ‰.',
    ]) {
      expect(findPrivacyViolation('P1', text)).toBe('percentage')
    }
    const digest =
      '[DIGEST · 2026-11-03] Données 92 % (fonds euros périmé) · sauvegarde OK, restauration testée le 01/11 · projection du graphe OK (0 violation) · 1 challenger en shadow (J+41).'
    expect(findPrivacyViolation('P0', digest)).toBeNull()
    expect(findPrivacyViolation('P1', digest)).toBe('percentage')
  })

  it('refuses a number grouped by thousands in a decision (P1), currency or not', () => {
    for (const text of [
      'Plafond 1 234 567 atteint',
      'Seuil de 12.345 franchi',
      `Reste 25${NARROW_NBSP}000`,
    ]) {
      expect(findPrivacyViolation('P1', text)).toBe('money_format')
    }
    expect(findPrivacyViolation('P1', '3 anomalies détectées sur 120 épisodes')).toBeNull()
  })

  it('never lets P2 or an unknown level through, whatever the text', () => {
    expect(findPrivacyViolation('P2', 'Rien à faire ce mois-ci.')).toBe('privacy_level')
    expect(findPrivacyViolation('P3', 'Rien à faire ce mois-ci.')).toBe('privacy_level')
    expect(findPrivacyViolation('', 'Rien à faire ce mois-ci.')).toBe('privacy_level')
    expect(violatesPrivacy('P2', 'Vendre 900 €')).toBe(true)
  })

  it('never refuses the templates whatever the episode id and journal hash', () => {
    // Deterministic LCG: 2 000 random hex ids, including all-digit ones.
    let seed = 42
    const hex = (length: number) =>
      Array.from({ length }, () => {
        seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
        return (seed >>> 16) % 16
      })
        .map(digit => digit.toString(16))
        .join('')
    const samples = [
      ...Array.from({ length: 2_000 }, () => [hex(8), hex(12)]),
      ['12345678', '123456789012'],
    ]
    for (const [episode, head] of samples) {
      const monthly = `[DÉCISION · OCTOBRE 2026] 2 actions ce mois-ci (PEA, CTO). Aucun avantage prédictif démontré : le cœur suit la politique. Détail dans Finance-OS (épisode ${episode}). Empreinte du journal : ${head}.`
      const flash = `[FLASH · RISQUE · CTO] Réduction recommandée : une ligne dépasse son plafond de concentration. À faire avant le 31/12/2026. Détail dans Finance-OS (épisode ${episode}).`
      expect([episode, head, findPrivacyViolation('P1', monthly)]).toEqual([episode, head, null])
      expect([episode, findPrivacyViolation('P1', flash)]).toEqual([episode, null])
    }
  })

  it('does not exempt an amount written right after a cited id', () => {
    expect(findPrivacyViolation('P1', 'épisode 3f2a9c1d : 900 €')).toBe('currency_amount')
    expect(findPrivacyViolation('P1', 'Empreinte du journal : 900 €')).toBe('currency_amount')
    expect(findPrivacyViolation('P1', 'Compte 12345678901 (épisode 3f2a9c1d)')).toBe(
      'account_number'
    )
  })
})
