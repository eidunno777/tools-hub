import type { ToolSourceService } from './types'
import { FolderSource } from './folder-source'
import { GitHubReleasesSource } from './github-source'
import { WorkspaceSource } from './workspace-source'
import type { ToolSource } from '../../shared/settings-types'

/**
 * Build a ToolSourceService from a persisted ToolSource config.
 * Returns null for disabled or misconfigured sources.
 */
export function buildSource(config: ToolSource): ToolSourceService | null {
  if (!config.enabled) return null

  if (config.type === 'folder') {
    if (!config.path) return null
    return new FolderSource(config as ToolSource & { type: 'folder' })
  }

  if (config.type === 'workspace') {
    if (!config.path) return null
    return new WorkspaceSource(config as ToolSource & { type: 'workspace' })
  }

  if (config.type === 'github') {
    if (!config.githubRepo) return null
    return new GitHubReleasesSource(config as ToolSource & { type: 'github' })
  }

  return null
}
