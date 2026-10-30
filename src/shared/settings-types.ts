/**
 * settings-types.ts — the schema for userData/settings.json.
 *
 * Shared between the main and renderer processes so both can type-check
 * against the same shape without a runtime round-trip.
 */

/**
 * A single location that the hub scans for tool.manifest.json files.
 * Phase 3 will introduce `type: 'github'` for GitHub Releases sources.
 */
export interface ToolSource {
  /** Stable identifier — a slug derived from the path on first add. */
  id: string
  /** Source kind. Currently only 'folder' is supported. */
  type: 'folder'
  /** Absolute, fully-resolved path to the tools directory. */
  path: string
  /** Optional display label shown in the Settings panel. Defaults to the folder name. */
  label?: string
  /** Whether the hub should include this source in its next scan. */
  enabled: boolean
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
