import { act, render, screen } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, SIGNED_OUT_EVENT, api } from '../api/client'
import { patientAccount, therapistAccount } from '../test/fixtures'
import { renderApp } from '../test/render'
import AuthProvider from './AuthProvider'
import { useAuth, type AuthState } from './context'

const notSignedIn = new ApiError(401, 'Not signed in')

/** Shows what the provider says, and keeps the latest state for calling its actions. */
function show() {
  const seen: { auth: AuthState | null } = { auth: null }
  function Probe() {
    const auth = useAuth()
    // A layout effect runs with the commit, so the state is never behind the page.
    useLayoutEffect(() => {
      seen.auth = auth
    })
    return (
      <>
        <p>{auth.loading ? 'loading' : auth.account ? `signed in as ${auth.account.username}` : 'signed out'}</p>
        {auth.error && <p role="alert">{auth.error.message}</p>}
      </>
    )
  }
  const view = renderApp(<AuthProvider><Probe /></AuthProvider>)
  return { ...view, auth: () => seen.auth as AuthState }
}

describe('finding out who is signed in', () => {
  it('is loading until the server has answered, then knows the account', async () => {
    let answer!: (account: typeof patientAccount) => void
    vi.spyOn(api, 'account').mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const { auth } = show()
    expect(screen.getByText('loading')).toBeInTheDocument()
    expect(auth().account).toBeNull()

    answer(patientAccount)
    expect(await screen.findByText('signed in as maria')).toBeInTheDocument()
    expect(auth().account).toEqual(patientAccount)
    expect(auth().error).toBeNull()
  })

  it('takes a 401 to mean nobody is signed in, not a failure', async () => {
    vi.spyOn(api, 'account').mockRejectedValue(notSignedIn)
    show()
    expect(await screen.findByText('signed out')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('reports any other failure, and asks again on retry', async () => {
    const account = vi.spyOn(api, 'account').mockRejectedValueOnce(new ApiError(0, 'Could not reach ArcTrac.'))
    const { auth } = show()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach ArcTrac.')
    expect(auth().account).toBeNull()

    account.mockResolvedValue(patientAccount)
    act(() => auth().retry())
    expect(await screen.findByText('signed in as maria')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(account).toHaveBeenCalledTimes(2)
  })
})

describe('signing in', () => {
  it('sends the username and password and remembers the account', async () => {
    vi.spyOn(api, 'account').mockRejectedValue(notSignedIn)
    const login = vi.spyOn(api, 'login').mockResolvedValue(patientAccount)
    const { auth } = show()
    await screen.findByText('signed out')

    await act(() => auth().signIn('maria', 'correct horse'))
    expect(login).toHaveBeenCalledWith('maria', 'correct horse')
    expect(await screen.findByText('signed in as maria')).toBeInTheDocument()
  })

  it('passes a refusal on and leaves nobody signed in', async () => {
    vi.spyOn(api, 'account').mockRejectedValue(notSignedIn)
    const login = vi.spyOn(api, 'login').mockRejectedValue(new ApiError(401, 'Wrong username or password'))
    const { auth } = show()
    await screen.findByText('signed out')

    await act(async () => {
      await expect(auth().signIn('maria', 'wrong')).rejects.toThrow('Wrong username or password')
    })
    expect(login).toHaveBeenCalledWith('maria', 'wrong')
    expect(auth().account).toBeNull()
    expect(screen.getByText('signed out')).toBeInTheDocument()
  })

  it('creates an account and signs it in', async () => {
    vi.spyOn(api, 'account').mockRejectedValue(notSignedIn)
    const register = vi.spyOn(api, 'register').mockResolvedValue(therapistAccount)
    const { auth } = show()
    await screen.findByText('signed out')

    const body = { username: 'dr.chen', password: 'long enough', display_name: 'Dr. Alex Chen', role: 'therapist' as const }
    await act(() => auth().register(body))
    expect(register).toHaveBeenCalledWith(body)
    expect(await screen.findByText('signed in as dr.chen')).toBeInTheDocument()
  })
})

describe('signing out', () => {
  it('tells the server and forgets the account', async () => {
    vi.spyOn(api, 'account').mockResolvedValue(patientAccount)
    const logout = vi.spyOn(api, 'logout').mockResolvedValue(undefined)
    const { auth } = show()
    await screen.findByText('signed in as maria')

    await act(() => auth().signOut())
    expect(logout).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('signed out')).toBeInTheDocument()
  })

  it('forgets the account on this device even when the server cannot be told', async () => {
    vi.spyOn(api, 'account').mockResolvedValue(patientAccount)
    vi.spyOn(api, 'logout').mockRejectedValue(new ApiError(0, 'Could not reach ArcTrac.'))
    const { auth } = show()
    await screen.findByText('signed in as maria')

    // The failure is caught inside act: an act whose callback rejects leaves React
    // warning about the test environment on the next update.
    await act(async () => {
      await expect(auth().signOut()).rejects.toThrow('Could not reach ArcTrac.')
    })
    expect(await screen.findByText('signed out')).toBeInTheDocument()
  })

  it('happens by itself when the server says the sign-in ended', async () => {
    vi.spyOn(api, 'account').mockResolvedValue(patientAccount)
    show()
    await screen.findByText('signed in as maria')

    act(() => {
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT))
    })
    expect(await screen.findByText('signed out')).toBeInTheDocument()
  })
})

describe("the previous account's data", () => {
  it('is dropped when someone else signs in', async () => {
    vi.spyOn(api, 'account').mockResolvedValue(patientAccount)
    vi.spyOn(api, 'login').mockResolvedValue(therapistAccount)
    const { auth, queryClient } = show()
    await screen.findByText('signed in as maria')
    queryClient.setQueryData(['me'], { display_name: 'Maria Lopez' })
    queryClient.setQueryData(['sessions'], [{ id: 1 }])

    await act(() => auth().signIn('dr.chen', 'long enough'))
    expect(queryClient.getQueryData(['me'])).toBeUndefined()
    expect(queryClient.getQueryData(['sessions'])).toBeUndefined()
    expect(queryClient.getQueryData(['account'])).toEqual(therapistAccount)
  })

  it('is dropped when the sign-in ends', async () => {
    vi.spyOn(api, 'account').mockResolvedValue(patientAccount)
    const { queryClient } = show()
    await screen.findByText('signed in as maria')
    queryClient.setQueryData(['chat'], [{ id: 1, content: 'private' }])

    act(() => {
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT))
    })
    expect(queryClient.getQueryData(['chat'])).toBeUndefined()
    expect(queryClient.getQueryData(['account'])).toBeNull()
  })
})

describe('useAuth', () => {
  it('refuses to work without an AuthProvider above it', () => {
    // React reports the thrown error on the console as well; keep the test output clean.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    function Lost() {
      useAuth()
      return null
    }
    expect(() => render(<Lost />)).toThrow('useAuth needs an AuthProvider above it')
  })
})
