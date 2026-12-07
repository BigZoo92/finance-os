#!/usr/bin/env bun
import { findPrivacyViolation } from '../../apps/worker/src/intelligence/privacy-guard'
/**
 * Real-service check of a Discord webhook, without any financial content.
 * The message is built by the ops-alerts payload builder (the path real
 * alerts take), refused unless the privacy guard passes it at P0, and posted
 * once. Only the HTTP status is printed: the webhook URL is a secret.
 *
 * Usage: bun --env-file=.env scripts/qualification/discord-ping.ts [--var=ALERTS_WEBHOOK_URL]
 */
import { buildAlertPayload } from '../../infra/docker/ops-alerts/monitor-lib.mjs'

const variable =
  process.argv.find(arg => arg.startsWith('--var='))?.slice('--var='.length) ?? 'ALERTS_WEBHOOK_URL'
const raw = process.env[variable]?.trim() ?? ''
if (raw === '') {
  console.log(`${variable}: not set`)
  process.exit(2)
}
let url: URL
try {
  url = new URL(raw)
} catch {
  console.log(`${variable}: not a URL`)
  process.exit(2)
}
if (
  url.protocol !== 'https:' ||
  !['discord.com', 'discordapp.com'].includes(url.hostname) ||
  !url.pathname.startsWith('/api/webhooks/')
) {
  console.log(`${variable}: not a Discord webhook URL`)
  process.exit(2)
}
const summary =
  'Test de connectivité Finance-OS (qualification). Aucune donnée financière, aucune action requise.'
const violation = findPrivacyViolation('P0', summary)
if (violation) {
  console.log(`refused by the privacy guard: ${violation}`)
  process.exit(1)
}
const payload = buildAlertPayload({
  status: 'resolved',
  family: 'qualification_connectivity',
  severity: 'info',
  summary,
  details: {},
  timestamp: new Date().toISOString(),
})
const response = await fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json; charset=utf-8' },
  body: JSON.stringify(payload),
})
console.log(`${variable}: HTTP ${response.status} ${response.ok ? 'delivered' : 'refused'}`)
process.exitCode = response.ok ? 0 : 1
