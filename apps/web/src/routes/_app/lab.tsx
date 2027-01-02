/**
 * Creative Lab: experimental, isolated visualizations that answer one real question each.
 * Not part of the cockpit and not in the primary navigation (command palette only).
 * First experiment: the recurrence spiral, "which money comes back on the same day of the
 * month (or week), and which does not?". Demo shows fictional deterministic flows; admin reads
 * the last 90 days of transactions, read-only.
 */
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, SegmentedControl, Status } from '@finance-os/ui/components'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { RecurrenceSpiral } from '@/components/lab/recurrence-spiral'
import { PageHeader } from '@/components/surfaces/page-header'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import { loadAuthMode, useAuthMode } from '@/features/intelligence/auth-mode'
import { recurrenceFlowsQueryOptions } from '@/features/lab/query-options'
import { type CyclePeriod, cycleConcentration } from '@/features/lab/recurrence-spiral'
import { prefetchPanelQuery } from '@/features/route-prefetch'
import { formatMoney } from '@/lib/format'

export const Route = createFileRoute('/_app/lab')({
  staticData: { domain: 'finance' },
  loader: async ({ context }) => {
    const mode = await loadAuthMode(context.queryClient)
    if (!mode) return
    await prefetchPanelQuery(context.queryClient, recurrenceFlowsQueryOptions({ mode }))
  },
  component: CreativeLabPage,
})

const PERIODS: Array<{ label: string; value: CyclePeriod }> = [
  { label: 'Par mois', value: 'month' },
  { label: 'Par semaine', value: 'week' },
]
const WEEKDAY_NAMES = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']

const slotName = (slot: number, period: CyclePeriod) =>
  period === 'week' ? (WEEKDAY_NAMES[slot] ?? String(slot)) : `le ${slot}`

const percent = (value: number) => `${Math.round(value * 100)} %`

const headline = (concentration: ReturnType<typeof cycleConcentration>, period: CyclePeriod) => {
  const cycle = period === 'month' ? 'chaque mois' : 'chaque semaine'
  const observed = `${concentration.cycles} ${concentration.cycles > 1 ? 'cycles observés' : 'cycle observé'}.`
  if (concentration.topSlots.length === 0) {
    return `Aucun jour ne revient sur deux cycles. ${observed}`
  }
  const days = concentration.topSlots.map(slot => slotName(slot, period)).join(', ')
  const count = concentration.topSlots.length
  return `des montants reviennent ${cycle} sur ${count} ${count > 1 ? 'jours' : 'jour'} (${days}), contre ${percent(concentration.evenShare)} si tout était réparti. ${observed}`
}

function LegendSwatch({ color, label }: { color: 'positive' | 'negative'; label: string }) {
  return (
    <styled.span display="inline-flex" alignItems="center" gap="2">
      <styled.span w="4" h="0.5" rounded="full" bg={color} aria-hidden="true" />
      {label}
    </styled.span>
  )
}

function CreativeLabPage() {
  const authMode = useAuthMode()
  const flowsQuery = useQuery(recurrenceFlowsQueryOptions({ mode: authMode }))
  const [period, setPeriod] = useState<CyclePeriod>('month')
  const flows = flowsQuery.data?.flows
  const partial = flowsQuery.data?.partial ?? false
  const concentration = useMemo(
    () => (flows ? cycleConcentration(flows, period) : null),
    [flows, period]
  )
  const ranked = concentration
    ? [...concentration.slots].sort((a, b) => b.inflow + b.outflow - (a.inflow + a.outflow))
    : []

  return (
    <styled.div spaceY="8">
      <PageHeader
        eyebrow="Creative Lab"
        icon={<ArrowsClockwiseIcon size={12} />}
        title="Rythme des flux"
        description={
          authMode === 'demo'
            ? 'Flux fictifs sur 90 jours. Ce qui revient le même jour du cycle s’aligne en rayon.'
            : 'Vos 90 derniers jours en lecture seule. Ce qui revient le même jour du cycle s’aligne en rayon.'
        }
        {...(authMode === 'demo' ? { status: <Badge variant="warning">Démo</Badge> } : {})}
        actions={
          <SegmentedControl
            options={PERIODS}
            value={period}
            onChange={setPeriod}
            size="sm"
            aria-label="Durée d’un tour de spirale"
          />
        }
      />

      {flows === undefined ? (
        flowsQuery.isError ? (
          <UnavailableState label="Flux indisponibles" onRetry={() => void flowsQuery.refetch()} />
        ) : (
          <Status tone="progress" label="Chargement des flux" />
        )
      ) : flows.length === 0 || !concentration ? (
        <Status tone="neutral" label="Aucun mouvement sur les 90 derniers jours" />
      ) : (
        <>
          {partial ? (
            <Status
              tone="attention"
              label="Données partielles : l’historique dépasse la limite de lecture"
            />
          ) : null}
          <styled.section spaceY="2" aria-label="Concentration">
            <styled.p textStyle="3xl" className="font-financial">
              {percent(concentration.share)}
            </styled.p>
            <styled.p color="muted.foreground" maxW="2xl">
              {headline(concentration, period)}
            </styled.p>
          </styled.section>

          <styled.div
            display="flex"
            gap="6"
            flexWrap="wrap"
            textStyle="sm"
            color="muted.foreground"
          >
            <LegendSwatch color="positive" label="Entrées, vers l’extérieur" />
            <LegendSwatch color="negative" label="Sorties, vers l’intérieur" />
          </styled.div>

          <RecurrenceSpiral flows={flows} period={period} recurringSlots={concentration.topSlots} />

          <styled.details borderTopWidth="1px" borderColor="border" pt="4">
            <styled.summary
              cursor="pointer"
              textStyle="sm"
              minH="11"
              display="flex"
              alignItems="center"
            >
              Voir les données
            </styled.summary>
            <styled.table w="full" textStyle="sm" mt="3">
              <thead>
                <tr>
                  <styled.th textAlign="left" py="2">
                    Jour du cycle
                  </styled.th>
                  <styled.th textAlign="right">Entrées</styled.th>
                  <styled.th textAlign="right">Sorties</styled.th>
                  <styled.th textAlign="right">Jours observés</styled.th>
                </tr>
              </thead>
              <tbody>
                {ranked.map(slot => (
                  <styled.tr key={slot.slot} borderTopWidth="1px" borderColor="border">
                    <styled.td py="2">{slotName(slot.slot, period)}</styled.td>
                    <styled.td textAlign="right" className="font-financial">
                      {formatMoney(slot.inflow)}
                    </styled.td>
                    <styled.td textAlign="right" className="font-financial">
                      {formatMoney(slot.outflow)}
                    </styled.td>
                    <styled.td textAlign="right" className="font-financial">
                      {slot.days}
                    </styled.td>
                  </styled.tr>
                ))}
              </tbody>
            </styled.table>
          </styled.details>
        </>
      )}
    </styled.div>
  )
}
