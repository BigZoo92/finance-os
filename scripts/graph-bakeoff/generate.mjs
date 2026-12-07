#!/usr/bin/env node
// Deterministic synthetic temporal financial graph (seed 20261010).
// Usage: node scripts/graph-bakeoff/generate.mjs --scale 4 [--root <dir>]
import { join } from 'node:path'
import { DEFAULT_ROOT, generate, parseArgs, round } from './common.mjs'

const { opts } = parseArgs(['generate', ...process.argv.slice(2)])
const scale = Number(opts.scale ?? 1)
const dir = opts.out ?? join(opts.root ?? DEFAULT_ROOT, `data-s${scale}`)
const start = performance.now()
const manifest = generate(scale, dir)
console.log(
  JSON.stringify({
    dir,
    scale,
    nodes: manifest.nodes,
    edges: manifest.edges,
    selfLoops: manifest.selfLoops,
    seconds: round((performance.now() - start) / 1000, 1),
  })
)
