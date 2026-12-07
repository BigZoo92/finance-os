// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

const { flags } = vi.hoisted(() => ({ flags: { advisor: 'false' as string | undefined } }))

vi.mock('@/lib/public-runtime-env', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/public-runtime-env')>()),
  readPublicRuntimeEnv: (key: string) =>
    key === 'VITE_AI_ADVISOR_ENABLED' ? flags.advisor : undefined,
}))

vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: object) => ({ options }),
}))

import { Route } from './index'

const recordingQueryClient = () => {
  const keys: string[] = []
  const record = async (options: { queryKey: unknown[] }) => {
    keys.push(String(options.queryKey[0]))
    return { mode: 'demo', user: null }
  }
  const client = new Proxy(
    {},
    { get: (_target, property) => (property === 'getQueryData' ? () => undefined : record) }
  )
  return { client, keys }
}

const runLoader = async () => {
  const { client, keys } = recordingQueryClient()
  const loader = (Route as unknown as { options: { loader: (input: unknown) => Promise<unknown> } })
    .options.loader
  await loader({ context: { queryClient: client } })
  return keys
}

describe('Mémoire and the Advisor feature flag', () => {
  it('requests nothing beyond auth when the Advisor is disabled for this instance', async () => {
    flags.advisor = 'false'
    expect(await runLoader()).toEqual(['auth'])
  })

  it('prefetches the knowledge graph when the Advisor is enabled', async () => {
    flags.advisor = 'true'
    const keys = await runLoader()
    expect(keys.length).toBeGreaterThan(1)
  })
})
