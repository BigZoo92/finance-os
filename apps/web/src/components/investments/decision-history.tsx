/**
 * DecisionHistory — the append-only journal of decision episodes and its integrity check.
 * Opening an episode shows the decision as it was recorded, through the `decision` search param.
 */
import type { DecisionEpisodeListDto } from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, Status } from '@finance-os/ui/components'
import { Link } from '@tanstack/react-router'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import {
  chainView,
  episodeKindLabel,
  formatDecisionDate,
  VERDICT_VIEW,
} from '@/features/intelligence/labels'
import { dividedList, mutedText, sectionTitle } from './decision-styles'

const episodeLink = css({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: '2',
  py: '3',
  px: '2',
  mx: '-2',
  rounded: 'control',
  outlineStyle: 'none',
  transitionProperty: 'colors',
  transitionDuration: '150ms',
  transitionTimingFunction: 'default',
  _hover: { bg: 'accent/25' },
  _focusVisible: {
    boxShadow: 'inset 0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)',
  },
  '&[aria-current=page]': { bg: 'primary/8' },
  _motionReduce: { transitionProperty: 'none' },
  md: { gridTemplateColumns: '8rem minmax(0, 1fr) auto', alignItems: 'baseline', gap: '4' },
})

// Keeps the page filters and only swaps the opened episode; the latest one is the current page.
const withDecision = <TSearch extends { decision?: string | undefined }>(
  search: TSearch,
  episodeId: string | null
) => {
  const { decision: _previous, ...rest } = search
  return episodeId ? { ...rest, decision: episodeId } : rest
}

export function DecisionHistory({
  list,
  isPending,
  isError,
  onRetry,
  openedEpisodeId,
}: {
  list: DecisionEpisodeListDto | undefined
  isPending: boolean
  isError: boolean
  onRetry: () => void
  openedEpisodeId: string | undefined
}) {
  const chain = list ? chainView(list.chain) : null
  return (
    <section aria-labelledby="decision-history-title">
      <styled.div
        display="flex"
        flexWrap="wrap"
        alignItems="baseline"
        justifyContent="space-between"
        gap="3"
      >
        <h2 id="decision-history-title" className={sectionTitle}>
          Historique des décisions
        </h2>
        {chain ? <Status tone={chain.tone} label={chain.label} /> : null}
      </styled.div>

      {list === undefined ? (
        isError ? (
          <UnavailableState
            label="Historique indisponible"
            onRetry={onRetry}
            className={css({ mt: '4' })}
          />
        ) : isPending ? (
          <Status tone="progress" label="Chargement de l’historique" mt="4" />
        ) : null
      ) : list.items.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucune décision enregistrée.
        </styled.p>
      ) : (
        <styled.ol mt="3" className={dividedList}>
          {list.items.map((item, index) => {
            const latest = index === 0
            const opened = openedEpisodeId ? item.id === openedEpisodeId : latest
            const verdict = VERDICT_VIEW[item.verdict]
            return (
              <li key={item.id}>
                <Link
                  to="/investissements"
                  search={previous => withDecision(previous, latest ? null : item.id)}
                  aria-current={opened ? 'page' : undefined}
                  className={episodeLink}
                >
                  <styled.span display="flex" flexWrap="wrap" alignItems="center" gap="2">
                    <styled.time
                      dateTime={item.decidedAt}
                      textStyle="financial"
                      fontSize="xs"
                      color="muted.foreground"
                    >
                      {formatDecisionDate(item.decidedAt)}
                    </styled.time>
                    {item.kind !== 'cycle' ? (
                      <styled.span textStyle="xs" color="muted.foreground">
                        {episodeKindLabel(item.kind)}
                      </styled.span>
                    ) : null}
                  </styled.span>
                  <styled.span minW="0">
                    <styled.span display="flex" flexWrap="wrap" alignItems="center" gap="2">
                      <Badge variant={verdict.badge}>{verdict.label}</Badge>
                      {latest ? (
                        <styled.span textStyle="xs" color="muted.foreground">
                          En cours
                        </styled.span>
                      ) : null}
                    </styled.span>
                    <styled.span
                      display="block"
                      mt="1.5"
                      lineClamp="2"
                      textStyle="sm"
                      color="foreground"
                    >
                      {item.headline}
                    </styled.span>
                  </styled.span>
                  <styled.span textStyle="xs" color="muted.foreground">
                    {item.recommendationCount} recommandation
                    {item.recommendationCount > 1 ? 's' : ''}
                  </styled.span>
                </Link>
              </li>
            )
          })}
        </styled.ol>
      )}
    </section>
  )
}
