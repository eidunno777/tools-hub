import type { ToolManifest, CategoryInfo } from '../../shared/types'

/**
 * Service interface for a tool source.
 *
 * Each source knows how to:
 *   list()  — enumerate available tool manifests
 *   fetch() — download/copy the tool files to a local path that the installer
 *             strategies can read from.
 *
 * Adding a new source type (e.g. npm registry, custom HTTP endpoint) means
 * implementing this interface and registering it in source-registry.ts.
 */
export interface ToolSourceService {
  readonly id: string
  readonly label: string
  readonly trust: 'trusted' | 'untrusted'

  /** Return all available tool manifests from this source. */
  list(): Promise<ToolManifest[]>

  /**
   * Return a local absolute path from which the tool's files can be
   * installed.  For FolderSource this is just the localSourcePath on the
   * mounted drive.  For GitHubReleasesSource this downloads the release
   * asset to a local cache directory and returns that path.
   *
   * Returns null when the source cannot provide the tool.
   */
  fetch(tool: ToolManifest): Promise<string | null>

  /** Optional: return categories defined by this source. */
  categories?(): Promise<CategoryInfo[]>
}
