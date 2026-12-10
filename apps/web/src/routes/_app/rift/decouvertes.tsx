import { COACH_QUESTIONS, type CoachQuestionId } from '@finance-os/rift/analytics'
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, Button, SegmentedControl } from '@finance-os/ui/components'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import {
  ownerMutations,
  prefetchRift,
  type RiftDiscoveries,
  riftKeys,
  riftQueries,
  useRiftScope,
} from '@/domains/rift/api'
import {
  ClaimList,
  ContinuityLinks,
  Disclaimer,
  eyebrow,
  mono,
  QueryView,
  SampleNote,
  Section,
  SourceLine,
  srOnly,
  table,
  tableWrap,
  ToggleButton,
} from '@/domains/rift/components/primitives'
import { fmtDec, fmtPct, fmtPoints } from '@/domains/rift/format'
import { continuityLinks } from '@/domains/rift/view-models'

type Search = { question?: CoachQuestionId | undefined; championId?: number | undefined }

export const Route = createFileRoute('/_app/rift/decouvertes')({
  staticData: { domain: 'rift' },
  validateSearch: (search: Record<string, unknown>): Search => {
    const result: Search = {}
    const question = COACH_QUESTIONS.find(item => item.id === search.question)
    if (question) result.question = question.id
    const championId = Number(search.championId)
    if (Number.isSafeInteger(championId) && championId > 0) result.championId = championId
    return result
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) =>
    prefetchRift(context.queryClient, scope => [
      riftQueries.discoveries(scope),
      riftQueries.coach(scope, deps.question ?? 'improvement-axes', deps.championId),
      riftQueries.overview(scope),
    ]),
  component: DiscoveriesPage,
})

const CATEGORY_FR = {
  pattern: 'Patterns',
  patch: 'Patchs',
  meta: 'Méta',
  progress: 'Progression',
} as const
type Category = keyof typeof CATEGORY_FR

function DiscoveriesPage() {
  const scope = useRiftScope()
  const discoveries = useQuery(riftQueries.discoveries(scope))
  return (
    <QueryView query={discoveries} label="Découvertes">
      {data => <Discoveries data={data} />}
    </QueryView>
  )
}

function Discoveries({ data }: { data: RiftDiscoveries }) {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const queryClient = useQueryClient()
  const scope = useRiftScope()
  const isOwner = scope === 'owner'
  const overview = useQuery(riftQueries.overview(scope))
  const question = search.question ?? 'improvement-axes'
  const coach = useQuery(riftQueries.coach(scope, question, search.championId))
  const [muted, setMuted] = useState<Category[]>(data.preferences.mutedCategories)
  const [minStrength, setMinStrength] = useState(data.preferences.minStrength)
  const savePreferences = useMutation({
    ...ownerMutations.preferences(),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: riftKeys.discoveries(scope) }),
  })
  const order = { low: 0, medium: 1, high: 2 } as const
  const insights = data.insights.filter(
    insight => !muted.includes(insight.category) && order[insight.strength] >= order[minStrength]
  )
  const needsChampion = COACH_QUESTIONS.find(item => item.id === question)?.needsChampion ?? false

  return (
    <>
      <styled.header display="grid" gap="3">
        <span className={eyebrow}>Découvertes</span>
        <styled.h1 textStyle="3xl" fontWeight="semibold" letterSpacing="tight">
          Pattern Room et Coach Studio
        </styled.h1>
        <SourceLine provenance={data.provenance} source={data.source} />
      </styled.header>

      <Section
        id="rift-insights-controls"
        title="Découvertes proactives"
        kicker="Vous choisissez ce qui s’affiche"
      >
        <styled.div display="flex" flexWrap="wrap" gap="2" alignItems="center">
          {(Object.keys(CATEGORY_FR) as Category[]).map(category => (
            <ToggleButton
              key={category}
              pressed={!muted.includes(category)}
              onClick={() =>
                setMuted(current =>
                  current.includes(category)
                    ? current.filter(item => item !== category)
                    : [...current, category]
                )
              }
            >
              {CATEGORY_FR[category]}
            </ToggleButton>
          ))}
          <SegmentedControl
            aria-label="Force minimale"
            size="sm"
            value={minStrength}
            onChange={setMinStrength}
            options={[
              { value: 'low', label: 'Tout' },
              { value: 'medium', label: 'Moyen et fort' },
              { value: 'high', label: 'Fort' },
            ]}
          />
          {isOwner ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={savePreferences.isPending}
              onClick={() => savePreferences.mutate({ mutedCategories: muted, minStrength })}
            >
              Enregistrer comme préférence
            </Button>
          ) : null}
          <styled.span role="status" textStyle="xs" color="muted.foreground">
            {savePreferences.isSuccess
              ? 'Préférences enregistrées'
              : savePreferences.isError
                ? 'Échec de l’enregistrement'
                : `${insights.length} sur ${data.allInsightsCount}`}
          </styled.span>
        </styled.div>
        <styled.ul
          display="grid"
          gap="5"
          gridTemplateColumns={{ base: '1fr', md: 'repeat(2, minmax(0, 1fr))' }}
        >
          {insights.map(insight => (
            <styled.li
              key={insight.id}
              display="grid"
              gap="2"
              borderLeftWidth="2px"
              borderColor="domain.accent/50"
              pl="4"
            >
              <styled.div display="flex" gap="2" alignItems="center">
                <styled.p fontWeight="medium">{insight.title}</styled.p>
                <Badge variant="outline">{CATEGORY_FR[insight.category]}</Badge>
              </styled.div>
              <styled.p textStyle="sm" color="muted.foreground">
                {insight.body}
              </styled.p>
              <SampleNote n={insight.n} />
              <ContinuityLinks
                {...continuityLinks({
                  matchIds: insight.evidenceMatchIds,
                  replayMatchId: insight.links.replayMatchId,
                  coachQuestion: insight.links.coachQuestion,
                  questMetric: insight.links.questMetric,
                })}
              />
            </styled.li>
          ))}
        </styled.ul>
      </Section>

      <Section
        id="rift-pattern-room"
        title="Pattern Room"
        kicker={`${data.patterns.tests} hypothèses testées, FDR ${fmtPct(data.patterns.fdr)}`}
      >
        <div className={tableWrap}>
          <table className={table}>
            <caption className={srOnly}>Patterns testés</caption>
            <thead>
              <tr>
                <th scope="col">Hypothèse</th>
                <th scope="col">Statut</th>
                <th scope="col" data-num="">
                  Groupe
                </th>
                <th scope="col" data-num="">
                  Reste
                </th>
                <th scope="col" data-num="">
                  Effet
                </th>
                <th scope="col">IC 95 %</th>
                <th scope="col" data-num="">
                  h
                </th>
                <th scope="col" data-num="">
                  q
                </th>
              </tr>
            </thead>
            <tbody>
              {data.patterns.patterns.map(pattern => (
                <tr key={pattern.id}>
                  <td>
                    {pattern.label}
                    <styled.span display="block" textStyle="xs" color="muted.foreground">
                      {pattern.groupLabel} contre {pattern.restLabel.toLowerCase()}
                    </styled.span>
                  </td>
                  <td>
                    {pattern.comparison.status !== 'ok' ? (
                      <Badge variant="warning">Échantillon insuffisant</Badge>
                    ) : pattern.detected ? (
                      <Badge variant="positive">Détecté</Badge>
                    ) : (
                      <Badge variant="outline">Non détecté</Badge>
                    )}
                  </td>
                  <td data-num="">
                    {fmtPct(pattern.comparison.p1)} ({pattern.comparison.n1})
                  </td>
                  <td data-num="">
                    {fmtPct(pattern.comparison.p2)} ({pattern.comparison.n2})
                  </td>
                  <td data-num="">{fmtPoints(pattern.comparison.difference)}</td>
                  <td>
                    <styled.span textStyle="xs" className={mono}>
                      {fmtPoints(pattern.comparison.interval.low)} à{' '}
                      {fmtPoints(pattern.comparison.interval.high)}
                    </styled.span>
                  </td>
                  <td data-num="">{fmtDec(pattern.comparison.effectSize)}</td>
                  <td data-num="">{fmtDec(pattern.qValue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Disclaimer>
          {data.patterns.method} {data.patterns.limits.join(' ')}
        </Disclaimer>
      </Section>

      <Section
        id="rift-coach"
        title="Coach Studio"
        kicker="Réponses déterministes, preuves d’abord, sans IA"
      >
        <styled.form
          display="flex"
          flexWrap="wrap"
          gap="3"
          alignItems="end"
          onSubmit={event => event.preventDefault()}
        >
          <styled.label display="grid" gap="1" textStyle="xs">
            Question
            <select
              value={question}
              onChange={event =>
                void navigate({
                  search: previous => ({
                    ...previous,
                    question: event.target.value as CoachQuestionId,
                  }),
                })
              }
            >
              {COACH_QUESTIONS.map(item => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </styled.label>
          {needsChampion ? (
            <styled.label display="grid" gap="1" textStyle="xs">
              Champion
              <select
                value={search.championId ?? ''}
                onChange={event =>
                  void navigate({
                    search: previous => ({
                      ...previous,
                      championId: event.target.value ? Number(event.target.value) : undefined,
                    }),
                  })
                }
              >
                <option value="">Choisir</option>
                {overview.data?.topChampions.map(champion => (
                  <option key={champion.championId} value={champion.championId}>
                    {champion.name}
                  </option>
                ))}
              </select>
            </styled.label>
          ) : null}
        </styled.form>
        <QueryView query={coach} label="Coach">
          {result => (
            <styled.div display="grid" gap="4" aria-live="polite">
              <styled.p textStyle="lg" fontWeight="medium">
                {result.answer.summary}
              </styled.p>
              <ClaimList claims={result.answer.claims} />
              <Disclaimer>{result.answer.limits.join(' ')}</Disclaimer>
              {result.answer.suggestedQuestMetric ? (
                <ContinuityLinks
                  {...continuityLinks({
                    matchIds: result.answer.claims.flatMap(claim => claim.evidenceIds),
                    coachQuestion: question,
                    questMetric: result.answer.suggestedQuestMetric,
                  })}
                />
              ) : null}
            </styled.div>
          )}
        </QueryView>
      </Section>
    </>
  )
}
