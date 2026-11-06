import { describe, expect, it } from 'bun:test'
import {
  decisionCycleResponseSchema,
  decisionEpisodeListSchema,
  decisionSettingsSchema,
  flashListSchema,
  heldInstrumentListSchema,
  performanceViewSchema,
  investmentsDecisionViewSchema,
  labViewSchema,
  monthlyReportSchema,
} from '@finance-os/api-contract/intelligence'
import { Elysia } from 'elysia'
import { DemoModeForbiddenError, InvalidCredentialsError } from '../../../auth/guard'
import type { IntelligenceUseCases } from '../domain/intelligence/create-intelligence-use-cases'
import {
  getDemoEpisodeList,
  getDemoInvestmentsView,
  getDemoLab,
  getDemoMonthlyReport,
  getDemoPerformance,
} from '../domain/intelligence/demo-decision'
import type { LabUseCases } from '../domain/intelligence/lab'
import { emptyInvestmentsView } from '../domain/intelligence/view'
import { createIntelligenceRoute } from './intelligence'

type Calls = Record<keyof IntelligenceUseCases, number>

const createUseCases = () => {
  const calls: Calls = {
    runDecisionCycle: 0,
    getInvestmentsView: 0,
    getEpisodeView: 0,
    listDecisionEpisodes: 0,
    listFlash: 0,
    recordRecommendationResponse: 0,
    listHeldInstruments: 0,
    classifyInstrument: 0,
    getSettings: 0,
    declareHousehold: 0,
    approvePolicy: 0,
    getPerformance: 0,
    getMonthlyReport: 0,
    writeNarrative: 0,
  }
  const flash = { open: [], budgetUsedThisMonth: 0, budgetMonthly: 4 }
  const useCases: IntelligenceUseCases = {
    runDecisionCycle: async () => {
      calls.runDecisionCycle += 1
      return { status: 'unchanged', episodeId: 'e-1', reconciled: 0 }
    },
    getInvestmentsView: async () => {
      calls.getInvestmentsView += 1
      return emptyInvestmentsView('admin', flash)
    },
    getEpisodeView: async () => {
      calls.getEpisodeView += 1
      return null
    },
    listDecisionEpisodes: async () => {
      calls.listDecisionEpisodes += 1
      return { mode: 'admin', items: [], chain: { verified: true, checked: 0, problems: 0 } }
    },
    listFlash: async () => {
      calls.listFlash += 1
      return {
        mode: 'admin',
        items: [],
        budgetUsedThisMonth: 0,
        budgetMonthly: 4,
        budgetExemptClasses: ['LIQUIDITY', 'REGULATORY', 'PLATFORM'],
      }
    },
    recordRecommendationResponse: async ({ recommendationId }) => {
      calls.recordRecommendationResponse += 1
      return recommendationId === 'missing'
        ? { ok: false, code: 'NOT_FOUND' }
        : { ok: true, responseId: 7 }
    },
    listHeldInstruments: async () => {
      calls.listHeldInstruments += 1
      return { mode: 'admin', items: [] }
    },
    classifyInstrument: async ({ instrumentId }) => {
      calls.classifyInstrument += 1
      return instrumentId === 'missing'
        ? { ok: false, code: 'NOT_FOUND' }
        : { ok: true, classificationId: 3 }
    },
    getSettings: async () => {
      calls.getSettings += 1
      return { mode: 'admin', household: null, policy: null }
    },
    declareHousehold: async () => {
      calls.declareHousehold += 1
      return { ok: true, profileVersionId: 4 }
    },
    approvePolicy: async () => {
      calls.approvePolicy += 1
      return { ok: true, policyVersionId: 5 }
    },
    getPerformance: async () => {
      calls.getPerformance += 1
      return getDemoPerformance()
    },
    getMonthlyReport: async ({ month }) => {
      calls.getMonthlyReport += 1
      return { ...getDemoMonthlyReport(month), mode: 'admin' }
    },
    writeNarrative: async episodeId => {
      calls.writeNarrative += 1
      return episodeId === 'missing'
        ? { ok: false, code: 'NOT_FOUND' }
        : { ok: true, verified: false, violations: ['contains a figure'] }
    },
  }
  return { useCases, calls }
}

const createLab = () => {
  const labCalls = { getLab: 0, registerHypothesis: 0, resolveHypothesis: 0, addThesis: 0 }
  const lab: LabUseCases = {
    getLab: async () => {
      labCalls.getLab += 1
      return getDemoLab()
    },
    registerHypothesis: async body => {
      labCalls.registerHypothesis += 1
      return body.resolvesOn < '2026-10-11'
        ? { ok: false, code: 'DATE_NOT_IN_FUTURE' }
        : { ok: true, hypothesisId: 'h-1' }
    },
    resolveHypothesis: async ({ hypothesisId }) => {
      labCalls.resolveHypothesis += 1
      return hypothesisId === 'early' ? { ok: false, code: 'TOO_EARLY' } : { ok: true, brier: 0.09 }
    },
    addThesis: async () => {
      labCalls.addThesis += 1
      return { ok: true, thesisId: 't-1' }
    },
  }
  return { lab, labCalls }
}

const createApp = (input: {
  mode: 'admin' | 'demo'
  token?: 'valid' | 'invalid'
  useCases: IntelligenceUseCases
  lab?: LabUseCases
}) =>
  new Elysia({ prefix: '/dashboard' })
    .derive(() => ({
      auth: { mode: input.mode },
      internalAuth:
        input.token === undefined
          ? { hasValidToken: false, tokenSource: null }
          : {
              hasValidToken: input.token === 'valid',
              tokenSource: 'authorization' as const,
            },
      requestMeta: { requestId: 'req-intelligence', startedAtMs: 0 },
    }))
    .onError(({ error, set }) => {
      if (error instanceof DemoModeForbiddenError) {
        set.status = 403
        return { code: error.code }
      }
      if (error instanceof InvalidCredentialsError) {
        set.status = 401
        return { code: error.code }
      }
      return undefined
    })
    .use(createIntelligenceRoute({ useCases: input.useCases, lab: input.lab ?? createLab().lab }))

const get = (app: ReturnType<typeof createApp>, path: string) =>
  app.handle(new Request(`http://api.internal${path}`))

const readView = async (response: Response) =>
  investmentsDecisionViewSchema.parse(await response.json())

const post = (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
  app.handle(
    new Request(`http://api.internal${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  )

describe('intelligence routes in demo mode', () => {
  it('serves the deterministic demo decision without touching the use cases', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'demo', useCases })
    const firstBody: unknown = await (await get(app, '/dashboard/intelligence/investments')).json()
    const first = investmentsDecisionViewSchema.parse(firstBody)
    const second = await readView(await get(app, '/dashboard/intelligence/investments'))
    expect(first).toEqual(second)
    expect(first).toEqual(firstBody as typeof first)
    expect(first.mode).toBe('demo')
    expect(Object.values(calls).every(count => count === 0)).toBe(true)
  })

  it('lists the demo episodes with a verified chain and serves each of them', async () => {
    const { useCases } = createUseCases()
    const app = createApp({ mode: 'demo', useCases })
    const listBody: unknown = await (
      await get(app, '/dashboard/intelligence/episodes?limit=5')
    ).json()
    const list = decisionEpisodeListSchema.parse(listBody)
    expect(list).toEqual(listBody as typeof list)
    expect(list.items.map(item => item.id)).toEqual(['demo-2026-10', 'demo-2026-09'])
    const september = await get(app, '/dashboard/intelligence/episodes/demo-2026-09')
    expect(september.status).toBe(200)
    expect((await readView(september)).episode?.id).toBe('demo-2026-09')
    expect((await get(app, '/dashboard/intelligence/episodes/unknown')).status).toBe(404)
  })

  it('lists the demo Flash history with its mode and budget exemptions', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'demo', useCases })
    const body: unknown = await (await get(app, '/dashboard/intelligence/flash')).json()
    const list = flashListSchema.parse(body)
    expect(list).toEqual(body as typeof list)
    expect(list.mode).toBe('demo')
    expect(list.items.length).toBeGreaterThan(0)
    expect(list.budgetExemptClasses.toSorted()).toEqual(['LIQUIDITY', 'PLATFORM', 'REGULATORY'])
    expect(calls.listFlash).toBe(0)
  })

  it('refuses owner responses and cycles to visitors', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'demo', useCases })
    const response = await post(
      app,
      '/dashboard/intelligence/recommendations/demo-2026-10:x/response',
      { response: 'executed' }
    )
    expect(response.status).toBe(403)
    const cycle = await post(app, '/dashboard/intelligence/cycle', { cadence: 'manual' })
    expect(cycle.status).toBe(403)
    expect(calls.recordRecommendationResponse + calls.runDecisionCycle).toBe(0)
  })
})

describe('intelligence routes for the admin', () => {
  it('reads the stored decision through the use cases', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'admin', useCases })
    const view = await readView(await get(app, '/dashboard/intelligence/investments'))
    expect(view.status).toBe('no_episode')
    expect(calls.getInvestmentsView).toBe(1)
    expect((await get(app, '/dashboard/intelligence/episodes/e-404')).status).toBe(404)
    expect(calls.getEpisodeView).toBe(1)
    const flash = flashListSchema.parse(
      await (await get(app, '/dashboard/intelligence/flash')).json()
    )
    expect(flash.mode).toBe('admin')
    expect(calls.listFlash).toBe(1)
  })

  it('validates and records an owner response', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'admin', useCases })
    const invalid = await post(app, '/dashboard/intelligence/recommendations/r-1/response', {
      response: 'sold-everything',
    })
    expect(invalid.status).toBe(400)
    const created = await post(app, '/dashboard/intelligence/recommendations/r-1/response', {
      response: 'executed',
      amountEur: 1200,
      executedAt: '2026-10-08T09:30:00.000Z',
    })
    expect(created.status).toBe(201)
    expect(((await created.json()) as { responseId: number }).responseId).toBe(7)
    const missing = await post(app, '/dashboard/intelligence/recommendations/missing/response', {
      response: 'acknowledged',
    })
    expect(missing.status).toBe(404)
    expect(calls.recordRecommendationResponse).toBe(2)
  })

  it('runs a decision cycle on demand', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'admin', useCases })
    const response = await post(app, '/dashboard/intelligence/cycle', { cadence: 'manual' })
    expect(response.status).toBe(200)
    expect(decisionCycleResponseSchema.parse(await response.json()).status).toBe('unchanged')
    expect(calls.runDecisionCycle).toBe(1)
  })
})

describe('intelligence routes and the private token', () => {
  it('lets the worker token run the cycle on its service route only', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'demo', token: 'valid', useCases })
    const cycle = await post(app, '/dashboard/intelligence/cycle', { cadence: 'daily' })
    expect(cycle.status).toBe(200)
    expect(calls.runDecisionCycle).toBe(1)
    // Without the owner, the token cannot force a manual cycle (always a new episode).
    expect((await post(app, '/dashboard/intelligence/cycle', { cadence: 'manual' })).status).toBe(
      403
    )
    expect((await post(app, '/dashboard/intelligence/cycle', {})).status).toBe(403)
    expect(calls.runDecisionCycle).toBe(1)
    // The token is not an admin session: private reads stay on the demo.
    const view = await readView(await get(app, '/dashboard/intelligence/investments'))
    expect(view.mode).toBe('demo')
    expect(calls.getInvestmentsView).toBe(0)
    const response = await post(app, '/dashboard/intelligence/recommendations/r-1/response', {
      response: 'executed',
    })
    expect(response.status).toBe(403)
  })

  it('rejects an invalid token on the cycle route instead of falling back to the demo', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'demo', token: 'invalid', useCases })
    const cycle = await post(app, '/dashboard/intelligence/cycle', {})
    expect(cycle.status).toBe(401)
    expect(calls.runDecisionCycle).toBe(0)
  })
})

describe('demo decision content', () => {
  it('shows a regulatory exit, a concentration sale held back as not robust, and a cancelled de-risking', () => {
    const view = getDemoInvestmentsView()
    const all = [...view.general, ...view.accounts.flatMap(account => account.recommendations)]
    const move = all.find(rec => rec.action === 'MOVE')
    expect(move?.flash?.severity).toBe('critical')
    // Meta engine 2.0: the reduction's gain (≈ 43 €) falls to ≈ 19 € in the unfavourable
    // plausible case, under the 20 € minimum: an abstention that keeps the PMP-priced proposal.
    const held = all.find(rec => rec.action === 'ABSTAIN' && rec.instrument?.name === 'Action A')
    expect(held?.why.join(' ')).toContain('prix moyen pondéré')
    expect(held?.summary).toContain('Abstention')
    expect(all.some(rec => rec.action === 'REDUCE')).toBe(false)
    expect(view.withdrawn.map(item => item.action)).toEqual(
      expect.arrayContaining(['DE_RISK', 'REDUCE'])
    )
    expect(view.flash.open.some(item => item.flashClass === 'CANCEL')).toBe(true)
    // Both monthly REDUCE and MOVE were already flashed in September: no repeat.
    expect(view.flash.open.filter(item => item.flashClass === 'REGULATORY')).toHaveLength(1)
    expect(view.selfEvaluation.edgeStatus).toBe('NO_DEMONSTRATED_EDGE')
    expect(getDemoEpisodeList(1).items).toHaveLength(1)
  })
})

describe('instrument classification routes', () => {
  it('lists the demo instruments and refuses classification to visitors', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'demo', useCases })
    const body: unknown = await (await get(app, '/dashboard/intelligence/instruments')).json()
    const list = heldInstrumentListSchema.parse(body)
    expect(list.mode).toBe('demo')
    expect(list.items.some(item => item.assetClass === 'unclassified')).toBe(false)
    const refused = await post(
      app,
      '/dashboard/intelligence/instruments/demo:etf-world/classification',
      {
        assetClass: 'equity',
        isBroadIndex: true,
      }
    )
    expect(refused.status).toBe(403)
    expect(calls.classifyInstrument + calls.listHeldInstruments).toBe(0)
  })

  it('validates and records the owner classification', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'admin', useCases })
    const invalid = await post(app, '/dashboard/intelligence/instruments/isin:X/classification', {
      assetClass: 'gold',
      isBroadIndex: true,
    })
    expect(invalid.status).toBe(400)
    const created = await post(app, '/dashboard/intelligence/instruments/isin:X/classification', {
      assetClass: 'equity',
      isBroadIndex: true,
      peaEligible: true,
    })
    expect(created.status).toBe(201)
    const missing = await post(app, '/dashboard/intelligence/instruments/missing/classification', {
      assetClass: 'bond',
      isBroadIndex: true,
    })
    expect(missing.status).toBe(404)
    expect(calls.classifyInstrument).toBe(2)
  })
})

describe('decision settings routes', () => {
  const household = {
    essentialMonthlySpendEur: 2200,
    monthlyNetIncomeEur: 3600,
    incomeStability: 'stable',
    bufferMonthsOverride: null,
    riskTolerance: 'medium',
    maxDrawdownTolerance: 0.25,
    marginalTaxRate: 0.3,
    taxParts: 1,
    lepEligible: false,
  }
  const policy = {
    coreTargets: { equity: 0.8, bond: 0.2 },
    bands: { equity: 0.05, bond: 0.05 },
    singleLineCap: 0.07,
    singleLineBand: 0.01,
    cryptoCap: 0.05,
    satelliteCap: 0,
    minActionGainEur: 20,
    rationale: 'Profil long terme',
  }

  it('serves demo settings and refuses changes to visitors', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'demo', useCases })
    const body: unknown = await (await get(app, '/dashboard/intelligence/settings')).json()
    expect(decisionSettingsSchema.parse(body).mode).toBe('demo')
    expect((await post(app, '/dashboard/intelligence/settings/household', household)).status).toBe(
      403
    )
    expect((await post(app, '/dashboard/intelligence/settings/policy', policy)).status).toBe(403)
    expect(calls.getSettings + calls.declareHousehold + calls.approvePolicy).toBe(0)
  })

  it('validates the household profile and the policy before recording them', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'admin', useCases })
    expect(
      (
        await post(app, '/dashboard/intelligence/settings/household', {
          ...household,
          essentialMonthlySpendEur: -1,
        })
      ).status
    ).toBe(400)
    expect((await post(app, '/dashboard/intelligence/settings/household', household)).status).toBe(
      201
    )
    // Targets that do not sum to 1, or a satellite budget, are refused.
    expect(
      (
        await post(app, '/dashboard/intelligence/settings/policy', {
          ...policy,
          coreTargets: { equity: 0.9 },
        })
      ).status
    ).toBe(400)
    expect(
      (
        await post(app, '/dashboard/intelligence/settings/policy', {
          ...policy,
          satelliteCap: 0.05,
        })
      ).status
    ).toBe(400)
    expect((await post(app, '/dashboard/intelligence/settings/policy', policy)).status).toBe(201)
    expect([calls.declareHousehold, calls.approvePolicy]).toEqual([1, 1])
  })
})

describe('performance route', () => {
  it('serves an honest demo performance computed by the same test', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'demo', useCases })
    const body: unknown = await (await get(app, '/dashboard/intelligence/performance')).json()
    const view = performanceViewSchema.parse(body)
    expect(view.mode).toBe('demo')
    expect(view.forecasting[0]?.comparison.rounds).toBe(12)
    // Twelve months cannot demonstrate anything at α = 5 %.
    expect(view.edgeStatus).toBe('NO_DEMONSTRATED_EDGE')
    expect(calls.getPerformance).toBe(0)
  })

  it('reads the registries for the admin', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'admin', useCases })
    expect((await get(app, '/dashboard/intelligence/performance')).status).toBe(200)
    expect(calls.getPerformance).toBe(1)
  })
})

describe('research lab routes', () => {
  const hypothesis = {
    title: 'Taux du livret',
    statement: 'Le taux du livret baisse à la prochaine révision.',
    falsification: 'Le taux publié est égal ou supérieur au taux actuel.',
    probability: 0.6,
    resolvesOn: '2027-02-01',
    resolutionCriterion: 'Taux publié au Journal officiel à la révision de février.',
  }

  it('shows the demo lab and refuses changes to visitors', async () => {
    const { useCases } = createUseCases()
    const { lab, labCalls } = createLab()
    const app = createApp({ mode: 'demo', useCases, lab })
    const body: unknown = await (await get(app, '/dashboard/intelligence/lab')).json()
    const view = labViewSchema.parse(body)
    expect(view.isolation).toContain('n’influence aucune décision')
    expect((await post(app, '/dashboard/intelligence/lab/hypotheses', hypothesis)).status).toBe(403)
    expect(labCalls.getLab + labCalls.registerHypothesis).toBe(0)
  })

  it('validates hypotheses, refuses past dates and early resolutions', async () => {
    const { useCases } = createUseCases()
    const { lab, labCalls } = createLab()
    const app = createApp({ mode: 'admin', useCases, lab })
    expect(
      (await post(app, '/dashboard/intelligence/lab/hypotheses', { ...hypothesis, probability: 1 }))
        .status
    ).toBe(400)
    const past = await post(app, '/dashboard/intelligence/lab/hypotheses', {
      ...hypothesis,
      resolvesOn: '2026-01-01',
    })
    expect(past.status).toBe(400)
    // A past date has its own code, so the page can say why without guessing.
    expect(await past.json()).toMatchObject({ ok: false, code: 'DATE_NOT_IN_FUTURE' })
    expect((await post(app, '/dashboard/intelligence/lab/hypotheses', hypothesis)).status).toBe(201)
    const early = await post(app, '/dashboard/intelligence/lab/hypotheses/early/resolution', {
      occurred: true,
      evidence: 'Publication officielle',
    })
    expect(early.status).toBe(409)
    const resolved = await post(app, '/dashboard/intelligence/lab/hypotheses/h-1/resolution', {
      occurred: true,
      evidence: 'Publication officielle',
    })
    expect(resolved.status).toBe(200)
    expect(labCalls.registerHypothesis).toBe(2)
  })
})

describe('monthly report route', () => {
  it('reports the demo month with the previous month followed', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp({ mode: 'demo', useCases })
    const body: unknown = await (await get(app, '/dashboard/intelligence/report')).json()
    const report = monthlyReportSchema.parse(body)
    expect(report).toMatchObject({ month: '2026-10', status: 'ready', mode: 'demo' })
    expect(report.actions.some(action => action.action === 'MOVE')).toBe(true)
    // September's de-risking, its concentration sale (now an abstention) and its bond
    // contribution (now the first third of a staged plan) no longer apply.
    expect(report.withdrawn.map(item => item.recommendationId).sort()).toEqual([
      'demo-2026-09:CONTRIBUTE:demo-cto:demo:etf-bonds-eur:bond',
      'demo-2026-09:DE_RISK:demo-crypto:crypto:BTC',
      'demo-2026-09:REDUCE:demo-cto:demo:stock-a',
    ])
    expect(report.previousMonth).toMatchObject({ month: '2026-09', executed: 1 })
    expect(report.capital.changeSincePreviousEur).toBe(2_000)
    const empty = monthlyReportSchema.parse(
      await (await get(app, '/dashboard/intelligence/report?month=2025-01')).json()
    )
    expect(empty.status).toBe('no_episode')
    expect((await get(app, '/dashboard/intelligence/report?month=2025-1')).status).toBe(422)
    // Not a calendar month: rejected by validation (a 400 through the API error handler)
    // instead of reaching the report builder, which threw a RangeError (500).
    for (const month of ['2026-13', '2026-00', '2026-99']) {
      expect((await get(app, `/dashboard/intelligence/report?month=${month}`)).status).toBe(422)
    }
    expect(calls.getMonthlyReport).toBe(0)
  })
})

describe('narrative route', () => {
  it('is admin only and reports verification', async () => {
    const { useCases, calls } = createUseCases()
    expect(
      (
        await post(
          createApp({ mode: 'demo', useCases }),
          '/dashboard/intelligence/episodes/e-1/narrative',
          {}
        )
      ).status
    ).toBe(403)
    const app = createApp({ mode: 'admin', useCases })
    const created = await post(app, '/dashboard/intelligence/episodes/e-1/narrative', {})
    expect(created.status).toBe(201)
    expect(await created.json()).toMatchObject({
      verified: false,
      violations: ['contains a figure'],
    })
    expect((await post(app, '/dashboard/intelligence/episodes/missing/narrative', {})).status).toBe(
      404
    )
    expect(calls.writeNarrative).toBe(2)
  })
})
