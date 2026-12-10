import { styled } from '@finance-os/styled-system/jsx'
import { Button } from '@finance-os/ui/components'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { eyebrow, linkStyle, pageTitle } from '@/domains/rift/components/primitives'
import type { Room } from '@/domains/rift/scenes/infinite-rift-scene'
import { LazyInfiniteRift } from '@/domains/rift/scenes/loaders'
import { SceneFrame } from '@/domains/rift/scenes/scene-frame'
import { RIFT_SECTIONS } from '@/domains/rift/view-models'

export const Route = createFileRoute('/_app/rift/infini')({
  staticData: { domain: 'rift', layout: 'immersive' },
  component: InfiniteRiftPage,
})

/**
 * Fixed visual rhythm of the ring, not a data measure: the copy says so. Deriving heights from
 * real volumes would need every section read on this page (eleven queries) for a decorative cue.
 */
const ROOM_WEIGHT: Record<string, number> = {
  univers: 0.6,
  identite: 0.8,
  champions: 0.9,
  parties: 1,
  multivers: 0.7,
  meta: 0.85,
  decouvertes: 0.75,
  progression: 0.5,
  musee: 0.55,
  lab: 0.95,
}

const ROOMS: Room[] = RIFT_SECTIONS.filter(section => section.id !== 'infini').map(section => ({
  id: section.id,
  label: section.label,
  weight: ROOM_WEIGHT[section.id] ?? 0.5,
}))

function InfiniteRiftPage() {
  const navigate = useNavigate()
  const [active, setActive] = useState(0)
  const open = (id: string) => {
    const section = RIFT_SECTIONS.find(item => item.id === id)
    if (section) void navigate({ to: section.to })
  }
  const current = ROOMS[active]
  const fallback = (
    <styled.ol
      display="grid"
      gap="2"
      gridTemplateColumns={{ base: '1fr', md: 'repeat(2, minmax(0, 1fr))' }}
    >
      {RIFT_SECTIONS.filter(section => section.id !== 'infini').map(section => (
        <li key={section.id}>
          <Link to={section.to} className={linkStyle}>
            {section.label}
          </Link>
        </li>
      ))}
    </styled.ol>
  )
  return (
    <>
      <styled.header display="grid" gap="3">
        <span className={eyebrow}>Infinite Rift</span>
        <h1 className={pageTitle}>Navigation spatiale</h1>
        <styled.p textStyle="sm" color="muted.foreground">
          Chaque salle ouvre une section de RIFT//OS. Les hauteurs sont un repère visuel fixe, pas
          une mesure.
        </styled.p>
      </styled.header>
      <SceneFrame
        Scene={LazyInfiniteRift}
        props={{ rooms: ROOMS, active, onOpen: open }}
        fallback={fallback}
        label="Anneau des salles"
        height={520}
      />
      <styled.div display="flex" gap="3" alignItems="center" flexWrap="wrap">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setActive((active - 1 + ROOMS.length) % ROOMS.length)}
        >
          Salle précédente
        </Button>
        <styled.span aria-live="polite" fontWeight="medium" minW="40" textAlign="center">
          {current?.label}
        </styled.span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setActive((active + 1) % ROOMS.length)}
        >
          Salle suivante
        </Button>
        <Button
          type="button"
          size="sm"
          variant="accent"
          onClick={() => current && open(current.id)}
        >
          Entrer
        </Button>
      </styled.div>
    </>
  )
}
