import { createContext, useContext } from 'react'

interface AuthoringState {
  /** True when at least one shared folder is enabled, i.e. publishing makes sense. */
  canPublish: boolean
}

export const AuthoringContext = createContext<AuthoringState>({ canPublish: false })

export const useAuthoring = (): AuthoringState => useContext(AuthoringContext)
