import { css } from '@finance-os/styled-system/css'
import { Button } from '@finance-os/ui/components'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { chessMutations, chessQueries } from '@/domains/chess/api'
import { LabSection } from '@/domains/chess/components'
import { ChessFrame } from '@/domains/chess/frame'
import { Section, useIsOwner } from '@/domains/chess/use-section'
import { NotConfiguredState } from '@/domains/shared/provenance'

export const Route = createFileRoute('/_app/chess/reglages')({
  staticData: { domain: 'chess' },
  component: SettingsPage,
})

const field = css({
  bg: 'surface.1',
  borderWidth: '1px',
  borderColor: 'border',
  rounded: 'control',
  px: '3',
  minH: '11',
})

function SettingsPage() {
  const isOwner = useIsOwner()
  return (
    <ChessFrame heading="Réglages" provenance={isOwner ? 'private' : null}>
      {isOwner ? (
        <>
          <OwnerSettings />
          <Coach />
        </>
      ) : (
        <NotConfiguredState
          title="Réservé au propriétaire"
          detail="Les réglages, le journal et le coach demandent la session administrateur."
        />
      )}
    </ChessFrame>
  )
}

function OwnerSettings() {
  const queryClient = useQueryClient()
  const settings = useQuery(chessQueries.ownerSettings())
  const [username, setUsername] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (input: {
      chesscomUsername: string | null
      syncEnabled: boolean
      timezone: string
    }) => chessMutations.saveSettings(input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['chess'] }),
  })
  const publish = useMutation({
    mutationFn: (enabled: boolean) => chessMutations.setPublication(enabled),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['chess'] }),
  })
  if (settings.isError)
    return (
      <NotConfiguredState
        title="Non configuré"
        detail="Le stockage CHESS LAB n’est pas encore disponible."
      />
    )
  const current = settings.data
  return (
    <LabSection
      title="Synchronisation et publication"
      note="Le collecteur lit uniquement les archives publiques des parties terminées. Aucune clé n’est demandée."
    >
      <form
        className={css({ display: 'grid', gap: '3', maxW: 'md' })}
        onSubmit={event => {
          event.preventDefault()
          const value = (username ?? current?.chesscomUsername ?? '').trim()
          save.mutate({
            chesscomUsername: value.length > 0 ? value : null,
            syncEnabled: true,
            timezone: current?.timezone ?? 'UTC',
          })
        }}
      >
        <label htmlFor="chess-username" className={css({ textStyle: 'sm' })}>
          Pseudo Chess.com
        </label>
        <input
          id="chess-username"
          className={field}
          value={username ?? current?.chesscomUsername ?? ''}
          onChange={event => setUsername(event.target.value)}
          pattern="[A-Za-z0-9_-]{3,25}"
          autoComplete="off"
        />
        <Button type="submit" size="sm" disabled={save.isPending}>
          Enregistrer
        </Button>
        {save.isError ? (
          <span className={css({ color: 'negative', textStyle: 'sm' })}>
            Enregistrement refusé.
          </span>
        ) : null}
      </form>
      <div className={css({ display: 'flex', gap: '3', alignItems: 'center', pt: '4' })}>
        <span className={css({ textStyle: 'sm' })}>
          Publication {current?.publicationEnabled ? 'active' : 'inactive'}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={publish.isPending || !current}
          onClick={() => publish.mutate(!current?.publicationEnabled)}
        >
          {current?.publicationEnabled ? 'Retirer la publication' : 'Publier mes parties'}
        </Button>
      </div>
    </LabSection>
  )
}

function Coach() {
  return (
    <LabSection
      title="Coach"
      note="Réponses calculées à partir des parties, avec preuves et limites. Aucun modèle de langage n’est appelé."
    >
      <Section options={chessQueries.ownerCoach()}>
        {data => (
          <dl className={css({ display: 'grid', gap: '4' })}>
            {data.answers.map(answer => (
              <div key={answer.id}>
                <dt className={css({ textStyle: 'sm', fontWeight: 'medium' })}>
                  {answer.question}
                </dt>
                <dd className={css({ textStyle: 'sm' })}>{answer.answer}</dd>
                <dd className={css({ textStyle: 'xs', color: 'muted.foreground' })}>
                  n {answer.n}. {answer.limits} Preuves :{' '}
                  {answer.evidence
                    .map(e => (e.ply ? `${e.gameId} (${e.ply})` : e.gameId))
                    .join(', ') || 'aucune'}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </Section>
    </LabSection>
  )
}
