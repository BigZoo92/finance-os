import { describe, expect, it, vi } from 'vitest'

vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: object) => ({ options }),
}))

type HeadRoute = { options: { head?: () => { meta: { title?: string }[] } } }

const titleOf = (route: unknown) => (route as HeadRoute).options.head?.().meta[0]?.title

describe('domain document titles', () => {
  it('names Maison and RIFT//OS pages instead of the bare default', async () => {
    const maison = await import('./_app/maison/index')
    const rift = await import('./_app/rift/route')
    expect(titleOf(maison.Route)).toBe('Maison | BigZoo-OS')
    expect(titleOf(rift.Route)).toBe('RIFT//OS | BigZoo-OS')
  })
})
