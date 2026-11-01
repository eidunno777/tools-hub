/**
 * Known built-in categories. Drive's categories.json can introduce additional
 * string values — the app auto-creates neutral entries for any unknown id.
 */
export type ToolCategory = 'ae' | 'c4d' | 'figma' | 'houdini' | 'os' | (string & {})

export type ToolType =
  | 'jsx_script'
  | 'cep_extension'
  | 'ae_preset'
  | 'ae_template'
  | 'ae_plugin'
  | 'c4d_plugin'
  | 'c4d_script'
  | 'figma_plugin'
  /** Houdini package: folder copied to <prefs>/packages/<id>/ + a package json. */
  | 'houdini_package'
  | 'os_tool'
  /** Generic: files are copied to the host adapter's resolveTarget(`target`). Needs `host` + `target`. */
  | 'host_tool'
  /**
   * `bundle` — a manifest-tracked install bundle living at a flat
   * install root (e.g. ~/Applications/Motion Lab/). Used for
   * full applications, not just plugins. See
   * src/main/services/install-strategies/bundle.ts.
   */
  | 'bundle'

export type InstallStatus = 'not_installed' | 'installed' | 'update_available' | 'installing' | 'uninstalling' | 'error'

export interface InstallDetection {
  method: 'file_exists' | 'folder_exists' | 'registry_check' | 'custom'
  relativePath?: string
  absolutePath?: string | { windows: string; mac: string }
}

export interface PlatformInstaller {
  windows?: { type: 'bat' | 'ps1' | 'exe'; path: string; requiresAdmin?: boolean }
  mac?: { type: 'command' | 'sh' | 'pkg'; path: string; requiresAdmin?: boolean }
}

/**
 * Path-per-platform — used by every bundle field that resolves to a
 * filesystem location (installRoot, postInstall, postUpdate,
 * preUninstall). Strings are passed through `expandPath()` which
 * understands `~` and `%USERPROFILE%`.
 */
export interface PlatformPath {
  mac?: string
  windows?: string
}

/**
 * Runtime requirements gated by VR-Art-Tools BEFORE invoking the
 * bundle install. Currently only Node version range; extend as we
 * add more.
 */
export interface BundleRequirements {
  /** semver range understood by Node's built-in `process.version`. */
  node?: string
}

/**
 * Shape of `.install-manifest.json` that ships inside every bundle.
 * Produced by `HzOS-Motion-System/scripts/build-install-bundle.mjs`
 * and consumed by both VR-Art-Tools' bundle strategy and the
 * standalone `apply-manifest-diff.mjs` helper.
 */
export interface ManagedFileManifest {
  schemaVersion: number
  version: string
  builtAt: string
  /** Path prefixes the installer must preserve across updates. */
  preserveOnUpdate: string[]
  files: Array<{ path: string; sha256: string; size: number }>
}

export interface ToolManifest {
  id: string
  name: string
  /** Runtime field — set by the hub when scanning sources. Not stored in tool.manifest.json. */
  _sourceId?: string
  /** Runtime field — trust level of the source this tool came from. */
  _sourceTrust?: 'trusted' | 'untrusted'
  description: string
  category: ToolCategory
  toolType: ToolType
  version: string
  author: string
  downloadUrl: string
  fileName?: string
  folderName?: string
  installDetection: InstallDetection
  icon: string
  requiresAppVersion?: boolean
  appId?: string
  /** host_tool: host adapter id (e.g. 'unreal', 'zbrush'). */
  host?: string
  /** host_tool: logical target on that host (e.g. 'plugins', 'scripts'). */
  target?: string
  files?: Array<{ source: string; destination: string }>
  platformInstaller?: PlatformInstaller
  openUrl?: string
  /** If true, install to ScriptUI Panels/ (Window menu). Default: Scripts/ (File > Scripts). */
  isScriptUIPanel?: boolean
  /** Relative path within the shared tools directory (G: drive) */
  localSourcePath?: string
  /**
   * Minimum Tools Hub semver required to install this tool. If the running
   * app version is lower, the card shows an upgrade prompt instead of Install.
   */
  minManagerVersion?: string

  // ─── bundle-only fields ───────────────────────────────────────────
  /** Flat directory the bundle is copied into. */
  installRoot?: PlatformPath
  /** Path prefixes to skip on update copy (e.g. `projects/`, `node_modules/`). */
  preserveOnUpdate?: string[]
  /** Hard prerequisites checked BEFORE we touch the filesystem. */
  requires?: BundleRequirements
  /** Script (relative to install root) to run after a fresh install. */
  postInstall?: PlatformPath
  /** Script to run after an in-place update. Usually same as postInstall. */
  postUpdate?: PlatformPath
  /** Script to run before uninstall (clean up services etc). */
  preUninstall?: PlatformPath
}

export interface CategoryInfo {
  id: ToolCategory
  name: string
  icon: string
  color: string
}

export interface Catalog {
  catalogVersion: string
  generatedAt: string
  remoteCatalogUrl: string
  toolsBasePath?: { windows: string; mac: string }
  categories: CategoryInfo[]
  tools: ToolManifest[]
}

export interface AppVersion {
  name: string
  year: string
  path: string
}

/**
 * Detected host applications + (optionally) a detected Node version.
 * Node is surfaced so bundle tools can show a "Install Node 20" CTA
 * inline on their card BEFORE the user clicks Install. See
 * src/renderer/src/components/ToolCard.tsx.
 *
 * `node` is intentionally a plain `{ version }` — no methods —
 * because this struct crosses the Electron IPC boundary and
 * structured-clone cannot transfer functions. Range checking lives
 * in src/shared/node-version.ts (`nodeSatisfies`).
 */
export interface DetectedApps {
  afterEffects: AppVersion[]
  cinema4d: AppVersion[]
  /** `path` is the Houdini user pref dir (e.g. Documents/houdini21.0), the install target. */
  houdini: AppVersion[]
  /** Versions for every other host adapter, keyed by adapter id. */
  hosts?: Record<string, AppVersion[]>
  node?: { version: string } | null
}

export interface ToolState {
  tool: ToolManifest
  installStatus: InstallStatus
  installProgress?: number
  installMessage?: string
  error?: string
  /** Per-version install status for app-specific tools: { appPath: InstallStatus } */
  versionStatus?: Record<string, InstallStatus>
}

export interface InstallResult {
  success: boolean
  error?: string
}

export interface InstallProgress {
  toolId: string
  progress: number
  stage: 'downloading' | 'extracting' | 'installing' | 'done' | 'error'
  message?: string
}
