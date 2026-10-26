import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { join, basename } from 'path'
import { homedir } from 'os'
import { createHash } from 'crypto'
import type { ToolManifest, Catalog, DetectedApps, InstallStatus } from '../../shared/types'
import { expandPath } from './path-resolver'
import { appVersionsFor } from '../../shared/app-versions'

function computeFileHash(filePath: string): string {
  const data = readFileSync(filePath)
  return createHash('md5').update(data).digest('hex')
}

function resolveSourcePath(tool: ToolManifest, catalog: Catalog): string | null {
  if (!tool.localSourcePath || !catalog.toolsBasePath) return null

  const rawBase =
    process.platform === 'win32'
      ? catalog.toolsBasePath.windows
      : catalog.toolsBasePath.mac

  const basePath = expandPath(rawBase)
  if (!basePath) return null

  const fullPath = join(basePath, tool.localSourcePath)
  return existsSync(fullPath) ? fullPath : null
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

/** Compare installed file(s) against source; returns 'update_available' if any differ */
function checkForUpdate(
  installedPath: string,
  tool: ToolManifest,
  catalog: Catalog
): InstallStatus {
  const sourceDir = resolveSourcePath(tool, catalog)
  if (!sourceDir) return 'installed'

  try {
    const sourceIsDir = statSync(sourceDir).isDirectory()

    // Multi-file tools: compare every file in tool.files
    if (tool.files && tool.files.length > 0 && sourceIsDir) {
      const installDir = join(installedPath, '..')  // installedPath is the primary file; go up to its directory
      for (const file of tool.files) {
        const src = join(sourceDir, file.source)
        const dest = join(installDir, file.destination)
        if (!isFile(src) || !isFile(dest)) continue
        if (computeFileHash(src) !== computeFileHash(dest)) return 'update_available'
      }
      return 'installed'
    }

    // Single-file tools: compare the primary file
    const sourcePath = sourceIsDir && tool.fileName
      ? join(sourceDir, tool.fileName)
      : sourceDir

    if (!isFile(sourcePath) || !isFile(installedPath)) return 'installed'

    return computeFileHash(sourcePath) !== computeFileHash(installedPath)
      ? 'update_available'
      : 'installed'
  } catch {
    return 'installed'
  }
}

export function checkInstallStatus(
  tool: ToolManifest,
  detectedApps: DetectedApps,
  catalog?: Catalog
): InstallStatus {
  const detection = tool.installDetection

  // ─── bundle tools ────────────────────────────────────────────────
  // Detection: existence + version comparison via .install-manifest.json
  // at the install root. The catalog's absolutePath points at the
  // manifest itself, so existsSync(absPath) is the "installed?" check.
  // Update detection compares the manifest's `version` against the
  // source bundle's manifest (mirrored on the Drive share).
  if (tool.toolType === 'bundle') {
    const rawAbs = detection.absolutePath
    const absPath =
      typeof rawAbs === 'string'
        ? rawAbs
        : rawAbs
          ? process.platform === 'win32' ? rawAbs.windows : rawAbs.mac
          : undefined
    if (!absPath) return 'not_installed'
    const resolved = expandPath(absPath)
    if (!resolved || !existsSync(resolved)) return 'not_installed'

    if (!catalog) return 'installed'

    // Compare versions: read local manifest and source manifest.
    try {
      const localManifest = JSON.parse(readFileSync(resolved, 'utf8')) as {
        version?: string
      }
      const sourceDir = resolveSourcePath(tool, catalog)
      if (!sourceDir) return 'installed'
      const sourceManifestPath = join(sourceDir, '.install-manifest.json')
      if (!existsSync(sourceManifestPath)) return 'installed'
      const sourceManifest = JSON.parse(readFileSync(sourceManifestPath, 'utf8')) as {
        version?: string
      }
      if (
        localManifest.version &&
        sourceManifest.version &&
        localManifest.version !== sourceManifest.version
      ) {
        return 'update_available'
      }
      return 'installed'
    } catch {
      return 'installed'
    }
  }

  // OS tools with absolute paths
  if (detection.absolutePath) {
    const absPath = typeof detection.absolutePath === 'string'
      ? detection.absolutePath
      : process.platform === 'win32'
        ? detection.absolutePath.windows
        : detection.absolutePath.mac
    if (!absPath || !existsSync(absPath)) return 'not_installed'
    if (catalog) return checkForUpdate(absPath, tool, catalog)
    return 'installed'
  }

  // Figma plugins can't be detected locally
  if (tool.toolType === 'figma_plugin') return 'not_installed'

  if (!detection.relativePath) return 'not_installed'

  // CEP extensions — check the CEP directory (shared across all AE versions)
  if (tool.toolType === 'cep_extension') {
    const cepDir =
      process.platform === 'win32'
        ? join(homedir(), 'AppData', 'Roaming', 'Adobe', 'CEP', 'extensions')
        : join(homedir(), 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions')
    const cepPath = join(cepDir, detection.relativePath)
    if (!existsSync(cepPath)) return 'not_installed'
    if (catalog) return checkForUpdate(cepPath, tool, catalog)
    return 'installed'
  }

  // App-specific tools — check all installed app versions
  const appVersions = appVersionsFor(tool, detectedApps)

  if (appVersions.length === 0) return 'not_installed'

  const statuses = appVersions.map((v) => checkToolInAppVersion(tool, v.path, catalog))
  if (statuses.some((s) => s === 'update_available')) return 'update_available'
  if (statuses.every((s) => s === 'installed' || s === 'update_available')) return 'installed'
  return 'not_installed'
}

/** Check if a tool is installed in a specific app version path */
export function checkToolInAppVersion(
  tool: ToolManifest,
  appPath: string,
  catalog?: Catalog
): InstallStatus {
  const relPath = tool.installDetection.relativePath
  if (!relPath) return 'not_installed'

  const candidates = getDetectionPathsForVersion(tool, appPath)
  const installedPath = candidates.find((p) => existsSync(p))
  if (!installedPath) return 'not_installed'

  // Houdini: installed copy carries its own tool.manifest.json; compare versions.
  if (tool.toolType === 'houdini_package') {
    try {
      const installedManifest = join(appPath, 'packages', tool.folderName || tool.id, 'tool.manifest.json')
      const installed = JSON.parse(readFileSync(installedManifest, 'utf8')) as { version?: string }
      const sourceDir = catalog ? resolveSourcePath(tool, catalog) : null
      const source = sourceDir
        ? (JSON.parse(readFileSync(join(sourceDir, 'tool.manifest.json'), 'utf8')) as { version?: string })
        : null
      if (source?.version && installed.version !== source.version) return 'update_available'
    } catch {
      // fall through to installed
    }
    return 'installed'
  }

  if (catalog) return checkForUpdate(installedPath, tool, catalog)
  return 'installed'
}

/** Get per-version install status map: { appPath: InstallStatus } */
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

/** Find C4D user preferences plugin directories that match the app version */
function getC4dUserPluginPaths(appPath: string): string[] {
  const appName = basename(appPath) // e.g. "Maxon Cinema 4D 2025"
  const maxonDir = process.platform === 'win32'
    ? join(homedir(), 'AppData', 'Roaming', 'Maxon')
    : join(homedir(), 'Library', 'Preferences', 'Maxon')
  if (!existsSync(maxonDir)) return []

  try {
    return readdirSync(maxonDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.startsWith(appName))
      .flatMap((e) => {
        const prefsPlugins = join(maxonDir, e.name, 'prefs', 'plugins')
        const directPlugins = join(maxonDir, e.name, 'plugins')
        const paths: string[] = []
        if (existsSync(prefsPlugins)) paths.push(prefsPlugins)
        if (existsSync(directPlugins)) paths.push(directPlugins)
        return paths
      })
  } catch {
    return []
  }
}

/** Find C4D user script directories that match the app version */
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
  } catch {
    return []
  }
}

/** Resolve AE subdirectory — on Windows nested under "Support Files", on Mac flat */
function aeDir(appPath: string, ...subPath: string[]): string {
  return process.platform === 'win32'
    ? join(appPath, 'Support Files', ...subPath)
    : join(appPath, ...subPath)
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
      return [
        join(appPath, 'plugins', relPath),
        ...getC4dUserPluginPaths(appPath).map((p) => join(p, relPath))
      ]
    case 'c4d_script':
      return getC4dUserScriptPaths(appPath).map((p) => join(p, relPath))
    case 'houdini_package':
      // appPath is the Houdini user pref dir; the package json is the marker.
      return [join(appPath, 'packages', relPath)]
    default:
      return []
  }
}
