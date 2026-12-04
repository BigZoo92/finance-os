#!/usr/bin/env node
/**
 * Secret scan of the tracked files: high-confidence credential shapes only
 * (private key blocks, provider tokens, webhook URLs with their token), so a
 * finding is a real leak to rotate, not noise. Test fixtures use obviously
 * fake values that these shapes never match (`system-secret`, short ids).
 * The client bundle has its own denylist (scripts/check-client-bundle.mjs).
 *
 *   node scripts/check-secrets.mjs
 */
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const MAX_BYTES = 2 * 1024 * 1024

export const SECRET_PATTERNS = [
  {
    id: 'private_key_block',
    pattern:
      /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----\s*[A-Za-z0-9+/=]{40,}/,
  },
  { id: 'aws_access_key_id', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'github_token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/ },
  { id: 'github_fine_grained_token', pattern: /\bgithub_pat_[A-Za-z0-9_]{60,}\b/ },
  { id: 'anthropic_api_key', pattern: /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{40,}/ },
  {
    id: 'openai_api_key',
    pattern: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}/,
  },
  { id: 'slack_token', pattern: /\bxox[abprs]-\d{6,}-[A-Za-z0-9-]{10,}/ },
  { id: 'stripe_live_key', pattern: /\b(?:sk|rk)_live_[A-Za-z0-9]{24,}\b/ },
  { id: 'google_api_key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  {
    id: 'discord_webhook',
    pattern:
      /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d{17,20}\/[A-Za-z0-9_-]{60,}/,
  },
]

export const findSecrets = (sources, patterns = SECRET_PATTERNS) => {
  const findings = []
  for (const { path, content } of sources) {
    for (const { id, pattern } of patterns) {
      const match = content.match(pattern)
      if (!match) continue
      findings.push({ path, rule: id, line: content.slice(0, match.index).split('\n').length })
    }
  }
  return findings
}

const trackedFiles = () =>
  execFileSync('git', ['ls-files', '-z'], { cwd: REPO_ROOT, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)

const isProbablyText = buffer => !buffer.subarray(0, 8000).includes(0)

export const scanRepository = () => {
  const sources = []
  for (const path of trackedFiles()) {
    const full = resolve(REPO_ROOT, path)
    let size = 0
    try {
      // A tracked symbolic link (a skill projected into .claude/skills) is not content:
      // its target is scanned through its own tracked path.
      const stats = lstatSync(full)
      if (!stats.isFile()) continue
      size = stats.size
    } catch {
      continue
    }
    if (size === 0 || size > MAX_BYTES) continue
    const buffer = readFileSync(full)
    if (!isProbablyText(buffer)) continue
    sources.push({ path, content: buffer.toString('utf8') })
  }
  return { scanned: sources.length, findings: findSecrets(sources) }
}

const main = () => {
  const { scanned, findings } = scanRepository()
  if (findings.length > 0) {
    // Only the file, line and rule are printed, never the matched value.
    console.error(`Secret scan failed (${findings.length} finding(s) in ${scanned} files):`)
    for (const finding of findings) {
      console.error(`- ${finding.path}:${finding.line} ${finding.rule}`)
    }
    process.exitCode = 1
    return
  }
  console.log(`Secret scan passed: ${scanned} tracked text files, 0 findings.`)
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main()
