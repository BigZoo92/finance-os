// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryTimeline } from './memory-timeline'

afterEach(cleanup)

const days = ['2026-01-10', '2026-02-14', '2026-04-26'].map(day => Date.parse(`${day}T00:00:00Z`))

describe('MemoryTimeline', () => {
  it('stays hidden without a history worth scrubbing', () => {
    const { container } = render(
      <MemoryTimeline days={days.slice(0, 2)} value={null} onChange={() => {}} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('starts at now and scrubs back to a dated memory, then returns to now at the end', () => {
    const onChange = vi.fn()
    const { rerender } = render(<MemoryTimeline days={days} value={null} onChange={onChange} />)
    const slider = screen.getByRole('slider', { name: 'Mémoire actuelle' })

    fireEvent.change(slider, { target: { value: '0' } })
    expect(onChange).toHaveBeenLastCalledWith(days[0])

    rerender(<MemoryTimeline days={days} value={days[0] ?? null} onChange={onChange} />)
    expect(screen.getByRole('slider', { name: 'Mémoire au 10 janv. 2026' })).toHaveProperty(
      'value',
      '0'
    )
    fireEvent.change(screen.getByRole('slider'), { target: { value: '2' } })
    expect(onChange).toHaveBeenLastCalledWith(null)
  })
})
