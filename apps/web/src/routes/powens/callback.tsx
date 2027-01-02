import { styled } from '@finance-os/styled-system/jsx'
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@finance-os/ui/components'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { dashboardQueryKeys } from '@/features/dashboard-query-options'
import { postPowensCallback, postPowensSync } from '@/features/powens/api'
import { powensQueryKeys } from '@/features/powens/query-options'
import { sanitizePowensConnectionId } from '@/features/powens/sanitize-connection-id'
import { ApiRequestError } from '@/lib/api'

type CallbackLoaderState =
  | { status: 'success'; connectionId: string }
  | {
      status: 'error'
      message: string
      requestId?: string
      canRetryAsAdmin?: boolean
    }

const toErrorState = (value: unknown) => {
  if (value instanceof ApiRequestError) {
    if (value.code === 'DEMO_MODE_FORBIDDEN') {
      return {
        message: 'Connecte-toi en admin pour finaliser la connexion Powens.',
        requestId: value.requestId,
        canRetryAsAdmin: true,
      } as const
    }

    if (value.status === 401 || value.status === 403) {
      return {
        message: 'Session admin requise pour finaliser la connexion Powens.',
        requestId: value.requestId,
        canRetryAsAdmin: true,
      } as const
    }

    return {
      message: 'Impossible de finaliser la connexion pour le moment.',
      requestId: value.requestId,
      canRetryAsAdmin: false,
    } as const
  }

  if (value instanceof Error) {
    return {
      message: 'Impossible de finaliser la connexion pour le moment.',
      canRetryAsAdmin: false,
    } as const
  }

  return {
    message: String(value),
    canRetryAsAdmin: false,
  } as const
}

const renderLayout = (content: ReactNode) => {
  return (
    <styled.div minH="100vh" bg="background" color="foreground" p="6" md={{ p: '10' }}>
      <styled.div mx="auto" w="full" maxW="xl">
        <Card>
          <CardHeader>
            <CardTitle>Callback Powens</CardTitle>
            <CardDescription>Finalisation de la connexion bancaire.</CardDescription>
          </CardHeader>
          <CardContent spaceY="4" textStyle="sm">
            {content}
          </CardContent>
        </Card>
      </styled.div>
    </styled.div>
  )
}

function PowensCallbackPendingPage() {
  return renderLayout(<p>Connexion en cours...</p>)
}

export const Route = createFileRoute('/powens/callback')({
  validateSearch: search => ({
    connection_id:
      typeof search.connection_id === 'string' || typeof search.connection_id === 'number'
        ? sanitizePowensConnectionId(String(search.connection_id))
        : '',
    code: typeof search.code === 'string' ? search.code : '',
    state: typeof search.state === 'string' ? search.state : '',
  }),
  loaderDeps: ({ search }) => ({
    connectionId: search.connection_id,
    code: search.code,
    state: search.state,
  }),
  staleTime: 0,
  loader: async ({ deps }): Promise<CallbackLoaderState> => {
    if (!deps.connectionId || !deps.code) {
      return {
        status: 'error',
        message: 'Parametres manquants dans l URL de callback Powens.',
        canRetryAsAdmin: false,
      }
    }

    try {
      await postPowensCallback({
        connectionId: deps.connectionId,
        code: deps.code,
        ...(deps.state ? { state: deps.state } : {}),
      })

      return {
        status: 'success',
        connectionId: deps.connectionId,
      }
    } catch (error) {
      const normalizedError = toErrorState(error)
      if (normalizedError.canRetryAsAdmin) {
        throw redirect({
          to: '/login',
          search: {
            reason: 'powens_admin_required',
          },
        })
      }

      return {
        status: 'error',
        message: normalizedError.message,
        ...(normalizedError.requestId ? { requestId: normalizedError.requestId } : {}),
        canRetryAsAdmin: false,
      }
    }
  },
  pendingComponent: PowensCallbackPendingPage,
  component: PowensCallbackPage,
})

function PowensCallbackPage() {
  const state = Route.useLoaderData()
  const queryClient = useQueryClient()

  const syncMutation = useMutation({
    mutationFn: async () => {
      if (state.status !== 'success') {
        return
      }

      await postPowensSync({
        connectionId: state.connectionId,
      })
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: powensQueryKeys.status(),
        }),
        queryClient.invalidateQueries({
          queryKey: dashboardQueryKeys.all,
        }),
      ])
    },
  })

  if (state.status === 'error') {
    return renderLayout(
      <styled.div spaceY="3">
        <styled.p color="destructive">Erreur: {state.message}</styled.p>
        {state.canRetryAsAdmin ? (
          <Button asChild type="button">
            <Link to="/login" search={{ reason: undefined }}>
              Se connecter en admin
            </Link>
          </Button>
        ) : null}
        <Button asChild type="button" variant="outline">
          <Link to="/finance">Retour au cockpit</Link>
        </Button>
      </styled.div>
    )
  }

  return renderLayout(
    <>
      <styled.p color="positive">Connexion OK.</styled.p>
      {syncMutation.isError ? (
        <styled.p color="destructive">Erreur: {toErrorState(syncMutation.error).message}</styled.p>
      ) : null}
      <styled.div display="flex" flexWrap="wrap" gap="2">
        <Button
          type="button"
          onClick={() => syncMutation.mutate()}
          disabled={syncMutation.isPending}
        >
          {syncMutation.isPending ? 'Sync...' : 'Lancer sync'}
        </Button>
        <Button asChild type="button" variant="outline">
          <Link to="/finance">Retour au cockpit</Link>
        </Button>
      </styled.div>
    </>
  )
}
