import { existsSync } from 'fs'
import { join } from 'path'
import type { ToolManifest, Catalog } from '../../shared/types'
import { HubConfig } from '../../shared/hub.config'
import { expandPath } from './path-resolver'
import { loadSettings } from './settings-store'

/**
 * Resolve a tool's on-disk source directory.
 *
 * Order: the folder source the tool was scanned from → every enabled folder
 * source in settings → legacy `catalog.toolsBasePath` → HubConfig default.
 * Returns null if none of them contain `tool.localSourcePath`.
 */
export function resolveToolSourceDir(tool: ToolManifest, catalog?: Catalog): string | null {
  if (!tool.localSourcePath) return null

  const bases: string[] = []

  const folders = loadSettings().sources.filter((s) => s.enabled && s.type === 'folder' && s.path)
  const own = folders.find((s) => s.id === tool._sourceId)
  if (own?.path) bases.push(own.path)
  for (const s of folders) if (s !== own && s.path) bases.push(s.path)

  if (catalog?.toolsBasePath) {
    bases.push(process.platform === 'win32' ? catalog.toolsBasePath.windows : catalog.toolsBasePath.mac)
  }
  bases.push(
    process.platform === 'win32'
      ? HubConfig.defaultSourcePaths.windows
      : HubConfig.defaultSourcePaths.mac
  )

  for (const raw of bases) {
    const base = expandPath(raw)
    if (!base) continue
    const full = join(base, tool.localSourcePath)
    if (existsSync(full)) return full
  }
  return null
}
