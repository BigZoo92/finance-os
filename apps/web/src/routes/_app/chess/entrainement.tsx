import { css } from '@finance-os/styled-system/css'
import { Button } from '@finance-os/ui/components'
import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { chessMutations, chessQueries } from '@/domains/chess/api'
import { Board, EmptyState, LabSection } from '@/domains/chess/components'
import { ChessFrame } from '@/domains/chess/frame'
import { TransferSection } from '@/domains/chess/transfer'
import { Section, useIsOwner } from '@/domains/chess/use-section'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/chess/entrainement')({
  staticData: { domain: 'chess' },
  loader: ({ context }) => prefetchPanelQuery(context.queryClient, chessQueries.training()),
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
  const training = useQuery(chessQueries.training())
  const isOwner = useIsOwner()
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const review = useMutation({
    mutationFn: ({ id, grade }: { id: string; grade: number }) =>
      chessMutations.reviewExercise(id, grade),
  })
  return (
    <ChessFrame heading="Entraînement" provenance={training.data?.provenance ?? null}>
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
                      {isOwner ? (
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
                      ) : (
                        <Button variant="outline" size="sm" onClick={next}>
                          Exercice suivant
                        </Button>
                      )}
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
      <TransferSection isOwner={isOwner} motifLabels={MOTIF_LABELS} />
    </ChessFrame>
  )
}
