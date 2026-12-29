import { describe, expect, it } from 'bun:test'
import { isCoopVsAiQueue, isSummonersRiftQueue } from './queues'

describe('queue predicates', () => {
  it('recognizes every Co-op vs. AI queue and nothing else', () => {
    for (const queueId of [830, 840, 850, 870, 880, 890]) {
      expect(isCoopVsAiQueue(queueId)).toBe(true)
      expect(isSummonersRiftQueue(queueId)).toBe(false)
    }
    for (const queueId of [400, 420, 450, 480, 860, 900]) {
      expect(isCoopVsAiQueue(queueId)).toBe(false)
    }
  })

  it('recognizes the Rift queues between players', () => {
    for (const queueId of [400, 420, 430, 440, 480, 490, 700]) {
      expect(isSummonersRiftQueue(queueId)).toBe(true)
    }
    for (const queueId of [450, 830, 900, 1700]) {
      expect(isSummonersRiftQueue(queueId)).toBe(false)
    }
  })
})
