import { styled } from '@finance-os/styled-system/jsx'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { prefetchRift, type RiftMuseum, riftQueries, useRiftScope } from '@/domains/rift/api'
import {
  eyebrow,
  targetLink,
  mono,
  QueryView,
  Section,
  SourceLine,
  Stat,
  StatRow,
  pageTitle,
} from '@/domains/rift/components/primitives'
import { fmtDay } from '@/domains/rift/format'

export const Route = createFileRoute('/_app/rift/records')({
  staticData: { domain: 'rift' },
  loader: ({ context }) => prefetchRift(context.queryClient, scope => [riftQueries.museum(scope)]),
  component: RecordsPage,
})

function RecordsPage() {
  const scope = useRiftScope()
  const museum = useQuery(riftQueries.museum(scope))
  return (
    <QueryView query={museum} label="Records">
      {data => <Records data={data} />}
    </QueryView>
  )
}

function Records({ data }: { data: RiftMuseum }) {
  return (
    <>
      <styled.header display="grid" gap="3">
        <h1 className={pageTitle}>Records</h1>
        <SourceLine provenance={data.provenance} source={data.source} />
      </styled.header>

      <Section id="rift-year" title={`Du ${fmtDay(data.year.from)} au ${fmtDay(data.year.to)}`}>
        <StatRow>
          <Stat label="Parties" value={data.year.games} detail={`${data.year.wins} victoires`} />
          <Stat label="Heures" value={data.year.hours} />
          <Stat label="Champions" value={data.year.championsPlayed} />
          <Stat label="Série de victoires" value={data.year.longestWinStreak.length} />
        </StatRow>
      </Section>

      <Section id="rift-records" title="Records">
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
                className={targetLink}
              >
                {fmtDay(record.startedAt)}
              </Link>
            </styled.li>
          ))}
        </styled.ul>
      </Section>
    </>
  )
}
