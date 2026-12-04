/**
 * Classification of a Powens account from its type and names. One source of
 * truth for the ledger wrapper (worker), the persisted `asset.asset_type`
 * (worker) and the cockpit wealth groups (web). Pure: no provider or DB code.
 */

export type PowensAccountWrapper =
  | 'PEA'
  | 'PEA_PME'
  | 'CTO'
  | 'CRYPTO'
  | 'LIVRET_A'
  | 'LDDS'
  | 'LEP'
  | 'ASSURANCE_VIE'
  | 'PER'
  | 'CURRENT'
  | 'SAVINGS_OTHER'
  | 'OTHER'

/** Persisted asset type of a provider account (`asset.asset_type`). */
export type PowensAccountAssetType = 'cash' | 'investment'

/** Wealth group of an account: current accounts, livrets/savings, investments. */
export type PowensAccountWealthGroup = 'available' | 'savings' | 'investments'

export type PowensAccountDescriptor = {
  /** Powens type id (`checking`, `lifeinsurance`, ...) or its label. */
  type: string | null
  name: string
  originalName?: string | null
}

/**
 * Powens account type (the `type` id such as `checking`, or its label when
 * Powens sent an object) to the ledger wrapper. `savings` and `pea` are
 * refined from the account names, since Powens files every livret under
 * `savings`.
 */
const POWENS_TYPE_WRAPPERS = new Map<string, PowensAccountWrapper | 'savings' | 'pea'>([
  ['checking', 'CURRENT'],
  ['compte courant', 'CURRENT'],
  ['joint', 'CURRENT'],
  ['compte joint', 'CURRENT'],
  ['savings', 'savings'],
  ['livret', 'savings'],
  ['epargne', 'savings'],
  ['compte epargne', 'savings'],
  ['compte sur livret', 'savings'],
  ['deposit', 'SAVINGS_OTHER'],
  ['compte a terme', 'SAVINGS_OTHER'],
  ['depot a terme', 'SAVINGS_OTHER'],
  ['market', 'CTO'],
  ['compte titres', 'CTO'],
  ['compte titre', 'CTO'],
  ['pea', 'pea'],
  ['plan d epargne en actions', 'pea'],
  ['lifeinsurance', 'ASSURANCE_VIE'],
  ['life insurance', 'ASSURANCE_VIE'],
  ['assurance vie', 'ASSURANCE_VIE'],
  ['per', 'PER'],
  ['perin', 'PER'],
  ['pereco', 'PER'],
  ['pero', 'PER'],
  ['plan epargne retraite', 'PER'],
  ['plan d epargne retraite', 'PER'],
])

export const normalizePowensAccountToken = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const LEP_PATTERN = /\blep\b|epargne populaire/
const LDDS_PATTERN = /\bldds?\b|developpement durable|\bdev(?:elop)? durable\b/
const LIVRET_A_PATTERN = /\b(?:livret|liv) ?a\b/
const PEA_PME_PATTERN = /\bpea ?pme\b/

/**
 * Wrapper of a Powens account. Unknown, loan, card, employee-savings (PEE,
 * PERCO, RSP, article 83), legacy retirement (PERP, Madelin), capitalisation,
 * real-estate and crowdlending accounts are `OTHER`: their tax regime is not
 * one of the ledger wrappers and is never guessed.
 */
export const resolvePowensWrapper = ({
  type,
  name,
  originalName,
}: PowensAccountDescriptor): PowensAccountWrapper => {
  const mapped = type ? POWENS_TYPE_WRAPPERS.get(normalizePowensAccountToken(type)) : undefined
  if (mapped === undefined) return 'OTHER'
  const names = normalizePowensAccountToken([name, originalName ?? '', type ?? ''].join(' '))
  if (mapped === 'savings') {
    if (LEP_PATTERN.test(names)) return 'LEP'
    if (LDDS_PATTERN.test(names)) return 'LDDS'
    if (LIVRET_A_PATTERN.test(names)) return 'LIVRET_A'
    return 'SAVINGS_OTHER'
  }
  if (mapped === 'pea') {
    return PEA_PME_PATTERN.test(names) ? 'PEA_PME' : 'PEA'
  }
  return mapped
}

const WRAPPER_WEALTH_GROUPS: Record<
  Exclude<PowensAccountWrapper, 'OTHER'>,
  PowensAccountWealthGroup
> = {
  CURRENT: 'available',
  LIVRET_A: 'savings',
  LDDS: 'savings',
  LEP: 'savings',
  SAVINGS_OTHER: 'savings',
  ASSURANCE_VIE: 'investments',
  PER: 'investments',
  PEA: 'investments',
  PEA_PME: 'investments',
  CTO: 'investments',
  CRYPTO: 'investments',
}

/**
 * Investment accounts outside the ledger wrappers (`OTHER`): capitalisation,
 * crypto, employee and legacy retirement savings, real estate, crowdlending,
 * and generic securities labels. Matched on whole words of the type only.
 */
const OTHER_INVESTMENT_TYPE_PATTERN =
  /\b(?:capitali[sz]ation|crypto\w*|pee|perco|perp|madelin|article ?83|rsp|real ?estate|crowdlending|invest\w*|securit\w*|titres?|portfolio|portefeuille|stocks?|bonds?|funds?|pea|per)\b/

/**
 * Persisted asset type of a Powens account: life insurance, capitalisation,
 * PER, PEA, PEA-PME, CTO and crypto are investments; current, savings,
 * deposit and term accounts (and unknown types) are cash.
 */
export const resolvePowensAssetType = (
  account: PowensAccountDescriptor
): PowensAccountAssetType => {
  const wrapper = resolvePowensWrapper(account)
  if (wrapper !== 'OTHER') {
    return WRAPPER_WEALTH_GROUPS[wrapper] === 'investments' ? 'investment' : 'cash'
  }
  return account.type &&
    OTHER_INVESTMENT_TYPE_PATTERN.test(normalizePowensAccountToken(account.type))
    ? 'investment'
    : 'cash'
}

/**
 * Wealth group of a Powens account: current accounts are available cash,
 * livrets, savings and term deposits are savings, investment accounts are
 * investments. Unknown cash-like types stay available.
 */
export const resolvePowensWealthGroup = (
  account: PowensAccountDescriptor
): PowensAccountWealthGroup => {
  const wrapper = resolvePowensWrapper(account)
  if (wrapper !== 'OTHER') return WRAPPER_WEALTH_GROUPS[wrapper]
  return resolvePowensAssetType(account) === 'investment' ? 'investments' : 'available'
}
