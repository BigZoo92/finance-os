import { createFileRoute, Outlet } from '@tanstack/react-router'
import { RiftShell } from '@/domains/rift/components/rift-shell'

export const Route = createFileRoute('/_app/rift')({
  staticData: { domain: 'rift' },
  component: RiftLayout,
})

function RiftLayout() {
  return (
    <RiftShell>
      <Outlet />
    </RiftShell>
  )
}
