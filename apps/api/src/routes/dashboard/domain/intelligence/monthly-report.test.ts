import { describe, expect, it } from 'bun:test'
import { pickMonthEpisode, previousMonthOf } from './monthly-report'

const episode = (id: string, at: string, cadence: string) => ({
  id,
  decidedAt: new Date(at),
  trigger: { cadence },
})

describe('monthly report episode selection', () => {
  it('prefers the monthly cycle, else the latest decision of the month', () => {
    const episodes = [
      episode('daily-early', '2026-10-01T05:00:00Z', 'daily'),
      episode('monthly', '2026-10-01T06:00:00Z', 'monthly'),
      episode('daily-late', '2026-10-20T06:00:00Z', 'daily'),
      episode('september', '2026-09-30T06:00:00Z', 'daily'),
    ]
    expect(pickMonthEpisode(episodes, '2026-10')?.id).toBe('monthly')
    expect(
      pickMonthEpisode(
        episodes.filter(item => item.id !== 'monthly'),
        '2026-10'
      )?.id
    ).toBe('daily-late')
    expect(pickMonthEpisode(episodes, '2026-08')).toBeNull()
  })

  it('rolls the previous month over the year', () => {
    expect(previousMonthOf('2026-01')).toBe('2025-12')
  })
})
