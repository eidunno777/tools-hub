import type { Catalog, DetectedApps, InstallResult, InstallProgress } from '../../shared/types'

export interface ElectronAPI {
  /** The host OS platform, e.g. 'win32' | 'darwin' | 'linux'. Set from the preload. */
  platform: string

  getCatalog: () => Promise<Catalog>
  getDetectedApps: () => Promise<DetectedApps>
  checkInstallStatus: (toolId: string) => Promise<string>
  checkPerVersionStatus: (toolId: string) => Promise<Record<string, string>>
  installTool: (toolId: string, appPath?: string) => Promise<InstallResult>
  uninstallTool: (toolId: string, appPath?: string) => Promise<InstallResult>
  openUrl: (url: string) => Promise<void>
  refreshCatalog: () => Promise<Catalog>
  onCatalogUpdated: (callback: () => void) => () => void
  onInstallProgress: (callback: (progress: InstallProgress) => void) => () => void

  // ─── App updates ─────────────────────────────────────────────────────────
  getAppVersion: () => Promise<string>
  checkAppUpdate: () => Promise<{ version: string; downloadUrl: string; releaseUrl: string } | null>
  installAppUpdate: (
    downloadUrl: string,
    version: string
  ) => Promise<{ success: boolean; error?: string }>
}

declare global {
  interface Window {
    api: ElectronAPI
  }
}
