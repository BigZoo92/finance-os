// Motion values come from the duration and easing tokens (DESIGN.md Motion), never from
// literals, so one token change retunes the whole app. Ambient loops (skeleton shimmer,
// pulse) use the `animation` shorthand and are reviewed by hand.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const ROOTS = ['apps/web/src', 'packages/ui/src']

export const literalMotion = source =>
  [
    ...source.matchAll(
      /(transitionDuration|animationDuration|transitionTimingFunction|animationTimingFunction)\s*[:=]\s*['"{]?\s*['"]([^'"]+)['"]/g
    ),
  ]
    .filter(([, property, value]) =>
      property.endsWith('Duration')
        ? /\d/.test(value)
        : /cubic-bezier|^ease|^linear$|^default$/.test(value)
    )
    .map(([, property, value]) => `${property}=${value}`)
    .concat(
      [
        ...source.matchAll(
          /\banimation\s*:\s*[\x27"]([^\x27"]*\b\d+(?:\.\d+)?m?s\b[^\x27"]*)[\x27"]/g
        ),
      ]
        .filter(([, value]) => !/\binfinite\b/.test(value))
        .map(([, value]) => `animation=${value}`)
    )

const walk = dir =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === 'node_modules' || entry.name === 'generated') return []
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return walk(full)
    return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [full] : []
  })

test('the detector flags literal durations and easings, not tokens', () => {
  assert.deepEqual(literalMotion("transitionDuration: '150ms'"), ['transitionDuration=150ms'])
  assert.deepEqual(literalMotion('animationDuration="0.2s"'), ['animationDuration=0.2s'])
  assert.deepEqual(literalMotion("transitionTimingFunction: 'ease-out'"), [
    'transitionTimingFunction=ease-out',
  ])
  assert.deepEqual(
    literalMotion("transitionDuration: 'fast', transitionTimingFunction: 'outQuart'"),
    []
  )
})

test('the detector flags timed shorthands except ambient loops', () => {
  assert.deepEqual(literalMotion("{ animation: 'scaleIn 150ms ease' }"), [
    'animation=scaleIn 150ms ease',
  ])
  assert.deepEqual(literalMotion("animation: 'shimmer 1.8s ease-in-out infinite'"), [])
})

test('app and UI sources use motion tokens', () => {
  const offenders = ROOTS.flatMap(root => walk(join(REPO_ROOT, root))).flatMap(file =>
    literalMotion(readFileSync(file, 'utf8')).map(found => `${relative(REPO_ROOT, file)}: ${found}`)
  )
  assert.deepEqual(
    offenders,
    [],
    'use durations fast | normal | enter and easings outQuart | outExpo | inOutQuart'
  )
})
