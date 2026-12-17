import type { Catalog, DetectedApps, InstallResult, InstallProgress } from '../../shared/types'
import type { HubSettings, ToolSource } from '../../shared/settings-types'
import type { HostDef, HostSaveResult, HostSuggestion, HostsSnapshot, HostTestResult, HostResearchEvent, ResearchAgentInfo } from '../../shared/host-defs'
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
} from '../../shared/authoring-types'

export interface ElectronAPI {
  /** The host OS platform, e.g. 'win32' | 'darwin' | 'linux'. Set from the preload. */
  platform: string

  getCatalog: () => Promise<Catalog>
  getDetectedApps: () => Promise<DetectedApps>
  getAppIcons: () => Promise<Record<string, string>>
  checkInstallStatus: (toolId: string) => Promise<string>
  checkPerVersionStatus: (toolId: string) => Promise<Record<string, string>>
  getLinkedTools: () => Promise<string[]>
  installTool: (toolId: string, appPath?: string) => Promise<InstallResult>
  uninstallTool: (toolId: string, appPath?: string) => Promise<InstallResult>
  openUrl: (url: string) => Promise<void>
  refreshCatalog: () => Promise<Catalog>
  onCatalogUpdated: (callback: () => void) => () => void
  onInstallProgress: (callback: (progress: InstallProgress) => void) => () => void
  onInstallNote: (callback: (info: { toolName: string; note: string }) => void) => () => void

  // ─── Settings ────────────────────────────────────────────────────────────
  getSettings: () => Promise<HubSettings>
  setSettings: (settings: HubSettings) => Promise<HubSettings>
  detectDefaultSources: () => Promise<ToolSource[]>
  getDefaultWorkspacePath: () => Promise<string>
  openFolderDialog: () => Promise<string | null>
  getManifestErrors: () => Promise<Array<{ path: string; errors: string[] }>>

  // ─── Host apps ───────────────────────────────────────────────────────────
  getHosts: () => Promise<HostsSnapshot>
  saveHost: (def: HostDef, dir: string) => Promise<HostSaveResult>
  deleteHost: (file: string) => Promise<HostSaveResult>
  testHost: (def: HostDef, appPath?: string) => Promise<{ result?: HostTestResult; errors: string[] }>
  listResearchAgents: () => Promise<ResearchAgentInfo[]>
  startHostResearch: (appName: string, agentId: ResearchAgentInfo['id']) => Promise<{ ok: boolean; error?: string }>
  cancelHostResearch: () => Promise<void>
  onHostResearchEvent: (callback: (ev: HostResearchEvent) => void) => () => void
  addKnownApp: (appId: string, dir: string) => Promise<HostSaveResult>
  suggestHostFolders: (opts: { name: string; appPath?: string }) => Promise<HostSuggestion[]>
  pickHostFolder: (opts: { title?: string; defaultPath?: string; appPath?: string }) => Promise<{ path: string; template: string } | null>
  onHostsUpdated: (callback: () => void) => () => void

  // ─── Authoring ───────────────────────────────────────────────────────────
  createTool: (spec: CreateToolRequest) => Promise<CreateToolResponse>
  validateTool: (toolId: string) => Promise<ValidateResponse>
  publishTool: (toolId: string, bump: BumpKind, force?: boolean) => Promise<PublishResponse>
  pullTool: (toolId: string) => Promise<ApiResult<{ version: string }>>
  getToolDiff: (toolId: string) => Promise<DiffResponse>
  openToolFolder: (toolId: string) => Promise<ApiResult>
  openFigmaManifest: (toolId: string) => Promise<{ ok: boolean; error?: string }>
  showToolContextMenu: (toolId: string) => Promise<void>
  openWorkspaceFolder: () => Promise<ApiResult>

  // ─── Edit with AI ────────────────────────────────────────────────────────
  getEditContext: (toolId: string) => Promise<EditContextResponse>
  makeEditableCopy: (toolId: string) => Promise<EditContextResponse>
  updateToolFiles: (req: UpdateToolRequest) => Promise<UpdateToolResponse>
  beginEdit: (toolId: string) => Promise<BeginEditResponse>
  getEditChanges: (toolId: string, snapshotId: string) => Promise<EditChangesResponse>
  undoEdit: (toolId: string, snapshotId?: string) => Promise<UndoEditResponse>
  onEditTool: (callback: (toolId: string) => void) => () => void

  // ─── Bring your own tools ────────────────────────────────────────────────
  getPathForFile: (file: File) => string
  analyzeImport: (paths: string[], forceKindKey?: string, mode?: ImportMode) => Promise<AnalyzeImportResponse>
  importBatch: (req: ImportBatchRequest) => Promise<ImportBatchResponse>
  planGenerateAll: (modes?: GenerateAllModes) => Promise<PlanGenerateAllResponse>
  checkInPlace: (paths: string[]) => Promise<InPlaceCheck[]>
  getSuggestedToolFolders: () => Promise<SuggestedToolFolder[]>
  pickImportPaths: (mode: 'files' | 'folder') => Promise<string[]>
  importTool: (req: ImportRequest) => Promise<ImportResponse>
  getUnmanaged: () => Promise<UnmanagedItem[]>
  generateManifest: (req: GenerateRequest) => Promise<ImportResponse>
  generateAllManifests: (modes?: GenerateAllModes) => Promise<GenerateAllResponse>
  ignoreUnmanaged: (path: string) => Promise<ApiResult<{ pattern: string }>>
  repairManifest: (manifestPath: string) => Promise<RepairResponse>
  getMcpStatus: () => Promise<McpClientStatus[]>
  connectMcp: (ids: McpClientId[]) => Promise<McpConnectResult[]>
  disconnectMcp: (ids: McpClientId[]) => Promise<McpConnectResult[]>
  getMcpSnippet: () => Promise<string>
  verifyMcp: () => Promise<McpVerifyResult>
  dismissMcpRestart: (id: McpClientId) => Promise<void>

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
