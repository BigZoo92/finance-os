import { positionsAt } from '@finance-os/rift/analytics'
/**
 * Replay Lab with Time Travel. A Match-V5 timeline is one frame per minute plus
 * timestamped events: markers are solid on a frame (observed) and hollow dashed
 * between frames (linear interpolation, an estimate). Playback is user-started,
 * uses requestAnimationFrame writes to state at most every 100 ms of game time.
 */
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { token } from '@finance-os/styled-system/tokens'
import { Button } from '@finance-os/ui/components'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RiftGame } from '../api'
import { fmtMinutes } from '../format'
import { replayFrame, toMapPoint } from '../view-models'
import { RiftMapBackdrop } from './charts'
import { eyebrow, mono } from './primitives'

const SIZE = 360
const fmtClock = (ms: number) =>
  `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`

export function ReplayLab({
  game,
  timeMs,
  onTimeChange,
}: {
  game: RiftGame
  timeMs: number
  onTimeChange: (next: number | ((current: number) => number)) => void
}) {
  const replay = game.replay
  const durationMs = (replay?.durationS ?? 0) * 1000
  const [playing, setPlaying] = useState(false)
  const raf = useRef<number | null>(null)

  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    const tick = (now: number) => {
      const delta = now - last
      if (delta >= 50) {
        last = now
        // 1 real second = 30 game seconds.
        onTimeChange(current => {
          const next = current + delta * 30
          if (next >= durationMs) {
            setPlaying(false)
            return durationMs
          }
          return next
        })
      }
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current)
    }
  }, [playing, durationMs, onTimeChange])

  const frame = useMemo(
    () => (replay ? replayFrame(game, positionsAt(replay, timeMs), timeMs, SIZE) : null),
    [game, replay, timeMs]
  )
  if (!replay || !frame)
    return (
      <styled.p textStyle="sm" color="muted.foreground">
        Timeline indisponible pour cette partie.
      </styled.p>
    )

  const observedNow = frame.markers.every(marker => marker.observed)
  const teamColor = (teamId: number) =>
    teamId === 100 ? token('colors.chart.2') : token('colors.chart.6')

  return (
    <styled.div
      display="grid"
      gap="5"
      gridTemplateColumns={{ base: '1fr', lg: 'minmax(0, 26rem) 1fr' }}
      alignItems="start"
    >
      <styled.div display="grid" gap="3">
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className={css({
            w: 'full',
            h: 'auto',
            rounded: 'surface',
            borderWidth: '1px',
            borderColor: 'border',
          })}
          role="img"
          aria-label={`Carte à ${fmtClock(timeMs)}, positions ${observedNow ? 'observées' : 'interpolées entre deux frames'}`}
        >
          <title>{`Replay à ${fmtClock(timeMs)}`}</title>
          <RiftMapBackdrop size={SIZE} />
          {frame.recentEvents.map(event =>
            event.x !== null && event.y !== null ? (
              <g
                key={event.id}
                transform={`translate(${toMapPoint(event.x, event.y, SIZE).x}, ${toMapPoint(event.x, event.y, SIZE).y})`}
                opacity={1 - (timeMs - event.timestampMs) / 60_000}
              >
                <path
                  d="M-5,-5L5,5M5,-5L-5,5"
                  stroke={
                    event.type === 'kill'
                      ? token('colors.foreground')
                      : token('colors.domain.accent')
                  }
                  strokeWidth="2"
                />
                <title>{event.label}</title>
              </g>
            ) : null
          )}
          {frame.markers.map(marker => (
            <g key={marker.participantId}>
              <circle
                cx={marker.x}
                cy={marker.y}
                r={marker.isFocus ? 8 : 6}
                fill={marker.observed ? teamColor(marker.teamId) : 'none'}
                stroke={marker.isFocus ? token('colors.domain.accent') : teamColor(marker.teamId)}
                strokeWidth={marker.isFocus ? 3 : 2}
                strokeDasharray={marker.observed ? undefined : '3 2'}
              >
                <title>{`${marker.championName}${marker.isFocus ? ' (vous)' : ''}, ${marker.observed ? 'position observée' : 'position interpolée'}`}</title>
              </circle>
            </g>
          ))}
        </svg>
        <styled.div display="flex" flexWrap="wrap" gap="4" textStyle="xs" color="muted.foreground">
          <styled.span display="inline-flex" alignItems="center" gap="1.5">
            <svg width="14" height="14" aria-hidden="true">
              <circle cx="7" cy="7" r="5" fill={token('colors.chart.2')} />
            </svg>
            Observée (frame)
          </styled.span>
          <styled.span display="inline-flex" alignItems="center" gap="1.5">
            <svg width="14" height="14" aria-hidden="true">
              <circle
                cx="7"
                cy="7"
                r="5"
                fill="none"
                stroke={token('colors.chart.2')}
                strokeWidth="2"
                strokeDasharray="3 2"
              />
            </svg>
            Interpolée (estimation)
          </styled.span>
          <span>Bleu : équipe 100, rouge : équipe 200, orange : vous</span>
        </styled.div>
      </styled.div>

      <styled.div display="grid" gap="4">
        <styled.div display="grid" gap="2">
          <styled.label htmlFor="rift-time-travel" className={eyebrow}>
            Time Travel
          </styled.label>
          <styled.div display="flex" gap="3" alignItems="center">
            <Button
              type="button"
              size="sm"
              className={css({ minH: '11' })}
              variant="outline"
              onClick={() => setPlaying(!playing)}
              aria-pressed={playing}
            >
              {playing ? 'Pause' : 'Lecture'}
            </Button>
            <input
              id="rift-time-travel"
              type="range"
              min={0}
              max={durationMs}
              step={5000}
              value={Math.round(timeMs)}
              onChange={event => {
                setPlaying(false)
                onTimeChange(Number(event.target.value))
              }}
              className={css({ flex: '1', minW: '0' })}
              aria-valuetext={`${fmtClock(timeMs)} sur ${fmtMinutes(durationMs / 60_000)}`}
            />
            <styled.span className={mono} textStyle="sm" minW="16" textAlign="right">
              {fmtClock(timeMs)}
            </styled.span>
          </styled.div>
          <styled.div display="flex" gap="2" flexWrap="wrap">
            {[5, 10, 15, 20, 25]
              .filter(minute => minute * 60_000 < durationMs)
              .map(minute => (
                <Button
                  key={minute}
                  type="button"
                  size="sm"
                  className={css({ minH: '11' })}
                  variant="ghost"
                  onClick={() => onTimeChange(minute * 60_000)}
                >
                  {minute} min
                </Button>
              ))}
          </styled.div>
        </styled.div>
        <styled.div display="grid" gap="2">
          <span className={eyebrow}>Événements jusqu’à {fmtClock(timeMs)}</span>
          <styled.ol
            display="grid"
            gap="1"
            maxH="64"
            overflowY="auto"
            textStyle="sm"
            aria-live="polite"
          >
            {frame.pastEvents
              .slice(-12)
              .reverse()
              .map(event => (
                <styled.li key={event.id} display="grid" gridTemplateColumns="3.5rem 1fr" gap="2">
                  <span className={mono}>{fmtClock(event.timestampMs)}</span>
                  <span>{event.label}</span>
                </styled.li>
              ))}
          </styled.ol>
        </styled.div>
      </styled.div>
    </styled.div>
  )
}
