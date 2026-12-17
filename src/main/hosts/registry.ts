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
import { NukeAdapter } from './nuke'
import { basename, isAbsolute } from 'path'
import type { AppVersion, ToolManifest, ToolType } from '../../shared/types'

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
  NukeAdapter,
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

const VERSION_RE = /(\d{4}(?:\.\d+)*|\d+\.\d+(?:\.\d+)?)/

/**
 * Version label of a host install folder ('2024', '21.0', ...; '' for user-level installs).
 * The single place this is derived from a path: the folder name wins over parent folders.
 */
export function hostVersionLabel(appPath?: string): string {
  if (!appPath) return ''
  return basename(appPath).match(VERSION_RE)?.[1] ?? appPath.match(VERSION_RE)?.[1] ?? ''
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

/**
 * Every folder a tool for `host`/`target` may live in: the install folder first, then the
 * adapter's alternates (the explicit `app-*` target, folders earlier hub versions used).
 * Install writes to the first; detect and uninstall look in all of them.
 */
export function hostToolDirs(host: string, target: string, appPath?: string): string[] {
  const adapter = getAdapter(host)
  if (!adapter) return []
  const install = { version: hostVersionLabel(appPath), installPath: appPath ?? '' }
  const dirs = [
    resolveHostToolDir(host, target, appPath),
    ...(adapter.legacyTargetDirs?.(target, install) ?? []),
  ].filter((d): d is string => !!d && isAbsolute(d))
  return [...new Set(dirs)]
}

/**
 * Folders the host does not load from that an earlier hub version wrongly installed into.
 * Never part of `hostToolDirs`, so a copy there is never "installed"; only cleanup looks here.
 */
export function hostStrayDirs(host: string, target: string, appPath?: string): string[] {
  const adapter = getAdapter(host)
  if (!adapter?.strayTargetDirs) return []
  const install = { version: hostVersionLabel(appPath), installPath: appPath ?? '' }
  const live = new Set(hostToolDirs(host, target, appPath).map((d) => d.toLowerCase()))
  return [...new Set(adapter.strayTargetDirs(target, install).filter((d) => !!d && isAbsolute(d)))].filter(
    (d) => !live.has(d.toLowerCase())
  )
}

/** Run the adapter's post-install hook (e.g. enabling CEP debug mode). Never throws. */
export async function runHostPostInstall(host: string, target: string, appPath?: string): Promise<void> {
  const adapter = getAdapter(host)
  if (!adapter?.postInstall) return
  try {
    await adapter.postInstall(target, { version: hostVersionLabel(appPath), installPath: appPath ?? '' })
  } catch {
    /* side effects are best-effort */
  }
}

/** Run the adapter's pre-uninstall hook. Never throws. */
export async function runHostPreUninstall(host: string, target: string, appPath?: string): Promise<void> {
  const adapter = getAdapter(host)
  if (!adapter?.preUninstall) return
  try {
    await adapter.preUninstall(target, { version: hostVersionLabel(appPath), installPath: appPath ?? '' })
  } catch {
    /* best-effort */
  }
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

/**
 * The host+target a manifest installs into: `host`/`target` for `host_tool`, otherwise the
 * legacy `toolType` mapping (ScriptUI panels map to the `scriptui` target). The one place
 * install, detect, uninstall and delete get their resolver input from.
 */
export function toolHostTarget(
  tool: Pick<ToolManifest, 'toolType' | 'host' | 'target' | 'isScriptUIPanel'>
): HostTarget | null {
  if (tool.toolType === 'host_tool') return tool.host && tool.target ? { hostId: tool.host, target: tool.target } : null
  const ht = toolTypeToHostTarget(tool.toolType)
  if (ht && tool.toolType === 'jsx_script' && tool.isScriptUIPanel) return { ...ht, target: 'scriptui' }
  return ht
}
