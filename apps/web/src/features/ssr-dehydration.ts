import type { DehydrateOptions, Query } from '@tanstack/react-query'

/*
 * What the server may serialize into the page for the browser cache.
 *
 * A failed query never crosses: its state holds the `ApiRequestError`, which carries the internal
 * API URL and a response preview. Whether the loader prefetched it strictly (a page's critical
 * data) or fail-soft (a panel), the browser starts the query fresh and fetches it through the web
 * `/api` proxy. A query still pending when the page streams is sent with its promise, and a later
 * rejection reaches the browser redacted.
 */

export const shouldDehydrateQuery = (query: Query): boolean =>
  query.state.status !== 'error' &&
  query.state.error === null &&
  query.state.fetchFailureReason === null

export const ssrDehydrateOptions = {
  shouldDehydrateQuery,
  shouldRedactErrors: () => true,
} satisfies DehydrateOptions
