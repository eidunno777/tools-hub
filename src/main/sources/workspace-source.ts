import { app } from 'electron'
import type { ToolManifest } from '../../shared/types'
import { FolderSource } from './folder-source'
import { hashToolDir } from '../services/tool-files'
import { getPublishRecord } from '../services/publish-state'

/**
 * WorkspaceSource — the author's private tools folder. Behaves like a
 * FolderSource but tags every tool `_draft`, and computes `_dirty` (changed
 * since last publish) from a content hash recorded at publish time.
 */
export class WorkspaceSource extends FolderSource {
  protected sourceType(): 'workspace' {
    return 'workspace'
  }

  protected decorate(m: ToolManifest): ToolManifest {
    const base = super.decorate(m)
    const toolDir = base._toolDir
    const rec = getPublishRecord(app.getPath('userData'), base.id)

    let dirty = true
    if (rec && toolDir) {
      try {
        dirty = hashToolDir(toolDir) !== rec.hash
      } catch {
        dirty = true
      }
    }

    return {
      ...base,
      _draft: true,
      _dirty: rec ? dirty : undefined,
      _publishedVersion: rec?.version,
      // Workspace content is the author's own.
      _sourceTrust: 'trusted',
    }
  }
}
