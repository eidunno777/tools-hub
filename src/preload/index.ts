import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { HubSettings, ToolSource } from '../shared/settings-types'
import type {
  BumpKind,
  CreateToolRequest,
  CreateToolResponse,
  DiffResponse,
  PublishResponse,
  ValidateResponse,
  ApiResult,
  AnalyzeImportResponse,
  ImportRequest,
  ImportResponse,
  UnmanagedItem,
  GenerateRequest,
  GenerateAllResponse,
  RepairResponse,
  McpClientId,
  McpClientStatus,
  McpConnectResult,
} from '../shared/authoring-types'

const api = {
  // Synchronous value – avoids the renderer needing access to Node's process object.
  platform: process.platform as string,

  getCatalog: () => ipcRenderer.invoke('get-catalog'),
  getDetectedApps: () => ipcRenderer.invoke('get-detected-apps'),
  checkInstallStatus: (toolId: string) => ipcRenderer.invoke('check-install-status', toolId),
  checkPerVersionStatus: (toolId: string) => ipcRenderer.invoke('check-per-version-status', toolId),
  getLinkedTools: () => ipcRenderer.invoke('get-linked-tools'),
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
  getDefaultWorkspacePath: (): Promise<string> => ipcRenderer.invoke('get-default-workspace-path'),
  openFolderDialog: (): Promise<string | null> => ipcRenderer.invoke('open-folder-dialog'),
  getManifestErrors: (): Promise<Array<{ path: string; errors: string[] }>> =>
    ipcRenderer.invoke('get-manifest-errors'),

  // ─── Authoring ─────────────────────────────────────────────────────────────
  createTool: (spec: CreateToolRequest): Promise<CreateToolResponse> => ipcRenderer.invoke('create-tool', spec),
  validateTool: (toolId: string): Promise<ValidateResponse> => ipcRenderer.invoke('validate-tool', toolId),
  publishTool: (toolId: string, bump: BumpKind, force?: boolean): Promise<PublishResponse> =>
    ipcRenderer.invoke('publish-tool', toolId, bump, force),
  pullTool: (toolId: string): Promise<ApiResult<{ version: string }>> => ipcRenderer.invoke('pull-tool', toolId),
  getToolDiff: (toolId: string): Promise<DiffResponse> => ipcRenderer.invoke('get-tool-diff', toolId),
  openToolFolder: (toolId: string): Promise<ApiResult> => ipcRenderer.invoke('open-tool-folder', toolId),
  openWorkspaceFolder: (): Promise<ApiResult> => ipcRenderer.invoke('open-workspace-folder'),

  // ─── Bring your own tools ──────────────────────────────────────────────────
  /** Absolute path of a dropped File (File.path was removed in Electron 32). */
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  analyzeImport: (paths: string[], forceKindKey?: string): Promise<AnalyzeImportResponse> =>
    ipcRenderer.invoke('analyze-import', paths, forceKindKey),
  pickImportPaths: (mode: 'files' | 'folder'): Promise<string[]> => ipcRenderer.invoke('pick-import-paths', mode),
  importTool: (req: ImportRequest): Promise<ImportResponse> => ipcRenderer.invoke('import-tool', req),
  getUnmanaged: (): Promise<UnmanagedItem[]> => ipcRenderer.invoke('get-unmanaged'),
  generateManifest: (req: GenerateRequest): Promise<ImportResponse> => ipcRenderer.invoke('generate-manifest', req),
  generateAllManifests: (): Promise<GenerateAllResponse> => ipcRenderer.invoke('generate-all-manifests'),
  ignoreUnmanaged: (path: string): Promise<ApiResult<{ pattern: string }>> => ipcRenderer.invoke('ignore-unmanaged', path),
  repairManifest: (manifestPath: string): Promise<RepairResponse> => ipcRenderer.invoke('repair-manifest', manifestPath),
  getMcpStatus: (): Promise<McpClientStatus[]> => ipcRenderer.invoke('get-mcp-status'),
  connectMcp: (ids: McpClientId[]): Promise<McpConnectResult[]> => ipcRenderer.invoke('connect-mcp', ids),
  disconnectMcp: (ids: McpClientId[]): Promise<McpConnectResult[]> => ipcRenderer.invoke('disconnect-mcp', ids),
  getMcpSnippet: (): Promise<string> => ipcRenderer.invoke('get-mcp-snippet'),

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
