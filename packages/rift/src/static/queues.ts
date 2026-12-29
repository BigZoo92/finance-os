/**
 * Queue ids of Riot `queues.json`. Riot reports the current "Co-op vs. AI" queues with the
 * same game mode as Swiftplay, so only the queue id tells games against bots apart.
 */
const COOP_VS_AI_QUEUES: ReadonlySet<number> = new Set([830, 840, 850, 870, 880, 890])

const SUMMONERS_RIFT_QUEUES: ReadonlySet<number> = new Set([400, 420, 430, 440, 480, 490, 700])

export const isCoopVsAiQueue = (queueId: number) => COOP_VS_AI_QUEUES.has(queueId)

/** Games between players on Summoner's Rift. */
export const isSummonersRiftQueue = (queueId: number) => SUMMONERS_RIFT_QUEUES.has(queueId)
