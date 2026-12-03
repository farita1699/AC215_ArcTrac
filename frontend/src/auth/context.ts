import { createContext, useContext } from 'react'
import type { Account, RegisterInput } from '../api/types'

export interface AuthState {
  /** The signed-in account; null when nobody is signed in. */
  account: Account | null
  /** True until the first check with the server has answered. */
  loading: boolean
  /** Set when the server could not be asked at all (not "nobody is signed in"). */
  error: Error | null
  retry: () => void
  signIn: (username: string, password: string) => Promise<void>
  register: (body: RegisterInput) => Promise<void>
  signOut: () => Promise<void>
}

export const AuthContext = createContext<AuthState | null>(null)

export function useAuth(): AuthState {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth needs an AuthProvider above it')
  return value
}
