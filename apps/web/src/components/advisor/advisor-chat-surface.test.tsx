// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DashboardAdvisorChatMessageResponse } from '@/features/dashboard-types'

// Rendered without a router: the link keeps its destination and search params as a plain href.
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    to,
    search,
    ...props
  }: ComponentProps<'a'> & {
    to?: string
    search?: Record<string, string>
    children?: ReactNode
  }) => (
    <a href={search ? `${to}?${new URLSearchParams(search).toString()}` : to} {...props}>
      {children}
    </a>
  ),
}))

import { AdvisorChatComposer } from './advisor-chat-composer'
import { AdvisorChatMessage } from './advisor-chat-message'

afterEach(cleanup)

const structuredMessage: DashboardAdvisorChatMessageResponse = {
  id: 42,
  role: 'assistant',
  content: 'Votre marge estimée reste positive ce mois-ci.',
  citations: [
    { label: 'Budget du mois', sourceId: 'source-secret-42' },
    { label: 'neo4j source_id: hidden' },
  ],
  assumptions: ['Dépenses récurrentes inchangées'],
  caveats: ['Une dépense ponctuelle peut modifier cette marge'],
  simulations: [{ label: 'Marge disponible', value: '320 €' }],
  provider: 'provider-secret',
  model: 'model-secret',
  createdAt: '2026-08-12T08:00:00.000Z',
}

describe('Advisor Chat message surface', () => {
  it('renders useful structured fields without technical metadata', () => {
    render(<AdvisorChatMessage message={structuredMessage} />)

    expect(screen.getByText(structuredMessage.content)).toBeTruthy()
    expect(screen.getByText('320 €')).toBeTruthy()
    expect(screen.getByText('Hypothétique')).toBeTruthy()
    expect(screen.getByText('Une dépense ponctuelle peut modifier cette marge')).toBeTruthy()
    expect(screen.getByText('Hypothèses')).toBeTruthy()
    expect(screen.queryByText('provider-secret')).toBeNull()
    expect(screen.queryByText('model-secret')).toBeNull()
    expect(screen.queryByText('source-secret-42')).toBeNull()
    expect(screen.queryByText(/neo4j/i)).toBeNull()
    // A model answer carries no deterministic label.
    expect(screen.queryByText('Réponse déterministe')).toBeNull()
  })

  it('keeps human references behind expandable disclosure', () => {
    render(<AdvisorChatMessage message={structuredMessage} />)

    const summary = screen.getByText('Références mentionnées')
    const details = summary.closest('details')
    expect(details?.open).toBe(false)
    fireEvent.click(summary)
    expect(details?.open).toBe(true)
    expect(screen.getByText('Budget du mois')).toBeTruthy()
  })
})

describe('Advisor Chat answer grounded on the decision', () => {
  // What the API stores for a deterministic answer read from the latest decision episode.
  const decisionAnswer: DashboardAdvisorChatMessageResponse = {
    id: 7,
    role: 'assistant',
    content:
      'Décision du 1 octobre 2026 : verser 500 € sur le PEA. Recommandations en attente : verser 500 € sur le PEA (ETF Monde).',
    citations: [
      { sourceType: 'decision_episode', sourceId: 'ep-10', label: 'Décision du 2026-10-01' },
      {
        sourceType: 'recommendation',
        sourceId: 'ep-10:CONTRIBUTE:pea:etf-world',
        label: 'Verser 500 € sur le PEA (ETF Monde).',
      },
    ],
    assumptions: [],
    caveats: [
      'Réponse déterministe : elle reprend la décision enregistrée sans rien calculer de nouveau.',
    ],
    simulations: [],
    provider: null,
    model: null,
    createdAt: '2026-10-11T08:00:00.000Z',
  }

  it('labels the deterministic answer and shows no estimate block', () => {
    render(<AdvisorChatMessage message={decisionAnswer} />)

    expect(screen.getByText('Réponse déterministe')).toBeTruthy()
    expect(screen.queryByText('Hypothétique')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Estimation' })).toBeNull()
  })

  it('opens the cited decision and recommendation on the decision page', () => {
    render(<AdvisorChatMessage message={decisionAnswer} />)

    fireEvent.click(screen.getByText('Références mentionnées'))
    const decision = screen.getByRole('link', { name: 'Décision du 1 oct. 2026' })
    const recommendation = screen.getByRole('link', {
      name: 'Verser 500 € sur le PEA (ETF Monde).',
    })
    expect(decision.getAttribute('href')).toBe('/investissements?decision=ep-10')
    expect(recommendation.getAttribute('href')).toBe('/investissements?decision=ep-10')
    expect(document.body.textContent).not.toContain('CONTRIBUTE:pea')
  })
})

describe('Advisor Chat composer', () => {
  it('gates both typing and sending in read-only mode', () => {
    const onSend = vi.fn()
    render(
      <AdvisorChatComposer
        value="Question"
        canSend={false}
        sending={false}
        notice={null}
        onChange={vi.fn()}
        onSend={onSend}
      />
    )

    expect(
      (screen.getByRole('textbox', { name: 'Écrire à Finance-OS' }) as HTMLTextAreaElement).disabled
    ).toBe(true)
    expect(
      (screen.getByRole('button', { name: 'Envoyer le message' }) as HTMLButtonElement).disabled
    ).toBe(true)
    expect(screen.getByText('Le chat est en lecture seule.')).toBeTruthy()
    expect(onSend).not.toHaveBeenCalled()
  })

  it('sends with Enter, preserves Shift Enter, and surfaces an uncertain send state', () => {
    const onSend = vi.fn()
    const onChange = vi.fn()
    render(
      <AdvisorChatComposer
        value="Question"
        canSend
        sending={false}
        notice={{ tone: 'warning', message: 'Envoi non confirmé.' }}
        onChange={onChange}
        onSend={onSend}
      />
    )

    const composer = screen.getByRole('textbox', { name: 'Écrire à Finance-OS' })
    fireEvent.change(composer, { target: { value: 'Question modifiée' } })
    expect(onChange).toHaveBeenCalledWith('Question modifiée')

    fireEvent.keyDown(composer, { key: 'Enter', shiftKey: true })
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.keyDown(composer, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Envoi non confirmé.')).toBeTruthy()
  })
})
