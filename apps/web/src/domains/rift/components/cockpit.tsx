/**
 * Univers: the entry sequence (an orbit of the last 20 games forming around the
 * player, once, skipped under reduced motion) and the daily cockpit. Daily mode
 * stays fast: plain HTML and SVG, no WebGL.
 */
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion'
import type { RiftOverview } from '../api'
import { CONFIDENCE_FR, fmtDec, fmtPct, roleLabel, tierLabel } from '../format'
import { buildCockpit, continuityLinks } from '../view-models'
import { GameTable } from './game-table'
import {
  ContinuityLinks,
  enoughSample,
  Guarded,
  IntervalBar,
  linkStyle,
  Method,
  mono,
  SampleNote,
  Section,
  SourceLine,
  Stat,
  StatRow,
  pageTitle,
} from './primitives'

const orbitDot = css({
  transitionProperty: 'opacity, transform',
  transitionDuration: 'signature',
  transitionTimingFunction: 'outQuart',
  transformBox: 'fill-box',
  transformOrigin: 'center',
  '&[data-state=hidden]': { opacity: 0, transform: 'scale(0.4)' },
  '&[data-state=shown]': { opacity: 1, transform: 'scale(1)' },
})

/** Entry sequence: each dot is a real recent game, oldest first; a link to its replay. */
function GameOrbit({ form, name }: { form: RiftOverview['form']; name: string }) {
  const reducedMotion = usePrefersReducedMotion()
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  const ordered = [...form].reverse()
  const size = 260
  const radius = 104
  return (
    <styled.div display="grid" gap="2">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className={css({ w: 'full', maxW: '72', h: 'auto', mx: 'auto' })}
        role="img"
        aria-label={`${name} : ${ordered.filter(game => game.win).length} victoires sur les ${ordered.length} dernières parties`}
      >
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--colors-border)" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius * 0.62}
          fill="none"
          stroke="var(--colors-domain-accent)"
          strokeOpacity="0.25"
          strokeDasharray="2 6"
        />
        {ordered.map((game, index) => {
          const angle = (index / Math.max(1, ordered.length)) * Math.PI * 2 - Math.PI / 2
          return (
            <a
              key={game.matchId}
              href={`/rift/parties/${encodeURIComponent(game.matchId)}`}
              aria-label={`Partie ${index + 1} : ${game.win ? 'victoire' : 'défaite'}`}
            >
              <circle
                className={orbitDot}
                data-state={shown || reducedMotion ? 'shown' : 'hidden'}
                style={{
                  transitionDelay: reducedMotion
                    ? '0s'
                    : `calc(${index} * var(--durations-fast) / 4)`,
                }}
                cx={size / 2 + Math.cos(angle) * radius}
                cy={size / 2 + Math.sin(angle) * radius}
                r={game.win ? 7 : 5}
                fill={game.win ? 'var(--colors-positive)' : 'var(--colors-negative)'}
                stroke="var(--colors-surface-1)"
                strokeWidth="2"
              >
                <title>{game.win ? 'Victoire' : 'Défaite'}</title>
              </circle>
            </a>
          )
        })}
        <text
          x={size / 2}
          y={size / 2 - 4}
          textAnchor="middle"
          fontSize="15"
          fontWeight="600"
          fill="var(--colors-foreground)"
        >
          {name}
        </text>
        <text
          x={size / 2}
          y={size / 2 + 16}
          textAnchor="middle"
          fontSize="11"
          fill="var(--colors-muted-foreground)"
          fontFamily="var(--fonts-mono)"
        >
          {ordered.length} dernières parties
        </text>
      </svg>
      <styled.div
        display="flex"
        justifyContent="center"
        gap="5"
        textStyle="xs"
        color="muted.foreground"
      >
        <styled.span display="inline-flex" alignItems="center" gap="2">
          <styled.span aria-hidden="true" boxSize="3.5" rounded="full" bg="positive" />
          Victoire
        </styled.span>
        <styled.span display="inline-flex" alignItems="center" gap="2">
          <styled.span aria-hidden="true" boxSize="2.5" rounded="full" bg="negative" />
          Défaite
        </styled.span>
      </styled.div>
    </styled.div>
  )
}

export function Cockpit({ overview }: { overview: RiftOverview }) {
  const model = buildCockpit(overview)
  return (
    <>
      <styled.section
        aria-labelledby="rift-universe-title"
        display="grid"
        gap="6"
        gridTemplateColumns={{ base: '1fr', lg: '1.1fr 1fr' }}
        alignItems="center"
      >
        <styled.div display="grid" gap="4">
          <h1 id="rift-universe-title" className={pageTitle}>
            {model.title}
          </h1>
          <SourceLine provenance={overview.provenance} source={overview.source} />
          <StatRow>
            <Stat
              label="Rang officiel"
              value={
                model.rank ? `${tierLabel(model.rank.tier)} ${model.rank.division}` : 'Non classé'
              }
              {...(model.rank ? { detail: `${model.rank.leaguePoints} LP` } : {})}
            />
            <Stat
              label="Victoires"
              value={
                <Guarded n={overview.summary.games}>{fmtPct(overview.summary.winRate)}</Guarded>
              }
            />
            <Stat label="KDA moyen" value={fmtDec(overview.summary.kda)} />
            <Stat
              label="CS par minute"
              value={fmtDec(overview.summary.csPerMin)}
              detail={roleLabel(overview.profile.mainRole)}
            />
          </StatRow>
        </styled.div>
        <GameOrbit form={overview.form} name={model.title} />
      </styled.section>

      <styled.div display="grid" gap="8" gridTemplateColumns={{ base: '1fr', lg: '1fr 1fr' }}>
        <Section
          id="rift-dna-summary"
          title="ADN du joueur"
          actions={
            <Link to="/rift/identite" className={linkStyle}>
              Explorer l’ADN
            </Link>
          }
        >
          <styled.ul display="grid" gap="3">
            {overview.dna.map(dimension => (
              <styled.li
                key={dimension.id}
                display="grid"
                gridTemplateColumns="7rem 1fr 3rem"
                gap="3"
                alignItems="center"
              >
                <styled.span textStyle="sm">{dimension.label}</styled.span>
                {dimension.score === null ? (
                  <SampleNote n={dimension.n} status="insufficient-sample" />
                ) : (
                  <IntervalBar
                    value={dimension.score / 100}
                    low={dimension.score / 100}
                    high={dimension.score / 100}
                    label={`${dimension.label}, ${CONFIDENCE_FR[dimension.confidence]}`}
                  />
                )}
                <styled.span textStyle="sm" textAlign="right" className={mono}>
                  {dimension.score ?? 'n/d'}
                </styled.span>
              </styled.li>
            ))}
          </styled.ul>
          <Method>
            <p>Score 0 à 100 : percentile moyen face à la population du même rôle. Repère à 50.</p>
          </Method>
        </Section>

        <Section
          id="rift-quest-summary"
          title="Quête en cours"
          actions={
            <Link to="/rift/progression" className={linkStyle}>
              Toutes les quêtes
            </Link>
          }
        >
          {model.nextQuest ? (
            <styled.div display="grid" gap="2">
              <styled.p textStyle="md" fontWeight="medium">
                {model.nextQuest.title}
              </styled.p>
              <styled.p textStyle="sm" color="muted.foreground" className={mono}>
                {model.nextQuest.progress.met} objectifs atteints sur{' '}
                {model.nextQuest.progress.played} parties jouées,{' '}
                {model.nextQuest.progress.required} requis
              </styled.p>
            </styled.div>
          ) : (
            <styled.p textStyle="sm" color="muted.foreground">
              Pas assez de parties pour proposer une quête mesurable.
            </styled.p>
          )}
        </Section>
      </styled.div>

      <Section
        id="rift-insights"
        title="Découvertes récentes"
        actions={
          <Link to="/rift/decouvertes" className={linkStyle}>
            Pattern Room
          </Link>
        }
      >
        {overview.insights.length === 0 ? (
          <styled.p textStyle="sm" color="muted.foreground">
            Aucune découverte au-dessus du seuil choisi.
          </styled.p>
        ) : (
          <styled.ul
            display="grid"
            gap="5"
            gridTemplateColumns={{ base: '1fr', md: 'repeat(2, minmax(0, 1fr))' }}
          >
            {overview.insights.map(insight => (
              <styled.li
                key={insight.id}
                display="grid"
                gap="2"
                borderLeftWidth="2px"
                borderColor="domain.accent/50"
                pl="4"
              >
                <styled.p fontWeight="medium">{insight.title}</styled.p>
                <styled.p textStyle="sm" color="muted.foreground">
                  {insight.body}
                </styled.p>
                <ContinuityLinks
                  {...continuityLinks({
                    matchIds: insight.evidenceMatchIds,
                    replayMatchId: insight.links.replayMatchId,
                    coachQuestion: insight.links.coachQuestion,
                    questMetric: insight.links.questMetric,
                  })}
                />
              </styled.li>
            ))}
          </styled.ul>
        )}
      </Section>

      <Section
        id="rift-recent"
        title="Dernières parties"
        actions={
          <Link to="/rift/parties" className={linkStyle}>
            Toutes les parties
          </Link>
        }
      >
        <GameTable games={overview.recent} caption="Dernières parties" />
      </Section>

      <Section
        id="rift-top-champions"
        title="Champions les plus joués"
        actions={
          <Link to="/rift/champions" className={linkStyle}>
            Galaxie
          </Link>
        }
      >
        <styled.ul display="grid" gap="3">
          {overview.topChampions.map(champion => (
            <styled.li
              key={champion.championId}
              display="grid"
              gridTemplateColumns={{ base: '8rem 1fr', md: '10rem 1fr 9rem' }}
              gap="3"
              alignItems="center"
            >
              <Link
                to="/rift/champions/$championId"
                params={{ championId: String(champion.championId) }}
                className={linkStyle}
              >
                {champion.name}
              </Link>
              {enoughSample(champion.games) ? (
                <IntervalBar
                  value={champion.winRate}
                  low={champion.wilson.low}
                  high={champion.wilson.high}
                  label={`${champion.name}, taux de victoire`}
                />
              ) : (
                <Guarded n={champion.games}>{null}</Guarded>
              )}
              <styled.span
                textStyle="xs"
                color="muted.foreground"
                className={mono}
                display={{ base: 'none', md: 'inline' }}
              >
                {champion.games} parties
              </styled.span>
            </styled.li>
          ))}
        </styled.ul>
      </Section>
    </>
  )
}
