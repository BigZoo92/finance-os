import { positionsAt, type ReplayData } from '@finance-os/rift/analytics'
import { createRiftViews, datasetFromShowcase } from '@finance-os/rift/dto'
import { getShowcaseDataset } from '@finance-os/rift/showcase'
import { describe, expect, it, vi } from 'vitest'
import { fmtInterval, fmtPct, fmtSigned, toBadgeProvenance } from './format'
import { linePath, replayFrame, toMapPoint } from './view-models'

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }))

const views = createRiftViews(datasetFromShowcase(getShowcaseDataset()), 'showcase')

describe('rift formatting', () => {
  it('never renders a missing value as zero', () => {
    expect(fmtPct(null)).toBe('n/d')
    expect(fmtSigned(Number.NaN)).toBe('n/d')
    expect(fmtInterval(null)).toBe('n/d')
  })

  it('signs gold with a true minus sign', () => {
    expect(fmtSigned(-1200)).toMatch(/^−1\s?200$/)
  })

  it('maps API provenance to the shared badge vocabulary', () => {
    expect(toBadgeProvenance('published')).toBe('public')
    expect(toBadgeProvenance('showcase')).toBe('showcase')
    expect(toBadgeProvenance('private')).toBe('private')
  })
})

describe('rift view models', () => {
  it('projects map coordinates with y up in game and down in SVG', () => {
    const blueBase = toMapPoint(560, 580, 100)
    const redBase = toMapPoint(14300, 14380, 100)
    expect(blueBase.y).toBeGreaterThan(redBase.y)
    expect(blueBase.x).toBeLessThan(redBase.x)
  })

  it('flags interpolated markers between frames in the replay frame', () => {
    const game = views.game(getShowcaseDataset().playerGames[0]!.matchId, 10)!
    const replay = game.replay as ReplayData
    const between = replayFrame(game, positionsAt(replay, 90_000), 90_000, 360)!
    expect(between.markers.every(marker => !marker.observed)).toBe(true)
    const onFrame = replayFrame(game, positionsAt(replay, 120_000), 120_000, 360)!
    expect(onFrame.markers.every(marker => marker.observed)).toBe(true)
    expect(onFrame.markers.filter(marker => marker.isFocus)).toHaveLength(1)
  })

  it('draws line paths that skip missing values', () => {
    expect(linePath([0, null, 10], 100, 10, [0, 10])).toBe('M0.0,10.0L100.0,0.0')
  })
})
