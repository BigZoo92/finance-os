import {
  type RiftStoryDto,
  type RiftStoryGame,
  type RiftStoryRecord,
  riftStorySchema,
} from '@finance-os/rift/story-contract'

/** Invented figures, far from any real game: 2031, round numbers, made up opponents. */

const game = (index: number, patch: Partial<RiftStoryGame> = {}): RiftStoryGame => ({
  matchId: `TEST_${index}`,
  startedAt: `2031-03-0${(index % 9) + 1}`,
  win: index % 2 === 0,
  kills: index,
  deaths: 2,
  assists: 4,
  opponent: 'Garen',
  ...patch,
})

const record = (patch: Partial<RiftStoryRecord> = {}): RiftStoryRecord => ({
  games: 1200,
  wins: 660,
  hours: 555,
  kda: 2.5,
  csPerMin: 6.4,
  damagePerMin: 1234,
  abilityCasts: [40, 20, 10, 4.5],
  recent: [0, 1, 2, 3, 4, 5].map(index => game(index)),
  duels: [
    { championId: 86, name: 'Garen', games: 4, wins: 3 },
    { championId: 122, name: 'Darius', games: 4, wins: 1 },
  ],
  best: game(8, { kills: 12, deaths: 0, assists: 9, opponent: 'Ahri' }),
  ...patch,
})

const minutes = (goldPerMinute: number, last = 30) =>
  Array.from({ length: 31 }, (_, minute) => (minute <= last ? minute * goldPerMinute : null))

/** Published games on three of the four champions, none on Twitch. */
export const fullStory: RiftStoryDto = riftStorySchema.parse({
  provenance: 'published',
  notice: 'Notice Riot de test.',
  span: { from: '2031-03-01', to: '2031-04-09' },
  record: record(),
  excluded: { aiGames: 7, otherModes: 2 },
  weekdays: [
    { games: 10, wins: 5 },
    { games: 20, wins: 5 },
    { games: 0, wins: 0 },
    { games: 1, wins: 1 },
    { games: 2, wins: 1 },
    { games: 3, wins: 1 },
    { games: 4, wins: 1 },
  ],
  roles: [
    { role: 'Top', games: 40, wins: 26 },
    { role: 'Mid', games: 4, wins: 4 },
  ],
  champions: [
    { championId: 24, name: 'Jax', games: 40, wins: 26, kda: 2 },
    { championId: 103, name: 'Ahri', games: 10, wins: 1, kda: 1 },
  ],
  signature: [
    { championId: 24, record: record({ games: 40, wins: 26 }) },
    { championId: 887, record: record({ games: 1, wins: 1, recent: [game(1)], duels: [] }) },
    { championId: 246, record: record({ games: 12, wins: 6, abilityCasts: null }) },
    { championId: 29, record: null },
  ],
  map: {
    timelines: 30,
    events: {
      x: [0, 7435, 14_870],
      y: [0, 7435, 14_870],
      second: [60, 600, 2221],
      kind: ['kill', 'death', 'death'],
      championId: [24, 24, 246],
    },
    earlyDeaths: {
      total: 50,
      zones: [
        { zone: 'river', count: 30 },
        { zone: 'jungle', count: 1 },
      ],
    },
  },
  gold: { wins: minutes(50), losses: minutes(-25, 20), winGames: 18, lossGames: 12 },
  advice: [
    {
      id: 'cs-lead',
      title: "Prends huit sbires d'avance",
      figure: '70 %',
      detail: 'de victoires. 40 et 30 parties.',
      confidence: 'solid',
    },
    {
      id: 'role',
      title: 'Joue en haut',
      figure: '65 %',
      detail: 'de victoires sur 40 parties.',
      confidence: 'tentative',
    },
  ],
})

/** Demonstration games on other champions: the four scenes show their official kit. */
export const showcaseStory: RiftStoryDto = riftStorySchema.parse({
  ...fullStory,
  provenance: 'showcase',
  excluded: { aiGames: 0, otherModes: 0 },
  champions: [{ championId: 103, name: 'Ahri', games: 10, wins: 1, kda: 1 }],
  signature: fullStory.signature.map(({ championId }) => ({ championId, record: null })),
  map: {
    ...fullStory.map,
    events: { ...fullStory.map.events, championId: [103, 103, 103] },
  },
})

/** Nothing to count yet. */
export const emptyStory: RiftStoryDto = riftStorySchema.parse({
  ...showcaseStory,
  provenance: 'published',
  span: null,
  record: null,
  excluded: { aiGames: 1, otherModes: 0 },
  weekdays: fullStory.weekdays.map(() => ({ games: 0, wins: 0 })),
  roles: [],
  champions: [],
  map: {
    timelines: 0,
    events: { x: [], y: [], second: [], kind: [], championId: [] },
    earlyDeaths: { total: 0, zones: [] },
  },
  gold: { wins: minutes(0, -1), losses: minutes(0, -1), winGames: 0, lossGames: 0 },
  advice: [],
})
