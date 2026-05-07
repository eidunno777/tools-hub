import { readdirSync, readFileSync, existsSync } from 'fs'
import { join } from 'path'
import type { ToolManifest } from '../../shared/types'

export function scanForManifests(dir: string, depth = 0, maxDepth = 5): ToolManifest[] {
  const manifests: ToolManifest[] = []
  if (!existsSync(dir) || depth > maxDepth) return manifests

  const manifestPath = join(dir, 'tool.manifest.json')
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
      if (manifest.id && manifest.name) {
        // Infer localSourcePath relative to the tools base directory if not set
        manifests.push(manifest)
      }
    } catch {
      // Skip invalid manifests
    }
  }

  try {
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name === 'node_modules' || entry.name === '.git') continue
      manifests.push(...scanForManifests(join(dir, entry.name), depth + 1, maxDepth))
    }
  } catch {
    // Skip unreadable directories
  }

  return manifests
}
