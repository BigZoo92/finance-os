/**
 * C-13 Chess Twin: positions similar to the player's costliest errors, found by
 * the exact kNN on structural features, with the held-out baseline evaluation
 * that decides whether the similarity carries any signal.
 */
import { css } from '@finance-os/styled-system/css'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import type { ChessDiscoveries } from './api'
import { Board, chip, chips, LabSection, Reading, readingsRow, tableClass } from './components'
import { formatNumber, formatPercent } from './view-model'

type Twin = ChessDiscoveries['twin']

const FEATURE_LABELS: Record<string, string> = {
  phase: 'phase',
  materialBalance: 'bilan matériel',
  mobilityOwn: 'mobilité',
  mobilityOpponent: 'mobilité adverse',
  shieldOwn: 'bouclier du roi',
  shieldOpponent: 'bouclier adverse',
  attackersOnOwnKing: 'attaquants sur le roi',
  attackersOnOpponentKing: 'attaquants sur le roi adverse',
  passedOwn: 'pions passés',
  passedOpponent: 'pions passés adverses',
  isolatedOwn: 'pions isolés',
  doubledOwn: 'pions doublés',
}

const small = css({ textStyle: 'xs', color: 'muted.foreground' })

/** True when kNN beats every baseline on both metrics (lower MAE, higher precision). */
export const twinBeatsBaselines = (evaluation: Twin['evaluation']) => {
  const [knn, ...baselines] = evaluation.methods
  if (!knn || knn.mae === null || knn.precisionAtTop === null || baselines.length === 0)
    return false
  return baselines.every(
    b =>
      b.mae !== null &&
      b.precisionAtTop !== null &&
      (knn.mae ?? 1) < b.mae &&
      (knn.precisionAtTop ?? 0) > b.precisionAtTop
  )
}

export function TwinView({ twin }: { twin: Twin }) {
  const [index, setIndex] = useState(0)
  const evaluation = twin.evaluation
  const verdict = twinBeatsBaselines(evaluation)
  const current = twin.cases[index] ?? twin.cases[0]
  const knn = evaluation.methods[0]
  return (
    <>
      <div className={readingsRow}>
        <Reading
          label="Positions indexées"
          value={evaluation.trainPositions}
          hint={`${evaluation.trainGames} parties anciennes`}
        />
        <Reading
          label="Positions testées"
          value={evaluation.testPositions}
          hint={`${evaluation.testGames} parties récentes, jamais vues`}
        />
        <Reading
          label="Taux d’erreur réel"
          value={formatPercent(evaluation.baseRate, 1)}
          hint={`perte ≥ ${formatNumber(evaluation.errorLoss * 100, 0)} points`}
        />
        <Reading
          label="Erreurs dans le top 10 %"
          value={formatPercent(knn?.precisionAtTop ?? null, 1)}
          hint="positions jugées les plus risquées par le kNN"
        />
      </div>
      <LabSection
        title="Le jumeau bat-il le hasard ?"
        note={`k = ${evaluation.k}. Séparation chronologique : l’index ne contient que des parties plus anciennes. ${evaluation.limits}`}
      >
        <p className={css({ textStyle: 'sm', fontWeight: 'medium' })}>
          {verdict
            ? 'Oui sur cet échantillon : le kNN bat les trois références sur les deux mesures.'
            : 'Non : le kNN ne bat pas toutes les références. Les jumeaux restent descriptifs, sans valeur prédictive.'}
        </p>
        <table className={tableClass}>
          <thead>
            <tr>
              <th>Méthode</th>
              <th>Erreur absolue moyenne</th>
              <th>Erreurs dans le top 10 %</th>
            </tr>
          </thead>
          <tbody>
            {evaluation.methods.map(method => (
              <tr key={method.id}>
                <td>{method.label}</td>
                <td data-num="">
                  {method.mae === null ? 'n.d.' : `${formatNumber(method.mae * 100, 2)} pts`}
                </td>
                <td data-num="">{formatPercent(method.precisionAtTop, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={small}>
          Traits comparés : {twin.features.map(f => FEATURE_LABELS[f] ?? f).join(', ')}.
        </p>
      </LabSection>
      <LabSection
        title="Jumeaux des erreurs les plus coûteuses"
        note="Positions structurellement proches tirées d’autres parties terminées. Une ressemblance, pas une identité tactique."
      >
        {current ? (
          <>
            <div role="group" aria-label="Erreur de référence" className={chips}>
              {twin.cases.map((item, i) => (
                <button
                  key={`${item.query.gameId}-${item.query.ply}`}
                  type="button"
                  className={chip}
                  data-status={i === index ? 'active' : undefined}
                  aria-pressed={i === index}
                  onClick={() => setIndex(i)}
                >
                  {item.query.san} ({formatNumber(item.query.esLoss * 100, 0)} pts)
                </button>
              ))}
            </div>
            <div
              className={css({
                display: 'grid',
                gridTemplateColumns: { base: '1fr', md: '16rem 1fr' },
                gap: '6',
                pt: '4',
              })}
            >
              <figure className={css({ display: 'grid', gap: '2', alignContent: 'start' })}>
                <Board
                  fen={current.query.fen}
                  flipped={current.query.fen.split(' ')[1] === 'b'}
                  size={256}
                />
                <figcaption className={css({ textStyle: 'sm' })}>
                  Joué {current.query.san}, perte {formatNumber(current.query.esLoss * 100, 0)}{' '}
                  points.{' '}
                  <Link
                    to="/chess/parties/$gameId"
                    params={{ gameId: current.query.gameId }}
                    className={css({ textDecoration: 'underline', textUnderlineOffset: '3px' })}
                  >
                    Voir la partie
                  </Link>
                </figcaption>
                <span className={small}>
                  Erreur aussi chez {formatPercent(current.twinErrorShare)} des jumeaux.
                </span>
              </figure>
              <ul
                className={css({
                  display: 'grid',
                  gridTemplateColumns: {
                    base: 'repeat(2, minmax(0, 1fr))',
                    md: 'repeat(3, minmax(0, 1fr))',
                  },
                  gap: '4',
                })}
                aria-label="Jumeaux"
              >
                {current.twins.map(item => (
                  <li
                    key={`${item.gameId}-${item.ply}`}
                    className={css({ display: 'grid', gap: '1', alignContent: 'start' })}
                  >
                    <Board fen={item.fen} flipped={item.fen.split(' ')[1] === 'b'} size={160} />
                    <span className={css({ textStyle: 'xs', fontFamily: 'mono' })}>
                      d {formatNumber(item.distance, 3)}, {item.san}, perte{' '}
                      {item.esLoss === null ? 'n.d.' : `${formatNumber(item.esLoss * 100, 0)} pts`}
                    </span>
                    <Link
                      to="/chess/parties/$gameId"
                      params={{ gameId: item.gameId }}
                      className={css({
                        textStyle: 'xs',
                        minH: '11',
                        display: 'inline-flex',
                        alignItems: 'center',
                        textDecoration: 'underline',
                        textUnderlineOffset: '3px',
                      })}
                    >
                      Partie {item.gameId.replace(/^showcase-/, '#')}, demi-coup {item.ply}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </>
        ) : (
          <p className={small}>Aucune erreur assez coûteuse pour chercher des jumeaux.</p>
        )}
      </LabSection>
    </>
  )
}
