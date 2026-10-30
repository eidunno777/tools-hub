import { readdirSync, readFileSync, existsSync } from 'fs'
import { join } from 'path'
import type { ToolManifest } from '../../shared/types'

// Directory names to skip during the catalog scan. These never contain
// a tool.manifest.json and recursing into them is very slow on
// Drive-streamed mirrors (each readdir round-trips to the cloud).
//
//   node_modules / .git: standard exclusions
//   dist-install*      : per-arch install bundles for `toolType: bundle`
//                        tools (e.g. Motion Lab). Mirrored on Drive and
//                        contain thousands of files.
//   _archive / _ai-context: local scratch dirs that occasionally end
//                        up on the mirror.
const SKIP_DIR_NAMES = new Set(['node_modules', '.git', '_archive', '_ai-context'])
const SKIP_DIR_PREFIXES = ['dist-install']
const MAX_SCAN_DEPTH = 2

// Tool manifests live at `<toolsBase>/<ToolName>/tool.manifest.json` —
// depth 1. Capping the scan at depth 2 (one level of recursion beyond
// the root) keeps Drive-streamed scans fast without missing any
// real-world layout. Pre-Phase-2 this was 5, which caused VR-Art-Tools
// to hang on "Loading tools…" for minutes against on-demand Drive.
export function scanForManifests(dir: string, depth = 0, maxDepth = MAX_SCAN_DEPTH): ToolManifest[] {
  const manifests: ToolManifest[] = []
  if (!existsSync(dir) || depth > maxDepth) return manifests

  const manifestPath = join(dir, 'tool.manifest.json')
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
      if (manifest.id && manifest.name) {
        // Infer localSourcePath relative to the tools base directory if not set
        manifests.push(manifest)
        // A directory containing a manifest is itself a tool root —
        // there is no value in recursing further into it.
        return manifests
      }
    } catch {
      // Skip invalid manifests
    }
  }

  try {
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (SKIP_DIR_NAMES.has(entry.name)) continue
      if (SKIP_DIR_PREFIXES.some((p) => entry.name.startsWith(p))) continue
      manifests.push(...scanForManifests(join(dir, entry.name), depth + 1, maxDepth))
    }
  } catch {
    // Skip unreadable directories
  }

  return manifests
}
