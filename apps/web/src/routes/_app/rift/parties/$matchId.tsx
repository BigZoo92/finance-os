import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button } from '@finance-os/ui/components'
import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import {
  ownerMutations,
  prefetchRift,
  type RiftGame,
  riftQueries,
  useRiftScope,
} from '@/domains/rift/api'
import { DivergingColumns, Sparkline } from '@/domains/rift/components/charts'
import {
  Method,
  mono,
  QueryView,
  ResultMark,
  Section,
  SourceLine,
  srOnly,
  table,
  tableWrap,
  pageTitle,
} from '@/domains/rift/components/primitives'
import { ReplayLab } from '@/domains/rift/components/replay-lab'
import {
  CLAIM_KIND_FR,
  fmtInt,
  fmtMinutes,
  fmtPct,
  fmtSigned,
  roleLabel,
} from '@/domains/rift/format'
import { authMeQueryOptions } from '@/features/auth-query-options'

export const Route = createFileRoute('/_app/rift/parties/$matchId')({
  staticData: { domain: 'rift' },
  loader: ({ context, params }) =>
    prefetchRift(context.queryClient, scope => [riftQueries.game(scope, params.matchId, 10)]),
  component: MatchPage,
})

function MatchPage() {
  const { matchId } = Route.useParams()
  const scope = useRiftScope()
  const game = useQuery(riftQueries.game(scope, matchId, 10))
  return (
    <QueryView query={game} label="Partie">
      {data => <Match data={data} />}
    </QueryView>
  )
}

function Match({ data }: { data: RiftGame }) {
  const [timeMs, setTimeMs] = useState(10 * 60_000)
  const game = data.game
  return (
    <>
      <styled.header display="grid" gap="3">
        <h1 className={pageTitle}>
          {game.championName} face à {game.opponentName ?? 'n/d'}
        </h1>
        <styled.div display="flex" flexWrap="wrap" gap="4" alignItems="center" textStyle="sm">
          <ResultMark win={game.win} />
          <span className={mono}>
            {game.kills}/{game.deaths}/{game.assists}
          </span>
          <span>{roleLabel(game.role)}</span>
          <span className={mono}>{fmtMinutes(game.durationMin)}</span>
        </styled.div>
        <SourceLine provenance={data.provenance} source={data.source} />
      </styled.header>

      <Section id="rift-replay" title="Replay et Time Travel">
        <ReplayLab game={data} timeMs={timeMs} onTimeChange={setTimeMs} />
        <Method>
          <p>{data.timelineNote}</p>
        </Method>
      </Section>

      <Section id="rift-moments" title="Moment Explorer">
        <styled.ol display="grid" gap="2">
          {data.moments.map(moment => (
            <styled.li
              key={moment.id}
              display="grid"
              gridTemplateColumns={{ base: '4rem 1fr', md: '4rem 1fr 10rem 6rem' }}
              gap="3"
              alignItems="center"
            >
              <Button
                type="button"
                size="sm"
                className={css({ minH: '11', minW: '11' })}
                variant="ghost"
                onClick={() => setTimeMs(Math.max(0, moment.startMs - 15_000))}
                aria-label={`Aller au moment : ${moment.label}`}
              >
                {Math.floor(moment.startMs / 60_000)}:
                {String(Math.floor((moment.startMs % 60_000) / 1000)).padStart(2, '0')}
              </Button>
              <styled.span textStyle="sm">{moment.label}</styled.span>
              <styled.span textStyle="xs" className={mono} display={{ base: 'none', md: 'inline' }}>
                {moment.winProbabilityBefore !== null && moment.winProbabilityAfter !== null
                  ? `${fmtPct(moment.winProbabilityBefore)} vers ${fmtPct(moment.winProbabilityAfter)}`
                  : 'n/d'}
              </styled.span>
              <styled.span
                textStyle="xs"
                className={mono}
                display={{ base: 'none', md: 'inline' }}
                color={moment.teamGoldSwing >= 0 ? 'positive' : 'negative'}
              >
                {fmtSigned(moment.teamGoldSwing)} or
              </styled.span>
            </styled.li>
          ))}
        </styled.ol>
        <Method>
          <p>
            Probabilité de victoire : {CLAIM_KIND_FR.estimate.toLowerCase()} empirique, fréquence de
            victoire de la population à la même minute et au même écart d’or d’équipe (tranches de 5
            min et 1 000 or).
          </p>
        </Method>
      </Section>

      {data.terrain ? (
        <Section id="rift-terrain" title="Gold et XP Terrain">
          <DivergingColumns
            values={data.terrain.teamGoldDiff}
            label="Écart d’or de l’équipe bleue par minute"
          />
          <Method>
            <p>
              Au-dessus de la ligne : avance de l’équipe bleue (100). Votre équipe :{' '}
              {data.participants.find(p => p.isFocus)?.teamId === 100 ? 'bleue' : 'rouge'}.
            </p>
          </Method>
          <div className={tableWrap}>
            <table className={table}>
              <caption className={srOnly}>Or total par joueur à 10, 15 et 20 minutes</caption>
              <thead>
                <tr>
                  <th scope="col">Champion</th>
                  <th scope="col" data-num="">
                    Or 15 min
                  </th>
                  <th scope="col">Courbe d’or</th>
                </tr>
              </thead>
              <tbody>
                {data.terrain.participants.map((participant, index) => (
                  <tr key={participant.participantId}>
                    <td>
                      {participant.championName}
                      <styled.span textStyle="xs" color="muted.foreground" ml="2">
                        {participant.teamId === 100 ? 'Bleue' : 'Rouge'}
                      </styled.span>
                    </td>
                    <td data-num="">{fmtInt(data.terrain?.gold[15]?.[index] ?? null)}</td>
                    <td>
                      <styled.div w="32">
                        <Sparkline
                          values={(data.terrain?.gold ?? []).map(row => row[index] ?? null)}
                          label={`Or de ${participant.championName}`}
                          width={128}
                          height={24}
                        />
                      </styled.div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}

      <OwnerNote matchId={game.matchId} />
    </>
  )
}

function OwnerNote({ matchId }: { matchId: string }) {
  const auth = useQuery(authMeQueryOptions())
  const note = useMutation(ownerMutations.note())
  const [body, setBody] = useState('')
  if (auth.data?.mode !== 'admin') return null
  return (
    <Section id="rift-note" title="Note privée">
      <styled.form
        display="grid"
        gap="2"
        onSubmit={event => {
          event.preventDefault()
          if (body.trim()) note.mutate({ matchId, body }, { onSuccess: () => setBody('') })
        }}
      >
        <styled.label display="grid" gap="1" textStyle="sm">
          Note sur cette partie
          <styled.textarea
            value={body}
            onChange={event => setBody(event.target.value)}
            rows={3}
            maxLength={2000}
            borderWidth="1px"
            borderColor="input"
            rounded="control"
            p="2"
            bg="surface.1"
          />
        </styled.label>
        <styled.div display="flex" gap="3" alignItems="center">
          <Button type="submit" size="sm" disabled={note.isPending || !body.trim()}>
            Enregistrer la note
          </Button>
          <styled.span
            role="status"
            textStyle="xs"
            color={note.isError ? 'negative' : 'muted.foreground'}
          >
            {note.isSuccess ? 'Note enregistrée' : note.isError ? 'Échec, réessayez' : ''}
          </styled.span>
        </styled.div>
      </styled.form>
    </Section>
  )
}
