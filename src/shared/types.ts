export type ToolCategory = 'ae' | 'c4d' | 'figma' | 'os'

export type ToolType =
  | 'jsx_script'
  | 'cep_extension'
  | 'ae_preset'
  | 'ae_template'
  | 'ae_plugin'
  | 'c4d_plugin'
  | 'c4d_script'
  | 'figma_plugin'
  | 'os_tool'

export type InstallStatus = 'not_installed' | 'installed' | 'update_available' | 'installing' | 'uninstalling' | 'error'

export interface InstallDetection {
  method: 'file_exists' | 'folder_exists' | 'registry_check' | 'custom'
  relativePath?: string
  absolutePath?: string | { windows: string; mac: string }
}

export interface PlatformInstaller {
  windows?: { type: 'bat' | 'ps1' | 'exe'; path: string; requiresAdmin?: boolean }
  mac?: { type: 'command' | 'sh'; path: string }
}

export interface ToolManifest {
  id: string
  name: string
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
  appId?: 'aftereffects' | 'cinema4d'
  files?: Array<{ source: string; destination: string }>
  platformInstaller?: PlatformInstaller
  openUrl?: string
  /** If true, install to ScriptUI Panels/ (Window menu). Default: Scripts/ (File > Scripts). */
  isScriptUIPanel?: boolean
  /** Relative path within the shared tools directory (G: drive) */
  localSourcePath?: string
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

export interface DetectedApps {
  afterEffects: AppVersion[]
  cinema4d: AppVersion[]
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
