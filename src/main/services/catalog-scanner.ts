import { readFileSync, existsSync } from 'fs'
import { readdir } from 'fs/promises'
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

/**
 * Normalize variant field names written by hand-edited manifests.
 *
 * Some manifests use `macos` as the platform key, but the app reads
 * `.mac` everywhere. We normalize here at load time so the rest of
 * the code only needs to know about `mac`.
 */
function normalizeManifest(raw: Record<string, unknown>): ToolManifest {
  // platformInstaller.macos → mac
  const pi = raw.platformInstaller as Record<string, unknown> | undefined
  if (pi && pi['macos'] && !pi['mac']) {
    pi['mac'] = pi['macos']
    delete pi['macos']
  }

  // installDetection.absolutePath.macos → mac
  const id = raw.installDetection as Record<string, unknown> | undefined
  if (id) {
    const ap = id.absolutePath
    if (ap && typeof ap === 'object' && !Array.isArray(ap)) {
      const apObj = ap as Record<string, unknown>
      if (apObj['macos'] && !apObj['mac']) {
        apObj['mac'] = apObj['macos']
        delete apObj['macos']
      }
    }
  }

  return raw as unknown as ToolManifest
}

export async function scanForManifests(
  dir: string,
  depth = 0,
  maxDepth = MAX_SCAN_DEPTH
): Promise<ToolManifest[]> {
  const manifests: ToolManifest[] = []
  if (!existsSync(dir) || depth > maxDepth) return manifests

  const manifestPath = join(dir, 'tool.manifest.json')
  if (existsSync(manifestPath)) {
    try {
      const raw = JSON.parse(readFileSync(manifestPath, 'utf-8'))
      if (raw.id && raw.name) {
        manifests.push(normalizeManifest(raw))
        // A directory containing a manifest is itself a tool root —
        // there is no value in recursing further into it.
        return manifests
      }
    } catch {
      // Skip invalid manifests
    }
  }

  try {
    const entries = await readdir(dir, { withFileTypes: true })
    await Promise.all(
      entries
        .filter((entry) => {
          if (!entry.isDirectory()) return false
          if (SKIP_DIR_NAMES.has(entry.name)) return false
          if (SKIP_DIR_PREFIXES.some((p) => entry.name.startsWith(p))) return false
          return true
        })
        .map((entry) => scanForManifests(join(dir, entry.name), depth + 1, maxDepth))
    ).then((results) => {
      for (const result of results) manifests.push(...result)
    })
  } catch {
    // Skip unreadable directories
  }

  return manifests
}
