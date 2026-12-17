import { useEffect, useState } from 'react'
import type { HubSettings } from '../../../shared/settings-types'
import type { ToolState } from '../../../shared/types'

export type ChecklistItemId = 'source' | 'bring' | 'install' | 'ai' | 'create'

export interface ChecklistItem {
  id: ChecklistItemId
  done: boolean
}

export interface OnboardingProgress {
  items: ChecklistItem[]
  allDone: boolean
}

/**
 * Get Started checklist state, derived from what already exists (sources, installs, workspace tools,
 * connected AI apps). Returns null when the checklist should not show.
 * `refreshKey` should change when something that can affect AI status may have changed (e.g. Settings closed).
 */
export function useOnboardingProgress(
  settings: HubSettings | null,
  toolStates: ToolState[],
  refreshKey: unknown
): OnboardingProgress | null {
  const [aiConnected, setAiConnected] = useState(false)

  useEffect(() => {
    let cancelled = false
    const check = () =>
      window.api
        .getMcpStatus()
        .then((list) => !cancelled && setAiConnected(list.some((c) => c.connected)))
        .catch(() => {})
    void check()
    // The AI connection can change in Settings or in another app, so recheck when the window regains focus.
    window.addEventListener('focus', check)
    return () => {
      cancelled = true
      window.removeEventListener('focus', check)
    }
  }, [refreshKey])

  if (!settings || !settings.onboardingComplete || !settings.intent || settings.checklistDismissed) return null

  const done: Record<ChecklistItemId, boolean> = {
    source: settings.sources.some((s) => s.type !== 'workspace' && s.enabled),
    bring: !!settings.importedOnce,
    install: toolStates.some((t) => t.installStatus === 'installed' || t.installStatus === 'update_available'),
    ai: aiConnected,
    create: toolStates.some((t) => t.tool._sourceType === 'workspace'),
  }

  const ids: ChecklistItemId[] =
    settings.intent === 'install'
      ? ['source', 'install']
      : settings.intent === 'author'
        ? ['ai', 'create']
        : settings.intent === 'import'
          ? ['bring', 'install']
          : ['source', 'install', 'ai', 'create']
  // "Install a tool" only makes sense once there is a tool to install.
  const installHidden = toolStates.length === 0
  const items = ids.filter((id) => id !== 'install' || !installHidden).map((id) => ({ id, done: done[id] }))
  const installPending = installHidden && ids.includes('install')
  return { items, allDone: !installPending && items.every((i) => i.done) }
}
