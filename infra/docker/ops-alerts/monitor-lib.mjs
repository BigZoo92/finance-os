const DEFAULT_5XX_WINDOW_MS = 5 * 60 * 1000
const DEFAULT_5XX_THRESHOLD = 3
const DEFAULT_HEALTH_FAILURE_THRESHOLD = 2
const DEFAULT_DISK_FREE_PERCENT_THRESHOLD = 10

export const DEFAULT_ALERTS = Object.freeze({
  fiveXxWindowMs: DEFAULT_5XX_WINDOW_MS,
  fiveXxThreshold: DEFAULT_5XX_THRESHOLD,
  healthFailureThreshold: DEFAULT_HEALTH_FAILURE_THRESHOLD,
  diskFreePercentThreshold: DEFAULT_DISK_FREE_PERCENT_THRESHOLD,
})

export const parseBooleanEnv = (value, fallback = false) => {
  if (value == null || value === '') {
    return fallback
  }

  const normalized = String(value).trim().toLowerCase()

  if (['1', 'true', 'yes', 'on'].includes(normalized)) {
    return true
  }

  if (['0', 'false', 'no', 'off'].includes(normalized)) {
    return false
  }

  return fallback
}

export const parsePositiveNumberEnv = (value, fallback) => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback
  }

  return parsed
}

export const pruneWindow = (timestamps, now, windowMs) => {
  return timestamps.filter(timestamp => now - timestamp <= windowMs)
}

export const register5xxEvent = (timestamps, now, windowMs, statusCode) => {
  const pruned = pruneWindow(timestamps, now, windowMs)

  if (statusCode >= 500) {
    pruned.push(now)
  }

  return pruned
}

export const is5xxBurstActive = (timestamps, now, windowMs, threshold) => {
  return pruneWindow(timestamps, now, windowMs).length >= threshold
}

export const nextConsecutiveFailures = (current, ok) => {
  return ok ? 0 : current + 1
}

export const isHealthcheckAlertActive = (consecutiveFailures, threshold) => {
  return consecutiveFailures >= threshold
}

export const evaluateWorkerHeartbeat = ({ now, heartbeatTimestamp, staleAfterMs }) => {
  if (!Number.isFinite(heartbeatTimestamp)) {
    return {
      active: true,
      reason: 'missing_or_invalid_timestamp',
      ageMs: null,
    }
  }

  const ageMs = now - heartbeatTimestamp

  if (ageMs > staleAfterMs) {
    return {
      active: true,
      reason: 'stale_heartbeat',
      ageMs,
    }
  }

  return {
    active: false,
    reason: 'healthy',
    ageMs,
  }
}

export const evaluateDiskFreePercent = ({ freePercent, thresholdPercent }) => {
  if (!Number.isFinite(freePercent)) {
    return {
      active: true,
      reason: 'missing_disk_metric',
    }
  }

  if (freePercent <= thresholdPercent) {
    return {
      active: true,
      reason: 'low_disk_free_percent',
    }
  }

  return {
    active: false,
    reason: 'healthy',
  }
}

/**
 * Backup freshness from the `backup-status.json` that scripts/db-backup.ts keeps
 * next to the dumps (mounted read-only into this container). Independent of
 * the database, so it still alerts when PostgreSQL itself is down. A missing
 * or unreadable status, an old backup, an old restore verification or a
 * failed one are all critical.
 */
export const evaluateBackupStatus = ({ now, status, backupMaxAgeMs, verifyMaxAgeMs }) => {
  const backupAt = Date.parse(status?.latestBackup?.completedAt ?? '')
  const verifyAt = Date.parse(status?.latestVerify?.completedAt ?? '')
  const backupAgeMs = Number.isFinite(backupAt) ? now - backupAt : null
  const verifyAgeMs = Number.isFinite(verifyAt) ? now - verifyAt : null
  const verifyPassed =
    typeof status?.latestVerify?.passed === 'boolean' ? status.latestVerify.passed : null
  const reason =
    status === null
      ? 'missing_or_invalid_status'
      : backupAgeMs === null
        ? 'no_backup_recorded'
        : backupAgeMs > backupMaxAgeMs
          ? 'stale_backup'
          : verifyAgeMs === null
            ? 'no_restore_verification'
            : verifyPassed === false
              ? 'restore_verification_failed'
              : verifyAgeMs > verifyMaxAgeMs
                ? 'stale_restore_verification'
                : 'healthy'
  return { active: reason !== 'healthy', reason, backupAgeMs, verifyAgeMs, verifyPassed }
}

export const parseBackupStatus = raw => {
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export const formatPercent = value => {
  if (!Number.isFinite(value)) {
    return 'n/a'
  }

  return `${value.toFixed(1)}%`
}

const DISCORD_COLORS = {
  critical: 0xed4245,
  warning: 0xfee75c,
  info: 0x57f287,
  resolved: 0x57f287,
}

const SEVERITY_EMOJI = {
  critical: '🚨',
  warning: '⚠️',
  info: 'ℹ️',
}

const truncate = (value, max) => {
  if (typeof value !== 'string') {
    return value
  }
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

const formatFieldValue = value => {
  if (value === null || value === undefined || value === '') {
    return null
  }
  if (typeof value === 'object') {
    return truncate(JSON.stringify(value), 1024)
  }
  return truncate(String(value), 1024)
}

export const buildAlertPayload = ({
  status,
  family,
  severity,
  summary,
  details,
  source = 'finance-os',
  timestamp,
}) => {
  const isResolved = status === 'resolved'
  const color = isResolved
    ? DISCORD_COLORS.resolved
    : (DISCORD_COLORS[severity] ?? DISCORD_COLORS.info)
  const emoji = isResolved ? '✅' : (SEVERITY_EMOJI[severity] ?? 'ℹ️')

  const fields = [
    { name: 'Severity', value: severity, inline: true },
    { name: 'Family', value: family, inline: true },
  ]

  for (const [name, raw] of Object.entries(details ?? {})) {
    if (fields.length >= 25) break
    const value = formatFieldValue(raw)
    if (value === null) continue
    fields.push({ name: truncate(name, 256), value, inline: true })
  }

  return {
    embeds: [
      {
        title: truncate(`${emoji} [${status.toUpperCase()}] ${family}`, 256),
        description: truncate(summary, 4096),
        color,
        timestamp,
        fields,
        footer: { text: source },
      },
    ],
  }
}

/**
 * `ALERTS_WEBHOOK_HEADERS_JSON`: extra webhook headers (often an Authorization
 * secret). A malformed value is reported without any part of it: the JSON
 * parser's message quotes the input.
 */
export const parseHeaderEntries = raw => {
  if (!raw || raw.trim().length === 0) {
    return {}
  }

  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('ALERTS_WEBHOOK_HEADERS_JSON is invalid: not valid JSON (value not shown)')
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('ALERTS_WEBHOOK_HEADERS_JSON is invalid: headers must be a JSON object')
  }

  return Object.fromEntries(
    Object.entries(parsed).filter(entry => typeof entry[1] === 'string' && entry[1].length > 0)
  )
}

/**
 * Posts one alert to the webhook within `timeoutMs`: a hanging receiver must not
 * stall the monitor loop (and every later alert) indefinitely.
 */
export const postWebhook = async ({ url, headers, payload, timeoutMs, fetchImpl = fetch }) => {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...headers,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  })

  if (!response.ok) {
    throw new Error(`webhook returned ${response.status}`)
  }
}
