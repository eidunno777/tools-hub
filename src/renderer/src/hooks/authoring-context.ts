import { createContext, useContext } from 'react'

interface AuthoringState {
  /** True when at least one team library is enabled, i.e. publishing makes sense. */
  canPublish: boolean
  /** Re-read settings and rescan after sources changed (e.g. a team library was added from the Publish dialog). */
  refreshSources: () => void
  /** Open the "Edit with AI" sheet for a tool. */
  editTool: (toolId: string) => void
}

export const AuthoringContext = createContext<AuthoringState>({ canPublish: false, refreshSources: () => {}, editTool: () => {} })

export const useAuthoring = (): AuthoringState => useContext(AuthoringContext)
