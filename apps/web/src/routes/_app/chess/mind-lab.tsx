import { css } from '@finance-os/styled-system/css'
import { Button } from '@finance-os/ui/components'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { chessMutations, chessQueries } from '@/domains/chess/api'
import { Bars, LabSection, Reading, readingsRow } from '@/domains/chess/components'
import {
  Disclosure,
  DotCompare,
  InsufficientSample,
  KeyFigure,
  MIN_SAMPLE,
} from '@/domains/chess/essentials'
import { ChessFrame } from '@/domains/chess/frame'
import { LandscapeExplorer } from '@/domains/chess/landscape-explorer'
import { TerrainMap } from '@/domains/chess/sculpture'
import { validateChessSearch } from '@/domains/chess/search'
import { Section, useIsOwner } from '@/domains/chess/use-section'
import { formatNumber, formatPercent, formatSigned } from '@/domains/chess/view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/chess/mind-lab')({
  staticData: { domain: 'chess' },
  validateSearch: validateChessSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) =>
    Promise.all([
      prefetchPanelQuery(context.queryClient, chessQueries.mind(deps)),
      prefetchPanelQuery(context.queryClient, chessQueries.space(deps)),
    ]),
  component: MindLabPage,
})

function MindLabPage() {
  const search = Route.useSearch()
  const mind = useQuery(chessQueries.mind(search))
  const isOwner = useIsOwner()
  return (
    <ChessFrame
      heading="Mind Lab"
      provenance={mind.data?.provenance ?? null}
      filters={{ to: '/chess/mind-lab' }}
    >
      <Section options={chessQueries.mind(search)}>
        {data => (
          <>
            <KeyFigure
              label="Précision après une défaite"
              value={
                data.tilt.comparison && data.tilt.comparison.nA >= MIN_SAMPLE ? (
                  formatSigned(data.tilt.comparison.difference, 1)
                ) : (
                  <InsufficientSample />
                )
              }
              detail={
                data.tilt.comparison && data.tilt.comparison.nA >= MIN_SAMPLE
                  ? `points contre les autres parties, n ${data.tilt.comparison.nA}`
                  : undefined
              }
            />
            <LabSection
              title="Endurance dans la session"
              note="Précision moyenne selon le rang de la partie dans la session. Trait : intervalle à 95 % par bootstrap des sessions."
            >
              <DotCompare
                rows={data.endurance.map(row => ({
                  label:
                    row.indexInSession === 4 ? '5e et plus' : `${row.indexInSession + 1}e partie`,
                  value: row.accuracy,
                  n: row.n,
                  interval: row.interval,
                }))}
              />
            </LabSection>
          </>
        )}
      </Section>
      <Section options={chessQueries.space(search)}>
        {space => (
          <LabSection
            title="Paysage du tilt"
            note="Une case par période et par rang dans la session. Corrélations descriptives, pas un diagnostic."
          >
            <LandscapeExplorer landscape={space.landscape} />
          </LabSection>
        )}
      </Section>
      <Section options={chessQueries.mind(search)}>
        {data => (
          <Disclosure summary="Plus de mesures">
            <p className={css({ textStyle: 'xs', color: 'muted.foreground' })}>{data.disclaimer}</p>
            <div className={readingsRow}>
              <Reading
                label="Risque de tilt"
                value={formatNumber(data.tilt.riskIndex, 0)}
                hint="50 = aucun écart"
              />
              <Reading
                label="Après une gaffe"
                value={formatNumber(data.resilience.afterBlunder)}
                hint={`base ${formatNumber(data.resilience.baseline)}, ${data.resilience.n} coups`}
              />
            </div>
            <div
              className={css({
                display: 'grid',
                gridTemplateColumns: { base: '1fr', md: '1fr 1fr' },
                gap: '8',
              })}
            >
              <LabSection
                title="Vitesse et qualité"
                note="Part de la pendule restante consacrée au coup contre perte d’espérance."
              >
                <Bars
                  rows={data.speedVsQuality.map(bin => ({
                    label: bin.label,
                    value: bin.meanLoss,
                    display: formatPercent(bin.meanLoss, 1),
                    n: bin.n,
                  }))}
                />
              </LabSection>
              <LabSection title="Risque selon la situation">
                <Bars
                  rows={data.risk.map(row => ({
                    label: row.label,
                    value: row.meanLoss,
                    display: formatPercent(row.meanLoss, 1),
                    n: row.n,
                  }))}
                />
              </LabSection>
              <LabSection
                title="Rythme circadien"
                note="Précision brute puis ajustée sur la cadence. Heures UTC."
              >
                <DotCompare
                  rows={data.circadian.map(row => ({
                    label: row.label,
                    value: row.adjustedAccuracy,
                    n: row.n,
                  }))}
                />
              </LabSection>
            </div>
          </Disclosure>
        )}
      </Section>
      <Section options={chessQueries.space(search)}>
        {space => (
          <Disclosure summary="Tilt par rang et série">
            <TerrainMap cells={space.terrain} />
            <p className={css({ textStyle: 'xs', color: 'muted.foreground' })}>
              Nombre de parties par case, teinte selon la perte moyenne par coup.
            </p>
          </Disclosure>
        )}
      </Section>
      {isOwner ? <Journal /> : null}
    </ChessFrame>
  )
}

function Journal() {
  const queryClient = useQueryClient()
  const journal = useQuery(chessQueries.ownerJournal())
  const [note, setNote] = useState('')
  const add = useMutation({
    mutationFn: () =>
      chessMutations.addJournal({
        entryDate: new Date().toISOString().slice(0, 10),
        gameId: null,
        note,
        tags: [],
      }),
    onSuccess: () => {
      setNote('')
      void queryClient.invalidateQueries({ queryKey: chessQueries.ownerJournal().queryKey })
    },
  })
  return (
    <LabSection title="Journal privé" note="Visible par le propriétaire uniquement. Jamais publié.">
      <form
        className={css({ display: 'grid', gap: '2', maxW: '2xl' })}
        onSubmit={event => {
          event.preventDefault()
          if (note.trim()) add.mutate()
        }}
      >
        <label className={css({ textStyle: 'sm' })} htmlFor="chess-journal-note">
          Note du jour
        </label>
        <textarea
          id="chess-journal-note"
          value={note}
          onChange={event => setNote(event.target.value)}
          rows={3}
          maxLength={4000}
          className={css({
            bg: 'surface.1',
            borderWidth: '1px',
            borderColor: 'border',
            rounded: 'control',
            p: '2',
          })}
        />
        <Button type="submit" size="sm" disabled={add.isPending || note.trim().length === 0}>
          Ajouter
        </Button>
      </form>
      <ul className={css({ display: 'grid', gap: '2', textStyle: 'sm' })}>
        {(journal.data?.items ?? []).map(entry => (
          <li key={entry.id}>
            <span className={css({ fontFamily: 'mono', color: 'muted.foreground', mr: '3' })}>
              {entry.entryDate}
            </span>
            {entry.note}
          </li>
        ))}
      </ul>
    </LabSection>
  )
}
