import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { join, basename } from 'path'
import { homedir } from 'os'
import { createHash } from 'crypto'
import type { ToolManifest, Catalog, DetectedApps, InstallStatus } from '../../shared/types'
import { expandPath } from './path-resolver'
import { appVersionsFor } from '../../shared/app-versions'
import { getLedgerEntry, getLedgerEntries } from './install-ledger'
import { resolveToolSourceDir } from './source-resolver'
import { HubConfig } from '../../shared/hub.config'
import { hostTargetNeedsVersion, hostVersionLabel, resolveHostToolDir } from '../hosts/registry'

// ─── Semver helpers ───────────────────────────────────────────────────────────

function parseSemver(v: string): [number, number, number] {
  const m = String(v).replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!m) return [0, 0, 0]
  return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)]
}

function semverGt(a: string, b: string): boolean {
  const [aMaj, aMin, aPat] = parseSemver(a)
  const [bMaj, bMin, bPat] = parseSemver(b)
  if (aMaj !== bMaj) return aMaj > bMaj
  if (aMin !== bMin) return aMin > bMin
  return aPat > bPat
}

// ─── Ledger-based detection ───────────────────────────────────────────────────

/**
 * Fast path: if the ledger has an entry for this tool + host version,
 * compare the manifest version to what was installed.
 *
 * Returns null if no ledger entry exists (caller should fall back to
 * the legacy file-exists + MD5 path).
 */
function checkViaLedger(toolId: string, manifestVersion: string, hostVersion: string): InstallStatus | null {
  const entry = getLedgerEntry(toolId, hostVersion)
  if (!entry) return null

  // Verify the install path still exists (tool wasn't removed manually)
  if (entry.installPath && !existsSync(entry.installPath)) return 'not_installed'
  if (entry.files && entry.files.length > 0) {
    const missing = entry.files.some((f) => !existsSync(f))
    if (missing) return 'not_installed'
  }

  // Version comparison: manifest version > installed version → update available
  return semverGt(manifestVersion, entry.version) ? 'update_available' : 'installed'
}

// ─── Legacy MD5-based update check ───────────────────────────────────────────

function computeFileHash(filePath: string): string {
  const data = readFileSync(filePath)
  return createHash('md5').update(data).digest('hex')
}

/**
 * Resolve the source directory for a tool from the catalog.
 * Falls back to HubConfig defaults when the catalog has no toolsBasePath.
 */
function resolveSourcePath(tool: ToolManifest, catalog?: Catalog): string | null {
  return resolveToolSourceDir(tool, catalog)
}

function isFile(p: string): boolean {
  try { return statSync(p).isFile() } catch { return false }
}

function checkForUpdate(installedPath: string, tool: ToolManifest, catalog?: Catalog): InstallStatus {
  const sourceDir = resolveSourcePath(tool, catalog)
  if (!sourceDir) return 'installed'

  try {
    const sourceIsDir = statSync(sourceDir).isDirectory()

    if (tool.files && tool.files.length > 0 && sourceIsDir) {
      const installDir = join(installedPath, '..')
      for (const file of tool.files) {
        const src = join(sourceDir, file.source)
        const dest = join(installDir, file.destination)
        if (!isFile(src) || !isFile(dest)) continue
        if (computeFileHash(src) !== computeFileHash(dest)) return 'update_available'
      }
      return 'installed'
    }

    const sourcePath = sourceIsDir && tool.fileName ? join(sourceDir, tool.fileName) : sourceDir
    if (!isFile(sourcePath) || !isFile(installedPath)) return 'installed'
    return computeFileHash(sourcePath) !== computeFileHash(installedPath) ? 'update_available' : 'installed'
  } catch {
    return 'installed'
  }
}

// ─── Public detection API ─────────────────────────────────────────────────────

export function checkInstallStatus(
  tool: ToolManifest,
  detectedApps: DetectedApps,
  catalog?: Catalog
): InstallStatus {
  const detection = tool.installDetection

  // ── bundle tools ──────────────────────────────────────────────────────────
  if (tool.toolType === 'bundle') {
    // Ledger fast path
    const fromLedger = checkViaLedger(tool.id, tool.version, '')
    if (fromLedger !== null) return fromLedger

    // Legacy: file-exists + version-from-manifest check
    const rawAbs = detection.absolutePath
    const absPath =
      typeof rawAbs === 'string'
        ? rawAbs
        : rawAbs
          ? (process.platform === 'win32' ? rawAbs.windows : rawAbs.mac)
          : undefined
    if (!absPath) return 'not_installed'
    const resolved = expandPath(absPath)
    if (!resolved || !existsSync(resolved)) return 'not_installed'
    if (!catalog) return 'installed'

    try {
      const localManifest = JSON.parse(readFileSync(resolved, 'utf8')) as { version?: string }
      const sourceDir = resolveSourcePath(tool, catalog)
      if (!sourceDir) return 'installed'
      const sourceManifestPath = join(sourceDir, '.install-manifest.json')
      if (!existsSync(sourceManifestPath)) return 'installed'
      const sourceManifest = JSON.parse(readFileSync(sourceManifestPath, 'utf8')) as { version?: string }
      if (localManifest.version && sourceManifest.version && localManifest.version !== sourceManifest.version) {
        return 'update_available'
      }
      return 'installed'
    } catch {
      return 'installed'
    }
  }

  // ── Adapter-driven host tools ─────────────────────────────────────────────
  if (tool.toolType === 'host_tool') {
    if (!tool.host || !tool.target) return 'not_installed'
    if (!hostTargetNeedsVersion(tool.host, tool.target)) return checkHostToolAt(tool)
    const versions = appVersionsFor(tool, detectedApps)
    if (versions.length === 0) return 'not_installed'
    const statuses = versions.map((v) => checkHostToolAt(tool, v.path))
    if (statuses.some((s) => s === 'update_available')) return 'update_available'
    return statuses.some((s) => s === 'installed') ? 'installed' : 'not_installed'
  }

  // ── OS tools with absolute paths ──────────────────────────────────────────
  if (detection.absolutePath) {
    // Ledger fast path
    const fromLedger = checkViaLedger(tool.id, tool.version, '')
    if (fromLedger !== null) return fromLedger

    const absPath =
      typeof detection.absolutePath === 'string'
        ? detection.absolutePath
        : (process.platform === 'win32' ? detection.absolutePath.windows : detection.absolutePath.mac)
    if (!absPath || !existsSync(absPath)) return 'not_installed'
    return checkForUpdate(absPath, tool, catalog)
  }

  // ── Figma plugins — only known through the ledger (Figma has no detectable install) ──
  if (tool.toolType === 'figma_plugin') return checkViaLedger(tool.id, tool.version, '') ?? 'not_installed'

  // ── Custom detection (e.g. os_tool with bat/sh installer) — only known through the ledger ──
  if (!detection.relativePath) {
    if (detection.method === 'custom') return checkViaLedger(tool.id, tool.version, '') ?? 'not_installed'
    return 'not_installed'
  }

  // ── CEP extensions ────────────────────────────────────────────────────────
  if (tool.toolType === 'cep_extension') {
    // Ledger fast path
    const fromLedger = checkViaLedger(tool.id, tool.version, '')
    if (fromLedger !== null) return fromLedger

    const cepDir =
      process.platform === 'win32'
        ? join(homedir(), 'AppData', 'Roaming', 'Adobe', 'CEP', 'extensions')
        : join(homedir(), 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions')
    const cepPath = join(cepDir, detection.relativePath)
    if (!existsSync(cepPath)) return 'not_installed'
    return checkForUpdate(cepPath, tool, catalog)
  }

  // ── App-specific tools (check all detected host versions) ─────────────────
  const appVersions = appVersionsFor(tool, detectedApps)
  if (appVersions.length === 0) return 'not_installed'

  const statuses = appVersions.map((v) => checkToolInAppVersion(tool, v.path, catalog))
  if (statuses.some((s) => s === 'update_available')) return 'update_available'
  if (statuses.every((s) => s === 'installed' || s === 'update_available')) return 'installed'
  return 'not_installed'
}

/** Status of a host_tool at one host version (appPath omitted for user-level targets). */
function checkHostToolAt(tool: ToolManifest, appPath?: string): InstallStatus {
  const fromLedger = checkViaLedger(tool.id, tool.version, hostVersionLabel(appPath))
  const rel = tool.installDetection.relativePath
  const dir = tool.host && tool.target ? resolveHostToolDir(tool.host, tool.target, appPath) : null
  const onDisk = !!rel && !!dir && existsSync(join(dir, rel))
  if (fromLedger !== null) return onDisk || !rel || !dir || tool.installDetection.method === 'custom' ? fromLedger : 'not_installed'
  return onDisk ? 'installed' : 'not_installed'
}

export function checkToolInAppVersion(
  tool: ToolManifest,
  appPath: string,
  catalog?: Catalog
): InstallStatus {
  if (tool.toolType === 'host_tool') return checkHostToolAt(tool, appPath)
  const relPath = tool.installDetection.relativePath
  if (!relPath) return 'not_installed'

  // Ledger fast path (uses host version = the year/version label, not the path)
  const versionLabel = appPath.match(/(\d{4}|\d+\.\d+)/)?.[1] ?? appPath
  const candidates = getDetectionPathsForVersion(tool, appPath)
  const fromLedger = checkViaLedger(tool.id, tool.version, versionLabel)
  if (fromLedger !== null) {
    // The ledger only proves we copied once; the file must still be on disk (the Scripts folder itself always exists).
    if (fromLedger !== 'not_installed' && candidates.length > 0 && !candidates.some((p) => existsSync(p))) {
      return 'not_installed'
    }
    return fromLedger
  }

  const installedPath = candidates.find((p) => existsSync(p))
  if (!installedPath) return 'not_installed'

  // Houdini: version comparison via installed manifest
  if (tool.toolType === 'houdini_package') {
    try {
      const installedManifest = join(appPath, 'packages', tool.folderName || tool.id, 'tool.manifest.json')
      const installed = JSON.parse(readFileSync(installedManifest, 'utf8')) as { version?: string }
      const sourceDir = catalog ? resolveSourcePath(tool, catalog) : null
      const source = sourceDir
        ? (JSON.parse(readFileSync(join(sourceDir, 'tool.manifest.json'), 'utf8')) as { version?: string })
        : null
      if (source?.version && installed.version && semverGt(source.version, installed.version)) {
        return 'update_available'
      }
    } catch { /* fall through */ }
    return 'installed'
  }

  return checkForUpdate(installedPath, tool, catalog)
}

export function checkPerVersionStatus(
  tool: ToolManifest,
  detectedApps: DetectedApps,
  catalog?: Catalog
): Record<string, InstallStatus> {
  const appVersions = appVersionsFor(tool, detectedApps)
  const result: Record<string, InstallStatus> = {}
  for (const v of appVersions) {
    result[v.path] = checkToolInAppVersion(tool, v.path, catalog)
  }
  return result
}

// ─── Path resolution helpers (used by install-detector + tool-uninstaller) ───

function aeDir(appPath: string, ...subPath: string[]): string {
  return process.platform === 'win32'
    ? join(appPath, 'Support Files', ...subPath)
    : join(appPath, ...subPath)
}

function getC4dUserPluginPaths(appPath: string): string[] {
  const appName = basename(appPath)
  const maxonDir = process.platform === 'win32'
    ? join(homedir(), 'AppData', 'Roaming', 'Maxon')
    : join(homedir(), 'Library', 'Preferences', 'Maxon')
  if (!existsSync(maxonDir)) return []
  try {
    return readdirSync(maxonDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.startsWith(appName))
      .flatMap((e) => {
        const paths: string[] = []
        const pp = join(maxonDir, e.name, 'prefs', 'plugins')
        const dp = join(maxonDir, e.name, 'plugins')
        if (existsSync(pp)) paths.push(pp)
        if (existsSync(dp)) paths.push(dp)
        return paths
      })
  } catch { return [] }
}

function getC4dUserScriptPaths(appPath: string): string[] {
  const appName = basename(appPath)
  const maxonDir = process.platform === 'win32'
    ? join(homedir(), 'AppData', 'Roaming', 'Maxon')
    : join(homedir(), 'Library', 'Preferences', 'Maxon')
  if (!existsSync(maxonDir)) return []
  try {
    return readdirSync(maxonDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.startsWith(appName))
      .map((e) => join(maxonDir, e.name, 'library', 'scripts'))
      .filter((p) => existsSync(p))
  } catch { return [] }
}

export function getDetectionPathsForVersion(tool: ToolManifest, appPath: string): string[] {
  const relPath = tool.installDetection.relativePath!
  switch (tool.toolType) {
    case 'jsx_script':
      return tool.isScriptUIPanel
        ? [join(aeDir(appPath, 'Scripts'), 'ScriptUI Panels', relPath)]
        : [join(aeDir(appPath, 'Scripts'), relPath)]
    case 'ae_template':
      return [join(aeDir(appPath, 'Scripts'), relPath)]
    case 'ae_plugin':
      return [join(aeDir(appPath, 'Plug-ins'), relPath)]
    case 'c4d_plugin':
      return [join(appPath, 'plugins', relPath), ...getC4dUserPluginPaths(appPath).map((p) => join(p, relPath))]
    case 'c4d_script':
      return getC4dUserScriptPaths(appPath).map((p) => join(p, relPath))
    case 'houdini_package':
      return [join(appPath, 'packages', relPath)]
    case 'host_tool': {
      const dir = tool.host && tool.target ? resolveHostToolDir(tool.host, tool.target, appPath || undefined) : null
      return dir ? [join(dir, relPath)] : []
    }
    default:
      return []
  }
}
