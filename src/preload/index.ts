import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { HubSettings, ToolSource } from '../shared/settings-types'
import type { HostDef, HostSaveResult, HostSuggestion, HostsSnapshot, HostTestResult, HostResearchEvent, ResearchAgentInfo } from '../shared/host-defs'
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
  GenerateAllModes,
  ImportBatchRequest,
  ImportBatchResponse,
  InPlaceCheck,
  ImportMode,
  PlanGenerateAllResponse,
  SuggestedToolFolder,
  RepairResponse,
  UpdateToolRequest,
  UpdateToolResponse,
  BeginEditResponse,
  EditChangesResponse,
  UndoEditResponse,
  EditContextResponse,
  McpClientId,
  McpClientStatus,
  McpConnectResult,
  McpVerifyResult,
} from '../shared/authoring-types'

const api = {
  // Synchronous value – avoids the renderer needing access to Node's process object.
  platform: process.platform as string,

  getCatalog: () => ipcRenderer.invoke('get-catalog'),
  getDetectedApps: () => ipcRenderer.invoke('get-detected-apps'),
  getAppIcons: (): Promise<Record<string, string>> => ipcRenderer.invoke('get-app-icons'),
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
  /** An install nobody clicked finished with a note (e.g. a link fell back to a copy). */
  onInstallNote: (callback: (info: { toolName: string; note: string }) => void) => {
    const handler = (_event: unknown, info: { toolName: string; note: string }) => callback(info)
    ipcRenderer.on('install-note', handler)
    return () => {
      ipcRenderer.removeListener('install-note', handler)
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

  // ─── Host apps ─────────────────────────────────────────────────────────────
  getHosts: (): Promise<HostsSnapshot> => ipcRenderer.invoke('get-hosts'),
  saveHost: (def: HostDef, dir: string): Promise<HostSaveResult> => ipcRenderer.invoke('save-host', def, dir),
  deleteHost: (file: string): Promise<HostSaveResult> => ipcRenderer.invoke('delete-host', file),
  testHost: (def: HostDef, appPath?: string): Promise<{ result?: HostTestResult; errors: string[] }> =>
    ipcRenderer.invoke('test-host', def, appPath),
  listResearchAgents: (): Promise<ResearchAgentInfo[]> => ipcRenderer.invoke('list-research-agents'),
  startHostResearch: (appName: string, agentId: ResearchAgentInfo['id']): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('start-host-research', appName, agentId),
  cancelHostResearch: (): Promise<void> => ipcRenderer.invoke('cancel-host-research'),
  onHostResearchEvent: (callback: (ev: HostResearchEvent) => void) => {
    const handler = (_event: unknown, ev: HostResearchEvent) => callback(ev)
    ipcRenderer.on('host-research-event', handler)
    return () => {
      ipcRenderer.removeListener('host-research-event', handler)
    }
  },
  addKnownApp: (appId: string, dir: string): Promise<HostSaveResult> => ipcRenderer.invoke('add-known-app', appId, dir),
  suggestHostFolders: (opts: { name: string; appPath?: string }): Promise<HostSuggestion[]> =>
    ipcRenderer.invoke('suggest-host-folders', opts),
  pickHostFolder: (opts: { title?: string; defaultPath?: string; appPath?: string }): Promise<{ path: string; template: string } | null> =>
    ipcRenderer.invoke('pick-host-folder', opts),
  onHostsUpdated: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('hosts-updated', handler)
    return () => {
      ipcRenderer.removeListener('hosts-updated', handler)
    }
  },

  // ─── Authoring ─────────────────────────────────────────────────────────────
  createTool: (spec: CreateToolRequest): Promise<CreateToolResponse> => ipcRenderer.invoke('create-tool', spec),
  validateTool: (toolId: string): Promise<ValidateResponse> => ipcRenderer.invoke('validate-tool', toolId),
  publishTool: (toolId: string, bump: BumpKind, force?: boolean): Promise<PublishResponse> =>
    ipcRenderer.invoke('publish-tool', toolId, bump, force),
  pullTool: (toolId: string): Promise<ApiResult<{ version: string }>> => ipcRenderer.invoke('pull-tool', toolId),
  getToolDiff: (toolId: string): Promise<DiffResponse> => ipcRenderer.invoke('get-tool-diff', toolId),
  openToolFolder: (toolId: string): Promise<ApiResult> => ipcRenderer.invoke('open-tool-folder', toolId),
  openFigmaManifest: (toolId: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('open-figma-manifest', toolId),
  showToolContextMenu: (toolId: string): Promise<void> => ipcRenderer.invoke('show-tool-context-menu', toolId),
  openWorkspaceFolder: (): Promise<ApiResult> => ipcRenderer.invoke('open-workspace-folder'),

  // ─── Edit with AI ──────────────────────────────────────────────────────────
  getEditContext: (toolId: string): Promise<EditContextResponse> => ipcRenderer.invoke('get-edit-context', toolId),
  makeEditableCopy: (toolId: string): Promise<EditContextResponse> => ipcRenderer.invoke('make-editable-copy', toolId),
  updateToolFiles: (req: UpdateToolRequest): Promise<UpdateToolResponse> => ipcRenderer.invoke('update-tool-files', req),
  beginEdit: (toolId: string): Promise<BeginEditResponse> => ipcRenderer.invoke('begin-edit', toolId),
  getEditChanges: (toolId: string, snapshotId: string): Promise<EditChangesResponse> => ipcRenderer.invoke('get-edit-changes', toolId, snapshotId),
  undoEdit: (toolId: string, snapshotId?: string): Promise<UndoEditResponse> => ipcRenderer.invoke('undo-edit', toolId, snapshotId),
  /** The right-click menu asked to edit a tool. */
  onEditTool: (callback: (toolId: string) => void) => {
    const handler = (_event: unknown, toolId: string) => callback(toolId)
    ipcRenderer.on('edit-tool', handler)
    return () => {
      ipcRenderer.removeListener('edit-tool', handler)
    }
  },

  // ─── Bring your own tools ──────────────────────────────────────────────────
  /** Absolute path of a dropped File (File.path was removed in Electron 32). */
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  analyzeImport: (paths: string[], forceKindKey?: string, mode?: ImportMode): Promise<AnalyzeImportResponse> =>
    ipcRenderer.invoke('analyze-import', paths, forceKindKey, mode),
  importBatch: (req: ImportBatchRequest): Promise<ImportBatchResponse> => ipcRenderer.invoke('import-batch', req),
  planGenerateAll: (modes?: GenerateAllModes): Promise<PlanGenerateAllResponse> => ipcRenderer.invoke('plan-generate-all', modes),
  checkInPlace: (paths: string[]): Promise<InPlaceCheck[]> => ipcRenderer.invoke('check-in-place', paths),
  getSuggestedToolFolders: (): Promise<SuggestedToolFolder[]> => ipcRenderer.invoke('get-suggested-tool-folders'),
  pickImportPaths: (mode: 'files' | 'folder'): Promise<string[]> => ipcRenderer.invoke('pick-import-paths', mode),
  importTool: (req: ImportRequest): Promise<ImportResponse> => ipcRenderer.invoke('import-tool', req),
  getUnmanaged: (): Promise<UnmanagedItem[]> => ipcRenderer.invoke('get-unmanaged'),
  generateManifest: (req: GenerateRequest): Promise<ImportResponse> => ipcRenderer.invoke('generate-manifest', req),
  generateAllManifests: (modes?: GenerateAllModes): Promise<GenerateAllResponse> => ipcRenderer.invoke('generate-all-manifests', modes),
  ignoreUnmanaged: (path: string): Promise<ApiResult<{ pattern: string }>> => ipcRenderer.invoke('ignore-unmanaged', path),
  repairManifest: (manifestPath: string): Promise<RepairResponse> => ipcRenderer.invoke('repair-manifest', manifestPath),
  getMcpStatus: (): Promise<McpClientStatus[]> => ipcRenderer.invoke('get-mcp-status'),
  connectMcp: (ids: McpClientId[]): Promise<McpConnectResult[]> => ipcRenderer.invoke('connect-mcp', ids),
  disconnectMcp: (ids: McpClientId[]): Promise<McpConnectResult[]> => ipcRenderer.invoke('disconnect-mcp', ids),
  getMcpSnippet: (): Promise<string> => ipcRenderer.invoke('get-mcp-snippet'),
  verifyMcp: (): Promise<McpVerifyResult> => ipcRenderer.invoke('verify-mcp'),
  dismissMcpRestart: (id: McpClientId): Promise<void> => ipcRenderer.invoke('dismiss-mcp-restart', id),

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
