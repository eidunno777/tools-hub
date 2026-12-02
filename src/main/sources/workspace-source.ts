import { app } from 'electron'
import type { ToolManifest } from '../../shared/types'
import { FolderSource } from './folder-source'
import { hashToolDir } from '../services/tool-files'
import { getPublishRecord, savePublishRecord, type PublishRecord } from '../services/publish-state'
import { findToolDirById, readRawManifest } from '../services/tool-publisher'
import { loadSettings } from '../services/settings-store'

/**
 * WorkspaceSource — the author's private tools folder. Behaves like a
 * FolderSource but tags every tool `_draft`, and computes `_dirty` (changed
 * since last publish) from a content hash recorded at publish time.
 */
export class WorkspaceSource extends FolderSource {
  protected sourceType(): 'workspace' {
    return 'workspace'
  }

  /**
   * Publish records are per-machine. If this tool was published from another computer, the
   * workspace (synced) already matches the shared copy, so record it as published here too.
   */
  private adoptPublishedCopy(toolId: string, toolDir: string | undefined): PublishRecord | undefined {
    if (!toolDir) return undefined
    try {
      const hash = hashToolDir(toolDir)
      for (const s of loadSettings().sources) {
        if (s.type !== 'folder' || !s.enabled || !s.path) continue
        const copy = findToolDirById(s.path, toolId)
        if (!copy || hashToolDir(copy) !== hash) continue
        const theirs = readRawManifest(copy)
        const rec: PublishRecord = {
          toolId,
          version: String(theirs?.version ?? '0.0.0'),
          hash,
          targetSourceId: s.id,
          targetPath: copy,
          publishedAt: String(theirs?.publishedAt ?? new Date().toISOString()),
        }
        savePublishRecord(app.getPath('userData'), rec)
        return rec
      }
    } catch {
      /* unreadable shared folder: stay a draft */
    }
    return undefined
  }

  protected decorate(m: ToolManifest): ToolManifest {
    const base = super.decorate(m)
    const toolDir = base._toolDir
    const rec = getPublishRecord(app.getPath('userData'), base.id) ?? this.adoptPublishedCopy(base.id, toolDir)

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
