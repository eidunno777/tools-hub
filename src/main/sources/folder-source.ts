import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import type { ToolManifest, CategoryInfo } from '../../shared/types'
import type { ToolSourceService } from './types'
import type { ToolSource } from '../../shared/settings-types'
import { scanForManifests } from '../services/catalog-scanner'

/**
 * FolderSource — the original scan-a-directory source, now as a proper
 * ToolSourceService.  Wraps the async `scanForManifests` scanner and
 * tags each manifest with the source id and trust level.
 */
export class FolderSource implements ToolSourceService {
  readonly id: string
  readonly label: string
  readonly trust: 'trusted' | 'untrusted'

  private readonly dir: string

  constructor(config: ToolSource & { type: 'folder' }) {
    this.id = config.id
    this.label = config.label ?? (config.path ?? '').split(/[\\/]/).pop() ?? config.id
    this.trust = config.trust
    this.dir = config.path ?? ''
  }

  async list(): Promise<ToolManifest[]> {
    if (!this.dir || !existsSync(this.dir)) return []
    const manifests = await scanForManifests(this.dir)
    return manifests.map((m) => ({
      ...m,
      _sourceId: this.id,
      _sourceTrust: this.trust,
    }))
  }

  async fetch(tool: ToolManifest): Promise<string | null> {
    if (!tool.localSourcePath || !this.dir) return null
    const fullPath = join(this.dir, tool.localSourcePath)
    return existsSync(fullPath) ? fullPath : null
  }

  async categories(): Promise<CategoryInfo[]> {
    for (const name of ['hub.json', 'categories.json']) {
      const p = join(this.dir, name)
      if (!existsSync(p)) continue
      try {
        const raw = JSON.parse(readFileSync(p, 'utf-8'))
        const arr = Array.isArray(raw) ? raw : (raw.categories ?? [])
        return arr as CategoryInfo[]
      } catch {
        // skip malformed
      }
    }
    return []
  }
}
