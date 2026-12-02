/**
 * host-discovery.ts — figures out what a user can install into an app, so the
 * "Add host app" form can pre-fill it. Known apps (shared/known-apps.ts) answer
 * directly; for anything else it scans the app's folders for sub-folders that look like
 * "plugins / scripts / skills / presets" (by name).
 */
import { existsSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import { pathFor, platformKey, type HostSuggestion } from '../../shared/host-defs'
import { matchKnownApp } from '../../shared/known-apps'
import { expandHostPath, pathToTemplate } from './custom-hosts'
import { appData, isMac, isWin, macSupport, programFiles } from './util'

/** Folder names (letters only, lowercase) that usually hold installable things. */
const VOCAB = new Set([
  'scripts', 'plugins', 'extensions', 'presets', 'skills', 'commands', 'agents', 'subagents', 'rules', 'templates',
  'themes', 'snippets', 'prompts', 'addons', 'packages', 'devices', 'macros', 'hooks', 'tools', 'remotescripts',
  'midiremotescripts', 'effects', 'brushes', 'actions', 'patterns', 'modules', 'workflows', 'palettes',
])

const SKIP = new Set(['node_modules', '.git', 'cache', 'caches', 'logs', 'crashpad', 'temp', 'tmp', 'backups'])

const MAX_SUGGESTIONS = 8

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z]/g, '')

function titleCase(s: string): string {
  const t = s.replace(/[-_]+/g, ' ').trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

function subdirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  } catch {
    return []
  }
}

/** Folders on this computer that look like they belong to the app called `name`. */
function findAppFolders(name: string): string[] {
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  const tokens = [...new Set([norm(name), ...(words[0] && words[0].length >= 4 ? [norm(words[0])] : [])])].filter((t) => t.length >= 3)
  if (tokens.length === 0) return []

  const home = homedir()
  const roots = [
    home,
    join(home, 'Documents'),
    appData(),
    ...(isWin
      ? [process.env['LOCALAPPDATA'] ?? join(home, 'AppData', 'Local'), process.env['ProgramData'] ?? 'C:\\ProgramData', ...programFiles()]
      : []),
    ...(isMac ? [macSupport(), '/Applications'] : []),
  ]
  const out: string[] = []
  for (const root of new Set(roots)) {
    for (const d of subdirs(root)) {
      const n = norm(d.replace(/\.app$/i, ''))
      if (n && tokens.some((t) => n === t || (t.length >= 4 && n.startsWith(t)))) out.push(join(root, d))
    }
  }
  return out.slice(0, 6)
}

/** A folder full of single files with one dominant extension is "single file" tools. */
function guessType(dir: string): { type: 'file' | 'folder'; extension?: string } {
  try {
    const entries = readdirSync(dir, { withFileTypes: true }).slice(0, 200)
    const files = entries.filter((e) => e.isFile())
    if (files.length >= 3 && files.length === entries.length) {
      const counts = new Map<string, number>()
      for (const f of files) {
        const m = f.name.match(/(\.[A-Za-z0-9]{1,8})$/)
        if (m) counts.set(m[1].toLowerCase(), (counts.get(m[1].toLowerCase()) ?? 0) + 1)
      }
      const [ext, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
      if (ext && n / files.length >= 0.8) return { type: 'file', extension: ext }
    }
  } catch {
    /* unreadable */
  }
  return { type: 'folder' }
}

/** Breadth-first look for folders whose name is in VOCAB, up to 3 levels down. */
function scanFolder(root: string): string[] {
  const found: string[] = []
  let level = [root]
  let visited = 0
  for (let depth = 0; depth < 3 && level.length; depth++) {
    const next: string[] = []
    for (const dir of level) {
      for (const name of subdirs(dir)) {
        if (++visited > 400) return found
        if (SKIP.has(name.toLowerCase())) continue
        const full = join(dir, name)
        if (VOCAB.has(norm(name))) found.push(full)
        else next.push(full)
      }
    }
    level = next
  }
  return found
}

function listEntries(dir: string, max = 40): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .slice(0, max)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
  } catch {
    return []
  }
}

/** Evidence for an agent working out a new host: where the app seems to live and folders that look installable. */
export function findAppOnComputer(name: string): {
  appFolders: Array<{ path: string; contains: string[] }>
  candidateFolders: Array<{ path: string; template: string; looksLike: string }>
} {
  const appFolders = findAppFolders(name)
  const candidates = appFolders.flatMap((root) =>
    scanFolder(root).map((abs) => {
      const t = guessType(abs)
      return { path: abs, template: pathToTemplate(abs), looksLike: t.type === 'file' ? `single ${t.extension} files` : 'folders' }
    })
  )
  return {
    appFolders: appFolders.map((p) => ({ path: p, contains: listEntries(p, 25) })),
    candidateFolders: candidates.slice(0, 25),
  }
}

/** Resolve path templates (or absolute paths) on this computer and report what is there. */
export function checkPaths(paths: string[], installPath?: string): Array<{ path: string; resolved: string | null; exists: boolean; isFolder?: boolean; contains?: string[] }> {
  return paths.slice(0, 30).map((p) => {
    const resolved = expandHostPath(p, installPath ? { installPath } : {})
    if (!resolved || !existsSync(resolved)) return { path: p, resolved, exists: false }
    const isFolder = (() => {
      try {
        return statSync(resolved).isDirectory()
      } catch {
        return false
      }
    })()
    return { path: p, resolved, exists: true, isFolder, ...(isFolder ? { contains: listEntries(resolved) } : {}) }
  })
}

export function suggestHostFolders(name: string, appPath?: string): HostSuggestion[] {
  const out = new Map<string, HostSuggestion>()
  const key = (abs: string): string => (isWin ? abs.toLowerCase() : abs)

  // A known app is authoritative: its factory folders (e.g. Ableton's bundled scripts) must not be suggested.
  const known = matchKnownApp(name)
  if (known) {
    const platform = platformKey(process.platform)
    for (const t of Object.values(known.targets)) {
      const tpl = pathFor(t.path, platform)
      const abs = tpl ? expandHostPath(tpl) : null
      if (!tpl || !abs) continue
      out.set(key(abs), {
        label: t.label ?? 'Tools',
        type: t.type ?? 'folder',
        extension: t.extension,
        path: tpl,
        paths: typeof t.path === 'string' ? undefined : t.path,
        abs,
        exists: existsSync(abs),
      })
    }
    return [...out.values()]
  }

  const roots = appPath ? [appPath] : findAppFolders(name)
  for (const root of roots) {
    for (const abs of scanFolder(root)) {
      if (out.has(key(abs))) continue
      const t = guessType(abs)
      out.set(key(abs), {
        label: titleCase(abs.split(/[\\/]/).pop() ?? 'Tools'),
        type: t.type,
        extension: t.extension,
        path: pathToTemplate(abs, appPath),
        abs,
        exists: true,
      })
    }
  }

  return [...out.values()].sort((a, b) => Number(b.exists) - Number(a.exists)).slice(0, MAX_SUGGESTIONS)
}
