import { createFileRoute, Outlet, useMatch } from '@tanstack/react-router'
import { documentTitle } from '@/components/brand/brand'
import { DOMAINS } from '@/domains/registry'
import { RiftShell } from '@/domains/rift/components/rift-shell'

export const Route = createFileRoute('/_app/rift')({
  staticData: { domain: 'rift' },
  head: () => ({ meta: [{ title: documentTitle(DOMAINS.rift.label) }] }),
  component: RiftLayout,
})

function RiftLayout() {
  // The overview is a full-bleed story with its own chapters and Riot notice: no domain frame.
  const isStory = useMatch({ from: '/_app/rift/', shouldThrow: false }) !== undefined
  if (isStory) return <Outlet />
  return (
    <RiftShell>
      <Outlet />
    </RiftShell>
  )
}
