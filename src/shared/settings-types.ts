/**
 * settings-types.ts — the schema for userData/settings.json.
 *
 * Shared between the main and renderer processes so both can type-check
 * against the same shape without a runtime round-trip.
 */

/**
 * A single location that the hub scans for tool.manifest.json files.
 */
export type ToolSourceType = 'folder' | 'github' | 'workspace'

export interface ToolSource {
  /** Stable identifier — a slug derived from the path/repo on first add. */
  id: string
  /** Source kind. */
  type: ToolSourceType
  /** Absolute path (for 'folder' and 'workspace' types). */
  path?: string
  /**
   * GitHub owner/repo string (for 'github' type), e.g. 'myorg/my-tools'.
   * The repo must have a catalog.json at its root or individual
   * tool.manifest.json files discoverable in its tree.
   */
  githubRepo?: string
  /** Optional branch to read from (defaults to the repo's default branch). */
  githubBranch?: string
  /**
   * Optional personal access token for private repos. In memory (main process)
   * this is the decrypted value; on disk it is stored as `githubTokenEnc`.
   * Renderer-facing settings omit it (see `hasGithubToken`).
   * When writing: `undefined` keeps the stored token, `''` clears it.
   */
  githubToken?: string
  /** On disk only: token encrypted with Electron safeStorage (base64). */
  githubTokenEnc?: string
  /** True when the token is stored in plaintext because encryption was unavailable. */
  githubTokenInsecure?: boolean
  /** Renderer-facing: a token is stored (its value is never sent). */
  hasGithubToken?: boolean
  /** Optional display label shown in the Settings panel. */
  label?: string
  /** Whether the hub should include this source in its next scan. */
  enabled: boolean
  /**
   * Trust level for this source. Untrusted sources require a confirmation
   * dialog (showing the script to be run) before os_tool and bundle installers
   * run. Every newly added source starts 'untrusted' until the user trusts it;
   * only the user's own workspace is 'trusted' automatically.
   */
  trust: 'trusted' | 'untrusted'
  /**
   * How the source got here. 'import' = registered by "Keep where they are" on this machine. Such a folder
   * is not a place to share to unless the user picks it as the Publish destination.
   */
  origin?: 'user' | 'import'
}

/** A folder Publish may copy into: an enabled folder source, not one an import registered (unless chosen explicitly). */
export function isShareTarget(s: ToolSource, chosenId?: string): boolean {
  return s.type === 'folder' && s.enabled && !!s.path && (s.origin !== 'import' || s.id === chosenId)
}

export interface HubSettings {
  /** Ordered list of tool sources to scan. */
  sources: ToolSource[]
  /**
   * Manual install-path overrides keyed by host adapter id
   * (e.g. `{ aftereffects: '/path/to/ae' }`).
   * Phase 2 will surface these in the UI.
   */
  hostOverrides: Record<string, string>
  /** True once the user has finished (or explicitly skipped) the first-run flow. */
  onboardingComplete: boolean
  /** Absolute path of the user's private workspace (mirrors a 'workspace' source). */
  workspacePath?: string
  /** Source id of the team library Publish copies into. */
  defaultPublishTarget?: string
  /** Author name written into new/published manifests. */
  authorName?: string
  /** What the user said they're here to do (first-run). Drives the setup screens and Get Started checklist. */
  intent?: UserIntent
  /** True once the user closed the Get Started checklist. */
  checklistDismissed?: boolean
  /** True once the user has brought existing tools into the hub (ticks "Bring your tools" in Get Started). */
  importedOnce?: boolean
}

export type UserIntent = 'install' | 'author' | 'both' | 'import'
