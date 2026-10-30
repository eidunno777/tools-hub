/**
 * settings-types.ts — the schema for userData/settings.json.
 *
 * Shared between the main and renderer processes so both can type-check
 * against the same shape without a runtime round-trip.
 */

/**
 * A single location that the hub scans for tool.manifest.json files.
 */
export type ToolSourceType = 'folder' | 'github'

export interface ToolSource {
  /** Stable identifier — a slug derived from the path/repo on first add. */
  id: string
  /** Source kind. */
  type: ToolSourceType
  /** Absolute path (for 'folder' type). */
  path?: string
  /**
   * GitHub owner/repo string (for 'github' type), e.g. 'myorg/my-tools'.
   * The repo must have a catalog.json at its root or individual
   * tool.manifest.json files discoverable in its tree.
   */
  githubRepo?: string
  /** Optional branch to read from (defaults to the repo's default branch). */
  githubBranch?: string
  /** Optional personal access token for private repos. */
  githubToken?: string
  /** Optional display label shown in the Settings panel. */
  label?: string
  /** Whether the hub should include this source in its next scan. */
  enabled: boolean
  /**
   * Trust level for this source. Untrusted sources require a confirmation
   * dialog before running any installer scripts (os_tool postInstall, bundle
   * postInstall, etc.). Folder sources default to 'trusted'; GitHub sources
   * default to 'untrusted' until the user explicitly trusts them.
   */
  trust: 'trusted' | 'untrusted'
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
}
