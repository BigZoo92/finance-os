import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const scriptPath = new URL('./local-diag-db.mjs', import.meta.url)

// Rows are printed with Object.values: two columns with the same name collapse into one.
test('every computed column in the diagnostic queries has an explicit alias', () => {
  const source = readFileSync(scriptPath, 'utf8')
  const unaliased = [...source.matchAll(/(count\([^)]*\)|->>'[^']*')(?!\s+as\s+\w+)/gi)].map(
    match => match[0]
  )
  assert.deepEqual(unaliased, [])
})

test('against an unreachable database it prints only error codes', () => {
  const result = spawnSync(process.execPath, [scriptPath.pathname], {
    env: {
      PATH: process.env.PATH,
      DATABASE_URL: 'postgres://placeholder-user:placeholder-secret@127.0.0.1:1/placeholder_db',
    },
    encoding: 'utf8',
    timeout: 60_000,
  })
  const output = `${result.stdout}${result.stderr}`
  assert.doesNotMatch(output, /placeholder-secret|placeholder-user|placeholder_db/)
  assert.match(output, /ECONNREFUSED|CONNECT_TIMEOUT|erreur:|connexion impossible:/)
})
