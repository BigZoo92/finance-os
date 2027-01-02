#!/usr/bin/env node
/**
 * Runs a command with the environment Node loaded from `--env-file`.
 *
 * `.env` is a dotenv file (unquoted values may contain spaces, `&`, `#`), which a POSIX
 * shell cannot `source`. Usage: `node --env-file=.env scripts/with-env.mjs <cmd> [args...]`.
 * Prints nothing itself, so no value from `.env` reaches the output.
 */
import { spawnSync } from 'node:child_process'

const [command, ...args] = process.argv.slice(2)
if (!command) {
  console.error('usage: node --env-file=.env scripts/with-env.mjs <command> [args...]')
  process.exit(2)
}
const result = spawnSync(command, args, { stdio: 'inherit', env: process.env })
if (result.error) {
  console.error(`cannot run ${command}: ${result.error.code ?? result.error.message}`)
  process.exit(127)
}
process.exit(result.status ?? 1)
