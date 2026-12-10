import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { token } from '@finance-os/styled-system/tokens'
import { Badge } from '@finance-os/ui/components'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { prefetchRift, type RiftProgression, riftQueries, useRiftScope } from '@/domains/rift/api'
import {
  Disclaimer,
  eyebrow,
  linkStyle,
  mono,
  QueryView,
  SampleNote,
  Section,
  SourceLine,
} from '@/domains/rift/components/primitives'
import { fmtDec, fmtPct } from '@/domains/rift/format'

type Search = { metric?: string | undefined }

export const Route = createFileRoute('/_app/rift/progression')({
  staticData: { domain: 'rift' },
  validateSearch: (search: Record<string, unknown>): Search =>
    typeof search.metric === 'string' && /^[a-zA-Z0-9]{2,30}$/.test(search.metric)
      ? { metric: search.metric }
      : {},
  loader: ({ context }) =>
    prefetchRift(context.queryClient, scope => [riftQueries.progression(scope)]),
  component: ProgressionPage,
})

const STATUS_FR = { active: 'En cours', completed: 'Réussie', failed: 'Manquée' } as const
const DIFFICULTY_FR = { easy: 'Facile', medium: 'Moyenne', hard: 'Difficile' } as const

function ProgressionPage() {
  const scope = useRiftScope()
  const progression = useQuery(riftQueries.progression(scope))
  return (
    <QueryView query={progression} label="Progression">
      {data => <Progression data={data} />}
    </QueryView>
  )
}

const TREE_LAYOUT: Record<string, { x: number; y: number }> = {
  farm: { x: 80, y: 220 },
  survival: { x: 320, y: 220 },
  lane: { x: 80, y: 130 },
  vision: { x: 260, y: 130 },
  teamfight: { x: 400, y: 130 },
  damage: { x: 80, y: 40 },
  objectives: { x: 330, y: 40 },
  tempo: { x: 205, y: 40 },
}

function Progression({ data }: { data: RiftProgression }) {
  const { metric } = Route.useSearch()
  const quests = data.quests.quests
  const tree = data.masteryTree
  const width = 480
  const height = 260
  return (
    <>
      <styled.header display="grid" gap="3">
        <span className={eyebrow}>Progression</span>
        <styled.h1 textStyle="3xl" fontWeight="semibold" letterSpacing="tight">
          Quêtes et arbre de maîtrise
        </styled.h1>
        <SourceLine provenance={data.provenance} source={data.source} />
      </styled.header>

      <Section
        id="rift-quests"
        title="Quêtes"
        kicker="Mesurables, difficulté adaptée à vos 30 dernières parties"
      >
        {data.quests.status !== 'ok' ? (
          <SampleNote n={0} status="insufficient-sample" />
        ) : (
          <styled.ul
            display="grid"
            gap="4"
            gridTemplateColumns={{ base: '1fr', md: 'repeat(3, minmax(0, 1fr))' }}
          >
            {quests.map(quest => (
              <styled.li
                key={quest.id}
                display="grid"
                gap="2"
                borderWidth="1px"
                borderColor={quest.metricId === metric ? 'domain.accent' : 'border/60'}
                rounded="surface"
                p="4"
              >
                <styled.div display="flex" gap="2" flexWrap="wrap">
                  <Badge
                    variant={
                      quest.progress.status === 'completed'
                        ? 'positive'
                        : quest.progress.status === 'failed'
                          ? 'warning'
                          : 'outline'
                    }
                  >
                    {STATUS_FR[quest.progress.status]}
                  </Badge>
                  <Badge variant="outline">{DIFFICULTY_FR[quest.difficulty]}</Badge>
                </styled.div>
                <styled.p fontWeight="medium">{quest.title}</styled.p>
                <styled.p textStyle="sm" color="muted.foreground">
                  {quest.description}
                </styled.p>
                <styled.div
                  h="1.5"
                  rounded="full"
                  bg="border"
                  position="relative"
                  overflow="hidden"
                  role="img"
                  aria-label={`${quest.progress.met} sur ${quest.progress.required} requis`}
                >
                  <styled.div
                    position="absolute"
                    insetY="0"
                    left="0"
                    w="full"
                    bg="domain.accent"
                    transformOrigin="left"
                    style={{
                      transform: `scaleX(${Math.min(1, quest.progress.met / quest.progress.required)})`,
                    }}
                  />
                </styled.div>
                <styled.p textStyle="xs" className={mono}>
                  {quest.progress.met} sur {quest.progress.required} requis, {quest.progress.played}{' '}
                  parties jouées, base {fmtDec(quest.baseline)}
                </styled.p>
                {quest.evidenceMatchIds.length > 0 ? (
                  <Link
                    to="/rift/parties/$matchId"
                    params={{
                      matchId: quest.evidenceMatchIds[quest.evidenceMatchIds.length - 1] as string,
                    }}
                    className={linkStyle}
                  >
                    Dernière partie évaluée
                  </Link>
                ) : null}
              </styled.li>
            ))}
          </styled.ul>
        )}
      </Section>

      <Section id="rift-mastery-tree" title="Arbre de maîtrise personnel" kicker="Non officiel">
        <styled.div display="grid" gap="5" gridTemplateColumns={{ base: '1fr', lg: '1.2fr 1fr' }}>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className={css({ w: 'full', h: 'auto' })}
            role="img"
            aria-label="Arbre de maîtrise et constellation des quêtes"
          >
            <title>Arbre de maîtrise, les quêtes en cours brillent sur leur branche</title>
            {tree.nodes.flatMap(node =>
              node.requires.map(required => {
                const from = TREE_LAYOUT[required]
                const to = TREE_LAYOUT[node.id]
                if (!from || !to) return null
                return (
                  <line
                    key={`${required}-${node.id}`}
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    stroke={token('colors.border')}
                    strokeWidth="1.5"
                    strokeDasharray={node.unlocked ? undefined : '4 4'}
                  />
                )
              })
            )}
            {tree.nodes.map(node => {
              const position = TREE_LAYOUT[node.id] ?? { x: 0, y: 0 }
              const quest = quests.find(item => item.metricId === node.metricId)
              return (
                <g key={node.id}>
                  {Array.from({ length: 5 }, (_, level) => (
                    <circle
                      key={level}
                      cx={position.x}
                      cy={position.y}
                      r={10 + level * 4}
                      fill="none"
                      stroke={
                        level < node.level ? token('colors.domain.accent') : token('colors.border')
                      }
                      strokeWidth={level < node.level ? 2 : 1}
                      strokeOpacity={level < node.level ? 1 : 0.5}
                    />
                  ))}
                  {quest ? (
                    <circle
                      cx={position.x}
                      cy={position.y}
                      r="5"
                      fill={token('colors.domain.accent')}
                    />
                  ) : null}
                  <text
                    x={position.x}
                    y={position.y + 40}
                    textAnchor="middle"
                    fontSize="11"
                    fill={token('colors.foreground')}
                  >
                    {node.label} {node.level}/5
                  </text>
                  <title>{`${node.label} : niveau ${node.level}, percentile ${fmtPct(node.percentile)}, n = ${node.n}${quest ? ', quête en cours' : ''}`}</title>
                </g>
              )
            })}
          </svg>
          <styled.ul display="grid" gap="2" textStyle="sm">
            {tree.nodes.map(node => (
              <styled.li key={node.id} display="grid" gridTemplateColumns="8rem 3rem 1fr" gap="2">
                <span>{node.label}</span>
                <span className={mono}>{node.level}/5</span>
                <styled.span color="muted.foreground" textStyle="xs">
                  percentile {fmtPct(node.percentile)}, n = {node.n}
                  {node.unlocked ? '' : ', prérequis au niveau 2 manquants'}
                </styled.span>
              </styled.li>
            ))}
          </styled.ul>
        </styled.div>
        <Disclaimer>
          {tree.method} {tree.disclaimer}
        </Disclaimer>
      </Section>
    </>
  )
}
