import type { HostAdapter } from './types'
import { AfterEffectsAdapter } from './aftereffects'
import { Cinema4DAdapter } from './cinema4d'
import { HoudiniAdapter } from './houdini'
import { FigmaAdapter } from './figma'
import { OsAdapter } from './os'
import { PhotoshopAdapter } from './photoshop'
import { IllustratorAdapter } from './illustrator'
import { BlenderAdapter } from './blender'
import type { ToolType } from '../../shared/types'

// ─── Adapter registry ─────────────────────────────────────────────────────────

const ADAPTERS: HostAdapter[] = [
  AfterEffectsAdapter,
  Cinema4DAdapter,
  HoudiniAdapter,
  FigmaAdapter,
  PhotoshopAdapter,
  IllustratorAdapter,
  BlenderAdapter,
  OsAdapter,
]

const ADAPTER_MAP = new Map<string, HostAdapter>(
  ADAPTERS.map((a) => [a.id, a])
)

export function getAdapter(id: string): HostAdapter | undefined {
  return ADAPTER_MAP.get(id)
}

export function getAllAdapters(): HostAdapter[] {
  return ADAPTERS
}

// ─── Legacy toolType → { hostId, target } mapper ─────────────────────────────

export interface HostTarget {
  hostId: string
  /** Logical target name, e.g. 'scripts', 'cep', 'plugins', 'packages'. */
  target: string
}

/**
 * Maps a legacy `toolType` value to the canonical host+target pair used by
 * the new adapter system.  Manifests that already declare `host` + `target`
 * directly skip this mapper.  Returns null for unknown/unmapped types.
 */
export function toolTypeToHostTarget(toolType: ToolType): HostTarget | null {
  const map: Partial<Record<ToolType, HostTarget>> = {
    jsx_script:      { hostId: 'aftereffects', target: 'scripts' },
    cep_extension:   { hostId: 'aftereffects', target: 'cep' },
    ae_preset:       { hostId: 'aftereffects', target: 'presets' },
    ae_template:     { hostId: 'aftereffects', target: 'templates' },
    ae_plugin:       { hostId: 'aftereffects', target: 'plugins' },
    c4d_plugin:      { hostId: 'cinema4d',     target: 'plugins' },
    c4d_script:      { hostId: 'cinema4d',     target: 'scripts' },
    houdini_package: { hostId: 'houdini',      target: 'packages' },
    figma_plugin:    { hostId: 'figma',        target: 'plugin' },
    os_tool:         { hostId: 'os',           target: 'installer' },
    bundle:          { hostId: 'os',           target: 'bundle' },
  }
  return map[toolType] ?? null
}
