import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'

interface Step {
  readonly name?: string
  readonly uses?: string
  readonly run?: string
  readonly env?: Record<string, string>
  readonly 'working-directory'?: string
  readonly with?: Record<string, string | number | boolean>
}

const workflow = Bun.YAML.parse(
  readFileSync(
    new URL('../../../../infra/repair/codex-repair.example.yml', import.meta.url),
    'utf8'
  )
) as {
  readonly permissions: Record<string, string>
  readonly jobs: Record<string, { readonly steps: ReadonlyArray<Step> }>
}

const steps = Object.values(workflow.jobs).flatMap(job => job.steps)
const checkouts = steps.filter(step => step.uses?.startsWith('actions/checkout@'))
const gateIndex = steps.findIndex(step => step.run?.includes('infra/repair/gate.ts'))

describe('repair workflow example (least privilege, trusted gate)', () => {
  it('keeps a read-only token and no secret', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect(JSON.stringify(steps)).not.toContain('secrets.')
  })

  it('checks out the default branch and the candidate into separate paths without credentials', () => {
    const trusted = checkouts.find(step => step.with?.path === 'trusted')
    const candidate = checkouts.find(step => step.with?.path === 'candidate')
    expect(trusted?.with?.ref).toBe('${{ github.event.repository.default_branch }}')
    expect(candidate?.with?.ref).toBe('${{ inputs.branch }}')
    for (const step of checkouts) expect(step.with?.['persist-credentials']).toBe(false)
  })

  it('runs the gate from the trusted checkout against the candidate repository', () => {
    const gate = steps[gateIndex]
    expect(gate?.run).toStartWith('bun trusted/infra/repair/gate.ts --repo candidate ')
    expect(gate?.env?.REPAIR_PROVIDER).toBe('${{ vars.REPAIR_PROVIDER }}')
    // Nothing from the candidate is installed or executed before the verdict.
    const firstCandidateRun = steps.findIndex(
      step => step.run !== undefined && step['working-directory'] === 'candidate'
    )
    expect(gateIndex).toBeGreaterThan(-1)
    expect(firstCandidateRun).toBeGreaterThan(gateIndex)
    for (const step of steps.slice(0, gateIndex)) {
      if (step.run !== undefined) expect(step['working-directory']).toBe('trusted')
    }
  })

  it('never interpolates an expression into a shell script', () => {
    for (const step of steps) expect(step.run ?? '').not.toContain('${{')
  })
})
