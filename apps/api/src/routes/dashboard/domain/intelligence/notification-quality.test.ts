import { describe, expect, it } from 'bun:test'
import type { Recommendation } from '@finance-os/finance-engine/decision'
import { getDemoStoredDecisions } from './demo-decision'
import { flashNotificationText, monthlyNotificationText } from './flash-policy'

/*
 * Notification quality: what would leave for Discord (only if the owner turns the relay on)
 * must be short, carry no amount, no instrument name and no claim of an edge, and must count
 * only what the owner has to do.
 */

const DISCORD_LIMIT = 2000
const CLAIMS = /alpha|garanti|surperform|battre le marché|rendement assuré/i

const episodes = getDemoStoredDecisions()

describe('notification quality', () => {
  it('writes every demo Flash without an amount, a name or an edge claim', () => {
    const texts = episodes.flatMap(stored =>
      stored.recommendations
        .filter(recommendation => recommendation.flash !== null)
        .map(recommendation => ({
          text: flashNotificationText(recommendation, stored.episode.id),
          names: [
            recommendation.instrument?.name,
            ...stored.episode.inputs.holdings.map(holding => holding.name),
          ].filter((name): name is string => Boolean(name)),
        }))
    )
    expect(texts.length).toBeGreaterThan(0)
    for (const { text, names } of texts) {
      expect(text.startsWith('[FLASH')).toBe(true)
      expect(text.length).toBeLessThanOrEqual(DISCORD_LIMIT)
      expect(text).not.toMatch(/€|\d[\d\s.,]*\s?(?:EUR|euros?)/i)
      expect(text).not.toMatch(CLAIMS)
      for (const name of names) expect(text).not.toContain(name)
    }
  })

  it('counts only what the owner has to do in the monthly message', () => {
    const october = episodes.at(-1)
    if (!october) throw new Error('demo has no October episode')
    const text = monthlyNotificationText({
      decidedAt: new Date(october.episode.decidedAt),
      recommendations: october.recommendations,
      episodeId: october.episode.id,
    })
    const toDo = october.recommendations.filter(
      recommendation => !['WAIT', 'HOLD', 'ABSTAIN'].includes(recommendation.action)
    ).length
    expect(text).toContain(`${toDo} actions ce mois-ci`)
    expect(text.length).toBeLessThanOrEqual(DISCORD_LIMIT)
    expect(text).not.toMatch(/€/)
    expect(text).not.toMatch(CLAIMS)
  })

  it('says there is nothing to do when the decision is to wait or to abstain', () => {
    const waiting = (action: Recommendation['action']) =>
      ({ action, wrapper: null }) as unknown as Recommendation
    const text = monthlyNotificationText({
      decidedAt: new Date('2026-11-01T07:00:00.000Z'),
      recommendations: [waiting('WAIT'), waiting('ABSTAIN'), waiting('HOLD')],
      episodeId: 'demo-2026-11',
    })
    expect(text).toContain('Rien à faire ce mois-ci.')
  })
})
