import { existsSync, lstatSync, readdirSync, statSync } from 'fs'
import { basename, join, relative, isAbsolute, dirname, sep } from 'path'
import type { ToolManifest } from '../../shared/types'
import { hashToolDir } from './tool-files'

/**
 * Pure helpers shared by install (record what was written), update (what became stale) and
 * uninstall (what to remove). No electron.
 */

/**
 * Top-level files/folders an install of `tool` puts inside `installDir`, mirroring the layout of
 * the install strategies (host-files, jsx-script, houdini-package, ...). Used both to record an
 * install and to find a tool's files when there is no ledger entry.
 */
export function plannedDests(tool: ToolManifest, installDir: string, source?: string): string[] {
  if (!installDir) return []
  if (tool.files && tool.files.length > 0) {
    return tool.files.map((f) => join(installDir, f.destination))
  }
  const folder = tool.folderName || tool.id
  const sourceIsFile = (() => {
    try {
      return !!source && statSync(source).isFile()
    } catch {
      return false
    }
  })()
  switch (tool.toolType) {
    case 'cep_extension':
    case 'c4d_plugin':
    case 'c4d_script':
      return [join(installDir, folder)]
    case 'houdini_package':
      return [join(installDir, folder), join(installDir, tool.installDetection?.relativePath || `${tool.id}.json`)]
    case 'host_tool':
      if (tool.fileName) return [join(installDir, basename(tool.fileName))]
      return [join(installDir, sourceIsFile ? basename(source!) : folder)]
    default: {
      const name = tool.fileName ?? (sourceIsFile ? basename(source!) : '')
      return name ? [join(installDir, name)] : []
    }
  }
}

/**
 * Absolute files an install of the directory `source` ships into `installDir`, worked out from the
 * source (not from disk, where files of an earlier version that a copy-over left behind look the
 * same as shipped ones). Null when `source` is not a directory.
 */
export function shippedFiles(tool: ToolManifest, installDir: string, source: string): string[] | null {
  try {
    if (!installDir || !statSync(source).isDirectory()) return null
  } catch {
    return null
  }
  const out: string[] = []
  const walkInto = (from: string, to: string): void => {
    for (const f of listFilesUnder(from)) out.push(join(to, relative(from, f)))
  }
  const isDir = (p: string): boolean => {
    try {
      return statSync(p).isDirectory()
    } catch {
      return false
    }
  }
  if (tool.files && tool.files.length > 0) {
    for (const f of tool.files) {
      const src = join(source, f.source)
      const dest = join(installDir, f.destination)
      if (isDir(src)) walkInto(src, dest)
      else out.push(dest)
    }
    return out
  }
  const folderDest = join(installDir, tool.folderName || tool.id)
  for (const d of plannedDests(tool, installDir, source)) {
    if (d === folderDest) walkInto(source, d)
    else out.push(d)
  }
  return out
}

/** True when any folder between `root` (exclusive) and `p` is a link: deleting through it would hit the link's target. */
export function underLink(root: string, p: string): boolean {
  let d = dirname(p)
  while (isInsideDir(root, d)) {
    try {
      if (lstatSync(d).isSymbolicLink()) return true
    } catch {
      /* missing folder */
    }
    d = dirname(d)
  }
  return false
}

/** Every file at or below `dest` (not following links: a link is reported as itself). */
export function listFilesUnder(dest: string): string[] {
  let st
  try {
    st = lstatSync(dest)
  } catch {
    return []
  }
  if (st.isSymbolicLink() || st.isFile()) return [dest]
  if (!st.isDirectory()) return []
  const out: string[] = []
  const walk = (dir: string): void => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isSymbolicLink()) out.push(p)
      else if (e.isDirectory()) walk(p)
      else out.push(p)
    }
  }
  walk(dest)
  return out
}

/**
 * Absolute files an install wrote. Links (dev installs) and loader stubs are recorded as the
 * link/stub itself, never as the workspace files behind a link.
 */
export function collectInstalledFiles(dests: string[]): string[] {
  const out = new Set<string>()
  for (const d of dests) for (const f of listFilesUnder(d)) out.add(f)
  return [...out].sort()
}

/** Folder a tool's content hash is computed from: its workspace/folder-source directory. Null for downloads. */
export function sourceHashDir(tool: ToolManifest): string | null {
  const dir = tool._toolDir
  if (!dir || (tool._sourceType !== 'workspace' && tool._sourceType !== 'folder')) return null
  try {
    return existsSync(dir) && statSync(dir).isDirectory() ? dir : null
  } catch {
    return null
  }
}

const hashCache = new Map<string, { at: number; hash: string }>()

/** hashToolDir of the tool's source folder; cached briefly so a status refresh hashes each folder once. */
export function currentSourceHash(tool: ToolManifest, ttlMs = 5000): string | null {
  const dir = sourceHashDir(tool)
  if (!dir) return null
  const hit = hashCache.get(dir)
  if (hit && Date.now() - hit.at < ttlMs) return hit.hash
  const hash = hashToolDir(dir)
  hashCache.set(dir, { at: Date.now(), hash })
  return hash
}

export function clearSourceHashCache(): void {
  hashCache.clear()
}

/** True when `p` is strictly inside folder `root`. */
export function isInsideDir(root: string, p: string): boolean {
  const rel = relative(root, p)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * Recorded files that a new install no longer has, limited to files inside the recorded
 * install folder (a damaged ledger can never point deletion elsewhere).
 */
export function staleFiles(previous: { installPath?: string; files?: string[] } | undefined, next: string[]): string[] {
  if (!previous?.installPath || !previous.files) return []
  const norm = (f: string): string => (process.platform === 'win32' ? f.toLowerCase() : f)
  const keep = new Set(next.map(norm))
  const keepPrefixes = next.map((f) => norm(f) + sep)
  return previous.files.filter((f) => {
    if (!isInsideDir(previous.installPath!, f)) return false
    if (keep.has(norm(f))) return false
    // An earlier live link recorded a folder; the new copy now has files inside it.
    if (keepPrefixes.some((p) => p.startsWith(norm(f) + sep))) return false
    // The old file now sits behind a link to the workspace: it is the source, not an installed copy.
    return !underLink(previous.installPath!, f)
  })
}

/** Folders left empty by removing `files`, deepest first, never `root` or above. */
export function emptiedDirs(root: string, files: string[]): string[] {
  const dirs = new Set<string>()
  for (const f of files) {
    let d = dirname(f)
    while (isInsideDir(root, d)) {
      dirs.add(d)
      d = dirname(d)
    }
  }
  return [...dirs].sort((a, b) => b.length - a.length)
}
