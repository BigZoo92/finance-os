/**
 * Hand-written fixtures shaped like Riot Match-V5 `MatchDto` / `MatchTimelineDto`,
 * Account-V1, League-V4 and Champion-Mastery-V4 responses (field names and nesting
 * as documented on https://developer.riotgames.com/apis). Fictional players only.
 * Extra fields Riot sends (challenges, missions, pings...) are included on purpose
 * to prove the normalizer strips them.
 */

const ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const
const CHAMPIONS: [number, string][] = [
  [266, 'Aatrox'],
  [64, 'LeeSin'],
  [103, 'Ahri'],
  [222, 'Jinx'],
  [412, 'Thresh'],
  [122, 'Darius'],
  [234, 'Viego'],
  [238, 'Zed'],
  [51, 'Caitlyn'],
  [89, 'Leona'],
]

export const FIXTURE_FOCUS_PUUID =
  'fixture-puuid-ahri-0000000000000000000000000000000000000000000000000000000000'

const puuidOf = (index: number) =>
  index === 2
    ? FIXTURE_FOCUS_PUUID
    : `fixture-puuid-${String(index).padStart(2, '0')}-${'0'.repeat(60)}`

const participant = (index: number) => {
  const [championId, championName] = CHAMPIONS[index]!
  const teamId = index < 5 ? 100 : 200
  const role = ROLES[index % 5]!
  const isFocus = index === 2
  return {
    allInPings: 0,
    assistMePings: 1,
    assists: isFocus ? 9 : 4,
    baronKills: 0,
    bountyLevel: 0,
    champExperience: 14_210,
    champLevel: isFocus ? 16 : 14,
    championId,
    championName,
    championTransform: 0,
    challenges: {
      killParticipation: isFocus ? 0.64 : 0.3,
      soloKills: isFocus ? 2 : 0,
      teamDamagePercentage: 0.31,
    },
    damageDealtToBuildings: 2_400,
    damageDealtToObjectives: 5_100,
    damageSelfMitigated: 9_000,
    deaths: isFocus ? 3 : 5,
    detectorWardsPlaced: 2,
    doubleKills: isFocus ? 1 : 0,
    firstBloodAssist: false,
    firstBloodKill: isFocus,
    gameEndedInEarlySurrender: false,
    goldEarned: isFocus ? 13_450 : 10_000,
    goldSpent: 12_000,
    individualPosition: role,
    item0: isFocus ? 6653 : 3071,
    item1: isFocus ? 3020 : 3047,
    item2: isFocus ? 3089 : 0,
    item3: isFocus ? 3157 : 0,
    item4: 0,
    item5: 0,
    item6: 3340,
    kills: isFocus ? 7 : 3,
    lane: role === 'UTILITY' ? 'BOTTOM' : role,
    magicDamageDealtToChampions: 18_000,
    missions: { playerScore0: 0 },
    neutralMinionsKilled: role === 'JUNGLE' ? 160 : 8,
    participantId: index + 1,
    pentaKills: 0,
    perks: {
      statPerks: { defense: 5001, flex: 5008, offense: 5005 },
      styles: [
        {
          description: 'primaryStyle',
          selections: [{ perk: isFocus ? 8112 : 8010, var1: 1, var2: 0, var3: 0 }],
          style: isFocus ? 8100 : 8000,
        },
        {
          description: 'subStyle',
          selections: [{ perk: 8226, var1: 250, var2: 0, var3: 0 }],
          style: 8200,
        },
      ],
    },
    profileIcon: 29,
    puuid: puuidOf(index),
    riotIdGameName: isFocus ? 'Fixture' : `Joueur${index}`,
    riotIdTagline: isFocus ? 'TEST' : 'EUW',
    role: 'SOLO',
    summoner1Id: 4,
    summoner2Id: 14,
    summonerId: `summoner-${index}`,
    summonerLevel: 210,
    teamId,
    teamPosition: role,
    timePlayed: 1_845,
    totalDamageDealtToChampions: isFocus ? 24_800 : 15_000,
    totalDamageTaken: isFocus ? 17_200 : 20_000,
    totalMinionsKilled: role === 'JUNGLE' ? 20 : isFocus ? 221 : 150,
    turretKills: isFocus ? 1 : 0,
    visionScore: isFocus ? 28 : 20,
    wardsKilled: 3,
    wardsPlaced: isFocus ? 11 : 9,
    win: teamId === 100,
  }
}

export const fixtureMatch = {
  metadata: {
    dataVersion: '2',
    matchId: 'EUW1_7000000001',
    participants: CHAMPIONS.map((_, index) => puuidOf(index)),
  },
  info: {
    endOfGameResult: 'GameComplete',
    gameCreation: 1_791_000_000_000,
    gameDuration: 1_845,
    gameEndTimestamp: 1_791_000_090_000 + 1_845_000,
    gameId: 7_000_000_001,
    gameMode: 'CLASSIC',
    gameName: 'teambuilder-match-7000000001',
    gameStartTimestamp: 1_791_000_090_000,
    gameType: 'MATCHED_GAME',
    gameVersion: '16.21.712.4005',
    mapId: 11,
    participants: CHAMPIONS.map((_, index) => participant(index)),
    platformId: 'EUW1',
    queueId: 420,
    teams: [
      {
        bans: [
          { championId: 157, pickTurn: 1 },
          { championId: -1, pickTurn: 2 },
        ],
        objectives: {
          atakhan: { first: false, kills: 0 },
          baron: { first: true, kills: 1 },
          champion: { first: true, kills: 22 },
          dragon: { first: true, kills: 3 },
          horde: { first: true, kills: 3 },
          inhibitor: { first: true, kills: 1 },
          riftHerald: { first: true, kills: 1 },
          tower: { first: true, kills: 8 },
        },
        teamId: 100,
        win: true,
      },
      {
        bans: [{ championId: 517, pickTurn: 6 }],
        objectives: {
          atakhan: { first: false, kills: 0 },
          baron: { first: false, kills: 0 },
          champion: { first: false, kills: 14 },
          dragon: { first: false, kills: 1 },
          horde: { first: false, kills: 3 },
          inhibitor: { first: false, kills: 0 },
          riftHerald: { first: false, kills: 0 },
          tower: { first: false, kills: 3 },
        },
        teamId: 200,
        win: false,
      },
    ],
    tournamentCode: '',
  },
}

const frame = (minute: number, events: unknown[]) => ({
  events,
  participantFrames: Object.fromEntries(
    CHAMPIONS.map((_, index) => [
      String(index + 1),
      {
        championStats: { abilityHaste: 0, armor: 30, attackDamage: 60, health: 600 },
        currentGold: 500,
        damageStats: { totalDamageDoneToChampions: minute * 300 },
        goldPerSecond: 0,
        jungleMinionsKilled: index % 5 === 1 ? minute * 5 : 0,
        level: 1 + minute,
        minionsKilled: index % 5 === 1 ? 0 : minute * 7,
        participantId: index + 1,
        position: { x: 1_000 + index * 1_000 + minute * 100, y: 2_000 + minute * 200 },
        timeEnemySpentControlled: 0,
        // Focus (participant 3) gains 120 more gold per minute than the enemy mid (8).
        totalGold: 500 + minute * (index === 2 ? 520 : 400),
        xp: minute * (index === 2 ? 450 : 400),
      },
    ])
  ),
  timestamp: minute * 60_000,
})

export const fixtureTimeline = {
  metadata: {
    dataVersion: '2',
    matchId: 'EUW1_7000000001',
    participants: CHAMPIONS.map((_, index) => puuidOf(index)),
  },
  info: {
    endOfGameResult: 'GameComplete',
    frameInterval: 60_000,
    frames: [
      frame(0, [{ realTimestamp: 1_791_000_090_000, timestamp: 0, type: 'PAUSE_END' }]),
      frame(1, [
        { itemId: 1056, participantId: 3, timestamp: 12_000, type: 'ITEM_PURCHASED' },
        { creatorId: 3, timestamp: 50_000, type: 'WARD_PLACED', wardType: 'YELLOW_TRINKET' },
      ]),
      frame(2, [
        { level: 2, participantId: 3, timestamp: 70_000, type: 'LEVEL_UP' },
        {
          assistingParticipantIds: [2],
          bounty: 400,
          killStreakLength: 1,
          killerId: 3,
          position: { x: 7_400, y: 7_300 },
          shutdownBounty: 0,
          timestamp: 95_000,
          type: 'CHAMPION_KILL',
          victimDamageDealt: [],
          victimDamageReceived: [],
          victimId: 8,
        },
      ]),
      frame(3, [
        {
          killerId: 2,
          killerTeamId: 100,
          monsterSubType: 'FIRE_DRAGON',
          monsterType: 'DRAGON',
          position: { x: 9_866, y: 4_414 },
          timestamp: 150_000,
          type: 'ELITE_MONSTER_KILL',
        },
        {
          buildingType: 'TOWER_BUILDING',
          killerId: 3,
          laneType: 'MID_LANE',
          position: { x: 8_955, y: 8_510 },
          teamId: 200,
          timestamp: 175_000,
          towerType: 'OUTER_TURRET',
          type: 'BUILDING_KILL',
        },
      ]),
    ],
    gameId: 7_000_000_001,
    participants: CHAMPIONS.map((_, index) => ({
      participantId: index + 1,
      puuid: puuidOf(index),
    })),
  },
}

export const fixtureAccount = { puuid: FIXTURE_FOCUS_PUUID, gameName: 'Fixture', tagLine: 'TEST' }

export const fixtureLeagueEntries = [
  {
    freshBlood: false,
    hotStreak: true,
    inactive: false,
    leagueId: 'b5f8a3c0-0000-0000-0000-000000000000',
    leaguePoints: 47,
    losses: 61,
    puuid: FIXTURE_FOCUS_PUUID,
    queueType: 'RANKED_SOLO_5x5',
    rank: 'II',
    tier: 'EMERALD',
    veteran: false,
    wins: 70,
  },
]

export const fixtureMasteries = [
  {
    championId: 103,
    championLevel: 12,
    championPoints: 182_340,
    championPointsSinceLastLevel: 1_200,
    championPointsUntilNextLevel: 9_800,
    chestGranted: true,
    lastPlayTime: 1_791_000_090_000,
    markRequiredForNextLevel: 2,
    puuid: FIXTURE_FOCUS_PUUID,
    tokensEarned: 0,
  },
]
