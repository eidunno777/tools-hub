import type { Catalog, DetectedApps, InstallStatus, ToolManifest } from '../../shared/types'
import { checkInstallStatus, checkPerVersionStatus } from './install-detector'
import { getLedgerEntries, normalizeLedgerPath } from './install-ledger'
import { appVersionsFor } from '../../shared/app-versions'
import { findStrayInstalls, type StrayInstall } from './stray-installs'

/**
 * Thin read-only summary of "is this tool installed, where, which version, is an update waiting" for
 * the MCP `get_install_status` / `list_tools` tools. It only calls the exported install-detector and
 * ledger read functions, so it follows whatever those decide. Lives in the app process because the
 * ledger needs electron; the headless MCP server reaches it through the bridge.
 */

export interface InstallLocationStatus {
  /** Host app version label ('' for host-agnostic tools). */
  hostVersion: string
  /** Where the tool was installed, when the ledger knows. */
  path?: string
  /** Version that was installed. */
  version?: string
  /** Installed as a live link to the workspace folder rather than a copy. */
  linked?: boolean
}

export interface ToolInstallStatus {
  toolId: string
  /** Overall state across host versions. */
  state: InstallStatus
  installed: boolean
  updateAvailable: boolean
  /** Version in the manifest (what would be installed now). */
  manifestVersion: string
  /** Highest version recorded in the ledger, when installed. */
  installedVersion?: string
  linked: boolean
  /** Where it was installed, per the ledger. Empty when not installed. */
  locations: InstallLocationStatus[]
  /** Status per detected host app install path, for tools that depend on the app version. */
  perHostInstall?: Record<string, InstallStatus>
  /** Hub copies left in a folder the host never loads from (they do not count as installed). Reinstall removes them. */
  strayPaths?: string[]
}

function numbers(v: string): number[] {
  return (String(v).match(/\d+/g) ?? []).slice(0, 3).map(Number)
}

function newest(versions: string[]): string | undefined {
  return [...versions].sort((a, b) => {
    const x = numbers(a)
    const y = numbers(b)
    for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0)
    return 0
  })[0]
}

function strayInstallsFor(tool: ToolManifest, apps: DetectedApps): StrayInstall[] {
  const versions = appVersionsFor(tool, apps)
  return (versions.length > 0 ? versions.map((v) => v.path) : [undefined]).flatMap((p) => findStrayInstalls(tool, p))
}
export function getToolInstallStatus(tool: ToolManifest, apps: DetectedApps, catalog?: Catalog): ToolInstallStatus {
  const state = checkInstallStatus(tool, apps, catalog)
  const installed = state === 'installed' || state === 'update_available'
  const strays = strayInstallsFor(tool, apps)
  const strayDirs = new Set(strays.map((s) => normalizeLedgerPath(s.dir)))
  // A stray folder is not an install location, whatever the ledger says.
  const entries = installed ? getLedgerEntries(tool.id).filter((e) => !strayDirs.has(normalizeLedgerPath(e.installPath))) : []
  const strayPaths = [...new Set(strays.flatMap((s) => (s.paths.length > 0 ? s.paths : [s.dir])))]
  return {
    toolId: tool.id,
    state,
    installed,
    updateAvailable: state === 'update_available',
    manifestVersion: tool.version,
    installedVersion: newest(entries.map((e) => e.version)),
    linked: entries.some((e) => e.linked),
    ...(strayPaths.length > 0 ? { strayPaths } : {}),
    locations: entries.map((e) => ({ hostVersion: e.hostVersion, path: e.installPath, version: e.version, linked: e.linked || undefined })),
    ...(tool.requiresAppVersion ? { perHostInstall: checkPerVersionStatus(tool, apps, catalog) } : {}),
  }
}
