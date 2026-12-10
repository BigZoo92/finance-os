import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button } from '@finance-os/ui/components'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useRef } from 'react'
import { prefetchRift, type RiftMuseum, riftQueries, useRiftScope } from '@/domains/rift/api'
import { Sparkline } from '@/domains/rift/components/charts'
import {
  Disclaimer,
  eyebrow,
  linkStyle,
  mono,
  QueryView,
  Section,
  SourceLine,
  Stat,
  StatRow,
} from '@/domains/rift/components/primitives'
import { CLAIM_KIND_FR, fmtDay, fmtPct } from '@/domains/rift/format'

export const Route = createFileRoute('/_app/rift/musee')({
  staticData: { domain: 'rift' },
  loader: ({ context }) => prefetchRift(context.queryClient, scope => [riftQueries.museum(scope)]),
  component: MuseumPage,
})

function MuseumPage() {
  const scope = useRiftScope()
  const museum = useQuery(riftQueries.museum(scope))
  return (
    <QueryView query={museum} label="Musée">
      {data => <Museum data={data} />}
    </QueryView>
  )
}

/** Data Sculpture Studio: export the monthly record as a standalone SVG print (no external asset). */
function SculptureStudio({ data }: { data: RiftMuseum }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const months = data.year.months
  const size = 320
  const center = size / 2
  const maxGames = Math.max(1, ...months.map(month => month.games))
  const download = () => {
    const svg = svgRef.current
    if (!svg) return
    const clone = svg.cloneNode(true) as SVGSVGElement
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    // Resolve token variables so the file renders outside the app.
    const style = getComputedStyle(svg)
    let markup = new XMLSerializer().serializeToString(clone)
    markup = markup.replace(
      /var\((--[a-z0-9-]+)\)/g,
      (_, name: string) => style.getPropertyValue(name).trim() || '#888888'
    )
    const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'rift-os-sculpture.svg'
    link.click()
    URL.revokeObjectURL(url)
  }
  return (
    <styled.div display="grid" gap="3" justifyItems="start">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${size} ${size}`}
        className={css({ w: 'full', maxW: '80', h: 'auto' })}
        role="img"
        aria-label="Sculpture des mois : un pétale par mois, longueur égale au nombre de parties, intensité égale au taux de victoire"
      >
        <title>Sculpture des mois joués</title>
        <rect width={size} height={size} fill="var(--colors-surface-1)" />
        {months.map((month, index) => {
          const angle = (index / Math.max(1, months.length)) * Math.PI * 2 - Math.PI / 2
          const length = 30 + (month.games / maxGames) * 110
          const x = center + Math.cos(angle) * length
          const y = center + Math.sin(angle) * length
          return (
            <g key={month.month}>
              <line
                x1={center}
                y1={center}
                x2={x}
                y2={y}
                stroke="var(--colors-domain-accent)"
                strokeOpacity={0.25 + (month.wins / Math.max(1, month.games)) * 0.75}
                strokeWidth="10"
                strokeLinecap="round"
              />
              <text
                x={center + Math.cos(angle) * (length + 18)}
                y={center + Math.sin(angle) * (length + 18) + 4}
                textAnchor="middle"
                fontSize="10"
                fill="var(--colors-muted-foreground)"
              >
                {month.month.slice(5)}
              </text>
            </g>
          )
        })}
        <circle cx={center} cy={center} r="18" fill="var(--colors-foreground)" />
      </svg>
      <Button type="button" size="sm" variant="outline" onClick={download}>
        Exporter en SVG
      </Button>
    </styled.div>
  )
}

function Museum({ data }: { data: RiftMuseum }) {
  return (
    <>
      <styled.header display="grid" gap="3">
        <span className={eyebrow}>Musée</span>
        <styled.h1 textStyle="3xl" fontWeight="semibold" letterSpacing="tight">
          Year in the Rift
        </styled.h1>
        <SourceLine provenance={data.provenance} source={data.source} />
      </styled.header>

      <Section
        id="rift-year"
        title={`Du ${fmtDay(data.year.from)} au ${fmtDay(data.year.to)}`}
        kicker="Faits réels du jeu de données"
      >
        <StatRow>
          <Stat label="Parties" value={data.year.games} detail={`${data.year.wins} victoires`} />
          <Stat label="Heures" value={data.year.hours} />
          <Stat label="Champions" value={data.year.championsPlayed} />
          <Stat label="Série de victoires" value={data.year.longestWinStreak.length} />
        </StatRow>
        <Sparkline
          values={data.year.months.map(month => month.wins / Math.max(1, month.games))}
          label="Taux de victoire par mois"
        />
        <styled.p textStyle="xs" color="muted.foreground" className={mono}>
          {data.year.months
            .map(
              month =>
                `${month.month} : ${fmtPct(month.wins / Math.max(1, month.games))} sur ${month.games}`
            )
            .join(', ')}
        </styled.p>
      </Section>

      <Section id="rift-records" title="Records" kicker="Chaque record ouvre sa partie">
        <styled.ul
          display="grid"
          gap="3"
          gridTemplateColumns={{
            base: '1fr',
            md: 'repeat(2, minmax(0, 1fr))',
            xl: 'repeat(4, minmax(0, 1fr))',
          }}
        >
          {data.records.map(record => (
            <styled.li
              key={record.id}
              display="grid"
              gap="1"
              borderWidth="1px"
              borderColor="border/60"
              rounded="surface"
              p="4"
            >
              <span className={eyebrow}>{record.label}</span>
              <styled.span textStyle="lg" fontWeight="semibold" className={mono}>
                {record.value}
              </styled.span>
              <Link
                to="/rift/parties/$matchId"
                params={{ matchId: record.matchId }}
                className={linkStyle}
              >
                {fmtDay(record.startedAt)}
              </Link>
            </styled.li>
          ))}
        </styled.ul>
      </Section>

      <styled.div display="grid" gap="8" gridTemplateColumns={{ base: '1fr', lg: '1fr 1fr' }}>
        <Section id="rift-memories" title="Data Memories" kicker="Jalons réels">
          <styled.ol display="grid" gap="2" maxH="96" overflowY="auto">
            {data.memories.map(memory => (
              <styled.li
                key={memory.id}
                display="grid"
                gridTemplateColumns="5rem 1fr"
                gap="2"
                textStyle="sm"
              >
                <span className={mono}>{fmtDay(memory.startedAt)}</span>
                <Link
                  to="/rift/parties/$matchId"
                  params={{ matchId: memory.matchId }}
                  className={linkStyle}
                >
                  {memory.label}
                </Link>
              </styled.li>
            ))}
          </styled.ol>
        </Section>
        <Section
          id="rift-sculpture-studio"
          title="Data Sculpture Studio"
          kicker="Une œuvre tirée de vos mois"
        >
          <SculptureStudio data={data} />
        </Section>
      </styled.div>

      <Section
        id="rift-documentary"
        title="Documentaire personnel"
        kicker="Storyteller déterministe, aucun clip inventé"
      >
        <Disclaimer>
          Récit généré à partir des faits du jeu de données, sans modèle de langage (
          {data.storyteller.llm === 'disabled' ? 'IA désactivée' : 'IA propriétaire'}). Chaque
          phrase indique sa nature et sa preuve.
        </Disclaimer>
        <styled.ol display="grid" gap="5">
          {data.documentary.map(chapter => (
            <styled.li key={chapter.patch} display="grid" gap="1">
              <styled.h3 fontWeight="medium">{chapter.title}</styled.h3>
              {chapter.sentences.map(sentence => (
                <styled.p key={sentence.text} textStyle="sm">
                  {sentence.text}{' '}
                  <styled.span textStyle="xs" color="muted.foreground">
                    ({CLAIM_KIND_FR[sentence.kind].toLowerCase()}, {sentence.evidence.length} preuve
                    {sentence.evidence.length > 1 ? 's' : ''})
                  </styled.span>
                </styled.p>
              ))}
            </styled.li>
          ))}
        </styled.ol>
      </Section>
    </>
  )
}
