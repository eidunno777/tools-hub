import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type { ResearchAgentInfo } from '../../../shared/host-defs'

/**
 * The background "let your AI set up a host app" run. It lives outside any component so closing the
 * dialog or the Settings panel doesn't interrupt it; the Settings host list shows its progress.
 */
export interface HostSetupState {
  appName: string
  agentId: ResearchAgentInfo['id']
  steps: string[]
  running: boolean
  error?: string
  done?: { hostId: string; summary: string }
}

let state: HostSetupState | null = null
let cancelled = false
let wired = false
const listeners = new Set<() => void>()

function set(next: HostSetupState | null): void {
  state = next
  listeners.forEach((l) => l())
}

/** Start listening for progress. Call once at app start so completion toasts show even with Settings closed. */
export function initHostSetup(): void {
  if (wired) return
  wired = true
  window.api.onHostResearchEvent((ev) => {
    if (!state) return
    if (ev.kind === 'step') {
      set({ ...state, steps: [...state.steps, ev.text], running: true })
    } else if (ev.kind === 'done') {
      set({ ...state, running: false, done: { hostId: ev.hostId ?? '', summary: ev.text } })
      toast.success(`${state.appName} is ready. Review it in Settings > Host Apps.`)
    } else if (cancelled) {
      cancelled = false
      set(null)
    } else {
      set({ ...state, running: false, error: ev.text })
      toast.error(`Couldn't set up ${state.appName}`)
    }
  })
}

export async function startHostSetup(appName: string, agentId: ResearchAgentInfo['id']): Promise<{ ok: boolean; error?: string }> {
  initHostSetup()
  if (state?.running) return { ok: false, error: `Still setting up ${state.appName}. Wait for it to finish or stop it first.` }
  cancelled = false
  set({ appName, agentId, steps: [], running: true })
  const res = await window.api.startHostResearch(appName, agentId)
  if (!res.ok) set({ appName, agentId, steps: [], running: false, error: res.error })
  return res
}

export function cancelHostSetup(): void {
  if (!state?.running) return
  cancelled = true
  void window.api.cancelHostResearch()
}

export function dismissHostSetup(): void {
  if (!state?.running) set(null)
}

const subscribe = (l: () => void): (() => void) => {
  initHostSetup()
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function useHostSetup(): HostSetupState | null {
  return useSyncExternalStore(subscribe, () => state)
}
