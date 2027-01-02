import { css } from '@finance-os/styled-system/css'
import { Button } from '@finance-os/ui/components'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { chessMutations, chessQueries } from '@/domains/chess/api'
import { Board, EmptyState, LabSection } from '@/domains/chess/components'
import { ChessFrame } from '@/domains/chess/frame'
import { TransferSection } from '@/domains/chess/transfer'
import { Section, useIsOwner } from '@/domains/chess/use-section'
import { NotConfiguredState } from '@/domains/shared/provenance'

export const Route = createFileRoute('/_app/chess/entrainement')({
  staticData: { domain: 'chess' },
  component: TrainingPage,
})

const MOTIF_LABELS: Record<string, string> = {
  missed_mate: 'Mat manqué',
  back_rank: 'Dernière rangée',
  mate_threat: 'Menace de mat',
  hanging_piece: 'Pièce en prise',
  fork: 'Fourchette',
  pin: 'Clouage',
  skewer: 'Enfilade',
  discovered_attack: 'Découverte',
  missed_threat: 'Menace non vue',
  other: 'Autre',
}

function TrainingPage() {
  const isOwner = useIsOwner()
  return (
    <ChessFrame heading="Entraînement" provenance={isOwner ? 'private' : null}>
      {isOwner ? (
        <>
          <Exercises />
          <TransferSection motifLabels={MOTIF_LABELS} />
          <Journal />
          <Coach />
        </>
      ) : (
        <NotConfiguredState
          title="Réservé au propriétaire"
          detail="L’entraînement, le journal et le coach demandent la session administrateur."
        />
      )}
    </ChessFrame>
  )
}

function Exercises() {
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const review = useMutation({
    mutationFn: ({ id, grade }: { id: string; grade: number }) =>
      chessMutations.reviewExercise(id, grade),
  })
  return (
    <Section options={chessQueries.training()}>
      {data => {
        const exercise = data.exercises[index % Math.max(1, data.exercises.length)]
        if (!exercise)
          return <EmptyState>Pas encore d’exercice : il faut des erreurs analysées.</EmptyState>
        const next = () => {
          setIndex(value => value + 1)
          setRevealed(false)
        }
        return (
          <LabSection
            title={`Exercice ${(index % data.exercises.length) + 1} sur ${data.exercises.length}`}
            caption="Positions tirées de parties terminées uniquement, calculées à l’avance. Aucune analyse en direct."
          >
            <div
              className={css({
                display: 'grid',
                gridTemplateColumns: { base: '1fr', md: '22rem 1fr' },
                gap: '8',
              })}
            >
              <Board fen={exercise.fen} flipped={exercise.fen.split(' ')[1] === 'b'} />
              <div className={css({ display: 'grid', gap: '3', alignContent: 'start' })}>
                <p className={css({ textStyle: 'sm', color: 'muted.foreground' })}>
                  Trouvez le coup du moteur. Difficulté {exercise.difficulty} sur 5.
                </p>
                {revealed ? (
                  <>
                    <p className={css({ fontSize: '2xl', fontFamily: 'mono' })}>
                      {exercise.solutionSan}
                    </p>
                    <p className={css({ textStyle: 'sm' })}>
                      Motif : {MOTIF_LABELS[exercise.motif] ?? exercise.motif}
                    </p>
                    <div
                      className={css({ display: 'flex', gap: '2', flexWrap: 'wrap' })}
                      role="group"
                      aria-label="Auto-évaluation"
                    >
                      {[
                        { grade: 1, label: 'Raté' },
                        { grade: 3, label: 'Difficile' },
                        { grade: 4, label: 'Correct' },
                        { grade: 5, label: 'Facile' },
                      ].map(option => (
                        <Button
                          key={option.grade}
                          variant="outline"
                          size="sm"
                          disabled={review.isPending}
                          onClick={() => {
                            review.mutate({ id: exercise.id, grade: option.grade })
                            next()
                          }}
                        >
                          {option.label}
                        </Button>
                      ))}
                    </div>
                  </>
                ) : (
                  <Button size="sm" onClick={() => setRevealed(true)}>
                    Révéler la solution
                  </Button>
                )}
              </div>
            </div>
          </LabSection>
        )
      }}
    </Section>
  )
}

function Journal() {
  const queryClient = useQueryClient()
  const journal = useQuery(chessQueries.ownerJournal())
  const [note, setNote] = useState('')
  const add = useMutation({
    mutationFn: () =>
      chessMutations.addJournal({
        entryDate: new Date().toISOString().slice(0, 10),
        gameId: null,
        note,
        tags: [],
      }),
    onSuccess: () => {
      setNote('')
      void queryClient.invalidateQueries({ queryKey: chessQueries.ownerJournal().queryKey })
    },
  })
  return (
    <LabSection title="Journal privé" note="Visible par le propriétaire uniquement. Jamais publié.">
      <form
        className={css({ display: 'grid', gap: '2', maxW: '2xl' })}
        onSubmit={event => {
          event.preventDefault()
          if (note.trim()) add.mutate()
        }}
      >
        <label className={css({ textStyle: 'sm' })} htmlFor="chess-journal-note">
          Note du jour
        </label>
        <textarea
          id="chess-journal-note"
          value={note}
          onChange={event => setNote(event.target.value)}
          rows={3}
          maxLength={4000}
          className={css({
            bg: 'surface.1',
            borderWidth: '1px',
            borderColor: 'border',
            rounded: 'control',
            p: '2',
          })}
        />
        <Button type="submit" size="sm" disabled={add.isPending || note.trim().length === 0}>
          Ajouter
        </Button>
      </form>
      <ul className={css({ display: 'grid', gap: '2', textStyle: 'sm' })}>
        {(journal.data?.items ?? []).map(entry => (
          <li key={entry.id}>
            <span className={css({ fontFamily: 'mono', color: 'muted.foreground', mr: '3' })}>
              {entry.entryDate}
            </span>
            {entry.note}
          </li>
        ))}
      </ul>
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
