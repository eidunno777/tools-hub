import type { ToolSourceService } from './types'
import { FolderSource } from './folder-source'
import { GitHubReleasesSource } from './github-source'
import type { ToolSource } from '../../shared/settings-types'
import { HubConfig } from '../../shared/hub.config'
import { expandPath } from '../services/path-resolver'
import { existsSync } from 'fs'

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

  if (config.type === 'github') {
    if (!config.githubRepo) return null
    return new GitHubReleasesSource(config as ToolSource & { type: 'github' })
  }

  return null
}

/**
 * Build the legacy FolderSource from HubConfig defaults when no user
 * sources have been configured yet (backward compat for first launch).
 */
export function buildLegacySource(): ToolSourceService | null {
  const rawPath =
    process.platform === 'win32'
      ? HubConfig.defaultSourcePaths.windows
      : HubConfig.defaultSourcePaths.mac

  const resolved = expandPath(rawPath)
  if (!resolved || !existsSync(resolved)) return null

  const config: ToolSource & { type: 'folder' } = {
    id: '__legacy__',
    type: 'folder',
    path: resolved,
    label: 'Default (Drive)',
    enabled: true,
    trust: 'trusted',
  }
  return new FolderSource(config)
}
