import { existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { getLedgerEntries } from './install-ledger'
import { getDetectionPathsForVersion } from './install-detector'
import { expandPath } from './path-resolver'
import { appVersionsFor } from '../../shared/app-versions'
import type { DetectedApps, ToolManifest } from '../../shared/types'

export interface InstallLocation {
  /** Short host label for menus, e.g. "22.0"; empty for host-agnostic tools. */
  label: string
  path: string
}

/** Where each recorded install of a tool lives, narrowed to the tool's own file/folder when it exists. */
function ledgerLocations(tool: ToolManifest): InstallLocation[] {
  const out: InstallLocation[] = []
  for (const e of getLedgerEntries(tool.id)) {
    if (!e.installPath || !existsSync(e.installPath)) continue
    const candidates = [
      tool.files?.[0] ? join(e.installPath, tool.files[0].destination) : '',
      tool.folderName ? join(e.installPath, tool.folderName) : '',
      tool.fileName ? join(e.installPath, tool.fileName) : '',
      e.installPath,
    ].filter(Boolean)
    const path = candidates.find((p) => existsSync(p))
    if (path) out.push({ label: e.hostVersion, path })
  }
  return out
}

/** Installs the hub has no record of (made before the ledger, or by hand): find them the way status detection does. */
function detectedLocations(tool: ToolManifest, apps: DetectedApps): InstallLocation[] {
  const rel = tool.installDetection?.relativePath
  const abs = tool.installDetection?.absolutePath
  if (abs) {
    const raw = typeof abs === 'string' ? abs : process.platform === 'win32' ? abs.windows : abs.mac
    const p = raw && expandPath(raw)
    return p && existsSync(p) ? [{ label: '', path: p }] : []
  }
  if (!rel) return []
  if (tool.toolType === 'cep_extension') {
    const dir =
      process.platform === 'win32'
        ? join(homedir(), 'AppData', 'Roaming', 'Adobe', 'CEP', 'extensions')
        : join(homedir(), 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions')
    return existsSync(join(dir, rel)) ? [{ label: '', path: join(dir, rel) }] : []
  }
  return appVersionsFor(tool, apps).flatMap((v) =>
    getDetectionPathsForVersion(tool, v.path)
      .filter((p) => existsSync(p))
      .map((path) => ({ label: v.year || v.name, path }))
  )
}

export function installLocations(tool: ToolManifest, apps?: DetectedApps): InstallLocation[] {
  const fromLedger = ledgerLocations(tool)
  if (fromLedger.length > 0 || !apps) return fromLedger
  try {
    return detectedLocations(tool, apps)
  } catch {
    return []
  }
}
