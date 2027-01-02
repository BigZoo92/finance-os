import { createFileRoute, redirect } from '@tanstack/react-router'
import { RADAR_REDIRECT } from './signaux/index'

export const Route = createFileRoute('/_app/actualites')({
  staticData: { domain: 'finance' },
  beforeLoad: () => {
    throw redirect(RADAR_REDIRECT)
  },
  component: () => null,
})
