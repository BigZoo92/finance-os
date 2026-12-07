import { runProviderOperation } from '@finance-os/provider-runtime/policy'
import { internalServiceHeaders } from '../../../services/internal-service-auth'

export interface GraphIngestResult {
  ok: boolean
  reason?: string
}

/**
 * One POST to a knowledge-service ingest endpoint through the shared Effect provider policy:
 * a real per-request timeout (the request is aborted, no timer is left behind) and a single
 * attempt, because an ingest without an idempotency key must not be replayed. Never throws:
 * every failure becomes a short, safe reason for the fail-soft callers.
 */
export const postKnowledgeGraphIngest = async ({
  url,
  requestId,
  internalServiceToken,
  body,
  timeoutMs,
  operation,
}: {
  url: string
  requestId: string
  internalServiceToken?: string
  body: Record<string, unknown>
  timeoutMs: number
  operation: string
}): Promise<GraphIngestResult> => {
  const outcome = await runProviderOperation({
    provider: 'knowledge-service',
    operation,
    policy: { timeoutMs },
    classify: () => ({ retryable: false }),
    run: signal =>
      fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-request-id': requestId,
          ...internalServiceHeaders(internalServiceToken),
        },
        body: JSON.stringify(body),
        signal,
      }),
  })

  if (outcome.ok) {
    return outcome.value.ok
      ? { ok: true }
      : { ok: false, reason: `knowledge_service_status_${outcome.value.status}` }
  }
  if (outcome.error.kind !== 'failed') {
    return { ok: false, reason: `knowledge_service_error:${outcome.error.kind}` }
  }
  const cause = outcome.error.cause
  return {
    ok: false,
    reason:
      cause instanceof Error
        ? `knowledge_service_error:${cause.message.slice(0, 60)}`
        : 'knowledge_service_error',
  }
}
