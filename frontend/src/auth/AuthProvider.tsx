import { useCallback, useEffect, useMemo, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, SIGNED_OUT_EVENT, api } from '../api/client'
import type { Account, RegisterInput } from '../api/types'
import { AuthContext, type AuthState } from './context'

const ACCOUNT = ['account']

/** Who is signed in. The server keeps the session in an HttpOnly cookie, so the
 *  app never holds a token: it asks /auth/me and remembers the answer. */
export default function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: ACCOUNT,
    queryFn: async (): Promise<Account | null> => {
      try {
        return await api.account()
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null // nobody signed in
        throw err
      }
    },
    staleTime: Infinity,
    retry: false,
  })

  // Another person may use this browser next: nothing of the previous account's
  // data stays in the cache.
  const become = useCallback(
    (account: Account | null) => {
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== ACCOUNT[0] })
      qc.setQueryData(ACCOUNT, account)
    },
    [qc],
  )

  useEffect(() => {
    const onSignedOut = () => become(null)
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut)
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut)
  }, [become])

  const { data, isLoading, error, refetch } = query
  const value = useMemo<AuthState>(
    () => ({
      account: data ?? null,
      loading: isLoading,
      error: error ?? null,
      retry: () => void refetch(),
      signIn: async (username: string, password: string) => become(await api.login(username, password)),
      register: async (body: RegisterInput) => become(await api.register(body)),
      signOut: async () => {
        try {
          await api.logout()
        } finally {
          become(null)
        }
      },
    }),
    [data, isLoading, error, refetch, become],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
