import type { AppVersion, DetectedApps, ToolManifest } from './types'

/** Detected host-app versions that a tool can be installed into. */
export function appVersionsFor(
  tool: Pick<ToolManifest, 'appId'>,
  apps: DetectedApps
): AppVersion[] {
  switch (tool.appId) {
    case 'aftereffects':
      return apps.afterEffects
    case 'cinema4d':
      return apps.cinema4d
    case 'houdini':
      return apps.houdini ?? []
    default:
      return []
  }
}

export function appDisplayName(appId: ToolManifest['appId']): string {
  switch (appId) {
    case 'aftereffects':
      return 'After Effects'
    case 'houdini':
      return 'Houdini'
    default:
      return 'Cinema 4D'
  }
}
