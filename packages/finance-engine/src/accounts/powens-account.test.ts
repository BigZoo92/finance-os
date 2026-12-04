import { describe, expect, it } from 'bun:test'
import {
  type PowensAccountDescriptor,
  resolvePowensAssetType,
  resolvePowensWealthGroup,
  resolvePowensWrapper,
} from './powens-account'

const account = (type: string | null, name = 'Compte', originalName?: string) =>
  ({
    type,
    name,
    ...(originalName === undefined ? {} : { originalName }),
  }) satisfies PowensAccountDescriptor

describe('resolvePowensAssetType', () => {
  it.each([
    ['lifeinsurance', 'GMO'],
    ['life insurance', 'Contrat'],
    ['Assurance-vie', 'Contrat'],
    ['capitalisation', 'Contrat de capitalisation'],
    ['per', 'PER'],
    ['perin', 'PER individuel'],
    ['pereco', 'PER collectif'],
    ['pea', 'Trade Republic PEA'],
    ['pea', 'PEA-PME'],
    ['market', 'Trade Republic Portfolio'],
    ['Compte-titres', 'CTO'],
    ['crypto', 'Wallet'],
    ['PEA Titres', 'PEA'],
  ])('classifies %s (%s) as investment', (type, name) => {
    expect(resolvePowensAssetType(account(type, name))).toBe('investment')
  })

  it.each([
    ['checking', 'Compte courant'],
    ['joint', 'Compte joint'],
    ['savings', 'Livret A'],
    ['savings', 'Livret Jeune'],
    ['savings', 'Super Livret'],
    ['deposit', 'Compte a terme'],
    ['Dépôt à terme', 'DAT'],
    ['loan', 'Pret immo'],
    ['unknown', 'Compte'],
    [null, 'Compte'],
  ])('classifies %s (%s) as cash', (type, name) => {
    expect(resolvePowensAssetType(account(type, name))).toBe('cash')
  })
})

describe('resolvePowensWealthGroup', () => {
  it('keeps only current accounts available', () => {
    expect(resolvePowensWealthGroup(account('checking', 'Compte courant'))).toBe('available')
    expect(resolvePowensWealthGroup(account('joint', 'Compte joint'))).toBe('available')
  })

  it('files livrets, savings and term deposits under savings', () => {
    for (const name of ['Livret A', 'LDDS', 'LEP', 'Livret Jeune', 'CEL', 'PEL']) {
      expect(resolvePowensWealthGroup(account('savings', name))).toBe('savings')
    }
    expect(resolvePowensWealthGroup(account('deposit', 'Compte a terme'))).toBe('savings')
  })

  it('files life insurance, PER, PEA and CTO under investments', () => {
    expect(resolvePowensWealthGroup(account('lifeinsurance', 'GMO'))).toBe('investments')
    expect(resolvePowensWealthGroup(account('per', 'PER'))).toBe('investments')
    expect(resolvePowensWealthGroup(account('pea', 'Trade Republic PEA'))).toBe('investments')
    expect(resolvePowensWealthGroup(account('market', 'Portfolio'))).toBe('investments')
    expect(resolvePowensWealthGroup(account('capitalisation', 'Contrat'))).toBe('investments')
  })

  it('keeps unknown cash-like types available', () => {
    expect(resolvePowensWealthGroup(account('card', 'Carte'))).toBe('available')
    expect(resolvePowensWealthGroup(account(null, 'Compte'))).toBe('available')
  })
})

describe('resolvePowensWrapper', () => {
  it('refines savings from the account names', () => {
    expect(resolvePowensWrapper(account('savings', 'Livret A'))).toBe('LIVRET_A')
    expect(resolvePowensWrapper(account('savings', 'Livret Jeune'))).toBe('SAVINGS_OTHER')
    expect(resolvePowensWrapper(account('savings', 'Mon livret', 'LDDS'))).toBe('LDDS')
    expect(resolvePowensWrapper(account('lifeinsurance', 'GMO'))).toBe('ASSURANCE_VIE')
  })
})
