import type { Catalog, DetectedApps, InstallResult, InstallProgress } from '../../shared/types'

interface ElectronAPI {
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
}

declare global {
  interface Window {
    api: ElectronAPI
  }
}

export {}
