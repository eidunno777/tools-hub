import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { HubSettings } from '../../shared/settings-types'
import { HubConfig } from '../../shared/hub.config'

const DEFAULTS: HubSettings = {
  sources: [],
  hostOverrides: {},
  onboardingComplete: false,
}

export const WORKSPACE_SOURCE_ID = 'workspace'

/**
 * Keep the single workspace source in lockstep with workspacePath:
 * added first (so drafts shadow their published copy) when set, removed when cleared.
 */
export function syncWorkspaceSource(s: HubSettings): HubSettings {
  const others = s.sources.filter((x) => x.type !== 'workspace')
  if (!s.workspacePath) return { ...s, sources: others }
  const existing = s.sources.find((x) => x.type === 'workspace')
  const ws = {
    id: WORKSPACE_SOURCE_ID,
    type: 'workspace' as const,
    path: s.workspacePath,
    label: existing?.label ?? HubConfig.workspaceFolderName,
    enabled: existing?.enabled ?? true,
    trust: 'trusted' as const,
  }
  return { ...s, sources: [ws, ...others] }
}

function getPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

export function loadSettings(): HubSettings {
  try {
    const p = getPath()
    if (!existsSync(p)) return { ...DEFAULTS }
    const parsed = JSON.parse(readFileSync(p, 'utf-8')) as Partial<HubSettings>
    return {
      sources: parsed.sources ?? DEFAULTS.sources,
      hostOverrides: parsed.hostOverrides ?? DEFAULTS.hostOverrides,
      onboardingComplete: parsed.onboardingComplete ?? DEFAULTS.onboardingComplete,
      workspacePath: parsed.workspacePath,
      defaultPublishTarget: parsed.defaultPublishTarget,
      authorName: parsed.authorName,
    }
  } catch {
    return { ...DEFAULTS }
  }
}

export function saveSettings(s: HubSettings): void {
  try {
    writeFileSync(getPath(), JSON.stringify(syncWorkspaceSource(s), null, 2))
  } catch (err) {
    console.warn('[settings] Failed to write settings:', err)
  }
}

export function patchSettings(patch: Partial<HubSettings>): HubSettings {
  const current = loadSettings()
  const updated: HubSettings = syncWorkspaceSource({ ...current, ...patch })
  saveSettings(updated)
  return updated
}
