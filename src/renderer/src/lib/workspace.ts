import type { HubSettings } from '../../../shared/settings-types'

/**
 * Returns settings with a workspace folder, creating the default one if none is set.
 * Called on the first author action (New tool, a drop, ...) so skipping setup never dead-ends.
 */
export async function ensureWorkspace(): Promise<HubSettings> {
  const current = await window.api.getSettings()
  if (current.workspacePath) return current
  const path = await window.api.getDefaultWorkspacePath()
  return window.api.setSettings({ ...current, workspacePath: path })
}
