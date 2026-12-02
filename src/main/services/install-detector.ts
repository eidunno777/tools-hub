import { existsSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { createHash } from 'crypto'
import type { ToolManifest, Catalog, DetectedApps, InstallStatus } from '../../shared/types'
import { expandPath } from './path-resolver'
import { appVersionsFor } from '../../shared/app-versions'
import { getLedgerEntries, normalizeLedgerPath } from './install-ledger'
import { currentSourceHash } from './install-files'
import { resolveToolSourceDir } from './source-resolver'
import { hostTargetNeedsVersion, hostToolDirs, toolHostTarget } from '../hosts/registry'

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

interface LedgerMatch {
  /** Only entries for this host adapter. */
  hostId?: string
  /** Only entries installed into one of these folders (the resolver's folders for this host/target). */
  dirs?: string[]
}

/**
 * Fast path: if the ledger has an entry for this tool (in the folder the resolver points at),
 * report its status from what was recorded:
 *   - recorded files / folder gone              → not_installed
 *   - manifest version newer than installed     → update_available
 *   - source folder content differs from the
 *     hash recorded at install (copied folder
 *     and workspace tools; not live links)      → update_available
 *
 * Returns null if no entry exists (caller falls back to the legacy file-exists + MD5 path).
 */
function checkViaLedger(tool: ToolManifest, match: LedgerMatch = {}): InstallStatus | null {
  const dirs = match.dirs && match.dirs.length > 0 ? new Set(match.dirs.map(normalizeLedgerPath)) : null
  const entries = getLedgerEntries(tool.id).filter(
    (e) => (!match.hostId || e.hostId === match.hostId) && (!dirs || dirs.has(normalizeLedgerPath(e.installPath)))
  )
  if (entries.length === 0) return null
  const entry = entries.find((e) => !e.installPath || existsSync(e.installPath)) ?? entries[0]

  // Verify the install path still exists (tool wasn't removed manually)
  if (entry.installPath && !existsSync(entry.installPath)) return 'not_installed'
  if (entry.files && entry.files.length > 0) {
    const missing = entry.files.some((f) => !existsSync(f))
    if (missing) return 'not_installed'
  }

  if (semverGt(tool.version, entry.version)) return 'update_available'

  if (entry.contentHash && !entry.linked) {
    const current = currentSourceHash(tool)
    if (current && current !== entry.contentHash) return 'update_available'
  }
  return 'installed'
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
    const fromLedger = checkViaLedger(tool)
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
    if (!hostTargetNeedsVersion(tool.host, tool.target)) return checkAt(tool, catalog)
    const versions = appVersionsFor(tool, detectedApps)
    if (versions.length === 0) return 'not_installed'
    const statuses = versions.map((v) => checkAt(tool, catalog, v.path))
    if (statuses.some((s) => s === 'update_available')) return 'update_available'
    return statuses.some((s) => s === 'installed') ? 'installed' : 'not_installed'
  }

  // ── OS tools with absolute paths ──────────────────────────────────────────
  if (detection.absolutePath) {
    // Ledger fast path
    const fromLedger = checkViaLedger(tool)
    if (fromLedger !== null) return fromLedger

    const absPath =
      typeof detection.absolutePath === 'string'
        ? detection.absolutePath
        : (process.platform === 'win32' ? detection.absolutePath.windows : detection.absolutePath.mac)
    if (!absPath || !existsSync(absPath)) return 'not_installed'
    return checkForUpdate(absPath, tool, catalog)
  }

  // ── Figma plugins — only known through the ledger (Figma has no detectable install) ──
  if (tool.toolType === 'figma_plugin') return checkViaLedger(tool) ?? 'not_installed'

  // ── Custom detection (e.g. os_tool with bat/sh installer) — only known through the ledger ──
  if (!detection.relativePath) {
    if (detection.method === 'custom') return checkViaLedger(tool) ?? 'not_installed'
    return 'not_installed'
  }

  // ── User-level targets (CEP extensions): no host version to choose ────────
  const ht = toolHostTarget(tool)
  if (ht && !hostTargetNeedsVersion(ht.hostId, ht.target)) return checkAt(tool, catalog)

  // ── App-specific tools (check all detected host versions) ─────────────────
  const appVersions = appVersionsFor(tool, detectedApps)
  if (appVersions.length === 0) return 'not_installed'

  const statuses = appVersions.map((v) => checkToolInAppVersion(tool, v.path, catalog))
  if (statuses.some((s) => s === 'update_available')) return 'update_available'
  if (statuses.every((s) => s === 'installed' || s === 'update_available')) return 'installed'
  return 'not_installed'
}

/**
 * Status of a tool at one host install (`appPath` omitted for user-level targets).
 * The folders come from the same resolver install and uninstall use, whatever the manifest's
 * `toolType` or `host`/`target` form.
 */
function checkAt(tool: ToolManifest, catalog?: Catalog, appPath?: string): InstallStatus {
  const ht = toolHostTarget(tool)
  if (!ht) return 'not_installed'
  const dirs = hostToolDirs(ht.hostId, ht.target, appPath || undefined)
  const rel = tool.installDetection.relativePath
  const onDisk = rel ? dirs.map((d) => join(d, rel)).find((p) => existsSync(p)) : undefined

  const fromLedger = checkViaLedger(tool, { hostId: ht.hostId, dirs })
  if (fromLedger !== null) {
    if (fromLedger === 'not_installed') return fromLedger
    // The ledger only proves we copied once; the file must still be on disk (the Scripts folder itself always exists).
    if (rel && dirs.length > 0 && !onDisk && tool.installDetection.method !== 'custom') return 'not_installed'
    return fromLedger
  }

  if (!rel || !onDisk) return 'not_installed'
  if (tool.toolType === 'host_tool') return 'installed'

  // Installs from before the ledger: compare against the source the old way.
  // Houdini: version comparison via installed manifest
  if (tool.toolType === 'houdini_package' && appPath) {
    try {
      const installedManifest = join(dirs[0] ?? join(appPath, 'packages'), tool.folderName || tool.id, 'tool.manifest.json')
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
  return checkForUpdate(onDisk, tool, catalog)
}

export function checkToolInAppVersion(
  tool: ToolManifest,
  appPath: string,
  catalog?: Catalog
): InstallStatus {
  return checkAt(tool, catalog, appPath)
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

/**
 * Where an installed copy of `tool` would be for one host install: the detection file inside
 * each folder the resolver knows (the install folder, then alternates such as `app-*` targets).
 */
export function getDetectionPathsForVersion(tool: ToolManifest, appPath: string): string[] {
  const rel = tool.installDetection.relativePath
  const ht = toolHostTarget(tool)
  if (!rel || !ht || ht.hostId === 'os' || ht.hostId === 'figma') return []
  return hostToolDirs(ht.hostId, ht.target, appPath || undefined).map((d) => join(d, rel))
}