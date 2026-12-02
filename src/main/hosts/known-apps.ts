import type { HubSettings } from '../../shared/settings-types'
import type { HostSaveResult } from '../../shared/host-defs'
import { KNOWN_APPS, knownAppDef } from '../../shared/known-apps'
import { saveHostDef } from './custom-hosts'

export function addKnownApp(appId: string, dir: string, settings: Partial<HubSettings>, userDataDir: string): HostSaveResult {
  const app = KNOWN_APPS.find((a) => a.id === appId)
  if (!app) return { ok: false, errors: [`Unknown app "${appId}".`] }
  return saveHostDef(knownAppDef(app), dir, settings, userDataDir)
}
