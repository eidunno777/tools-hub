import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

/**
 * Workspace tool ids the hub has already dealt with (`workspace-seen.json` in userData).
 * A workspace id missing from this list is "new" and gets installed automatically after a rescan,
 * so anything that adds tools to the library without meaning to install them (import) must mark
 * them seen first. Pure Node so it can be used from the MCP server process and unit tested.
 */

const FILE = 'workspace-seen.json'

export interface SeenRecord {
  path: string
  ids: string[]
}

export function readSeen(userDataDir: string): SeenRecord | null {
  try {
    const raw = JSON.parse(readFileSync(join(userDataDir, FILE), 'utf-8')) as { path?: string; ids?: string[] }
    return typeof raw.path === 'string' && Array.isArray(raw.ids) ? { path: raw.path, ids: raw.ids } : null
  } catch {
    return null
  }
}

export function writeSeen(userDataDir: string, path: string, ids: Iterable<string>): void {
  try {
    writeFileSync(join(userDataDir, FILE), JSON.stringify({ path, ids: [...new Set(ids)] }))
  } catch {
    /* worst case a tool is retried next launch */
  }
}

/**
 * Record ids as seen. Without a baseline for this workspace nothing is written: the first scan
 * baselines every tool it finds, and a partial list here would make all the others look new.
 */
export function markSeen(userDataDir: string, workspacePath: string, ids: string[]): void {
  if (!ids.length) return
  const seen = readSeen(userDataDir)
  if (!seen || seen.path !== workspacePath) return
  writeSeen(userDataDir, workspacePath, [...seen.ids, ...ids])
}

/** Ids not seen before. The very first scan for a workspace only records a baseline and returns []. */
export function unseenIds(userDataDir: string, workspacePath: string, ids: string[]): string[] {
  const seen = readSeen(userDataDir)
  if (!seen || seen.path !== workspacePath) {
    writeSeen(userDataDir, workspacePath, ids)
    return []
  }
  const known = new Set(seen.ids)
  return ids.filter((id) => !known.has(id))
}

export function forgetSeen(userDataDir: string, id: string): void {
  const seen = readSeen(userDataDir)
  if (seen) writeSeen(userDataDir, seen.path, seen.ids.filter((x) => x !== id))
}
