import {
  environmentManager,
  type InfiniteQueryExecuteOptions,
  type QueryClient,
  type QueryExecuteOptions,
  type QueryKey,
} from '@tanstack/react-query'

/*
 * Fail-soft loader prefetch for non-critical panels.
 *
 * Route loaders keep critical data strict: the auth and mode resolution (and any data a page
 * cannot render without) stays an awaited `fetchQuery`/`ensureQueryData`, so its failure still
 * reaches the route error boundary. Panel data goes through these helpers instead: a failed
 * panel never rejects the loader, so one unavailable endpoint leaves the rest of the page usable
 * and the panel renders its own unavailable state. The failure is not lost: `lib/api.ts` logs
 * every failed SSR API call with its request id.
 *
 * `staleTime: 'static'` gives the `ensureQueryData` semantics the strict prefetches use: cached
 * data is reused as is (the mounted `useQuery` revalidates it), only a missing entry is fetched.
 *
 * Errored queries and SSR: a dehydrated `ApiRequestError` would carry the internal API URL and a
 * response preview into the page. The router never serializes a failed query
 * (`features/ssr-dehydration.ts`), and on the server the failed panel query is also dropped from
 * the request cache, so the browser starts it fresh and fetches it on mount with the client retry
 * policy. In the browser the
 * errored query stays cached and `useQuery` refetches it on mount (`retryOnMount`): both paths
 * retry the same way, and the first render shows the panel's loading state either way.
 */

const dropFailedQueryOnServer = (queryClient: QueryClient, queryKey: QueryKey) => {
  if (environmentManager.isServer()) {
    queryClient.removeQueries({ queryKey, exact: true })
  }
}

export const prefetchPanelQuery = async <TQueryFnData, TError, TData, TQueryKey extends QueryKey>(
  queryClient: QueryClient,
  options: QueryExecuteOptions<TQueryFnData, TError, TData, TQueryFnData, TQueryKey>
): Promise<void> => {
  try {
    await queryClient.query({ ...options, staleTime: 'static' })
  } catch {
    dropFailedQueryOnServer(queryClient, options.queryKey)
  }
}

export const prefetchPanelInfiniteQuery = async <
  TQueryFnData,
  TError,
  TData,
  TQueryKey extends QueryKey,
  TPageParam,
>(
  queryClient: QueryClient,
  options: InfiniteQueryExecuteOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam>
): Promise<void> => {
  try {
    await queryClient.infiniteQuery({ ...options, staleTime: 'static' })
  } catch {
    dropFailedQueryOnServer(queryClient, options.queryKey)
  }
}
