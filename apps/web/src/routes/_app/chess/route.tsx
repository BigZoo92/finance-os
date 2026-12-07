import { createFileRoute, Outlet } from '@tanstack/react-router'
import { documentTitle } from '@/components/brand/brand'

/** CHESS LAB layout: domain accent and the document title for every chess page. */
export const Route = createFileRoute('/_app/chess')({
  staticData: { domain: 'chess' },
  head: () => ({ meta: [{ title: documentTitle('CHESS LAB') }] }),
  component: Outlet,
})
