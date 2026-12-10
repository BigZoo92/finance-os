import { css } from '@finance-os/styled-system/css'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { chessQueries } from '@/domains/chess/api'
import { LabSection, tableClass } from '@/domains/chess/components'
import { DnaExplorer } from '@/domains/chess/dna-explorer'
import { Disclosure, DotCompare } from '@/domains/chess/essentials'
import { ChessFrame } from '@/domains/chess/frame'
import {
  COLOR_LABELS,
  OUTCOME_LABELS,
  TIME_CLASS_LABELS,
  validateChessSearch,
} from '@/domains/chess/search'
import { Section } from '@/domains/chess/use-section'
import { formatNumber } from '@/domains/chess/view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/chess/identite')({
  staticData: { domain: 'chess' },
  validateSearch: validateChessSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) =>
    prefetchPanelQuery(context.queryClient, chessQueries.identity(deps)),
  component: IdentityPage,
})

function IdentityPage() {
  const search = Route.useSearch()
  const identity = useQuery(chessQueries.identity(search))
  return (
    <ChessFrame
      heading="Identité"
      provenance={identity.data?.provenance ?? null}
      filters={{ to: '/chess/identite' }}
    >
      <Section options={chessQueries.identity(search)}>
        {data => (
          <>
            <DnaExplorer data={data} />
            <div
              className={css({
                display: 'grid',
                gap: '2',
                py: '4',
                borderTopWidth: '1px',
                borderColor: 'border/40',
              })}
            >
              <h2 className={css({ fontSize: '3xl', lineHeight: '1.1', fontWeight: 'medium' })}>
                {data.archetype?.name ?? 'Pas encore d’archétype'}
              </h2>
              <p className={css({ color: 'muted.foreground', maxW: '60ch' })}>
                {data.archetype?.description ?? 'Il faut au moins cinq parties analysées.'}
              </p>
            </div>
            <Disclosure summary="Toutes les dimensions">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Dimension</th>
                    <th>Valeur</th>
                    <th>n</th>
                    <th>Formule</th>
                    <th>Limites</th>
                  </tr>
                </thead>
                <tbody>
                  {data.dimensions.map(d => (
                    <tr key={d.id}>
                      <td>{d.label}</td>
                      <td data-num="">{formatNumber(d.value, 0)}</td>
                      <td data-num="">{d.n}</td>
                      <td className={css({ color: 'muted.foreground', textStyle: 'xs' })}>
                        {d.formula}
                      </td>
                      <td className={css({ color: 'muted.foreground', textStyle: 'xs' })}>
                        {d.limits}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className={css({ textStyle: 'xs', color: 'muted.foreground' })}>
                Portrait descriptif des parties passées, pas un jugement.
              </p>
            </Disclosure>
            <div
              className={css({
                display: 'grid',
                gridTemplateColumns: { base: '1fr', md: 'repeat(3, 1fr)' },
                gap: '8',
              })}
            >
              {(['color', 'timeClass', 'outcome'] as const).map(key => (
                <LabSection
                  key={key}
                  title={
                    key === 'color'
                      ? 'Blancs et Noirs'
                      : key === 'timeClass'
                        ? 'Cadences'
                        : 'Gains et pertes'
                  }
                >
                  <DotCompare
                    rows={data.comparisons[key].map(row => ({
                      label:
                        (key === 'color'
                          ? COLOR_LABELS
                          : key === 'timeClass'
                            ? TIME_CLASS_LABELS
                            : OUTCOME_LABELS)[row.key] ?? row.key,
                      value: row.accuracy,
                      n: row.games,
                    }))}
                  />
                </LabSection>
              ))}
            </div>
          </>
        )}
      </Section>
    </ChessFrame>
  )
}
