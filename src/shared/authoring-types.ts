import type { ToolManifest } from './types'
import type { BumpKind } from './semver'

export type { BumpKind }

export type ApiFail = { ok: false; code: string; error: string; details?: string[] }
export type ApiResult<T = Record<string, never>> = ({ ok: true } & T) | ApiFail

export interface CreateToolRequest {
  kindKey: string
  name: string
  id?: string
  description?: string
}

export type CreateToolResponse = ApiResult<{
  toolDir: string
  manifest: ToolManifest
  files: string[]
  howToTest: string
  binary: boolean
  /** Live-linked into the host app straight away. */
  installed?: boolean
  installNote?: string
}>

export type PublishResponse = ApiResult<{
  version: string
  previousVersion: string
  targetPath: string
  fileCount: number
  autofilled: string[]
}>

export type ValidateResponse = ApiResult<{ errors: string[]; warnings: string[] }>

export type DiffResponse = ApiResult<{
  published: boolean
  added: string[]
  removed: string[]
  modified: string[]
}>

/** One folder/file the hub found that has no tool.manifest.json yet. */
export interface UnmanagedItem {
  /** Absolute path to the folder or loose file. */
  path: string
  name: string
  isFile: boolean
  /** Source the item was found in. */
  sourceId: string
  sourceLabel: string
  draft: InferredManifest
}

export type Confidence = 'high' | 'medium' | 'low'

export interface InferredManifest {
  manifest: Partial<ToolManifest> & { id: string; name: string }
  /** Matching ToolKind key, if one was recognised. */
  kindKey?: string
  confidence: Confidence
  reasons: string[]
  /** True when the host is unclear and the user should be asked first. */
  needsHostChoice: boolean
}

export type ImportResponse = ApiResult<{ toolDir: string; manifest: ToolManifest; installed?: boolean; installNote?: string }>

/** One thing the user dropped or picked, analysed and ready for the confirm form. */
export interface ImportAnalysis {
  path: string
  name: string
  isFile: boolean
  isZip: boolean
  fileCount: number
  /** Already has a tool.manifest.json. Importing copies it as is. */
  alreadyManaged: boolean
  draft: InferredManifest
  /** The drop matches this workspace tool, so confirming updates it instead of adding a new one. */
  updatesToolId?: string
  updatesToolName?: string
  /** Files that would change in the matched tool. */
  changedFiles?: number
}

export type AnalyzeImportResponse = ApiResult<{ items: ImportAnalysis[] }>

/** Fields the user can change in the confirm form. */
export interface ManifestOverrides {
  name?: string
  id?: string
  description?: string
  version?: string
}

export interface ImportRequest {
  path: string
  /** Folder source to copy into; defaults to the workspace. */
  targetSourceId?: string
  /** Host/type picked by the user; overrides inference. */
  kindKey?: string
  overrides?: ManifestOverrides
}

/** Replace files of an existing workspace tool with a dropped folder, zip or file. */
export interface UpdateToolRequest {
  path: string
  toolId: string
}

export type UpdateToolResponse = ApiResult<{ toolDir: string; manifest: ToolManifest; changed: number }>

/** One file of a tool, for the edit prompt. `text` is present only for text files small enough to inline. */
export interface EditContextFile {
  path: string
  size: number
  text?: string
}

export type EditContextResponse = ApiResult<{
  toolId: string
  name: string
  version: string
  hostLabel: string
  kindLabel?: string
  sourceType: 'workspace' | 'folder'
  sourceLabel: string
  toolDir: string
  files: EditContextFile[]
  /** Installed as a live link, so edits show up in the host without reinstalling. */
  liveLinked: boolean
  /** A shared-folder tool: editing first needs an editable copy in the workspace. */
  needsCopy: boolean
}>

export interface GenerateRequest {
  path: string
  kindKey?: string
  overrides?: ManifestOverrides
}

export type GenerateAllResponse = ApiResult<{ generated: number; needsReview: number }>

export interface RepairResponseData {
  changed: string[]
  remainingErrors: string[]
}
export type RepairResponse = ApiResult<RepairResponseData>

export type McpClientId = 'cursor' | 'claude-desktop' | 'claude-code' | 'codex'

export interface McpClientStatus {
  id: McpClientId
  label: string
  configPath: string
  /** The client appears to be installed on this machine. */
  detected: boolean
  /** Our entry is present and points at the current app binary. */
  connected: boolean
  /** Our entry is present but points at an old/different binary; reconnecting fixes it. */
  stale: boolean
  /** The config changed during this app session, so the AI app must be restarted to load it. */
  restartNeeded: boolean
  /** What the user has to do for the AI app to load the server. */
  restartHint: string
  /** Where in the AI app the server is available, when that isn't obvious. */
  usageNote?: string
  /** State of the user-level new-hub-tool skill for this app ('custom' = the user edited it, so we leave it alone). */
  skill: 'installed' | 'missing' | 'custom' | 'unsupported'
}

export interface McpVerifyResult {
  ok: boolean
  toolCount?: number
  error?: string
}

export interface McpConnectResult {
  id: McpClientId
  label: string
  ok: boolean
  error?: string
}