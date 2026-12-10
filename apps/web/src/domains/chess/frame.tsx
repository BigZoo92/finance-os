import { css } from '@finance-os/styled-system/css'
import { Link, useLocation } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { ProvenanceBadge } from '../shared/provenance'
import { chip, chips } from './components'
import { COLOR_LABELS, OUTCOME_LABELS, TIME_CLASS_LABELS, validateChessSearch } from './search'

/** CHESS LAB information architecture: one entry per consolidated section. */
export const CHESS_SECTIONS = [
  { to: '/chess', label: 'Vue d’ensemble' },
  { to: '/chess/identite', label: 'Identité' },
  { to: '/chess/mind-lab', label: 'Mind Lab' },
  { to: '/chess/ouvertures', label: 'Ouvertures' },
  { to: '/chess/parties', label: 'Parties' },
  { to: '/chess/jumeau', label: 'Jumeau' },
  { to: '/chess/espace', label: 'Espace' },
  { to: '/chess/finales', label: 'Finales' },
  { to: '/chess/decouvertes', label: 'Découvertes' },
  { to: '/chess/entrainement', label: 'Entraînement' },
  { to: '/chess/parcours', label: 'Parcours' },
  { to: '/chess/galerie', label: 'Galerie' },
  { to: '/chess/reglages', label: 'Réglages' },
] as const

const root = css({
  display: 'grid',
  gap: '4',
  maxW: '6xl',
  mx: 'auto',
  w: 'full',
  px: { base: '4', md: '8' },
  py: { base: '6', md: '10' },
})
const title = css({
  fontSize: { base: '3xl', md: '5xl' },
  fontWeight: 'medium',
  letterSpacing: '-0.02em',
  lineHeight: '1',
})
const notice = css({ textStyle: 'xs', color: 'muted.foreground', pt: '6' })
const nav = css({
  display: 'flex',
  gap: '1',
  overflowX: 'auto',
  scrollbarWidth: 'none',
  // The strip scrolls sideways: a soft fade at the far edge says there is more.
  maskImage: 'linear-gradient(90deg, black calc(100% - 3rem), transparent)',
  borderBottomWidth: '1px',
  borderColor: 'border/60',
  '& a': {
    whiteSpace: 'nowrap',
    px: '3',
    minH: '11',
    display: 'inline-flex',
    alignItems: 'center',
    textStyle: 'sm',
    color: 'muted.foreground',
    borderBottomWidth: '2px',
    borderColor: 'transparent',
    _hover: { color: 'foreground' },
  },
  '& a[data-status=active]': { color: 'foreground', borderColor: 'domain.accent' },
})

export function ChessFrame({
  heading,
  provenance,
  children,
  filters,
}: {
  heading: string
  provenance: 'published' | 'showcase' | 'private' | null
  children: ReactNode
  filters?: { to: string }
}) {
  return (
    <div className={root} data-domain="chess">
      <header className={css({ display: 'grid', gap: '3' })}>
        <div
          className={css({
            display: 'flex',
            alignItems: 'end',
            justifyContent: 'space-between',
            gap: '4',
            flexWrap: 'wrap',
          })}
        >
          <h1 className={title}>{heading}</h1>
          {provenance === null ? null : (
            <ProvenanceBadge
              provenance={
                provenance === 'published'
                  ? 'public'
                  : provenance === 'private'
                    ? 'private'
                    : 'showcase'
              }
            />
          )}
        </div>
      </header>
      <nav aria-label="Sections CHESS LAB" className={nav}>
        {CHESS_SECTIONS.map(section => (
          <Link key={section.to} to={section.to} activeOptions={{ exact: true }}>
            {section.label}
          </Link>
        ))}
      </nav>
      {filters ? <FilterBar to={filters.to} /> : null}
      <div>{children}</div>
      <p className={notice}>
        Laboratoire indépendant, sans lien avec Chess.com. Parties terminées uniquement.
      </p>
    </div>
  )
}

/**
 * Cross-filter chips. Their pressed state and targets follow the router location (the URL,
 * validated), not the resolved route match: the match only changes once the filtered data has
 * loaded, so a slow list (cold API) left `?timeClass=` in the URL with no chip pressed.
 */
function FilterBar({ to }: { to: string }) {
  const search = useLocation({ select: location => validateChessSearch(location.search) })
  const groups: {
    key: 'timeClass' | 'color' | 'outcome'
    labels: Record<string, string>
    values: string[]
  }[] = [
    { key: 'timeClass', labels: TIME_CLASS_LABELS, values: ['bullet', 'blitz', 'rapid'] },
    { key: 'color', labels: COLOR_LABELS, values: ['white', 'black'] },
    { key: 'outcome', labels: OUTCOME_LABELS, values: ['win', 'draw', 'loss'] },
  ]
  return (
    <div
      role="group"
      aria-label="Filtres croisés"
      className={css({ display: 'flex', flexWrap: 'wrap', gap: '4' })}
    >
      {groups.map(group => (
        <div key={group.key} className={chips}>
          {group.values.map(value => {
            const active = search[group.key] === value
            const next = { ...search }
            if (active) delete next[group.key]
            else Object.assign(next, { [group.key]: value })
            return (
              <Link
                key={value}
                to={to}
                search={next}
                className={chip}
                data-status={active ? 'active' : undefined}
                aria-pressed={active}
              >
                {group.labels[value] ?? value}
              </Link>
            )
          })}
        </div>
      ))}
    </div>
  )
}
