/**
 * custom-hosts.ts — load user-defined host apps (`hosts/*.json`).
 *
 * Pure Node (no electron) so the MCP server can use it. A host file becomes a
 * HostAdapter (detect + resolveTarget) and a set of ToolKinds (one per target),
 * which plug into the same registry the built-in hosts use.
 *
 * Sources, in priority order: workspace `hosts/`, trusted shared folders'
 * `hosts/`, then the personal `<userData>/hosts/`. A host defines where files
 * get written, so hosts from untrusted shared folders are skipped.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { isAbsolute, join, normalize, resolve, sep } from 'path'
import { homedir } from 'os'
import type { HubSettings } from '../../shared/settings-types'
import type { ToolKind } from '../../shared/tool-kinds'
import { setCustomKinds } from '../../shared/tool-kinds'
import {
  hostDefToKinds,
  listFor,
  pathFor,
  pathUsesInstall,
  platformKey,
  targetNeedsVersion,
  validateHostDef,
  type CustomHostInfo,
  type HostDef,
  type HostIssueInfo,
  type HostOrigin,
  type HostSaveLocation,
  type HostSaveResult,
  type HostsSnapshot,
  type HostTestResult,
  type PlatformKey,
} from '../../shared/host-defs'
import type { HostAdapter, HostInstall } from './types'
import { appData, isWin, macSupport, programFiles, withOverride } from './util'
import { getBuiltinAdapters, setCustomAdapters } from './registry'

export const HOSTS_DIR = 'hosts'
const MAX_FILE_BYTES = 256 * 1024

// ─── Path templates ──────────────────────────────────────────────────────────

type Vars = Record<string, string>

function baseVars(): Vars {
  const home = homedir()
  return {
    home,
    documents: join(home, 'Documents'),
    appData: isWin ? appData() : macSupport(),
    programFiles: isWin ? programFiles()[0] : '/Applications',
  }
}

/** Expand `{var}` and a leading `~`. Returns null if a variable has no value. */
export function expandHostPath(tpl: string, extra: Vars = {}): string | null {
  const vars = { ...baseVars(), ...extra }
  let missing = false
  let out = tpl.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = vars[k]
    if (!v) missing = true
    return v ?? ''
  })
  if (missing) return null
  if (out === '~' || out.startsWith('~/') || out.startsWith('~\\')) out = join(vars.home, out.slice(1))
  return normalize(out)
}

/** Relative path of `abs` inside `base` (forward slashes), '' when equal, null when outside. */
function relativeInside(abs: string, base: string): string | null {
  const a = normalize(abs).replace(/[\\/]+$/, '')
  const b = normalize(base).replace(/[\\/]+$/, '')
  const fold = (s: string): string => (isWin ? s.toLowerCase() : s)
  if (fold(a) === fold(b)) return ''
  if (!fold(a).startsWith(fold(b + sep))) return null
  return a.slice(b.length + 1).split(sep).join('/')
}

/**
 * Turn a folder the user picked into the most portable path template:
 * inside the app folder → {installPath}, else under Documents/AppData/home → that variable, else absolute.
 */
export function pathToTemplate(abs: string, appPath?: string): string {
  const bases = (Object.entries(baseVars()).filter(([k]) => k !== 'programFiles') as Array<[string, string]>).sort(
    (a, b) => b[1].length - a[1].length // most specific first: Documents before home
  )
  const candidates: Array<[string, string | undefined]> = [['installPath', appPath], ...bases]
  for (const [name, base] of candidates) {
    if (!base) continue
    const rel = relativeInside(abs, base)
    if (rel !== null) return rel ? `{${name}}/${rel}` : `{${name}}`
  }
  return abs
}

// ─── Adapter ─────────────────────────────────────────────────────────────────

function hasOwn(o: object, k: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, k)
}

function compile(src: string | undefined, fallback: RegExp): RegExp {
  try {
    return src ? new RegExp(src) : fallback
  } catch {
    return fallback
  }
}

function scanDef(def: HostDef, platform: PlatformKey): HostInstall[] {
  const d = def.detect
  if (!d) return []
  const found: HostInstall[] = []

  const bases = listFor(d.scan, platform).map((p) => expandHostPath(p)).filter((p): p is string => !!p)
  if (bases.length) {
    const nameRe = compile(d.match, /./)
    const versionRe = compile(d.version, /(\d+(?:\.\d+)*)/)
    for (const base of bases) {
      if (!existsSync(base)) continue
      try {
        for (const e of readdirSync(base, { withFileTypes: true })) {
          if (!e.isDirectory() || !nameRe.test(e.name)) continue
          const m = e.name.match(versionRe)
          found.push({ version: m?.[1] ?? m?.[0] ?? 'Installed', installPath: join(base, e.name) })
        }
      } catch {
        /* unreadable base */
      }
    }
    found.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))
  }

  if (found.length === 0) {
    for (const p of listFor(d.exists, platform)) {
      const expanded = expandHostPath(p)
      if (expanded && existsSync(expanded)) {
        found.push({ version: 'Installed', installPath: expanded })
        break
      }
    }
  }
  return found
}

export function createDeclarativeAdapter(def: HostDef): HostAdapter {
  const platform = platformKey(process.platform)
  return {
    id: def.id,
    displayName: def.displayName,

    async detect(overrides = {}) {
      return withOverride(def.id, overrides, () => scanDef(def, platform))
    },

    resolveTarget(target, install) {
      if (!hasOwn(def.targets, target)) return null
      const tpl = pathFor(def.targets[target].path, platform)
      if (!tpl) return null
      if (pathUsesInstall(tpl) && !install.installPath) return null
      const out = expandHostPath(tpl, { installPath: install.installPath, version: install.version })
      return out && isAbsolute(out) ? out : null
    },
  }
}

// ─── Locations + loading ─────────────────────────────────────────────────────

export interface InternalLocation extends HostSaveLocation {
  trusted: boolean
}

export function hostLocations(settings: Partial<HubSettings>, userDataDir: string): InternalLocation[] {
  const out: InternalLocation[] = []
  if (settings.workspacePath) {
    out.push({ dir: join(settings.workspacePath, HOSTS_DIR), origin: 'workspace', label: 'Workspace', trusted: true })
  }
  for (const s of settings.sources ?? []) {
    if (s.type !== 'folder' || !s.enabled || !s.path) continue
    out.push({
      dir: join(s.path, HOSTS_DIR),
      origin: 'shared',
      label: `Shared: ${s.label || s.path.split(/[\\/]/).pop() || s.path}`,
      trusted: s.trust === 'trusted',
    })
  }
  out.push({ dir: join(userDataDir, HOSTS_DIR), origin: 'personal', label: 'This computer only', trusted: true })
  return out
}

export interface HostLoadResult {
  hosts: CustomHostInfo[]
  issues: HostIssueInfo[]
  kinds: ToolKind[]
}

function listJson(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.json') && !/^[._]/.test(e.name))
      .map((e) => join(dir, e.name))
  } catch {
    return []
  }
}

export function loadCustomHosts(locations: InternalLocation[]): HostLoadResult {
  const hosts: CustomHostInfo[] = []
  const issues: HostIssueInfo[] = []
  const seen = new Map<string, string>()

  for (const loc of locations) {
    if (!existsSync(loc.dir)) continue
    const files = listJson(loc.dir)
    if (!loc.trusted) {
      if (files.length) {
        issues.push({
          file: loc.dir,
          origin: loc.origin,
          errors: [`Skipped ${files.length} host file(s): ${loc.label} is not trusted. Trust it in Settings to use its host apps.`],
        })
      }
      continue
    }
    for (const file of files) {
      try {
        if (statSync(file).size > MAX_FILE_BYTES) {
          issues.push({ file, origin: loc.origin, errors: ['File is too large for a host definition.'] })
          continue
        }
        const raw = JSON.parse(readFileSync(file, 'utf-8')) as unknown
        const { def, errors } = validateHostDef(raw)
        if (!def) {
          issues.push({ file, origin: loc.origin, errors })
          continue
        }
        const prior = seen.get(def.id)
        if (prior) {
          issues.push({ file, origin: loc.origin, errors: [`Host "${def.id}" is already defined in ${prior}; this copy is ignored.`] })
          continue
        }
        seen.set(def.id, file)
        hosts.push({ def, file, origin: loc.origin, locationLabel: loc.label })
      } catch (err) {
        issues.push({ file, origin: loc.origin, errors: [`Not valid JSON: ${(err as Error).message}`] })
      }
    }
  }
  return { hosts, issues, kinds: hosts.flatMap((h) => hostDefToKinds(h.def)) }
}

/** Make the loaded hosts live in the adapter registry and the kind table. */
export function applyCustomHosts(result: HostLoadResult): void {
  setCustomAdapters(result.hosts.map((h) => createDeclarativeAdapter(h.def)))
  setCustomKinds(result.kinds)
}

export function refreshCustomHosts(settings: Partial<HubSettings>, userDataDir: string): HostLoadResult & { locations: HostSaveLocation[] } {
  const locs = hostLocations(settings, userDataDir)
  const result = loadCustomHosts(locs)
  applyCustomHosts(result)
  return {
    ...result,
    locations: locs.filter((l) => l.trusted).map(({ dir, origin, label }) => ({ dir, origin, label })),
  }
}

/** Reload from disk, apply to the registries and return everything the UI / MCP needs. */
export function hostsSnapshot(settings: Partial<HubSettings>, userDataDir: string): HostsSnapshot {
  const r = refreshCustomHosts(settings, userDataDir)
  return {
    builtin: getBuiltinAdapters().map((a) => ({ id: a.id, displayName: a.displayName })),
    custom: r.hosts,
    issues: r.issues,
    kinds: r.kinds,
    locations: r.locations,
  }
}

// ─── Save / delete / test ────────────────────────────────────────────────────

/** Write a host file. `dir` must be one of the known locations (the renderer cannot choose arbitrary folders). */
export function saveHostDef(
  raw: unknown,
  dir: string,
  settings: Partial<HubSettings>,
  userDataDir: string
): HostSaveResult {
  const { def, errors } = validateHostDef(raw)
  if (!def) return { ok: false, errors }
  const locs = hostLocations(settings, userDataDir).filter((l) => l.trusted)
  if (!locs.some((l) => resolve(l.dir) === resolve(dir))) return { ok: false, errors: ['That save location is not available.'] }

  const file = join(dir, `${def.id}.json`)
  const existing = loadCustomHosts(locs).hosts.find((h) => h.def.id === def.id)
  if (existing && resolve(existing.file) !== resolve(file)) {
    return { ok: false, errors: [`A host with id "${def.id}" already exists (${existing.file}). Edit that one or pick another name.`] }
  }
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, JSON.stringify(def, null, 2) + '\n')
  } catch (err) {
    return { ok: false, errors: [`Could not write ${file}: ${(err as Error).message}`] }
  }
  return { ok: true, errors: [], file }
}

/** Delete a host file, only if it sits in one of the known hosts folders. */
export function deleteHostFile(file: string, settings: Partial<HubSettings>, userDataDir: string): HostSaveResult {
  const abs = resolve(file)
  const inKnownDir = hostLocations(settings, userDataDir).some((l) => abs.startsWith(resolve(l.dir) + sep))
  if (!inKnownDir || !abs.toLowerCase().endsWith('.json')) return { ok: false, errors: ['Not a host file.'] }
  try {
    unlinkSync(abs)
    return { ok: true, errors: [] }
  } catch (err) {
    return { ok: false, errors: [(err as Error).message] }
  }
}

/** Dry run for the wizard: what would be detected, and where each target resolves. */
export async function testHostDef(raw: unknown, overrides: Record<string, string> = {}): Promise<{ result?: HostTestResult; errors: string[] }> {
  const { def, errors } = validateHostDef(raw)
  if (!def) return { errors }
  const adapter = createDeclarativeAdapter(def)
  const installs = await adapter.detect(overrides)
  const targets = Object.entries(def.targets).map(([name, t]) => {
    const needsVersion = targetNeedsVersion(t)
    const make = (label: string, install: HostInstall) => {
      const p = adapter.resolveTarget(name, install)
      return { label, path: p, exists: !!p && existsSync(p) }
    }
    const paths = needsVersion
      ? installs.map((i) => make(i.version, i))
      : [make('', { version: '', installPath: '' })]
    return { name, needsVersion, paths }
  })
  return { errors: [], result: { installs: installs.map((i) => ({ version: i.version, path: i.installPath })), targets } }
}
