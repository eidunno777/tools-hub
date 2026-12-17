import { lstatSync, readlinkSync } from 'fs'
import { dirname, isAbsolute, resolve } from 'path'
import type { ToolManifest } from '../../shared/types'
import { hostStrayDirs, toolHostTarget } from '../hosts/registry'
import { getLedgerEntries, normalizeLedgerPath, removeLedgerEntry, type LedgerEntry } from './install-ledger'
import { emptiedDirs, isInsideDir, plannedDests, underLink } from './install-files'
import { isLink, readStubTarget, removeLinkIfPresent } from './dev-link'
import { removeEmptyDirs, removePath } from './file-removal'

/**
 * Stray installs: copies and links an earlier hub version put in a folder the host never loads from
 * (see `HostAdapter.strayTargetDirs`). They never count as installed. Installing or uninstalling
 * the tool removes what the hub put there, and nothing else: a link or loader stub is deleted
 * without touching the workspace file it points at, and a file the hub did not record is left alone.
 */

export interface StrayInstall {
  dir: string
  /** Hub-owned paths found in `dir`. */
  paths: string[]
  /** Ledger entries recorded for `dir`. */
  entries: LedgerEntry[]
}

const present = (p: string): boolean => {
  try {
    lstatSync(p)
    return true
  } catch {
    return false
  }
}

const norm = normalizeLedgerPath

/** The workspace location a link or loader stub at `p` points at, or null if `p` is neither. */
function linkTarget(p: string): string | null {
  const stub = readStubTarget(p)
  if (stub) return stub
  if (!isLink(p)) return null
  try {
    const t = readlinkSync(p)
    return isAbsolute(t) ? t : resolve(dirname(p), t)
  } catch {
    return null
  }
}

function pointsIntoSource(p: string, tool: ToolManifest): boolean {
  const target = linkTarget(p)
  const root = tool._toolDir
  if (!target || !root) return false
  return norm(target) === norm(root) || isInsideDir(norm(root), norm(target))
}

/** What the hub left in the stray folders for this tool on one host install. */
export function findStrayInstalls(tool: ToolManifest, appPath?: string): StrayInstall[] {
  const ht = toolHostTarget(tool)
  if (!ht) return []
  const out: StrayInstall[] = []
  for (const dir of hostStrayDirs(ht.hostId, ht.target, appPath || undefined)) {
    const entries = getLedgerEntries(tool.id).filter((e) => e.hostId === ht.hostId && norm(e.installPath) === norm(dir))
    const owned = new Set<string>()
    for (const p of plannedDests(tool, dir, tool._toolDir)) {
      if (present(p) && (entries.length > 0 || pointsIntoSource(p, tool))) owned.add(p)
    }
    for (const e of entries) for (const f of e.files ?? []) if (present(f)) owned.add(f)
    if (owned.size > 0 || entries.length > 0) out.push({ dir, paths: [...owned], entries })
  }
  return out
}

/**
 * Remove the hub's copies and links from the stray folders and forget their ledger entries.
 * Returns the paths removed. Never throws: a stray that cannot be removed is reported in `failed`.
 */
export async function cleanupStrayInstalls(
  tool: ToolManifest,
  appPath?: string
): Promise<{ removed: string[]; failed: string[] }> {
  const removed: string[] = []
  const failed: string[] = []
  for (const stray of findStrayInstalls(tool, appPath)) {
    const gone: string[] = []
    for (const p of stray.paths) {
      if (!isInsideDir(stray.dir, p) || underLink(stray.dir, p) || !present(p)) continue
      const recorded = stray.entries.some((e) => (e.files ?? []).some((f) => norm(f) === norm(p)) && e.exact)
      try {
        if (linkTarget(p) !== null) removeLinkIfPresent(p)
        else if (recorded) await removePath(p)
        else continue
        gone.push(p)
      } catch {
        failed.push(p)
      }
    }
    removeEmptyDirs(emptiedDirs(stray.dir, gone))
    removed.push(...gone)
    const stuck = stray.paths.some((p) => failed.includes(p))
    if (!stuck) for (const e of stray.entries) removeLedgerEntry(tool.id, { hostId: e.hostId, installPath: e.installPath })
  }
  return { removed, failed }
}

/** One sentence for the install result, or undefined when there was nothing to clean up. */
export function strayNote(res: { removed: string[]; failed: string[] }): string | undefined {
  const parts: string[] = []
  if (res.removed.length > 0) {
    const dirs = [...new Set(res.removed.map((p) => dirname(p)))]
    parts.push(`Removed the old copy from ${dirs.join(', ')}, a folder the app does not load from.`)
  }
  if (res.failed.length > 0) parts.push(`Could not remove ${res.failed.join(', ')}; delete it by hand.`)
  return parts.length > 0 ? parts.join(' ') : undefined
}
