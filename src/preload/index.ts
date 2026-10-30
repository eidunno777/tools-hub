import { contextBridge, ipcRenderer } from 'electron'
import type { HubSettings, ToolSource } from '../shared/settings-types'

const api = {
  // Synchronous value – avoids the renderer needing access to Node's process object.
  platform: process.platform as string,

  getCatalog: () => ipcRenderer.invoke('get-catalog'),
  getDetectedApps: () => ipcRenderer.invoke('get-detected-apps'),
  checkInstallStatus: (toolId: string) => ipcRenderer.invoke('check-install-status', toolId),
  checkPerVersionStatus: (toolId: string) => ipcRenderer.invoke('check-per-version-status', toolId),
  installTool: (toolId: string, appPath?: string) => ipcRenderer.invoke('install-tool', toolId, appPath),
  uninstallTool: (toolId: string, appPath?: string) => ipcRenderer.invoke('uninstall-tool', toolId, appPath),
  openUrl: (url: string) => ipcRenderer.invoke('open-url', url),
  refreshCatalog: () => ipcRenderer.invoke('refresh-catalog'),
  onCatalogUpdated: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('catalog-updated', handler)
    return () => {
      ipcRenderer.removeListener('catalog-updated', handler)
    }
  },
  onInstallProgress: (callback: (...args: unknown[]) => void) => {
    const handler = (_event: unknown, progress: unknown) => callback(progress)
    ipcRenderer.on('install-progress', handler)
    return () => {
      ipcRenderer.removeListener('install-progress', handler)
    }
  },

  // ─── Settings ──────────────────────────────────────────────────────────────
  getSettings: (): Promise<HubSettings> => ipcRenderer.invoke('get-settings'),
  setSettings: (settings: HubSettings): Promise<HubSettings> => ipcRenderer.invoke('set-settings', settings),
  detectDefaultSources: (): Promise<ToolSource[]> => ipcRenderer.invoke('detect-default-sources'),
  openFolderDialog: (): Promise<string | null> => ipcRenderer.invoke('open-folder-dialog'),
  getManifestErrors: (): Promise<Array<{ path: string; errors: string[] }>> =>
    ipcRenderer.invoke('get-manifest-errors'),

  // ─── App updates ───────────────────────────────────────────────────────────
  getAppVersion: (): Promise<string> => ipcRenderer.invoke('get-app-version'),
  checkAppUpdate: (): Promise<{ version: string; downloadUrl: string; releaseUrl: string } | null> =>
    ipcRenderer.invoke('check-app-update'),
  installAppUpdate: (
    downloadUrl: string,
    version: string
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('install-app-update', downloadUrl, version)
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('api', api)
} else {
  ;(window as unknown as Record<string, unknown>).api = api
}
