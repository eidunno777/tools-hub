import { extname, basename } from 'path'
import type { ToolManifest } from '../../shared/types'
import type { Confidence, InferredManifest } from '../../shared/authoring-types'
import { allKinds, buildManifestForKind, getKind, toKebab, type ToolKind } from '../../shared/tool-kinds'

/**
 * tool-inferrer.ts: turns "a folder/file someone dropped in" into a draft
 * manifest. Pure and synchronous: callers supply the file list and a reader,
 * so it is trivially unit-testable and never touches the disk itself.
 *
 * The kind table (src/shared/tool-kinds.ts) is the single source of truth for
 * which toolType/host/target each kind needs.
 */

export interface InferInput {
  /** Folder name, or file name without extension for a loose file. */
  name: string
  /** Non-ignored files, relative to the tool root, forward slashes. */
  files: string[]
  /** Returns the start of a text file, or null if unreadable or binary. */
  read: (rel: string) => string | null
  author: string
  /** Ids already in use; the inferred id is made unique against these. */
  existingIds?: Set<string>
  /** Skip detection and build from this kind (used after the user picks a host). */
  forceKindKey?: string
  /**
   * Keep several scripts together as one tool: for single-file kinds, ship every file of the
   * main file's extension through `files` instead of only the first one. Needs 2 or more files.
   */
  packageAll?: boolean
}

interface Hit {
  kindKey: string
  confidence: Confidence
  reason: string
  mainFile?: string
}

const RANK: Record<Confidence, number> = { high: 3, medium: 2, low: 1 }

const ext = (f: string): string => extname(f).toLowerCase()
const dir = (f: string): string => (f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '')
const depth = (f: string): number => f.split('/').length - 1

function byExt(files: string[], ...exts: string[]): string[] {
  return files.filter((f) => exts.includes(ext(f))).sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))
}

function parseJson(text: string | null): Record<string, unknown> | null {
  if (!text) return null
  try {
    const v = JSON.parse(text.replace(/^\uFEFF/, ''))
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

// ─── Detection ───────────────────────────────────────────────────────────────

const AE_JSX_HINT = /app\.project|app\.beginUndoGroup|\bCompItem\b|#target\s+["']?aftereffects/i
const PS_JSX_HINT = /#target\s+["']?photoshop|\bapp\.activeDocument\b|\bDocumentFill\b|\bActionDescriptor\b|\bcharIDToTypeID\b/i
const AI_JSX_HINT = /#target\s+["']?illustrator|\bapp\.activeDocument\.pathItems\b|\bpathItems\b|\bPathItem\b/i
const PANEL_HINT = /instanceof\s+Panel/

function detect(input: InferInput): Hit[] {
  const { files, read } = input
  const hits: Hit[] = []
  const push = (h: Hit): void => {
    hits.push(h)
  }

  // Figma plugin: manifest.json with editorType.
  for (const f of files.filter((x) => basename(x).toLowerCase() === 'manifest.json' && depth(x) <= 1)) {
    const j = parseJson(read(f))
    if (j && ('editorType' in j || ('api' in j && 'main' in j))) {
      push({ kindKey: 'figma-plugin', confidence: 'high', reason: `${f} has Figma plugin fields (editorType/api)`, mainFile: f })
    }
  }

  // CEP extensions (CSXS/manifest.xml): the host list decides AE vs Premiere.
  for (const f of files.filter((x) => /(^|\/)CSXS\/manifest\.xml$/i.test(x))) {
    const xml = read(f) ?? ''
    if (/Host\s+Name="AEFT"/i.test(xml)) {
      push({ kindKey: 'ae-cep', confidence: 'high', reason: 'CSXS/manifest.xml targets After Effects (AEFT)', mainFile: f })
    } else if (/Host\s+Name="PPRO"/i.test(xml)) {
      push({ kindKey: 'premiere-cep', confidence: 'high', reason: 'CSXS/manifest.xml targets Premiere Pro (PPRO)', mainFile: f })
    } else {
      push({ kindKey: 'ae-cep', confidence: 'low', reason: 'CSXS/manifest.xml found, host not recognised', mainFile: f })
    }
  }
  if (byExt(files, '.zxp').length) {
    push({ kindKey: 'ae-cep', confidence: 'low', reason: '.zxp extension package found (needs unpacking)', mainFile: byExt(files, '.zxp')[0] })
  }

  const simple: Array<[string[], string, string]> = [
    [['.uplugin'], 'unreal-plugin', 'Unreal .uplugin descriptor'],
    [['.unitypackage'], 'unity-package', 'Unity .unitypackage'],
    [['.tox'], 'touchdesigner-palette', 'TouchDesigner .tox component'],
    [['.gizmo'], 'nuke-gizmo', 'Nuke .gizmo node group'],
    [['.atn'], 'photoshop-actions', 'Photoshop .atn actions'],
    [['.abr'], 'photoshop-brushes', 'Photoshop .abr brushes'],
    [['.pat'], 'photoshop-patterns', 'Photoshop .pat patterns'],
    [['.ffx'], 'ae-preset', 'After Effects .ffx preset'],
    [['.aep', '.mogrt'], 'ae-template', 'After Effects project/template'],
    [['.aex'], 'ae-plugin', 'After Effects .aex plugin'],
    [['.pyp'], 'c4d-plugin', 'Cinema 4D .pyp plugin'],
  ]
  for (const [exts, kindKey, label] of simple) {
    const found = byExt(files, ...exts)
    if (found.length) push({ kindKey, confidence: 'high', reason: `${label} (${found[0]})`, mainFile: found[0] })
  }

  // Houdini
  const hda = byExt(files, '.hda', '.otl')
  if (hda.length) push({ kindKey: 'houdini-package', confidence: 'medium', reason: `Houdini digital asset (${hda[0]})`, mainFile: hda[0] })
  for (const f of byExt(files, '.json').filter((x) => basename(x).toLowerCase() !== 'tool.manifest.json' && depth(x) <= 1)) {
    const j = parseJson(read(f))
    if (j && ('hpath' in j || ('env' in j && Array.isArray(j.env)))) {
      push({ kindKey: 'houdini-package', confidence: 'high', reason: `${f} looks like a Houdini package file (hpath/env)`, mainFile: f })
    }
  }

  // Python: depends on what it imports.
  for (const f of byExt(files, '.py').filter((x) => depth(x) <= 2)) {
    const text = read(f) ?? ''
    if (/^\s*(import|from)\s+c4d\b/m.test(text)) {
      push({ kindKey: 'c4d-script', confidence: 'high', reason: `${f} imports c4d`, mainFile: f })
    } else if (/\bbl_info\b/.test(text)) {
      push({ kindKey: 'blender-addon', confidence: 'high', reason: `${f} defines bl_info (Blender add-on)`, mainFile: f })
    } else if (/^\s*(import|from)\s+bpy\b/m.test(text)) {
      push({ kindKey: 'blender-addon', confidence: 'medium', reason: `${f} imports bpy`, mainFile: f })
    } else if (/^\s*(import|from)\s+unreal\b/m.test(text)) {
      push({ kindKey: 'unreal-python', confidence: 'high', reason: `${f} imports unreal`, mainFile: f })
    } else if (/^\s*(import|from)\s+nuke\b/m.test(text)) {
      push({ kindKey: 'nuke-python', confidence: 'high', reason: `${f} imports nuke`, mainFile: f })
    }
  }

  // ExtendScript: .jsx / .jsxbin
  for (const f of byExt(files, '.jsx', '.jsxbin').filter((x) => depth(x) <= 2)) {
    const text = ext(f) === '.jsxbin' ? '' : (read(f) ?? '')
    if (/#target\s+["']?illustrator/i.test(text)) {
      push({ kindKey: 'illustrator-script', confidence: 'high', reason: `${f} targets Illustrator`, mainFile: f })
    } else if (PS_JSX_HINT.test(text)) {
      push({ kindKey: 'photoshop-script', confidence: 'high', reason: `${f} targets Photoshop`, mainFile: f })
    } else if (AI_JSX_HINT.test(text)) {
      push({ kindKey: 'illustrator-script', confidence: 'high', reason: `${f} targets Illustrator`, mainFile: f })
    } else if (AE_JSX_HINT.test(text)) {
      const panel = PANEL_HINT.test(text)
      push({
        kindKey: panel ? 'ae-panel' : 'ae-script',
        confidence: 'high',
        reason: `${f} uses After Effects scripting${panel ? ' with a ScriptUI panel' : ''}`,
        mainFile: f,
      })
    } else if (PANEL_HINT.test(text)) {
      push({ kindKey: 'ae-panel', confidence: 'medium', reason: `${f} is a ScriptUI panel (assuming After Effects)`, mainFile: f })
    } else {
      push({ kindKey: 'ae-script', confidence: 'low', reason: `${f} is ExtendScript but the host app is unclear`, mainFile: f })
    }
  }

  // Cavalry JavaScript
  for (const f of byExt(files, '.js').filter((x) => depth(x) <= 1)) {
    const text = read(f) ?? ''
    if (/\bcavalry\b|\bapi\.(create|set|get|getSelection|connect)\s*\(/i.test(text) && !/\brequire\(['"]electron/.test(text)) {
      push({ kindKey: 'cavalry-script', confidence: 'medium', reason: `${f} uses the Cavalry scripting api`, mainFile: f })
    }
  }

  // ZBrush ZScript
  for (const f of byExt(files, '.txt').filter((x) => depth(x) <= 1)) {
    if (/\[(RoutineDef|IButton|ISlider|VarDef|IPalette)\b/.test(read(f) ?? '')) {
      push({ kindKey: 'zbrush-script', confidence: 'high', reason: `${f} contains ZScript`, mainFile: f })
    }
  }

  // Plain OS scripts: only if nothing host-specific matched.
  if (hits.length === 0) {
    const scripts = byExt(files, '.sh', '.bat', '.ps1', '.command', '.cmd')
    if (scripts.length) {
      const both = files.some((f) => /^install\.bat$/i.test(f)) && files.some((f) => /^install\.sh$/i.test(f))
      push({
        kindKey: 'os-installer',
        confidence: both ? 'medium' : 'low',
        reason: both ? 'install.bat and install.sh found' : `Only shell scripts found (${scripts[0]})`,
        mainFile: scripts[0],
      })
    }
  }

  return hits
}

// ─── Metadata sniffing ───────────────────────────────────────────────────────

function toSemver(raw: string): string | undefined {
  const m = raw.match(/(\d+)(?:[.,\s]+(\d+))?(?:[.,\s]+(\d+))?/)
  if (!m) return undefined
  return `${m[1]}.${m[2] ?? 0}.${m[3] ?? 0}`
}

export function sniffVersion(text: string): string | undefined {
  const patterns = [
    /["']version["']\s*:\s*\(\s*([\d,\s]+)\)/i, // blender bl_info
    /@version\s+v?([\d.]+)/i,
    /\bVersionName["']?\s*:\s*["']([\d.]+)["']/i, // .uplugin
    /\b(?:script_?version|SCRIPT_VERSION|VERSION|version)\s*[=:]\s*["']v?(\d+\.\d+(?:\.\d+)?)["']/,
  ]
  for (const p of patterns) {
    const m = text.match(p)
    if (m) return toSemver(m[1])
  }
  return undefined
}

function sniffDescription(text: string): string | undefined {
  const m =
    text.match(/@description\s+(.+)/i) ??
    text.match(/["']description["']\s*:\s*["']([^"']{3,200})["']/i) ??
    text.match(/["']Description["']\s*:\s*["']([^"']{3,200})["']/)
  return m?.[1].trim().replace(/\*\/\s*$/, '').trim() || undefined
}

function prettify(name: string): string {
  const spaced = name.replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim()
  return spaced
    .split(/\s+/)
    .map((w) => (w === w.toUpperCase() && w.length <= 3 ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
}

function uniqueId(base: string, existing?: Set<string>): string {
  const id = base || 'new-tool'
  if (!existing?.has(id)) return id
  for (let i = 2; i < 1000; i++) if (!existing.has(`${id}-${i}`)) return `${id}-${i}`
  return `${id}-${Date.now()}`
}

// ─── Build ───────────────────────────────────────────────────────────────────

function buildFromKind(kind: ToolKind, input: InferInput, mainFile: string | undefined): Partial<ToolManifest> & { id: string; name: string } {
  const id = uniqueId(toKebab(input.name), input.existingIds)
  const name = prettify(input.name) || id
  const spec = { id, name, description: `${name} for ${kind.hostLabel}.`, author: input.author || 'Unknown' }
  const m = buildManifestForKind(kind, spec) as ToolManifest & Record<string, unknown>

  // Single-file kinds: point fileName/relativePath at the real file, not the template name.
  if (kind.fileName && mainFile) {
    const real = basename(mainFile)
    m.fileName = real
    const rel = m.installDetection?.relativePath
    if (rel) m.installDetection = { ...m.installDetection, relativePath: dir(rel) ? `${dir(rel)}/${real}` : real }
  }
  if (kind.key === 'unreal-plugin' && mainFile) {
    const stem = basename(mainFile, extname(mainFile))
    m.folderName = stem
    m.installDetection = { ...m.installDetection, relativePath: `${stem}/${basename(mainFile)}` }
  }
  if (kind.key === 'houdini-package') {
    m.installDetection = { ...m.installDetection, relativePath: `${id}.json` }
  }

  // Version / description from the main file when present.
  if (mainFile) {
    const text = input.read(mainFile)
    if (text) {
      const v = sniffVersion(text)
      if (v) m.version = v
      const d = sniffDescription(text)
      if (d) m.description = d
    }
  }
  return m
}

/**
 * Turn a single-file manifest into a package: every file of the main file's extension goes into `files`
 * (destination = path inside the tool), and the single `fileName` goes away. Files that another kind
 * claimed (e.g. a Photoshop script among After Effects ones) stay out. Returns the paths left out.
 */
function applyPackage(
  m: Record<string, unknown>,
  kind: ToolKind,
  input: InferInput,
  hits: Hit[]
): string[] {
  if (!input.packageAll || !kind.fileName) return []
  const wantedExt = extname(kind.fileName).toLowerCase()
  const claimed = new Map<string, string>()
  for (const h of hits) if (h.mainFile && !claimed.has(h.mainFile)) claimed.set(h.mainFile, h.kindKey)
  const candidates = byExt(input.files, wantedExt)
  const included = candidates.filter((f) => !claimed.has(f) || claimed.get(f) === kind.key)
  if (included.length < 2) return []
  m.files = included.map((f) => ({ source: f, destination: f }))
  delete m.fileName
  m.installDetection = { ...(m.installDetection as ToolManifest['installDetection']), relativePath: included[0] }
  return candidates.filter((f) => !included.includes(f))
}

export function inferTool(input: InferInput): InferredManifest {
  if (input.forceKindKey) {
    const kind = getKind(input.forceKindKey)
    if (kind) {
      const allHits = detect(input)
      const hits = allHits.filter((h) => h.kindKey === kind.key)
      const mainFile = hits[0]?.mainFile ?? pickMain(kind, input.files)
      const manifest = buildFromKind(kind, input, mainFile)
      const leftOut = applyPackage(manifest as Record<string, unknown>, kind, input, allHits)
      return {
        manifest,
        kindKey: kind.key,
        confidence: hits.length ? 'high' : 'medium',
        reasons: [
          `Using your choice: ${kind.hostLabel} - ${kind.label}`,
          ...hits.map((h) => h.reason),
          ...(leftOut.length ? [`${leftOut.length} file(s) for other apps were left out of the package.`] : []),
        ],
        needsHostChoice: false,
      }
    }
  }

  const hits = detect(input)
  if (hits.length === 0) {
    const id = uniqueId(toKebab(input.name), input.existingIds)
    return {
      manifest: { id, name: prettify(input.name) || id, author: input.author || 'Unknown' },
      confidence: 'low',
      reasons: ['No recognisable tool files found. Choose the host app and type.'],
      needsHostChoice: true,
    }
  }

  const sorted = [...hits].sort((a, b) => RANK[b.confidence] - RANK[a.confidence])
  const best = sorted[0]
  const kind = getKind(best.kindKey)!
  const otherKinds = new Set(hits.filter((h) => h.kindKey !== best.kindKey && RANK[h.confidence] >= RANK.medium).map((h) => h.kindKey))
  const reasons = [...new Set(hits.map((h) => h.reason))]
  let confidence = best.confidence
  if (otherKinds.size > 0) {
    confidence = 'medium'
    reasons.push(`Multiple tool types found (${[best.kindKey, ...otherKinds].join(', ')}); check this is the right one.`)
  }

  const manifest = buildFromKind(kind, input, best.mainFile)
  const leftOut = applyPackage(manifest as Record<string, unknown>, kind, input, hits)
  if (leftOut.length) reasons.push(`${leftOut.length} file(s) for other apps were left out of the package.`)

  return {
    manifest,
    kindKey: kind.key,
    confidence,
    reasons,
    needsHostChoice: confidence === 'low',
  }
}

function pickMain(kind: ToolKind, files: string[]): string | undefined {
  if (!kind.fileName) return undefined
  const e = extname(kind.fileName).toLowerCase()
  return byExt(files, e)[0]
}

/** Every kind a user can choose when the host is unclear. */
export function allKindKeys(): string[] {
  return allKinds().map((k) => k.key)
}

// ─── Repair ──────────────────────────────────────────────────────────────────

/**
 * Merge an inferred manifest into an existing one, touching only fields that
 * are missing or that the schema flagged. Returns the merged manifest and the
 * keys that changed.
 */
export function repairManifest(
  existing: Record<string, unknown>,
  inferred: InferredManifest,
  invalidKeys: string[] = []
): { manifest: Record<string, unknown>; changed: string[] } {
  const out: Record<string, unknown> = { ...existing }
  const changed: string[] = []
  const bad = new Set(invalidKeys)
  for (const [k, v] of Object.entries(inferred.manifest)) {
    if (k.startsWith('_') || v === undefined) continue
    // Never rewrite identity of a manifest that already has one.
    if ((k === 'id' || k === 'name') && existing[k]) continue
    const cur = out[k]
    const missing = cur === undefined || cur === null || cur === ''
    if (missing || bad.has(k)) {
      out[k] = v
      changed.push(k)
    }
  }
  return { manifest: out, changed }
}

/** Top-level manifest keys mentioned by Ajv-style error paths (`.toolType`, `/installDetection/method`). */
export function invalidKeysFromErrors(errors: string[]): string[] {
  const keys = new Set<string>()
  for (const e of errors) {
    const m = e.match(/^[./]?([A-Za-z0-9_]+)/)
    if (m) keys.add(m[1])
    const req = e.match(/required property '([^']+)'/)
    if (req) keys.add(req[1])
  }
  return [...keys]
}
