/**
 * Household graph explorer — read-only views of the temporal graph, a projection of the decision
 * journal that no decision reads. Every view is the graph as known at one instant: the household
 * exposure, one entity's statement history with its sources and reach, and what changed. The graph
 * carries quantities and statuses, never amounts: nothing here shows or computes a euro value.
 */
import type {
  GraphChangesDto,
  GraphEntityDto,
  GraphExposureDto,
  GraphStatementDto,
  GraphStatusDto,
} from '@finance-os/api-contract/intelligence'
import { css, cx } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import {
  Badge,
  Button,
  Input,
  SegmentedControl,
  Status,
  type StatusTone,
} from '@finance-os/ui/components'
import { Link } from '@tanstack/react-router'
import { type FormEvent, type ReactNode, useState } from 'react'
import {
  assetClassLabel,
  CHANGE_KIND_VIEW,
  CHANGE_WINDOWS,
  type ChangeWindowDays,
  EPISTEMIC_STATUS_VIEW,
  type EntityNamer,
  entityTypeLabel,
  formatQuantity,
  GRAPH_HOPS,
  type GraphHops,
  type GraphSearch,
  groupEntitiesByType,
  groupReachByHops,
  methodLabel,
  parisDayOf,
  statementView,
  venueAuthorizationView,
  wrapperLabel,
} from '@/features/intelligence/graph'
import { formatDecisionDate, formatDecisionDateTime } from '@/features/intelligence/labels'
import {
  detailLabel,
  dividedList,
  mutedText,
  sectionTitle,
  subsectionTitle,
} from './decision-styles'

/** The explorer section every entity link scrolls to. */
export const ENTITY_SECTION_ID = 'graph-entity'

const metaLine = css({
  mt: '1',
  display: 'flex',
  flexWrap: 'wrap',
  columnGap: '4',
  rowGap: '1',
  textStyle: 'xs',
  color: 'muted.foreground',
})

const figureGrid = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: '4',
  borderYWidth: '1px',
  borderColor: 'border',
  py: '4',
  md: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
})

const figureValue = css({ mt: '2', display: 'block', textStyle: 'sm', color: 'foreground' })

const entityLink = css({
  display: 'inline-flex',
  minH: '11',
  alignItems: 'center',
  rounded: 'control',
  color: 'foreground',
  textUnderlineOffset: '4px',
  textDecorationLine: 'underline',
  textDecorationColor: 'border',
  outlineStyle: 'none',
  _hover: { textDecorationColor: 'primary' },
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  '&[aria-current=true]': { color: 'primary', fontWeight: 'medium', textDecorationLine: 'none' },
  sm: { minH: '8' },
})

// A dependency on a venue that is not known to be authorized: the rule carries the state, not color.
const riskList = css({ borderLeftWidth: '2px', borderColor: 'warning', pl: '4' })

const busy = css({
  opacity: '0.6',
  transitionProperty: 'opacity',
  transitionDuration: '150ms',
  _motionReduce: { transitionProperty: 'none' },
})

const smallText = css({ textStyle: 'sm' })
const accountLinkText = css({ textStyle: 'sm', fontWeight: 'medium' })
const indexLinkText = css({ textStyle: 'sm', textDecorationLine: 'none' })

/** Opens an entity in the explorer, keeping the instant and the distance of the page. */
function EntityLink({
  entityKey,
  search,
  current = false,
  className,
  children,
}: {
  entityKey: string
  search: GraphSearch
  current?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <Link
      to="/investissements/graphe"
      search={{ ...search, entity: entityKey }}
      hash={ENTITY_SECTION_ID}
      resetScroll={false}
      className={cx(entityLink, className)}
      aria-current={current ? 'true' : undefined}
    >
      {children}
    </Link>
  )
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className={detailLabel}>{label}</dt>
      <dd className={figureValue}>{children}</dd>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Instant
// ---------------------------------------------------------------------------

/**
 * "Tel que connu le": a calendar day, read at its end in Paris. Without a chosen day the page
 * shows the instant the API answered for, so neither render reads the clock.
 */
export function KnownAtControl({
  knownAt,
  effective,
  fallback,
  today,
  onChoose,
  onReset,
}: {
  knownAt: string | undefined
  /** The instant the API answered for; `undefined` while it loads or when it failed. */
  effective: Pick<GraphExposureDto, 'knownAt' | 'day'> | undefined
  fallback: string
  /** The UTC day once hydrated, `null` during SSR: only bounds the picker. */
  today: string | null
  onChoose: (day: string) => void
  onReset: () => void
}) {
  const shownDay = parisDayOf(knownAt ?? effective?.knownAt ?? '')
  // The picker stops at today (UTC, known once hydrated); the Paris day already shown, which can
  // be ahead of it around midnight, always stays valid.
  const maxDay = today && shownDay && shownDay > today ? shownDay : today
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const day = new FormData(event.currentTarget).get('day')
    if (typeof day === 'string' && day) onChoose(day)
  }
  return (
    <section aria-labelledby="graph-known-at-title">
      <h2 id="graph-known-at-title" className={subsectionTitle}>
        Tel que connu le
      </h2>
      <styled.form
        mt="3"
        display="flex"
        flexWrap="wrap"
        alignItems="flex-end"
        gap="3"
        onSubmit={submit}
      >
        <styled.div display="flex" flexDirection="column" gap="1.5" w="full" sm={{ w: '14rem' }}>
          <label htmlFor="graph-known-at" className={detailLabel}>
            Date
          </label>
          <Input
            key={shownDay ?? 'none'}
            id="graph-known-at"
            name="day"
            type="date"
            required
            defaultValue={shownDay ?? ''}
            {...(maxDay ? { max: maxDay } : {})}
          />
        </styled.div>
        <Button type="submit" variant="outline" minH="11" sm={{ minH: '10' }}>
          Afficher
        </Button>
        {knownAt ? (
          <Button type="button" variant="ghost" minH="11" sm={{ minH: '10' }} onClick={onReset}>
            Revenir à maintenant
          </Button>
        ) : null}
      </styled.form>
      <styled.dl mt="4" display="flex" flexWrap="wrap" columnGap="8" rowGap="3">
        <div>
          <dt className={detailLabel}>Connu au</dt>
          <styled.dd mt="1" textStyle="sm" color="foreground">
            {effective ? (
              <>
                <styled.span textStyle="financial">
                  {formatDecisionDateTime(effective.knownAt)}
                </styled.span>
                {knownAt ? null : <styled.span color="muted.foreground"> (maintenant)</styled.span>}
              </>
            ) : (
              <styled.span color="muted.foreground">{fallback}</styled.span>
            )}
          </styled.dd>
        </div>
        <div>
          <dt className={detailLabel}>Faits valables le</dt>
          <styled.dd mt="1" textStyle="sm" color="foreground">
            {effective ? (
              <styled.span textStyle="financial">{formatDecisionDate(effective.day)}</styled.span>
            ) : (
              <styled.span color="muted.foreground">{fallback}</styled.span>
            )}
          </styled.dd>
        </div>
      </styled.dl>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Projection status and the graph being off
// ---------------------------------------------------------------------------

const SNAPSHOT_STATUS_VIEW: Record<
  NonNullable<GraphStatusDto['lastSnapshot']>['status'],
  { label: string; tone: StatusTone }
> = {
  ready: { label: 'Vérifiée', tone: 'positive' },
  failed: { label: 'Échec de la vérification', tone: 'negative' },
  retired: { label: 'Remplacée', tone: 'neutral' },
}

const plural = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`

export function ProjectionStatus({ status }: { status: GraphStatusDto }) {
  const snapshot = status.lastSnapshot
  return (
    <section aria-labelledby="graph-projection-title">
      <h2 id="graph-projection-title" className={subsectionTitle}>
        Projection
      </h2>
      <styled.dl mt="3" className={figureGrid}>
        <Figure label="Moteur">
          {status.mode === 'demo' ? 'Graphe de démonstration, en mémoire' : 'Neo4j'}
        </Figure>
        <Figure label="Retard">
          {status.lag === 0 ? (
            <Status tone="positive" label="À jour" />
          ) : (
            <Status
              tone="attention"
              label={`${plural(status.lag, 'énoncé', 'énoncés')} en attente`}
            />
          )}
        </Figure>
        <Figure label="Journal projeté">
          <styled.span textStyle="financial">{status.lastAssertionId}</styled.span>
          <styled.span color="muted.foreground"> sur </styled.span>
          <styled.span textStyle="financial">{status.journalHeadId}</styled.span>
        </Figure>
        <Figure label="Dernière vérification">
          {snapshot ? (
            <>
              <Status
                tone={SNAPSHOT_STATUS_VIEW[snapshot.status].tone}
                label={SNAPSHOT_STATUS_VIEW[snapshot.status].label}
              />
              <styled.span display="block" mt="1" textStyle="xs" color="muted.foreground">
                {formatDecisionDateTime(snapshot.builtAt)}
              </styled.span>
              <styled.span display="block" textStyle="xs" color="muted.foreground">
                {plural(snapshot.nodeCount, 'entité', 'entités')},{' '}
                {plural(snapshot.edgeCount, 'relation', 'relations')}
              </styled.span>
            </>
          ) : (
            <styled.span color="muted.foreground">Aucune vérification enregistrée</styled.span>
          )}
        </Figure>
      </styled.dl>
      {status.rebuildRequired ? (
        <styled.div mt="3">
          <Status tone="attention" label="Reconstruction requise" />
          <styled.p mt="1" className={mutedText}>
            La projection ne suit plus le journal et doit être reconstruite.
          </styled.p>
        </styled.div>
      ) : null}
    </section>
  )
}

/** The whole explorer when the graph cannot answer. Decisions never depend on it. */
export function GraphOffState({
  failure,
  onRetry,
}: {
  failure: 'disabled' | 'unavailable'
  onRetry: () => void
}) {
  return (
    <section aria-label="État du graphe">
      <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="4">
        {failure === 'disabled' ? (
          <Status tone="neutral" label="Projection du graphe désactivée" />
        ) : (
          <Status tone="negative" label="Graphe indisponible" />
        )}
        <Button type="button" variant="outline" onClick={onRetry}>
          Réessayer
        </Button>
      </styled.div>
      <styled.p mt="2" maxW="2xl" className={mutedText}>
        Les décisions ne dépendent pas du graphe : elles restent calculées et consultables
        normalement.
      </styled.p>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Exposure
// ---------------------------------------------------------------------------

type ExposureAccount = GraphExposureDto['accounts'][number]

/**
 * Venues the API reports at risk, plus venues without any authorization statement: an unknown
 * status is never presented as authorized.
 */
type VenueAttention = Omit<GraphExposureDto['venuesAtRisk'][number], 'authorization'> & {
  authorization: string | null
}

const venuesNeedingAttention = (exposure: GraphExposureDto): VenueAttention[] => {
  const reported: VenueAttention[] = exposure.venuesAtRisk
  const unknown = new Map<string, { accountIds: string[]; instrumentIds: string[] }>()
  for (const account of exposure.accounts) {
    const venue = account.venue
    if (!venue || venue.authorization !== null) continue
    if (reported.some(item => item.venueId === venue.id)) continue
    const entry = unknown.get(venue.id) ?? { accountIds: [], instrumentIds: [] }
    entry.accountIds.push(account.id)
    entry.instrumentIds.push(...account.holdings.map(holding => holding.instrumentId))
    unknown.set(venue.id, entry)
  }
  return [
    ...reported,
    ...[...unknown.entries()].map(([venueId, entry]) => ({
      venueId,
      authorization: null,
      ...entry,
    })),
  ]
}

function VenuesAtRisk({
  exposure,
  nameOf,
  search,
}: {
  exposure: GraphExposureDto
  nameOf: EntityNamer
  search: GraphSearch
}) {
  const venues = venuesNeedingAttention(exposure)
  const venueName = (id: string) =>
    exposure.accounts.find(account => account.venue?.id === id)?.venue?.name ??
    nameOf({ type: 'Venue', id })
  return (
    <section aria-labelledby="graph-risk-title">
      <h3 id="graph-risk-title" className={subsectionTitle}>
        Plateformes à risque
      </h3>
      {venues.length === 0 ? (
        <styled.div mt="2">
          <Status tone="positive" label="Toutes les plateformes connues sont autorisées" />
        </styled.div>
      ) : (
        <styled.ul mt="3" className={cx(riskList, dividedList)}>
          {venues.map(venue => {
            const authorization = venueAuthorizationView(venue.authorization)
            return (
              <styled.li key={venue.venueId} py="3">
                <styled.div display="flex" flexWrap="wrap" alignItems="center" columnGap="3">
                  <EntityLink entityKey={`Venue:${venue.venueId}`} search={search}>
                    {venueName(venue.venueId)}
                  </EntityLink>
                  <Status tone={authorization.tone} label={authorization.label} />
                </styled.div>
                <p className={metaLine}>
                  <span>
                    Comptes :{' '}
                    {venue.accountIds.map(id => nameOf({ type: 'Account', id })).join(', ')}
                  </span>
                  <span>
                    {venue.instrumentIds.length === 0
                      ? 'Aucune ligne détenue'
                      : `Lignes : ${venue.instrumentIds
                          .map(id => nameOf({ type: 'Instrument', id }))
                          .join(', ')}`}
                  </span>
                </p>
              </styled.li>
            )
          })}
        </styled.ul>
      )}
    </section>
  )
}

function UnclassifiedLines({
  exposure,
  nameOf,
  search,
}: {
  exposure: GraphExposureDto
  nameOf: EntityNamer
  search: GraphSearch
}) {
  const holdings = exposure.accounts.flatMap(account => account.holdings)
  return (
    <section aria-labelledby="graph-unclassified-title">
      <h3 id="graph-unclassified-title" className={subsectionTitle}>
        Lignes non classées
      </h3>
      {exposure.unclassifiedInstrumentIds.length === 0 ? (
        <styled.div mt="2">
          <Status tone="positive" label="Toutes les lignes détenues sont classées" />
        </styled.div>
      ) : (
        <styled.ul mt="3" className={cx(riskList, dividedList)}>
          {exposure.unclassifiedInstrumentIds.map(id => {
            const holding = holdings.find(item => item.instrumentId === id)
            const hypothesis = holding?.classificationStatus === 'HYPOTHESIS'
            return (
              <styled.li
                key={id}
                py="2"
                display="flex"
                flexWrap="wrap"
                alignItems="center"
                columnGap="3"
              >
                <EntityLink entityKey={`Instrument:${id}`} search={search}>
                  {holding?.name ?? nameOf({ type: 'Instrument', id })}
                </EntityLink>
                <Status
                  tone="attention"
                  label={
                    hypothesis
                      ? `${assetClassLabel(holding?.assetClass ?? null)}, hypothèse`
                      : 'Sans classe'
                  }
                />
              </styled.li>
            )
          })}
        </styled.ul>
      )}
    </section>
  )
}

const holdingRow = css({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  columnGap: '4',
  alignItems: 'baseline',
  py: '1',
})

function AccountRow({
  account,
  nameOf,
  search,
}: {
  account: ExposureAccount
  nameOf: EntityNamer
  search: GraphSearch
}) {
  const wrapper = wrapperLabel(account.wrapper)
  const venue = account.venue
  const authorization = venue ? venueAuthorizationView(venue.authorization) : null
  return (
    <styled.li py="4">
      <styled.div display="flex" flexWrap="wrap" alignItems="baseline" columnGap="3">
        <EntityLink entityKey={`Account:${account.id}`} search={search} className={accountLinkText}>
          {account.name ?? nameOf({ type: 'Account', id: account.id })}
        </EntityLink>
        {wrapper ? (
          <styled.span textStyle="xs" color="muted.foreground">
            {wrapper}
          </styled.span>
        ) : null}
      </styled.div>
      <div className={metaLine}>
        {venue && authorization ? (
          <>
            <span>Conservé chez {venue.name ?? nameOf({ type: 'Venue', id: venue.id })}</span>
            <Status tone={authorization.tone} label={authorization.label} />
            {venue.evidenceStatus ? (
              <span>{EPISTEMIC_STATUS_VIEW[venue.evidenceStatus].label}</span>
            ) : null}
          </>
        ) : (
          <span>Sans plateforme</span>
        )}
      </div>
      {account.holdings.length === 0 ? (
        <styled.p mt="2" textStyle="xs" color="muted.foreground">
          Aucune ligne détenue dans le graphe
        </styled.p>
      ) : (
        <styled.ul mt="2" pl="3" borderLeftWidth="1px" borderColor="border/70">
          {account.holdings.map(holding => {
            const quantity = formatQuantity(holding.quantity)
            return (
              <li key={holding.instrumentId} className={holdingRow}>
                <styled.div minW="0">
                  <EntityLink
                    entityKey={`Instrument:${holding.instrumentId}`}
                    search={search}
                    className={smallText}
                  >
                    {holding.name ?? nameOf({ type: 'Instrument', id: holding.instrumentId })}
                  </EntityLink>
                  <styled.div display="flex" flexWrap="wrap" columnGap="3" rowGap="1">
                    <styled.span textStyle="xs" color="muted.foreground">
                      {assetClassLabel(holding.assetClass)}
                    </styled.span>
                    {holding.classificationStatus === 'HYPOTHESIS' ? (
                      <Status tone="attention" label="hypothèse" />
                    ) : holding.assetClass === null ? (
                      <Status tone="attention" label="à classer" />
                    ) : null}
                  </styled.div>
                </styled.div>
                <styled.span textStyle="financial" fontSize="sm" color="foreground">
                  {quantity ?? (
                    <styled.span color="muted.foreground">Quantité inconnue</styled.span>
                  )}
                </styled.span>
              </li>
            )
          })}
        </styled.ul>
      )}
    </styled.li>
  )
}

export function ExposureView({
  exposure,
  nameOf,
  search,
  stale,
}: {
  exposure: GraphExposureDto
  nameOf: EntityNamer
  search: GraphSearch
  /** The previous instant stays on screen while the chosen one loads. */
  stale: boolean
}) {
  return (
    <section
      aria-labelledby="graph-exposure-title"
      aria-busy={stale}
      className={stale ? busy : undefined}
    >
      <styled.div display="flex" flexWrap="wrap" alignItems="baseline" columnGap="4" rowGap="1">
        <h2 id="graph-exposure-title" className={sectionTitle}>
          Exposition du foyer
        </h2>
        <styled.span textStyle="xs" color="muted.foreground">
          {plural(exposure.statementCount, 'énoncé valable', 'énoncés valables')}
        </styled.span>
      </styled.div>
      <styled.div mt="5" display="grid" gap="8" lg={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        <VenuesAtRisk exposure={exposure} nameOf={nameOf} search={search} />
        <UnclassifiedLines exposure={exposure} nameOf={nameOf} search={search} />
      </styled.div>
      <styled.h3 mt="8" className={subsectionTitle} id="graph-accounts-title">
        Comptes
      </styled.h3>
      {exposure.accounts.length === 0 ? (
        <styled.p mt="2" className={mutedText}>
          Aucun compte connu à cette date.
        </styled.p>
      ) : (
        <styled.ul aria-labelledby="graph-accounts-title" className={dividedList}>
          {exposure.accounts.map(account => (
            <AccountRow key={account.id} account={account} nameOf={nameOf} search={search} />
          ))}
        </styled.ul>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------

function StatementRow({
  statement,
  nameOf,
  knownAt,
}: {
  statement: GraphStatementDto
  nameOf: EntityNamer
  /** Marks the versions recorded after the instant read. */
  knownAt?: string
}) {
  const change = CHANGE_KIND_VIEW[statement.change]
  const epistemic = EPISTEMIC_STATUS_VIEW[statement.status]
  const view = statementView(statement, nameOf)
  const method = methodLabel(statement.method)
  const knownLater =
    knownAt !== undefined && Date.parse(statement.recordedFrom) > Date.parse(knownAt)
  return (
    <styled.li py="3">
      <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="2">
        <Badge variant={change.badge}>{change.label}</Badge>
        <Status tone={epistemic.tone} label={epistemic.label} />
        {knownLater ? <Badge variant="outline">Connu après cette date</Badge> : null}
      </styled.div>
      <styled.p mt="1.5" textStyle="sm" lineHeight="relaxed" color="foreground">
        <styled.span fontWeight="medium">{view.subject}</styled.span>{' '}
        <styled.span color="muted.foreground">{view.predicate}</styled.span>{' '}
        <styled.span fontWeight="medium">{view.object}</styled.span>
        {view.quantity ? (
          <styled.span color="muted.foreground">
            , quantité <styled.span textStyle="financial">{view.quantity}</styled.span>
          </styled.span>
        ) : null}
      </styled.p>
      <p className={metaLine}>
        <span>Enregistré le {formatDecisionDateTime(statement.recordedFrom)}</span>
        {statement.recordedTo ? (
          <span>Remplacé le {formatDecisionDateTime(statement.recordedTo)}</span>
        ) : null}
        {statement.validFrom ? (
          <span>Valable depuis le {formatDecisionDate(statement.validFrom)}</span>
        ) : null}
        {statement.validTo ? (
          <span>Fin de validité le {formatDecisionDate(statement.validTo)}</span>
        ) : null}
        {method ? <span>{method}</span> : null}
      </p>
    </styled.li>
  )
}

// ---------------------------------------------------------------------------
// Entity explorer
// ---------------------------------------------------------------------------

const indexBox = css({
  mt: '3',
  maxH: '18rem',
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  rounded: 'control',
  borderWidth: '1px',
  borderColor: 'border/70',
  px: '3',
  py: '2',
  lg: { maxH: '32rem' },
})

/** Every entity of the graph, grouped by type, filtered by name as the owner types. */
export function EntityIndex({
  entities,
  truncated,
  nameOf,
  selected,
  search,
}: {
  entities: GraphStatusDto['entities']
  /** The API lists only the first entities of a larger graph. */
  truncated: boolean
  nameOf: EntityNamer
  selected: string | undefined
  search: GraphSearch
}) {
  const [filter, setFilter] = useState('')
  const groups = groupEntitiesByType(entities, nameOf, filter)
  return (
    <div>
      <styled.label htmlFor="graph-entity-filter" className={detailLabel}>
        Rechercher une entité
      </styled.label>
      <Input
        id="graph-entity-filter"
        type="search"
        mt="1.5"
        value={filter}
        onChange={event => setFilter(event.target.value)}
        placeholder="Nom"
        autoComplete="off"
      />
      <nav aria-label="Entités du graphe" className={indexBox}>
        {groups.length === 0 ? (
          <styled.p py="2" className={mutedText}>
            {entities.length === 0
              ? 'Le graphe ne contient aucune entité.'
              : 'Aucune entité trouvée.'}
          </styled.p>
        ) : (
          groups.map(group => (
            <styled.div key={group.type} py="1.5">
              <p id={`graph-index-${group.type}`} className={detailLabel}>
                {group.label}
              </p>
              <ul aria-labelledby={`graph-index-${group.type}`}>
                {group.items.map(item => (
                  <li key={item.key}>
                    <EntityLink
                      entityKey={item.key}
                      search={search}
                      current={item.key === selected}
                      className={indexLinkText}
                    >
                      {item.label}
                    </EntityLink>
                  </li>
                ))}
              </ul>
            </styled.div>
          ))
        )}
      </nav>
      {truncated ? (
        <styled.p mt="2" className={mutedText}>
          Liste partielle du graphe. Ouvrez une entité depuis l’exposition ou par ses voisins pour
          aller plus loin.
        </styled.p>
      ) : null}
    </div>
  )
}

const SAFE_SOURCE_URL = /^https?:\/\//i

function EntitySources({ sources }: { sources: GraphEntityDto['sources'] }) {
  return (
    <section aria-labelledby="graph-sources-title">
      <h4 id="graph-sources-title" className={detailLabel}>
        Sources
      </h4>
      {sources.length === 0 ? (
        <styled.p mt="2" className={mutedText}>
          Aucune source enregistrée.
        </styled.p>
      ) : (
        <styled.ul mt="1" className={dividedList}>
          {sources.map(source => (
            <styled.li key={source.id} py="2">
              <styled.p textStyle="sm" color="foreground">
                {source.url && SAFE_SOURCE_URL.test(source.url) ? (
                  <styled.a
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    color="primary"
                    textUnderlineOffset="4px"
                    _hover={{ textDecorationLine: 'underline' }}
                  >
                    {source.title}
                  </styled.a>
                ) : (
                  source.title
                )}
              </styled.p>
              <p className={metaLine}>
                <span>Disponible le {formatDecisionDateTime(source.availableAt)}</span>
              </p>
            </styled.li>
          ))}
        </styled.ul>
      )}
    </section>
  )
}

const HOPS_OPTIONS = GRAPH_HOPS.map(hops => ({
  value: String(hops) as `${GraphHops}`,
  label: plural(hops, 'lien', 'liens'),
}))

function EntityReach({
  reach,
  hops,
  onHopsChange,
  nameOf,
  search,
}: {
  reach: GraphEntityDto['reach']
  hops: GraphHops
  onHopsChange: (hops: GraphHops) => void
  nameOf: EntityNamer
  search: GraphSearch
}) {
  return (
    <section aria-labelledby="graph-reach-title">
      <styled.div display="flex" flexWrap="wrap" alignItems="center" columnGap="4" rowGap="2">
        <h4 id="graph-reach-title" className={detailLabel}>
          Voisinage
        </h4>
        <SegmentedControl
          aria-label="Distance du voisinage"
          size="sm"
          options={HOPS_OPTIONS}
          value={String(hops) as `${GraphHops}`}
          onChange={next => onHopsChange(Number(next) as GraphHops)}
        />
      </styled.div>
      {reach.length === 0 ? (
        <styled.p mt="2" className={mutedText}>
          Aucune entité liée à cette date.
        </styled.p>
      ) : (
        groupReachByHops(reach).map(group => (
          <styled.div key={group.hops} mt="3">
            <p id={`graph-reach-${group.hops}`} className={detailLabel}>
              À {plural(group.hops, 'lien', 'liens')}
            </p>
            <ul aria-labelledby={`graph-reach-${group.hops}`}>
              {group.items.map(item => (
                <styled.li
                  key={item.key}
                  display="flex"
                  flexWrap="wrap"
                  alignItems="baseline"
                  columnGap="3"
                >
                  <EntityLink entityKey={item.key} search={search} className={smallText}>
                    {nameOf(item)}
                  </EntityLink>
                  <styled.span textStyle="xs" color="muted.foreground">
                    {entityTypeLabel(item.type)}
                  </styled.span>
                </styled.li>
              ))}
            </ul>
          </styled.div>
        ))
      )}
    </section>
  )
}

/** One entity: its statement history (every version), its sources and its reach at the instant. */
export function EntityDetail({
  entity,
  nameOf,
  search,
  hops,
  onHopsChange,
  stale,
}: {
  entity: GraphEntityDto
  nameOf: EntityNamer
  search: GraphSearch
  hops: GraphHops
  onHopsChange: (hops: GraphHops) => void
  stale: boolean
}) {
  return (
    <styled.div aria-busy={stale} className={stale ? busy : undefined} spaceY="8">
      <div>
        <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="3">
          <styled.h3 textStyle="lg" fontWeight="semibold" color="foreground" minW="0">
            {entity.entity.name ?? nameOf(entity.entity)}
          </styled.h3>
          <Badge variant="outline">{entityTypeLabel(entity.entity.type)}</Badge>
        </styled.div>
      </div>
      <section aria-labelledby="graph-history-title">
        <styled.div display="flex" flexWrap="wrap" alignItems="baseline" columnGap="3">
          <h4 id="graph-history-title" className={detailLabel}>
            Historique des énoncés
          </h4>
          <styled.span textStyle="xs" color="muted.foreground">
            {plural(entity.statements.length, 'version', 'versions')}
          </styled.span>
        </styled.div>
        {entity.statements.length === 0 ? (
          <styled.p mt="2" className={mutedText}>
            Aucun énoncé sur cette entité.
          </styled.p>
        ) : (
          <styled.ul mt="1" className={dividedList}>
            {entity.statements.map(statement => (
              <StatementRow
                key={`${statement.assertionId}:${statement.version}`}
                statement={statement}
                nameOf={nameOf}
                knownAt={entity.knownAt}
              />
            ))}
          </styled.ul>
        )}
      </section>
      <EntitySources sources={entity.sources} />
      <EntityReach
        reach={entity.reach}
        hops={hops}
        onHopsChange={onHopsChange}
        nameOf={nameOf}
        search={search}
      />
    </styled.div>
  )
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

const WINDOW_OPTIONS = CHANGE_WINDOWS.map(days => ({
  value: String(days) as `${ChangeWindowDays}`,
  label: days === 365 ? '1 an' : `${days} jours`,
}))

/** The section frame stays in place while its window loads, so the page does not jump. */
export function ChangesSection({
  days,
  onDaysChange,
  children,
}: {
  days: ChangeWindowDays
  onDaysChange: (days: ChangeWindowDays) => void
  children: ReactNode
}) {
  return (
    <section aria-labelledby="graph-changes-title">
      <styled.div
        display="flex"
        flexWrap="wrap"
        alignItems="center"
        justifyContent="space-between"
        columnGap="4"
        rowGap="3"
      >
        <h2 id="graph-changes-title" className={sectionTitle}>
          Ce qui a changé
        </h2>
        <SegmentedControl
          aria-label="Période des changements"
          options={WINDOW_OPTIONS}
          value={String(days) as `${ChangeWindowDays}`}
          onChange={next => onDaysChange(Number(next) as ChangeWindowDays)}
        />
      </styled.div>
      <styled.div mt="3">{children}</styled.div>
    </section>
  )
}

export function ChangesList({
  changes,
  nameOf,
  stale,
}: {
  changes: GraphChangesDto
  nameOf: EntityNamer
  stale: boolean
}) {
  return (
    <styled.div aria-busy={stale} className={stale ? busy : undefined}>
      <p className={metaLine}>
        <span>Du {formatDecisionDateTime(changes.from)}</span>
        <span>au {formatDecisionDateTime(changes.to)}</span>
        <span>{plural(changes.changes.length, 'changement', 'changements')}</span>
      </p>
      {changes.truncated ? (
        <styled.div mt="2">
          <Status
            tone="attention"
            label="Liste tronquée : seuls les premiers changements de la période sont affichés"
          />
        </styled.div>
      ) : null}
      {changes.changes.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucun changement sur la période.
        </styled.p>
      ) : (
        <styled.ul mt="1" className={dividedList}>
          {changes.changes.map(statement => (
            <StatementRow
              key={`${statement.assertionId}:${statement.version}`}
              statement={statement}
              nameOf={nameOf}
            />
          ))}
        </styled.ul>
      )}
    </styled.div>
  )
}
