#!/usr/bin/env node
// Context-frugal command runner: runs a command, keeps its full output in a log file
// under .tmp/quiet/, and prints only what an agent needs to act on — exit code,
// duration, failure-relevant lines (deduplicated, capped), the last lines, and the log
// path for targeted follow-up reads. The exit code is always preserved.
//
//   node scripts/quiet.mjs [--tail 15] [--max 40] [--match <regex>] -- <command> [args...]

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
export const DEFAULT_MATCH =
  /\b(error|errors|failed|failure|fail|panic|panicked|exception|warning)\b|✖|✗|not ok|^\s*at .+:\d+:\d+|^-{3} FAIL|^FAIL\b|ERR_/i
// Lines that look like noise even though they match (pass summaries, zero counts).
const NOISE =
  /\b0 (errors?|failed|fail|failures|warnings?)\b|# fail 0|ℹ fail 0|^\s*\d+ pass\s*$|^\s*(✔|✓|ok \d+\b|\(pass\))/i

export const summarize = ({ lines, match = DEFAULT_MATCH, max = 40, tail = 15 }) => {
  const seen = new Set()
  const relevant = []
  let omitted = 0
  for (const line of lines) {
    const trimmed = line.trimEnd()
    if (!trimmed || !match.test(trimmed) || NOISE.test(trimmed)) continue
    const key = trimmed.replace(/\d+(\.\d+)?m?s\b/g, '#')
    if (seen.has(key)) continue
    seen.add(key)
    if (relevant.length < max) relevant.push(trimmed)
    else omitted += 1
  }
  const relevantSet = new Set(relevant)
  let end = lines.length
  while (end > 0 && !lines[end - 1].trim()) end -= 1
  const last = lines
    .slice(Math.max(0, end - tail), end)
    .map(line => line.trimEnd())
    .filter(line => line && !relevantSet.has(line))
  return { relevant, omitted, last }
}

const parseArgs = argv => {
  const separator = argv.indexOf('--')
  if (separator === -1 || separator === argv.length - 1) {
    throw new Error('usage: quiet.mjs [--tail N] [--max N] [--match REGEX] -- <command> [args...]')
  }
  const options = argv.slice(0, separator)
  const value = (name, fallback) => {
    const index = options.indexOf(`--${name}`)
    return index === -1 ? fallback : options[index + 1]
  }
  return {
    command: argv[separator + 1],
    args: argv.slice(separator + 2),
    tail: Number(value('tail', '15')),
    max: Number(value('max', '40')),
    match: options.includes('--match') ? new RegExp(value('match'), 'i') : DEFAULT_MATCH,
    explicitMatch: options.includes('--match'),
  }
}

export const runQuiet = ({
  command,
  args,
  tail,
  max,
  match,
  explicitMatch = false,
  cwd = process.cwd(),
  logRoot,
}) =>
  new Promise(resolvePromise => {
    const started = Date.now()
    const chunks = []
    const child = spawn(command, args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', chunk => chunks.push(chunk))
    child.stderr.on('data', chunk => chunks.push(chunk))
    const finish = (code, spawnError) => {
      const output =
        Buffer.concat(chunks).toString('utf8') + (spawnError ? `\n${spawnError.message}\n` : '')
      const lines = output.split('\n')
      const dir = logRoot ?? join(REPO_ROOT, '.tmp', 'quiet')
      mkdirSync(dir, { recursive: true })
      const slug = [command, ...args]
        .join(' ')
        .replace(/[^a-z0-9]+/gi, '-')
        .slice(0, 60)
      const logPath = join(
        dir,
        `${new Date(started).toISOString().replace(/[:.]/g, '-')}-${slug}.log`
      )
      writeFileSync(logPath, output)
      const summary = summarize({ lines, match, max, tail })
      resolvePromise({
        code,
        explicitMatch,
        durationMs: Date.now() - started,
        lineCount: lines.length,
        logPath,
        ...summary,
      })
    }
    child.on('error', error => finish(127, error))
    child.on('close', code => finish(code ?? 1))
  })

export const format = result => {
  const out = [
    `exit ${result.code} | ${(result.durationMs / 1000).toFixed(1)}s | ${result.lineCount} lines | log ${relative(process.cwd(), result.logPath)}`,
  ]
  // On success, matching lines are expected noise (logged warnings in tests): count them only.
  if (result.code === 0 && !result.explicitMatch) {
    const count = result.relevant.length + result.omitted
    if (count) out.push(`(${count} warning-like lines in the log)`)
  } else if (result.relevant.length) {
    out.push('-- relevant --', ...result.relevant)
    if (result.omitted) out.push(`(+${result.omitted} more matching lines in the log)`)
  }
  if (result.last.length) out.push('-- tail --', ...result.last)
  return out.join('\n')
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2))
    const result = await runQuiet(options)
    console.log(format(result))
    process.exitCode = result.code
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 2
  }
}
