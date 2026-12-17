/**
 * host-defs.ts — declarative host-app definitions (`hosts/<id>.json`).
 *
 * A host def tells the hub where an app keeps its extensible files, so a user
 * can add "Ableton Live", "Cursor" or any other app without a hub update.
 * Pure (no node/electron imports) so the renderer, the MCP server and the
 * main process share one validator and one kind generator.
 */
import type { ToolKind, StarterFile } from './tool-kinds'

export type PlatformKey = 'windows' | 'mac'
export type PlatformPath = string | { windows?: string; mac?: string }
export type PlatformList = string[] | { windows?: string[]; mac?: string[] }

export interface HostDetectDef {
  /** Folders whose sub-folders (or .app bundles) are installed copies of the app. */
  scan?: PlatformList
  /** Regex a sub-folder name must match. Default: any. */
  match?: string
  /** Regex whose first capture group is the version label. Default: first number in the name. */
  version?: string
  /** Folders or files whose existence means "installed" (for apps that are just a config folder). */
  exists?: PlatformList
}

export interface HostTargetDef {
  label?: string
  summary?: string
  /** `folder` (default): a whole folder is installed. `file`: a single file with `extension`. */
  type?: 'file' | 'folder'
  /** File targets only, e.g. ".py". */
  extension?: string
  /** Where tools are installed. Variables: {home} {documents} {appData} {programFiles} {installPath} {version}. */
  path: PlatformPath
  /** Files New Tool writes into the tool folder. Tokens: {id} {name} {description}. */
  starter?: Array<{ path: string; content: string }>
  /** The payload is a binary the user drops in (a README is written instead of a starter file). */
  binary?: boolean
  /** What the user does after installing so the app picks it up, e.g. "Enable it in Preferences > Add-ons". */
  setup?: string
}

export interface HostDef {
  $schema?: string
  /** Lowercase kebab-case. Stable: it is the `host` / `category` in tool manifests. */
  id: string
  displayName: string
  /** lucide icon name written into new tools' manifests. */
  icon?: string
  /** Category color, e.g. "#FF764D". */
  color?: string
  detect?: HostDetectDef
  targets: Record<string, HostTargetDef>
  /** For agents building tools for this app: scripting language/API, how tools are loaded, gotchas. */
  notes?: string
  /** Links to the app's developer documentation. */
  docs?: string[]
}

export type HostOrigin = 'workspace' | 'shared' | 'personal'

// ─── Shapes shared between main and renderer ────────────────────────────────

export interface CustomHostInfo {
  def: HostDef
  /** Absolute path of the JSON file. */
  file: string
  origin: HostOrigin
  /** Where it lives, e.g. "Workspace", "Shared: Team Tools", "This computer". */
  locationLabel: string
}

export interface HostIssueInfo {
  file: string
  origin: HostOrigin
  errors: string[]
}

/** A folder a host file can be saved to. */
export interface HostSaveLocation {
  dir: string
  origin: HostOrigin
  label: string
}

export interface HostsSnapshot {
  builtin: Array<{ id: string; displayName: string }>
  custom: CustomHostInfo[]
  issues: HostIssueInfo[]
  kinds: ToolKind[]
  locations: HostSaveLocation[]
}

/** A folder Tools Hub thinks tools can be installed into, found by looking at this computer. */
export interface HostSuggestion {
  label: string
  type: 'file' | 'folder'
  extension?: string
  /** Portable path template, ready to store in a target. */
  path: string
  /** Set instead of a single template when the app uses different folders per OS. */
  paths?: { windows?: string; mac?: string }
  /** Where it resolves on this computer. */
  abs: string
  exists: boolean
}

/** A coding agent installed on this computer that Tools Hub can run in the background to research a new host. */
export interface ResearchAgentInfo {
  id: 'claude-code' | 'codex'
  label: string
}

export interface HostResearchEvent {
  kind: 'step' | 'done' | 'error'
  text: string
  /** Set on `done`: the host the agent added. */
  hostId?: string
}

export interface HostTestResult {
  installs: Array<{ version: string; path: string }>
  targets: Array<{
    name: string
    needsVersion: boolean
    paths: Array<{ label: string; path: string | null; exists: boolean }>
  }>
}

export interface HostSaveResult {
  ok: boolean
  errors: string[]
  file?: string
}

/** Ids the built-in adapters and categories already use. A custom host may not reuse them. */
export const RESERVED_HOST_IDS: readonly string[] = [
  'aftereffects', 'cinema4d', 'houdini', 'figma', 'os', 'photoshop', 'illustrator', 'blender',
  'unreal', 'unity', 'cavalry', 'premiere', 'zbrush', 'touchdesigner', 'nuke', 'ae', 'c4d', 'bundle',
]

export const HOST_PATH_VARS = ['home', 'documents', 'appData', 'programFiles', 'installPath', 'version'] as const
const START_VARS = ['home', 'documents', 'appData', 'programFiles', 'installPath']

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const EXT_RE = /^\.[A-Za-z0-9_-]{1,12}$/
const COLOR_RE = /^#[0-9a-fA-F]{6}$/
const MAX_TARGETS = 40
const MAX_NOTES = 4000

export function toHostId(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

// ─── Platform helpers ────────────────────────────────────────────────────────

export function platformKey(nodePlatform: string): PlatformKey {
  return nodePlatform === 'win32' ? 'windows' : 'mac'
}

export function pathFor(p: PlatformPath | undefined, platform: PlatformKey): string | undefined {
  if (p === undefined) return undefined
  return typeof p === 'string' ? p : p[platform]
}

export function listFor(l: PlatformList | undefined, platform: PlatformKey): string[] {
  if (!l) return []
  return Array.isArray(l) ? l : (l[platform] ?? [])
}

function allPaths(p: PlatformPath): string[] {
  return typeof p === 'string' ? [p] : ([p.windows, p.mac].filter(Boolean) as string[])
}

export function pathUsesInstall(p: string): boolean {
  return p.includes('{installPath}') || p.includes('{version}')
}

/** True when a target lives inside a specific app version (so the user must pick one). */
export function targetNeedsVersion(t: HostTargetDef): boolean {
  return allPaths(t.path).some(pathUsesInstall)
}

// ─── Validation ──────────────────────────────────────────────────────────────

function checkTemplate(tpl: string, where: string, errors: string[], opts: { allowInstall: boolean }): void {
  if (!tpl.trim()) {
    errors.push(`${where}: path is empty.`)
    return
  }
  for (const m of tpl.matchAll(/\{(\w+)\}/g)) {
    if (!(HOST_PATH_VARS as readonly string[]).includes(m[1])) {
      errors.push(`${where}: unknown variable {${m[1]}}. Use ${HOST_PATH_VARS.map((v) => `{${v}}`).join(', ')}.`)
    } else if (!opts.allowInstall && (m[1] === 'installPath' || m[1] === 'version')) {
      errors.push(`${where}: {${m[1]}} is only valid in targets, not in detection.`)
    }
  }
  if (/(^|[\\/])\.\.([\\/]|$)/.test(tpl)) errors.push(`${where}: ".." is not allowed in paths.`)
  const startsOk =
    tpl.startsWith('~') ||
    /^[A-Za-z]:[\\/]/.test(tpl) ||
    tpl.startsWith('/') ||
    START_VARS.some((v) => tpl.startsWith(`{${v}}`))
  if (!startsOk) {
    errors.push(`${where}: path must start with ${START_VARS.map((v) => `{${v}}`).join(', ')}, "~" or an absolute path.`)
  }
}

function checkPlatformPath(p: unknown, where: string, errors: string[], allowInstall: boolean): p is PlatformPath {
  if (typeof p === 'string') {
    checkTemplate(p, where, errors, { allowInstall })
    return true
  }
  if (p && typeof p === 'object' && !Array.isArray(p)) {
    const o = p as Record<string, unknown>
    const keys = Object.keys(o)
    if (keys.length === 0) errors.push(`${where}: give a "windows" and/or "mac" path.`)
    for (const k of keys) {
      if (k !== 'windows' && k !== 'mac') errors.push(`${where}: unknown platform "${k}" (use "windows" or "mac").`)
      else if (typeof o[k] !== 'string') errors.push(`${where}.${k}: must be a string.`)
      else checkTemplate(o[k] as string, `${where}.${k}`, errors, { allowInstall })
    }
    return true
  }
  errors.push(`${where}: must be a path string or { "windows": "...", "mac": "..." }.`)
  return false
}

function checkPlatformList(l: unknown, where: string, errors: string[]): void {
  const one = (arr: unknown, w: string): void => {
    if (!Array.isArray(arr) || arr.some((x) => typeof x !== 'string')) {
      errors.push(`${w}: must be an array of path strings.`)
      return
    }
    for (const p of arr as string[]) checkTemplate(p, w, errors, { allowInstall: false })
  }
  if (Array.isArray(l)) return one(l, where)
  if (l && typeof l === 'object') {
    for (const [k, v] of Object.entries(l as Record<string, unknown>)) {
      if (k !== 'windows' && k !== 'mac') errors.push(`${where}: unknown platform "${k}".`)
      else one(v, `${where}.${k}`)
    }
    return
  }
  errors.push(`${where}: must be an array of paths or { "windows": [...], "mac": [...] }.`)
}

function checkRegex(src: unknown, where: string, errors: string[]): void {
  if (typeof src !== 'string') {
    errors.push(`${where}: must be a regular expression string.`)
    return
  }
  if (src.length > 200) errors.push(`${where}: too long.`)
  try {
    new RegExp(src)
  } catch {
    errors.push(`${where}: "${src}" is not a valid regular expression.`)
  }
}

function unknownKeys(o: Record<string, unknown>, allowed: string[], where: string, errors: string[]): void {
  for (const k of Object.keys(o)) {
    if (k.startsWith('//') || allowed.includes(k)) continue
    errors.push(`${where}: unknown field "${k}".`)
  }
}

/** Validate untrusted JSON. `def` is returned only when there are no errors. */
export function validateHostDef(raw: unknown): { def?: HostDef; errors: string[] } {
  const errors: string[] = []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { errors: ['A host file must contain a JSON object.'] }
  const o = raw as Record<string, unknown>
  unknownKeys(o, ['$schema', 'id', 'displayName', 'icon', 'color', 'detect', 'targets', 'notes', 'docs'], 'host', errors)
  if (o.notes !== undefined && (typeof o.notes !== 'string' || o.notes.length > MAX_NOTES)) {
    errors.push(`notes: must be a string under ${MAX_NOTES} characters.`)
  }
  if (o.docs !== undefined) {
    const d = o.docs
    if (!Array.isArray(d) || d.length > 10 || d.some((u) => typeof u !== 'string' || !/^https?:\/\/\S+$/.test(u))) {
      errors.push('docs: up to 10 http(s) links.')
    }
  }

  if (typeof o.id !== 'string' || !ID_RE.test(o.id)) errors.push('id: required, lowercase kebab-case (e.g. "ableton-live").')
  else if (RESERVED_HOST_IDS.includes(o.id)) errors.push(`id: "${o.id}" is a built-in host and cannot be redefined.`)
  if (typeof o.displayName !== 'string' || !o.displayName.trim()) errors.push('displayName: required.')
  else if (o.displayName.length > 60) errors.push('displayName: keep it under 60 characters.')
  if (o.icon !== undefined && (typeof o.icon !== 'string' || !/^[a-z0-9-]{1,40}$/.test(o.icon))) {
    errors.push('icon: must be a lucide icon name such as "music" or "box".')
  }
  if (o.color !== undefined && (typeof o.color !== 'string' || !COLOR_RE.test(o.color))) errors.push('color: must look like "#FF764D".')

  if (o.detect !== undefined) {
    if (!o.detect || typeof o.detect !== 'object' || Array.isArray(o.detect)) errors.push('detect: must be an object.')
    else {
      const d = o.detect as Record<string, unknown>
      unknownKeys(d, ['scan', 'match', 'version', 'exists'], 'detect', errors)
      if (d.scan !== undefined) checkPlatformList(d.scan, 'detect.scan', errors)
      if (d.exists !== undefined) checkPlatformList(d.exists, 'detect.exists', errors)
      if (d.match !== undefined) checkRegex(d.match, 'detect.match', errors)
      if (d.version !== undefined) checkRegex(d.version, 'detect.version', errors)
    }
  }

  const targets = o.targets
  if (!targets || typeof targets !== 'object' || Array.isArray(targets) || Object.keys(targets).length === 0) {
    errors.push('targets: add at least one target, e.g. { "scripts": { "path": "{home}/..." } }.')
  } else if (Object.keys(targets).length > MAX_TARGETS) {
    errors.push(`targets: at most ${MAX_TARGETS}.`)
  } else {
    for (const [name, tv] of Object.entries(targets as Record<string, unknown>)) {
      const where = `targets.${name}`
      if (!ID_RE.test(name)) errors.push(`${where}: target names are lowercase kebab-case.`)
      if (!tv || typeof tv !== 'object' || Array.isArray(tv)) {
        errors.push(`${where}: must be an object.`)
        continue
      }
      const t = tv as Record<string, unknown>
      unknownKeys(t, ['label', 'summary', 'type', 'extension', 'path', 'starter', 'binary', 'setup'], where, errors)
      for (const k of ['label', 'summary', 'setup'] as const) {
        if (t[k] !== undefined && typeof t[k] !== 'string') errors.push(`${where}.${k}: must be a string.`)
      }
      if (t.type !== undefined && t.type !== 'file' && t.type !== 'folder') errors.push(`${where}.type: "file" or "folder".`)
      if (t.type === 'file') {
        if (typeof t.extension !== 'string' || !EXT_RE.test(t.extension)) errors.push(`${where}.extension: required for file targets, e.g. ".py".`)
      } else if (t.extension !== undefined) {
        errors.push(`${where}.extension: only for "type": "file".`)
      }
      if (t.binary !== undefined && typeof t.binary !== 'boolean') errors.push(`${where}.binary: must be true or false.`)
      if (t.path === undefined) errors.push(`${where}.path: required.`)
      else checkPlatformPath(t.path, `${where}.path`, errors, true)
      if (t.starter !== undefined) {
        const s = t.starter
        if (!Array.isArray(s) || s.length === 0 || s.length > 20) errors.push(`${where}.starter: 1 to 20 files.`)
        else {
          for (const f of s as unknown[]) {
            const ff = f as Record<string, unknown>
            if (!ff || typeof ff.path !== 'string' || typeof ff.content !== 'string') errors.push(`${where}.starter: each file needs string "path" and "content".`)
            else if (ff.path.startsWith('/') || /(^|[\\/])\.\.([\\/]|$)/.test(ff.path) || /^[A-Za-z]:/.test(ff.path)) {
              errors.push(`${where}.starter: "${ff.path}" must be a relative path inside the tool folder.`)
            }
          }
        }
      }
    }
  }

  return errors.length ? { errors } : { def: raw as HostDef, errors: [] }
}

// ─── Kinds ───────────────────────────────────────────────────────────────────

function titleCase(s: string): string {
  return s.split('-').filter(Boolean).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ')
}

const FOLDER_README = '# {name}\n\n{description}\n'
const BINARY_README = '# {name}\n\nDrop your file into this folder (named to match the manifest `fileName`), then Tools Hub installs it.\n'

/** One New-Tool "kind" per target, so custom hosts work in New Tool, import, the MCP server and AGENTS.md. */
export function hostDefToKinds(def: HostDef): ToolKind[] {
  return Object.entries(def.targets).map(([name, t]) => {
    const isFile = t.type === 'file'
    const ext = isFile ? (t.extension ?? '') : ''
    const requiresAppVersion = targetNeedsVersion(t)
    const label = t.label?.trim() || `${titleCase(name)}${isFile && ext ? ` (${ext})` : ''}`
    const fileName = isFile ? `{id}${ext}` : undefined

    let starter: StarterFile[]
    if (t.starter && t.starter.length) starter = t.starter.map((s) => ({ path: s.path, content: s.content }))
    else if (isFile) starter = t.binary ? [{ path: 'README.md', content: BINARY_README }] : [{ path: `{id}${ext}`, content: '' }]
    else starter = [{ path: 'README.md', content: FOLDER_README }]

    return {
      key: `${def.id}-${name}`,
      hostId: def.id,
      hostLabel: def.displayName,
      label,
      summary: t.summary?.trim() || `${isFile ? `A ${ext} file` : 'A folder'} installed into ${def.displayName} (${name}).`,
      toolType: 'host_tool',
      category: def.id,
      icon: def.icon ?? 'box',
      requiresAppVersion,
      manifest: isFile ? { host: def.id, target: name } : { host: def.id, target: name, folderName: '{id}' },
      fileName,
      detection: isFile ? { method: 'file_exists', relativePath: `{id}${ext}` } : { method: 'folder_exists', relativePath: '{id}' },
      starter,
      binary: !!t.binary && isFile,
      howToTest: t.setup?.trim() || `Install it, then look for it in ${def.displayName}.`,
    } satisfies ToolKind
  })
}
