import { styled } from '@finance-os/styled-system/jsx'
import { Link } from '@tanstack/react-router'
import type { RiftOverview } from '../api'
import { fmtDay, fmtDec, fmtMinutes, fmtSigned, roleLabel } from '../format'
import { ResultMark, srOnly, table, tableWrap, targetLink } from './primitives'

export type PublicGameRow = RiftOverview['recent'][number]

export function GameTable({
  games,
  caption,
}: {
  games: readonly PublicGameRow[]
  caption: string
}) {
  return (
    <div className={tableWrap}>
      <table className={table}>
        <caption className={srOnly}>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Résultat</th>
            <th scope="col">Champion</th>
            <th scope="col" data-num="">
              KDA
            </th>
            <th scope="col" data-num="">
              CS/min
            </th>
            <th scope="col" data-num="">
              Or à 15 min
            </th>
            <th scope="col" data-num="">
              Durée
            </th>
          </tr>
        </thead>
        <tbody>
          {games.map(game => (
            <tr key={game.matchId}>
              <td>
                <Link
                  to="/rift/parties/$matchId"
                  params={{ matchId: game.matchId }}
                  className={targetLink}
                >
                  {fmtDay(game.startedAt)}
                </Link>
              </td>
              <td>
                <ResultMark win={game.win} />
              </td>
              <td>
                {game.championName}
                <styled.span color="muted.foreground" textStyle="xs" ml="2">
                  {roleLabel(game.role)}
                </styled.span>
              </td>
              <td data-num="">
                {game.kills}/{game.deaths}/{game.assists}
              </td>
              <td data-num="">{fmtDec(game.csPerMin)}</td>
              <td data-num="">{fmtSigned(game.goldDiff15)}</td>
              <td data-num="">{fmtMinutes(game.durationMin)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
