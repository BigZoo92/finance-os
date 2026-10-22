/**
 * AlphaFabric charts — growth of the counterfactual portfolios, PIT histogram and reliability of
 * P(r > 0). Thin marks on recessive axes, one scale per chart, identity never carried by color
 * alone (legend, direct labels, dash pattern), and a data table for every chart. Static: no
 * animation, so reduced motion changes nothing.
 */
import type {
  CalibrationBucketDto,
  CounterfactualPortfolioDto,
} from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { token } from '@finance-os/styled-system/tokens'
import { scaleBand, scaleLinear } from 'd3-scale'
import { line } from 'd3-shape'
import { useId, useMemo, useRef, useState } from 'react'
import { armLabel } from '@/features/intelligence/alpha'
import { formatDecimal, formatDecisionDate, formatRatio } from '@/features/intelligence/labels'
import { useElementWidth } from '@/lib/use-element-width'

const visuallyHidden = css({ srOnly: true })

const figure = css({ position: 'relative', minW: '0' })

const axisText = css({ fontFamily: 'mono', fontSize: '10px', fill: 'muted.foreground' })

const legend = css({
  display: 'flex',
  flexWrap: 'wrap',
  columnGap: '4',
  rowGap: '1',
  mb: '2',
  textStyle: 'xs',
  color: 'muted.foreground',
})

const tooltip = css({
  pointerEvents: 'none',
  position: 'absolute',
  top: '0',
  rounded: 'control',
  borderWidth: '1px',
  borderColor: 'border',
  bg: 'card',
  px: '2.5',
  py: '2',
  shadow: 'overlay',
  textStyle: 'xs',
  minW: '9rem',
})

const SERIES_STYLE: Record<string, { color: string; dash: string | undefined }> = {
  ADVISOR_ALL: { color: 'colors.chart.1', dash: undefined },
  PASSIVE_REFERENCE: { color: 'colors.chart.2', dash: undefined },
  DO_NOTHING: { color: 'colors.muted.foreground', dash: '5 4' },
}

const styleOf = (arm: string) =>
  SERIES_STYLE[arm] ?? { color: 'colors.muted.foreground', dash: '2 3' }

const tokenColor = (path: string) => token(path as Parameters<typeof token>[0])

function LegendSwatch({ arm }: { arm: string }) {
  const style = styleOf(arm)
  return (
    <svg width="18" height="8" aria-hidden="true">
      <line
        x1="1"
        x2="17"
        y1="4"
        y2="4"
        stroke={tokenColor(style.color)}
        strokeWidth="2"
        strokeDasharray={style.dash}
        strokeLinecap="round"
      />
    </svg>
  )
}

/** Growth of 100 of the plan as followed, the passive reference and doing nothing. */
export function GrowthChart({ growth }: { growth: CounterfactualPortfolioDto['growth'] }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const width = useElementWidth(containerRef)
  const [active, setActive] = useState<number | null>(null)
  const titleId = useId()
  const height = 220
  const margin = { top: 12, right: 112, bottom: 24, left: 36 }
  const innerWidth = Math.max(0, width - margin.left - margin.right)
  const innerHeight = height - margin.top - margin.bottom
  const dates = growth[0]?.points.map(point => point.date) ?? []

  const chart = useMemo(() => {
    if (innerWidth === 0 || dates.length < 2) return null
    const values = growth.flatMap(series => series.points.map(point => point.value))
    const low = Math.min(100, ...values)
    const high = Math.max(100, ...values)
    const pad = Math.max(0.5, (high - low) * 0.1)
    const x = scaleLinear()
      .domain([0, dates.length - 1])
      .range([0, innerWidth])
    const y = scaleLinear()
      .domain([low - pad, high + pad])
      .range([innerHeight, 0])
      .nice(4)
    const path = line<{ value: number }>()
      .x((_, index) => x(index))
      .y(point => y(point.value))
    // Direct labels at the end of each line, pushed apart so they never collide.
    const ends = growth
      .map(series => ({ arm: series.arm, y: y(series.points.at(-1)?.value ?? 100) }))
      .sort((left, right) => left.y - right.y)
    for (let index = 1; index < ends.length; index += 1) {
      const previous = ends[index - 1] as { y: number }
      const current = ends[index] as { y: number }
      if (current.y - previous.y < 13) current.y = previous.y + 13
    }
    return {
      x,
      y,
      ticks: y.ticks(4),
      lines: growth.map(series => ({ arm: series.arm, d: path(series.points) ?? '' })),
      ends,
    }
  }, [dates.length, growth, innerHeight, innerWidth])

  if (growth.length === 0 || dates.length < 2) {
    return (
      <styled.p textStyle="sm" color="muted.foreground">
        Pas assez de points pour tracer une courbe.
      </styled.p>
    )
  }

  const activeDate = active === null ? null : (dates[active] ?? null)
  return (
    <figure ref={containerRef} className={figure} aria-labelledby={titleId}>
      <figcaption id={titleId} className={visuallyHidden}>
        Croissance de 100, nette de frais et d’impôts, des portefeuilles contrefactuels
      </figcaption>
      <div className={legend}>
        {growth.map(series => (
          <styled.span key={series.arm} display="inline-flex" alignItems="center" gap="1.5">
            <LegendSwatch arm={series.arm} />
            {armLabel(series.arm)}
          </styled.span>
        ))}
      </div>
      {chart ? (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width="100%"
          height={height}
          role="img"
          aria-label="Croissance de 100 des portefeuilles contrefactuels"
          onPointerLeave={() => setActive(null)}
          onPointerMove={event => {
            const bounds = event.currentTarget.getBoundingClientRect()
            const relative = event.clientX - bounds.left - margin.left
            const index = Math.round((relative / Math.max(innerWidth, 1)) * (dates.length - 1))
            setActive(Math.max(0, Math.min(dates.length - 1, index)))
          }}
        >
          <g transform={`translate(${margin.left},${margin.top})`}>
            {chart.ticks.map(tick => (
              <g key={tick}>
                <line
                  x1="0"
                  x2={innerWidth}
                  y1={chart.y(tick)}
                  y2={chart.y(tick)}
                  stroke={tokenColor('colors.border')}
                  strokeDasharray={tick === 100 ? '3 3' : undefined}
                />
                <text x="-6" y={chart.y(tick)} dy="0.32em" textAnchor="end" className={axisText}>
                  {formatDecimal(tick, 1)}
                </text>
              </g>
            ))}
            {chart.lines.map(series => {
              const style = styleOf(series.arm)
              return (
                <path
                  key={series.arm}
                  d={series.d}
                  fill="none"
                  stroke={tokenColor(style.color)}
                  strokeWidth="2"
                  strokeDasharray={style.dash}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )
            })}
            {chart.ends.map(end => (
              <text key={end.arm} x={innerWidth + 8} y={end.y} dy="0.32em" className={axisText}>
                {armLabel(end.arm)}
              </text>
            ))}
            <text x="0" y={innerHeight + 16} className={axisText}>
              {formatDecisionDate(dates[0])}
            </text>
            <text x={innerWidth} y={innerHeight + 16} textAnchor="end" className={axisText}>
              {formatDecisionDate(dates.at(-1))}
            </text>
            {active !== null ? (
              <line
                x1={chart.x(active)}
                x2={chart.x(active)}
                y1="0"
                y2={innerHeight}
                stroke={tokenColor('colors.muted.foreground')}
                strokeDasharray="3 4"
                opacity="0.6"
              />
            ) : null}
          </g>
        </svg>
      ) : (
        <div style={{ height }} />
      )}
      {chart && active !== null && activeDate ? (
        <div
          className={tooltip}
          style={{
            left: Math.min(
              Math.max(chart.x(active) + margin.left - 72, 0),
              Math.max(width - 160, 0)
            ),
          }}
        >
          <styled.p fontFamily="mono" fontSize="10px" color="muted.foreground">
            {formatDecisionDate(activeDate)}
          </styled.p>
          {growth.map(series => (
            <styled.p key={series.arm} mt="1" display="flex" justifyContent="space-between" gap="3">
              <span>{armLabel(series.arm)}</span>
              <styled.span textStyle="financial">
                {formatDecimal(series.points[active]?.value ?? Number.NaN, 2)}
              </styled.span>
            </styled.p>
          ))}
        </div>
      ) : null}
      {/* A table ignores a 1px width: the hidden wrapper clips it instead. */}
      <div className={visuallyHidden}>
        <table>
          <caption>Croissance de 100 par portefeuille et par date</caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              {growth.map(series => (
                <th key={series.arm} scope="col">
                  {armLabel(series.arm)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {dates.map((date, index) => (
              <tr key={date}>
                <th scope="row">{date}</th>
                {growth.map(series => (
                  <td key={series.arm}>{series.points[index]?.value ?? ''}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  )
}

/** Ten PIT bins against the flat line a calibrated model would draw. */
export function PitHistogram({ counts, label }: { counts: number[]; label: string }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const width = Math.min(useElementWidth(containerRef), 360)
  const height = 120
  const margin = { top: 8, right: 4, bottom: 18, left: 4 }
  const innerWidth = Math.max(0, width - margin.left - margin.right)
  const innerHeight = height - margin.top - margin.bottom
  const total = counts.reduce((sum, value) => sum + value, 0)
  const expected = counts.length > 0 ? total / counts.length : 0
  const x = scaleBand<number>()
    .domain(counts.map((_, index) => index))
    .range([0, innerWidth])
    .paddingInner(0.12)
  const y = scaleLinear()
    .domain([0, Math.max(expected * 1.5, ...counts, 1)])
    .range([innerHeight, 0])
  return (
    <figure ref={containerRef} className={figure}>
      {width > 0 && total > 0 ? (
        <svg width={width} height={height} role="img" aria-label={label}>
          <g transform={`translate(${margin.left},${margin.top})`}>
            {counts.map((count, index) => {
              const top = y(count)
              return (
                <rect
                  key={index}
                  x={x(index) ?? 0}
                  y={top}
                  width={x.bandwidth()}
                  height={Math.max(0, innerHeight - top)}
                  rx="2"
                  fill={tokenColor('colors.chart.1')}
                >
                  <title>
                    {`PIT ${formatDecimal(index / counts.length, 1)} à ${formatDecimal((index + 1) / counts.length, 1)} : ${count}`}
                  </title>
                </rect>
              )
            })}
            <line
              x1="0"
              x2={innerWidth}
              y1={y(expected)}
              y2={y(expected)}
              stroke={tokenColor('colors.foreground')}
              strokeDasharray="4 3"
              opacity="0.7"
            />
            <line
              x1="0"
              x2={innerWidth}
              y1={innerHeight}
              y2={innerHeight}
              stroke={tokenColor('colors.border')}
            />
            <text x="0" y={innerHeight + 13} className={axisText}>
              0
            </text>
            <text x={innerWidth} y={innerHeight + 13} textAnchor="end" className={axisText}>
              1
            </text>
          </g>
        </svg>
      ) : null}
      {/* A table ignores a 1px width: the hidden wrapper clips it instead. */}
      <div className={visuallyHidden}>
        <table>
          <caption>{label}</caption>
          <thead>
            <tr>
              <th scope="col">Classe de PIT</th>
              <th scope="col">Prévisions</th>
            </tr>
          </thead>
          <tbody>
            {counts.map((count, index) => (
              <tr key={index}>
                <th scope="row">
                  {formatDecimal(index / counts.length, 1)} à{' '}
                  {formatDecimal((index + 1) / counts.length, 1)}
                </th>
                <td>{count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  )
}

/** Stated P(r > 0) against the realised frequency, with its Wilson interval, on the diagonal. */
export function CalibrationChart({
  buckets,
  label,
}: {
  buckets: CalibrationBucketDto[]
  label: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const size = Math.min(useElementWidth(containerRef), 220)
  const margin = { top: 8, right: 8, bottom: 20, left: 28 }
  const inner = Math.max(0, size - margin.left - margin.right)
  const scale = scaleLinear().domain([0, 1]).range([0, inner])
  const points = buckets.filter(
    bucket => bucket.meanForecast !== null && bucket.realizedFrequency !== null
  )
  return (
    <figure ref={containerRef} className={figure}>
      {size > 0 && points.length > 0 ? (
        <svg width={size} height={size} role="img" aria-label={label}>
          <g transform={`translate(${margin.left},${margin.top})`}>
            <rect width={inner} height={inner} fill="none" stroke={tokenColor('colors.border')} />
            <line
              x1="0"
              y1={inner}
              x2={inner}
              y2="0"
              stroke={tokenColor('colors.muted.foreground')}
              strokeDasharray="4 3"
            />
            {points.map(bucket => {
              const cx = scale(bucket.meanForecast as number)
              const cy = inner - scale(bucket.realizedFrequency as number)
              return (
                <g key={`${bucket.lower}-${bucket.upper}`}>
                  {bucket.interval ? (
                    <line
                      x1={cx}
                      x2={cx}
                      y1={inner - scale(bucket.interval.lower)}
                      y2={inner - scale(bucket.interval.upper)}
                      stroke={tokenColor('colors.chart.1')}
                      strokeWidth="2"
                      strokeLinecap="round"
                      opacity={bucket.measurable ? 1 : 0.55}
                    />
                  ) : null}
                  <circle
                    cx={cx}
                    cy={cy}
                    r="4"
                    fill={
                      bucket.measurable ? tokenColor('colors.chart.1') : tokenColor('colors.card')
                    }
                    stroke={tokenColor('colors.chart.1')}
                    strokeWidth="2"
                  >
                    <title>
                      {`Annoncé ${formatRatio(bucket.meanForecast as number)}, réalisé ${formatRatio(bucket.realizedFrequency as number)} sur ${bucket.count} prévisions (${bucket.effectiveCount} effectives)`}
                    </title>
                  </circle>
                </g>
              )
            })}
            <text x="0" y={inner + 14} className={axisText}>
              0 %
            </text>
            <text x={inner} y={inner + 14} textAnchor="end" className={axisText}>
              100 %
            </text>
            <text x="-4" y={inner} dy="-0.2em" textAnchor="end" className={axisText}>
              0
            </text>
            <text x="-4" y="0" dy="0.8em" textAnchor="end" className={axisText}>
              1
            </text>
          </g>
        </svg>
      ) : null}
      {/* A table ignores a 1px width: the hidden wrapper clips it instead. */}
      <div className={visuallyHidden}>
        <table>
          <caption>{label}</caption>
          <thead>
            <tr>
              <th scope="col">Probabilité annoncée</th>
              <th scope="col">Fréquence réalisée</th>
              <th scope="col">Intervalle à 95 %</th>
              <th scope="col">Prévisions (effectives)</th>
            </tr>
          </thead>
          <tbody>
            {points.map(bucket => (
              <tr key={`${bucket.lower}-${bucket.upper}`}>
                <th scope="row">{formatRatio(bucket.meanForecast as number)}</th>
                <td>{formatRatio(bucket.realizedFrequency as number)}</td>
                <td>
                  {bucket.interval
                    ? `${formatRatio(bucket.interval.lower)} à ${formatRatio(bucket.interval.upper)}`
                    : 'Non calculable'}
                </td>
                <td>
                  {bucket.count} ({bucket.effectiveCount})
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  )
}
