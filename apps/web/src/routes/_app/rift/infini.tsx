import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button } from '@finance-os/ui/components'
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight'
import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { linkStyle, pageTitle } from '@/domains/rift/components/primitives'
import type { Room } from '@/domains/rift/scenes/infinite-rift-scene'
import { LazyInfiniteRift } from '@/domains/rift/scenes/loaders'
import { type LegendItem, SceneFrame } from '@/domains/rift/scenes/scene-frame'
import { RIFT_SECTIONS } from '@/domains/rift/view-models'

export const Route = createFileRoute('/_app/rift/infini')({
  staticData: { domain: 'rift', layout: 'immersive' },
  component: InfiniteRiftPage,
})

const control = css({ gap: '1.5', minH: '11' })

const ROOMS: Room[] = RIFT_SECTIONS.filter(section => section.id !== 'infini').map(section => ({
  id: section.id,
  label: section.label,
}))

const RING_LEGEND: LegendItem[] = [
  { kind: 'dot', tone: 'accent', label: 'Salle choisie' },
  { kind: 'faded', tone: 'muted', label: 'Autres salles' },
]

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
        <h1 className={pageTitle}>Navigation spatiale</h1>
      </styled.header>
      <SceneFrame
        Scene={LazyInfiniteRift}
        props={{ rooms: ROOMS, active, onOpen: open }}
        fallback={fallback}
        label="Anneau des salles"
        question="Quelle salle ouvrir ?"
        legend={RING_LEGEND}
        height={520}
      />
      <styled.div display="flex" gap="3" alignItems="center" flexWrap="wrap">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={control}
          onClick={() => setActive((active - 1 + ROOMS.length) % ROOMS.length)}
        >
          <CaretLeftIcon size={20} aria-hidden="true" />
          Salle précédente
        </Button>
        <styled.span aria-live="polite" fontWeight="medium" minW="40" textAlign="center">
          {current?.label}
        </styled.span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={control}
          onClick={() => setActive((active + 1) % ROOMS.length)}
        >
          Salle suivante
          <CaretRightIcon size={20} aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="accent"
          className={control}
          onClick={() => current && open(current.id)}
        >
          Entrer
          <ArrowRightIcon size={20} aria-hidden="true" />
        </Button>
      </styled.div>
    </>
  )
}
