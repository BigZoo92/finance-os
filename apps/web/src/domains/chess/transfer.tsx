/**
 * C-21 Transfer to real games: for each motif mastered in training, its rate per
 * game before and after mastery, minus the trend of every other motif over the
 * same split. Owner only (it needs the private training history); visitors see
 * the method and an explicit "not measured" state, never a made-up result.
 */
import { css } from '@finance-os/styled-system/css'
import { useQuery } from '@tanstack/react-query'
import { chessQueries } from './api'
import { LabSection, tableClass } from './components'
import { formatNumber, formatSigned } from './view-model'

const METHOD =
  'Pour chaque motif maîtrisé (trois répétitions réussies), erreurs de ce motif par partie avant et après la date de maîtrise, moins l’évolution des autres motifs sur la même coupure. Une association, pas une preuve de causalité. Au moins 5 parties de chaque côté.'

const small = css({ textStyle: 'sm', color: 'muted.foreground' })

export function TransferSection({
  isOwner,
  motifLabels,
}: {
  isOwner: boolean
  motifLabels: Record<string, string>
}) {
  const owner = useQuery({ ...chessQueries.ownerTraining(), enabled: isOwner })
  const rows = owner.data?.transfer
  return (
    <LabSection title="Transfert vers les parties réelles" note={METHOD}>
      {!isOwner ? (
        <p className={small}>
          Non mesuré en vitrine : le transfert se calcule sur l’historique d’entraînement privé du
          propriétaire.
        </p>
      ) : owner.isPending ? (
        <p className={small} role="status">
          Chargement de l’historique d’entraînement
        </p>
      ) : owner.isError ? (
        <p className={small} role="alert">
          Historique d’entraînement indisponible.
        </p>
      ) : rows === undefined ? (
        <p className={small}>
          Maîtrise {owner.data.mastery.mastered} sur {owner.data.mastery.total}. Le calcul du
          transfert n’est pas encore servi par l’API.
        </p>
      ) : rows.length === 0 ? (
        <p className={small}>Aucun motif maîtrisé pour l’instant : rien à comparer.</p>
      ) : (
        <table className={tableClass}>
          <thead>
            <tr>
              <th>Motif</th>
              <th>Maîtrisé le</th>
              <th>Avant (par partie)</th>
              <th>Après (par partie)</th>
              <th>Effet net</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.motif}>
                <td>{motifLabels[row.motif] ?? row.motif}</td>
                <td>{row.masteredOn}</td>
                <td data-num="">
                  {formatNumber(row.rateBefore, 2)}{' '}
                  <span className={css({ color: 'muted.foreground' })}>n {row.gamesBefore}</span>
                </td>
                <td data-num="">
                  {formatNumber(row.rateAfter, 2)}{' '}
                  <span className={css({ color: 'muted.foreground' })}>n {row.gamesAfter}</span>
                </td>
                <td data-num="">
                  {row.status === 'insufficient' ? 'n insuffisant' : formatSigned(row.effect, 2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </LabSection>
  )
}
