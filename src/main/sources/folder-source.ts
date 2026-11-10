import { existsSync, readFileSync } from 'fs'
import { join, relative } from 'path'
import type { ToolManifest, CategoryInfo } from '../../shared/types'
import type { ToolSourceService } from './types'
import type { ToolSource } from '../../shared/settings-types'
import { scanForManifests } from '../services/catalog-scanner'

/**
 * FolderSource — scan-a-directory source (Drive/Dropbox/NAS/local).
 * Wraps the async `scanForManifests` scanner and tags each manifest with the
 * source id and trust level. When a manifest has no `localSourcePath` it is
 * derived from where the manifest was found, so authors never have to set it.
 */
export class FolderSource implements ToolSourceService {
  readonly id: string
  readonly label: string
  readonly trust: 'trusted' | 'untrusted'

  protected readonly dir: string

  constructor(config: ToolSource & { type: 'folder' | 'workspace' }) {
    this.id = config.id
    this.label = config.label ?? (config.path ?? '').split(/[\\/]/).pop() ?? config.id
    this.trust = config.trust
    this.dir = config.path ?? ''
  }

  protected sourceType(): 'folder' | 'workspace' {
    return 'folder'
  }

  async list(): Promise<ToolManifest[]> {
    if (!this.dir || !existsSync(this.dir)) return []
    const manifests = await scanForManifests(this.dir)
    return manifests.map((m) => this.decorate(m))
  }

  protected decorate(m: ToolManifest): ToolManifest {
    const derived =
      !m.localSourcePath && m._toolDir
        ? relative(this.dir, m._toolDir).split('\\').join('/')
        : m.localSourcePath
    return {
      ...m,
      localSourcePath: derived || m.localSourcePath,
      _sourceId: this.id,
      _sourceLabel: this.label,
      _sourceTrust: this.trust,
      _sourceType: this.sourceType(),
    }
  }

  async fetch(tool: ToolManifest): Promise<string | null> {
    if (!this.dir) return null
    if (tool.localSourcePath) {
      const fullPath = join(this.dir, tool.localSourcePath)
      if (existsSync(fullPath)) return fullPath
    }
    if (tool._toolDir && existsSync(tool._toolDir)) return tool._toolDir
    return null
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
