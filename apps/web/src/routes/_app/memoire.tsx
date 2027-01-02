import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_app/memoire')({
  staticData: { domain: 'finance' },
  beforeLoad: () => {
    throw redirect({
      to: '/ia/memoire',
      search: { node: undefined, lens: undefined },
      statusCode: 301,
    })
  },
  component: () => null,
})
