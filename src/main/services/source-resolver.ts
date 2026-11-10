import { existsSync } from 'fs'
import { join } from 'path'
import type { ToolManifest, Catalog } from '../../shared/types'
import { expandPath } from './path-resolver'
import { loadSettings } from './settings-store'

/**
 * Resolve a tool's on-disk source directory.
 *
 * Order: the folder/workspace source the tool was scanned from → every other
 * enabled folder/workspace source → legacy `catalog.toolsBasePath`.
 * Returns null if none of them contain `tool.localSourcePath`.
 */
export function resolveToolSourceDir(tool: ToolManifest, catalog?: Catalog): string | null {
  if (!tool.localSourcePath) return null

  const bases: string[] = []

  const folders = loadSettings().sources.filter(
    (s) => s.enabled && (s.type === 'folder' || s.type === 'workspace') && s.path
  )
  const own = folders.find((s) => s.id === tool._sourceId)
  if (own?.path) bases.push(own.path)
  for (const s of folders) if (s !== own && s.path) bases.push(s.path)

  if (catalog?.toolsBasePath) {
    bases.push(process.platform === 'win32' ? catalog.toolsBasePath.windows : catalog.toolsBasePath.mac)
  }

  for (const raw of bases) {
    const base = expandPath(raw)
    if (!base) continue
    const full = join(base, tool.localSourcePath)
    if (existsSync(full)) return full
  }
  return null
}
