import type { HostAdapter } from './types'
import { AfterEffectsAdapter } from './aftereffects'
import { Cinema4DAdapter } from './cinema4d'
import { HoudiniAdapter } from './houdini'
import { FigmaAdapter } from './figma'
import { OsAdapter } from './os'
import { PhotoshopAdapter } from './photoshop'
import { IllustratorAdapter } from './illustrator'
import { BlenderAdapter } from './blender'
import { UnrealAdapter } from './unreal'
import { UnityAdapter } from './unity'
import { CavalryAdapter } from './cavalry'
import { PremiereAdapter } from './premiere'
import { ZBrushAdapter } from './zbrush'
import { TouchDesignerAdapter } from './touchdesigner'
import { isAbsolute } from 'path'
import type { AppVersion, ToolType } from '../../shared/types'

// ─── Adapter registry ─────────────────────────────────────────────────────────

const ADAPTERS: HostAdapter[] = [
  AfterEffectsAdapter,
  Cinema4DAdapter,
  HoudiniAdapter,
  FigmaAdapter,
  PhotoshopAdapter,
  IllustratorAdapter,
  BlenderAdapter,
  UnrealAdapter,
  UnityAdapter,
  CavalryAdapter,
  PremiereAdapter,
  ZBrushAdapter,
  TouchDesignerAdapter,
  OsAdapter,
]

/** Hosts still served by the legacy detector in app-detector.ts. */
const LEGACY_HOSTS = new Set(['aftereffects', 'cinema4d', 'houdini', 'figma', 'os'])

/** Detect every adapter-driven host (everything except the legacy ones). */
export async function detectGenericHosts(
  overrides: Record<string, string> = {}
): Promise<Record<string, AppVersion[]>> {
  const out: Record<string, AppVersion[]> = {}
  await Promise.all(
    getAllAdapters().filter((a) => !LEGACY_HOSTS.has(a.id)).map(async (a) => {
      try {
        const installs = await a.detect(overrides)
        out[a.id] = installs.map((i) => ({
          name: `${a.displayName} ${i.version}`,
          year: i.version,
          path: i.installPath,
        }))
      } catch {
        out[a.id] = []
      }
    })
  )
  return out
}

/** Version label used as the install-ledger key for host_tool installs ('' for user-level). */
export function hostVersionLabel(appPath?: string): string {
  return appPath?.match(/(\d{4}(?:\.\d+)*|\d+\.\d+(?:\.\d+)?)/)?.[1] ?? ''
}

/**
 * Resolve the install directory for a `host_tool`. `appPath` is the selected
 * host version's install path (omit for user-level targets). Returns null if
 * the host/target is unknown or needs a version that wasn't supplied.
 */
export function resolveHostToolDir(host: string, target: string, appPath?: string): string | null {
  const adapter = getAdapter(host)
  if (!adapter) return null
  const version = hostVersionLabel(appPath)
  const dir = adapter.resolveTarget(target, { version, installPath: appPath ?? '' })
  return dir && isAbsolute(dir) ? dir : null
}

/** True when the target lives inside a specific host version (vs. user-level). */
export function hostTargetNeedsVersion(host: string, target: string): boolean {
  return resolveHostToolDir(host, target) === null
}

const ADAPTER_MAP = new Map<string, HostAdapter>(
  ADAPTERS.map((a) => [a.id, a])
)

/** Adapters defined by the user in hosts/*.json. Replaced wholesale by setCustomAdapters. */
let customAdapters: HostAdapter[] = []
let customMap = new Map<string, HostAdapter>()

export function setCustomAdapters(adapters: HostAdapter[]): void {
  customAdapters = adapters.filter((a) => !ADAPTER_MAP.has(a.id))
  customMap = new Map(customAdapters.map((a) => [a.id, a]))
}

export function getAdapter(id: string): HostAdapter | undefined {
  return ADAPTER_MAP.get(id) ?? customMap.get(id)
}

/** Built-in adapters followed by user-defined ones. */
export function getAllAdapters(): HostAdapter[] {
  return customAdapters.length ? [...ADAPTERS, ...customAdapters] : ADAPTERS
}

export function getBuiltinAdapters(): HostAdapter[] {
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
