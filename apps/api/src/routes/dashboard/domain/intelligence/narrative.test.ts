import { describe, expect, it } from 'bun:test'
import { getDemoInvestmentsView } from './demo-decision'
import type { StoredDecision } from './episode-record'
import { buildNarrativePrompt, issueCategory, narrativeFacts, verifyNarrative } from './narrative'

describe('decision narrative guard', () => {
  it('accepts a plain explanation and rejects figures, signs, links and promises', () => {
    expect(
      verifyNarrative({
        narrative:
          'Le moteur recommande de sortir d’un stablecoin non autorisé avant la fin de la période transitoire.',
        caveats: ['La conversion reste un échange entre actifs numériques.'],
      })
    ).toEqual({ ok: true, violations: [] })
    for (const [narrative, reason] of [
      ['Vendez 1 156 actions dès demain pour sécuriser vos gains.', 'contains a figure'],
      [
        'Réduire la ligne de quelques € pour rester dans la limite fixée.',
        'contains a currency or percent sign',
      ],
      ['Voir https://exemple.test pour comprendre la décision du moteur.', 'contains a link'],
      ['Cette opération est garantie et vous protège de toute perte future.', 'makes a promise'],
      [
        'Le moteur conseille d’investir cinq cents euros sur le fonds monde.',
        'spells out an amount',
      ],
      [
        'Le moteur conseille de placer mille sur le livret avant la fin du mois.',
        'contains a magnitude',
      ],
      [
        'Le moteur conseille de vendre la moitié de la ligne crypto ce mois-ci.',
        'states a proportion',
      ],
      ['Le moteur conseille de vendre ５ lignes avant la fin de la période.', 'contains a figure'],
      ['Le moteur conseille de vendre ٣ lignes avant la fin de la période.', 'contains a figure'],
    ] as const) {
      expect(verifyNarrative({ narrative, caveats: [] }).violations).toContain(reason)
    }
  })

  it('keeps names, amounts and account labels out of the prompt', () => {
    const view = getDemoInvestmentsView()
    const recommendations = [
      ...view.general,
      ...view.accounts.flatMap(account => account.recommendations),
    ]
    const stored = {
      episode: {
        decision: { headline: view.headline, withdrawn: view.withdrawn },
        dataQuality: {
          ...view.dataQuality,
          issues: ['aucun relevé complet pour Compte courant Martin', 'valeur inconnue : Action A'],
        },
        inputs: { policy: { approvedBy: 'owner' } },
      },
      recommendations,
    } as unknown as StoredDecision
    const prompt = buildNarrativePrompt(stored).userPrompt
    expect(prompt).not.toMatch(/\d{2,}|Action A|USDX|Martin|Courtier|Plateforme/)
    expect(narrativeFacts(stored).missingData).toEqual([
      'relevé de compte manquant',
      'valeur inconnue',
    ])
    expect(issueCategory('quelque chose de nouveau')).toBe('autre donnée manquante')
  })
})
