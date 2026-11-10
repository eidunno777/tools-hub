import type { Catalog, DetectedApps, InstallResult, InstallProgress } from '../../shared/types'
import type { HubSettings, ToolSource } from '../../shared/settings-types'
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
} from '../../shared/authoring-types'

export interface ElectronAPI {
  /** The host OS platform, e.g. 'win32' | 'darwin' | 'linux'. Set from the preload. */
  platform: string

  getCatalog: () => Promise<Catalog>
  getDetectedApps: () => Promise<DetectedApps>
  checkInstallStatus: (toolId: string) => Promise<string>
  checkPerVersionStatus: (toolId: string) => Promise<Record<string, string>>
  getLinkedTools: () => Promise<string[]>
  installTool: (toolId: string, appPath?: string) => Promise<InstallResult>
  uninstallTool: (toolId: string, appPath?: string) => Promise<InstallResult>
  openUrl: (url: string) => Promise<void>
  refreshCatalog: () => Promise<Catalog>
  onCatalogUpdated: (callback: () => void) => () => void
  onInstallProgress: (callback: (progress: InstallProgress) => void) => () => void

  // ─── Settings ────────────────────────────────────────────────────────────
  getSettings: () => Promise<HubSettings>
  setSettings: (settings: HubSettings) => Promise<HubSettings>
  detectDefaultSources: () => Promise<ToolSource[]>
  getDefaultWorkspacePath: () => Promise<string>
  openFolderDialog: () => Promise<string | null>
  getManifestErrors: () => Promise<Array<{ path: string; errors: string[] }>>

  // ─── Authoring ───────────────────────────────────────────────────────────
  createTool: (spec: CreateToolRequest) => Promise<CreateToolResponse>
  validateTool: (toolId: string) => Promise<ValidateResponse>
  publishTool: (toolId: string, bump: BumpKind, force?: boolean) => Promise<PublishResponse>
  pullTool: (toolId: string) => Promise<ApiResult<{ version: string }>>
  getToolDiff: (toolId: string) => Promise<DiffResponse>
  openToolFolder: (toolId: string) => Promise<ApiResult>
  openWorkspaceFolder: () => Promise<ApiResult>

  // ─── Bring your own tools ────────────────────────────────────────────────
  getPathForFile: (file: File) => string
  analyzeImport: (paths: string[], forceKindKey?: string) => Promise<AnalyzeImportResponse>
  pickImportPaths: (mode: 'files' | 'folder') => Promise<string[]>
  importTool: (req: ImportRequest) => Promise<ImportResponse>
  getUnmanaged: () => Promise<UnmanagedItem[]>
  generateManifest: (req: GenerateRequest) => Promise<ImportResponse>
  generateAllManifests: () => Promise<GenerateAllResponse>
  ignoreUnmanaged: (path: string) => Promise<ApiResult<{ pattern: string }>>
  repairManifest: (manifestPath: string) => Promise<RepairResponse>
  getMcpStatus: () => Promise<McpClientStatus[]>
  connectMcp: (ids: McpClientId[]) => Promise<McpConnectResult[]>
  disconnectMcp: (ids: McpClientId[]) => Promise<McpConnectResult[]>
  getMcpSnippet: () => Promise<string>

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
