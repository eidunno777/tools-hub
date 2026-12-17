import { readFileSync, existsSync } from 'fs'
import { readdir } from 'fs/promises'
import { join } from 'path'
import Ajv from 'ajv'
import type { ToolManifest } from '../../shared/types'

// ─── Schema validation ───────────────────────────────────────────────────────

let _ajvValidate: ReturnType<InstanceType<typeof Ajv>['compile']> | null = null

/** Locate the manifest JSON Schema in dev, unbundled (vitest) and packaged layouts. */
export function findSchemaPath(): string {
  const candidates = [
    join(__dirname, '../../schema/tool.manifest.v1.json'), // dev bundle: out/main -> repo root
    join(__dirname, '../../../schema/tool.manifest.v1.json'), // unbundled (vitest): src/main/services
    join(process.resourcesPath ?? '', 'schema/tool.manifest.v1.json'), // packaged
  ]
  return candidates.find(existsSync) ?? candidates[0]
}

function getValidator() {
  if (_ajvValidate) return _ajvValidate
  try {
    const schema = JSON.parse(readFileSync(findSchemaPath(), 'utf-8'))
    const ajv = new Ajv({ allErrors: true, unknownFormats: 'ignore' })
    _ajvValidate = ajv.compile(schema)
  } catch {
    // If schema file is missing (e.g. dev build without assets), skip validation
    _ajvValidate = () => true
  }
  return _ajvValidate
}

/** Validate a manifest object against the JSON Schema. Returns human-readable errors (empty = valid). */
export function validateManifest(raw: unknown): string[] {
  const validate = getValidator()
  if (validate(raw)) return []
  return (validate.errors ?? []).map((e) => `${e.dataPath || '/'} ${e.message}`.trim())
}

export interface ManifestValidationError {
  path: string
  errors: string[]
}

const _validationErrors: ManifestValidationError[] = []

export function getManifestValidationErrors(): ManifestValidationError[] {
  return [..._validationErrors]
}

/** Call once before a full multi-source scan so stale warnings are dropped. */
export function clearValidationErrors(): void {
  _validationErrors.length = 0
}

// Directory names to skip during the catalog scan. These never contain
// a tool.manifest.json and recursing into them is very slow on
// Drive-streamed mirrors (each readdir round-trips to the cloud).
//
//   node_modules / .git: standard exclusions
//   dist-install*      : per-arch install bundles for `toolType: bundle`
//                        tools (large app bundles). Mirrored on Drive and
//                        contain thousands of files.
//   _archive / _ai-context: local scratch dirs that occasionally end
//                        up on the mirror.
const SKIP_DIR_NAMES = new Set(['node_modules', '.git', '_archive', '_ai-context'])
const SKIP_DIR_PREFIXES = ['dist-install']
const MAX_SCAN_DEPTH = 3

// Tool manifests live at `<toolsBase>/<ToolName>/tool.manifest.json` —
// depth 1, or deeper inside plain grouping folders (`<Studio>/<App>/<Tool>`
// is depth 3). Capping the scan at depth 3 keeps Drive-streamed scans fast
// without missing any real-world layout. Pre-Phase-2 this was 5, which caused
// large team libraries to hang on "Loading tools…" for minutes against on-demand Drive.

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

  // AI-written manifests often say `installDetection.type` instead of `method`.
  const det = raw.installDetection as Record<string, unknown> | undefined
  if (det && typeof det === 'object' && det.method === undefined && typeof det.type === 'string') {
    det.method = det.type
    delete det.type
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
        // Normalize variant keys (macos → mac) before validating
        normalizeManifest(raw)
        // Validate against schema (warn, but still load)
        const validate = getValidator()
        if (!validate(raw)) {
          const errors = (validate.errors ?? []).map(
            (e) => `${e.dataPath || '/'} ${e.message}`
          )
          _validationErrors.push({ path: manifestPath, errors })
          console.warn(`[hub] manifest validation warnings for ${manifestPath}:`, errors)
        }
        manifests.push({ ...normalizeManifest(raw), _toolDir: dir })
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
          if (entry.name.startsWith('_') || entry.name.startsWith('.')) return false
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
