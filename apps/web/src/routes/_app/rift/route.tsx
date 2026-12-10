import { createFileRoute, Outlet } from '@tanstack/react-router'
import { documentTitle } from '@/components/brand/brand'
import { DOMAINS } from '@/domains/registry'
import { RiftShell } from '@/domains/rift/components/rift-shell'

export const Route = createFileRoute('/_app/rift')({
  staticData: { domain: 'rift' },
  head: () => ({ meta: [{ title: documentTitle(DOMAINS.rift.label) }] }),
  component: RiftLayout,
})

function RiftLayout() {
  return (
    <RiftShell>
      <Outlet />
    </RiftShell>
  )
}
