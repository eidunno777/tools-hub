import type { AppVersion, DetectedApps, ToolManifest } from './types'
import { listKindHosts } from './tool-kinds'

type HostRef = Pick<ToolManifest, 'appId' | 'host'>

/** Host id for a tool: explicit `host` (host_tool) wins over legacy `appId`. */
function hostIdOf(tool: HostRef): string | undefined {
  return tool.host ?? tool.appId
}

/** Detected host-app versions that a tool can be installed into. */
export function appVersionsFor(tool: HostRef, apps: DetectedApps): AppVersion[] {
  const id = hostIdOf(tool)
  switch (id) {
    case 'aftereffects':
      return apps.afterEffects
    case 'cinema4d':
      return apps.cinema4d
    case 'houdini':
      return apps.houdini ?? []
    default:
      return (id && apps.hosts?.[id]) || []
  }
}

export const HOST_DISPLAY_NAMES: Record<string, string> = {
  aftereffects: 'After Effects',
  cinema4d: 'Cinema 4D',
  houdini: 'Houdini',
  photoshop: 'Photoshop',
  illustrator: 'Illustrator',
  blender: 'Blender',
  unreal: 'Unreal Engine',
  unity: 'Unity',
  cavalry: 'Cavalry',
  premiere: 'Premiere Pro',
  zbrush: 'ZBrush',
  touchdesigner: 'TouchDesigner',
  nuke: 'Nuke',
}

export function appDisplayName(tool: HostRef | string | undefined): string {
  const id = typeof tool === 'string' || tool === undefined ? tool : hostIdOf(tool)
  const custom = id ? listKindHosts().find((h) => h.id === id)?.label : undefined
  return (id && HOST_DISPLAY_NAMES[id]) || custom || id || 'host app'
}
