import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { HubSettings } from '../../shared/settings-types'

const DEFAULTS: HubSettings = {
  sources: [],
  hostOverrides: {},
  onboardingComplete: false,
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
    }
  } catch {
    return { ...DEFAULTS }
  }
}

export function saveSettings(s: HubSettings): void {
  try {
    writeFileSync(getPath(), JSON.stringify(s, null, 2))
  } catch (err) {
    console.warn('[settings] Failed to write settings:', err)
  }
}

export function patchSettings(patch: Partial<HubSettings>): HubSettings {
  const current = loadSettings()
  const updated: HubSettings = { ...current, ...patch }
  saveSettings(updated)
  return updated
}
