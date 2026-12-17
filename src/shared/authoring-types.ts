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
  /** A loose .zip: it is extracted into its own folder (the zip moves to `_archive`). */
  isZip?: boolean
  /** A folder holding this many loose scripts (2 or more): it can be one package or split into tools. */
  looseCount?: number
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
  /** Names of those files, for the review list. */
  changedFileNames?: string[]
  /** Identity of the files at review time. Send it back with the import so changed files are refused, not imported blind. */
  fingerprint?: string
  /**
   * A folder of 2 or more loose tool files. `draft` describes them as one package (`files`);
   * `split` holds one analysis per file for importing them as separate tools.
   */
  split?: ImportAnalysis[]
  /** How a folder with `split` is imported unless the user picks otherwise. */
  mode?: ImportMode
  /** A tool with this path or file already exists in the host app and is not managed by the hub. */
  alreadyInstalled?: boolean
}

/** A folder of loose scripts: one tool holding all of them, or one tool per script. */
export type ImportMode = 'package' | 'split'

export type AnalyzeImportResponse = ApiResult<{ items: ImportAnalysis[] }>

/** One row of an `import-batch` request. */
export interface ImportBatchItem {
  path: string
  mode?: ImportMode
  kindKey?: string
  overrides?: ManifestOverrides
  /** The analysis matched an existing workspace tool: replace its files instead of adding a new tool. */
  updatesToolId?: string
  /** From the review: the files' fingerprint and the tool ids it showed. A mismatch makes the row fail with 'changed'. */
  fingerprint?: string
  expectedIds?: string[]
}

/** Whether a path may be managed where it is: only folders other machines can reach qualify. */
export interface InPlaceCheck {
  path: string
  allowed: boolean
  /** Why not, in plain language. */
  message?: string
  /** Why it qualifies. */
  via?: 'source' | 'cloud' | 'network'
  where?: string
}

/** Copy into the workspace, or leave the files where they are and add their folder as a source. */
export type ImportPlacement = 'copy' | 'in-place'

export interface ImportBatchRequest {
  items: ImportBatchItem[]
  placement: ImportPlacement
}

export interface ImportBatchRow {
  path: string
  /** Manifest ids added for this row (several when it was split). */
  toolIds: string[]
  message?: string
  /** Why it failed ('changed' = files differ from the review), so the UI offers a retry only where one can help. */
  code?: string
}

export type ImportBatchResponse = ApiResult<{
  /** Ids of the tools that were added. */
  added: string[]
  /** Ids of existing workspace tools whose files were replaced. */
  updated: string[]
  /** Rows that need the user to pick the host app first. */
  needsReview: ImportBatchRow[]
  /** Rows that were skipped on purpose (already managed, duplicate). */
  skipped: ImportBatchRow[]
  errors: ImportBatchRow[]
}>

/** What "Generate all" would do, for the confirm step. */
export type PlanGenerateAllResponse = ApiResult<{
  /** Items that would get a manifest. */
  manifests: Array<{ path: string; name: string; kindKey: string; sourceLabel: string; isFile: boolean }>
  /** Loose files that would move into their own folder. */
  moves: string[]
  needsReview: number
  /** Labels of non-workspace (shared) sources that would be written to. */
  sharedSources: string[]
}>

/** A script or plugin folder of a detected host app, offered as a one-click pick. */
export interface SuggestedToolFolder {
  hostLabel: string
  label: string
  path: string
}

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
  /** For a folder of loose scripts: one package (default) or one tool per script. */
  mode?: ImportMode
}

/** Replace files of an existing workspace tool with a dropped folder, zip or file. */
export interface UpdateToolRequest {
  path: string
  toolId: string
}

export type UpdateToolResponse = ApiResult<{ toolDir: string; manifest: ToolManifest; changed: number }>

export type BeginEditResponse = ApiResult<{ snapshotId: string }>
export type EditChangesResponse = ApiResult<{ added: string[]; removed: string[]; modified: string[] }>
export type UndoEditResponse = ApiResult<{ written: number; removed: number }>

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
  /** For a folder of loose scripts: one package (default, nothing moves) or split into tools (files move). */
  mode?: ImportMode
}

/** Per-item package/split choice for "Generate all", keyed by item path. Missing = package. */
export type GenerateAllModes = Record<string, ImportMode>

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