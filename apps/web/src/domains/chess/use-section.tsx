import { type QueryKey, type UseQueryOptions, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { authMeQueryOptions } from '@/features/auth-query-options'
import { ErrorState, LoadingState } from './components'

/** Renders pending, error (with retry) and data states for one CHESS LAB query. */
export function Section<T, K extends QueryKey>({
  options,
  children,
}: {
  options: UseQueryOptions<T, Error, T, K>
  children: (data: T) => ReactNode
}) {
  const query = useQuery(options)
  if (query.isPending) return <LoadingState />
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />
  return <>{children(query.data)}</>
}

/** True only for the admin session; visibility is never the security boundary. */
export const useIsOwner = () => {
  const auth = useQuery(authMeQueryOptions())
  return auth.data?.mode === 'admin'
}
