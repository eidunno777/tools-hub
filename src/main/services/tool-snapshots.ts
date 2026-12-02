import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'fs'
import { dirname, join } from 'path'
import { copyToolDir, hashToolDir, listToolFiles, loadToolIgnore } from './tool-files'

/**
 * Undo snapshots for tools: before an AI (MCP `update_tool`) or a drop-back replaces files, the tool
 * folder is copied to <userData>/snapshots/<toolId>/<timestamp>. The newest MAX_SNAPSHOTS are kept.
 * `revertTool` puts the latest snapshot back; it snapshots the current state first, so a revert can
 * itself be reverted.
 *
 * Only files the hub manages are copied and restored (the same rules as publishing: no node_modules,
 * .env, ...). Ignored files in the live tool folder are never deleted by a revert.
 *
 * Pure Node (no electron): pass `userDataDir` (app.getPath('userData') in the app, the same folder
 * through TOOLS_HUB_USER_DATA in the MCP server, a temp folder in tests).
 */

export const MAX_SNAPSHOTS = 5
const SNAPSHOT_DIR = 'snapshots'

export interface SnapshotInfo {
  /** Folder name, sortable by time (e.g. 20261202T181500123Z). */
  id: string
  /** ISO time the snapshot was taken. */
  createdAt: string
  dir: string
  fileCount: number
}

export interface SnapshotOptions {
  /** Keep this many snapshots per tool. Defaults to MAX_SNAPSHOTS. */
  max?: number
}

function toolSnapshotsDir(userDataDir: string, toolId: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(toolId) || toolId.includes('..')) throw new Error(`Invalid tool id "${toolId}".`)
  return join(userDataDir, SNAPSHOT_DIR, toolId)
}

function stamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace('.', '')
}

function parseStamp(id: string): string {
  const m = id.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/)
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z` : ''
}

/** Snapshots of a tool, newest first. */
export function listSnapshots(toolId: string, userDataDir: string): SnapshotInfo[] {
  const base = toolSnapshotsDir(userDataDir, toolId)
  if (!existsSync(base)) return []
  return readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory() && parseStamp(e.name))
    .map((e) => e.name)
    .sort()
    .reverse()
    .map((id) => {
      const dir = join(base, id)
      return { id, createdAt: parseStamp(id), dir, fileCount: listToolFiles(dir, loadToolIgnore(dir)).length }
    })
}

function prune(base: string, max: number): void {
  const ids = readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory() && parseStamp(e.name))
    .map((e) => e.name)
    .sort()
  for (const id of ids.slice(0, Math.max(0, ids.length - max))) rmSync(join(base, id), { recursive: true, force: true })
}

/**
 * Copy the tool folder into a new snapshot and prune old ones. When the folder is identical to the
 * newest snapshot nothing is copied and that snapshot is returned (so repeated no-op updates do not
 * push real history out).
 */
export function snapshotTool(toolId: string, toolDir: string, userDataDir: string, opts: SnapshotOptions = {}): SnapshotInfo {
  const base = toolSnapshotsDir(userDataDir, toolId)
  const latest = listSnapshots(toolId, userDataDir)[0]
  if (latest && hashToolDir(latest.dir, loadToolIgnore(latest.dir)) === hashToolDir(toolDir)) return latest

  mkdirSync(base, { recursive: true })
  let ms = Date.now()
  while (existsSync(join(base, stamp(ms)))) ms++
  const id = stamp(ms)
  const dir = join(base, id)
  // Build next to the final name and rename, so a crash never leaves a half-copied snapshot that looks real.
  const tmp = mkdtempSync(join(base, '.tmp-'))
  try {
    const fileCount = copyToolDir(toolDir, tmp)
    renameSync(tmp, dir)
    prune(base, opts.max ?? MAX_SNAPSHOTS)
    return { id, createdAt: parseStamp(id), dir, fileCount }
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true })
    throw err
  }
}

export type RevertResult =
  | { ok: true; restoredFrom: SnapshotInfo; /** Snapshot of the state that was replaced (revert again to undo). */ previous: SnapshotInfo; written: number; removed: number }
  | { ok: false; error: string }

/**
 * Restore the newest snapshot that differs from the current folder. The current state is snapshotted
 * first, so calling revertTool again swaps back.
 */
export function revertTool(toolId: string, toolDir: string, userDataDir: string, opts: SnapshotOptions = {}): RevertResult {
  const snapshots = listSnapshots(toolId, userDataDir)
  if (snapshots.length === 0) return { ok: false, error: `There is no earlier version of "${toolId}" to go back to.` }
  if (!existsSync(toolDir)) return { ok: false, error: 'The tool folder no longer exists.' }

  const currentHash = hashToolDir(toolDir)
  const target = snapshots.find((s) => hashToolDir(s.dir, loadToolIgnore(s.dir)) !== currentHash)
  if (!target) return { ok: false, error: `"${toolId}" already matches its latest snapshot; there is nothing to revert.` }

  let previous: SnapshotInfo
  try {
    previous = snapshotTool(toolId, toolDir, userDataDir, opts)
  } catch (err) {
    return { ok: false, error: `Could not snapshot the current state, so nothing was changed: ${(err as Error).message}` }
  }

  const wanted = listToolFiles(target.dir, loadToolIgnore(target.dir))
  const keep = new Set(wanted)
  let written = 0
  let removed = 0
  try {
    for (const rel of wanted) {
      const to = join(toolDir, ...rel.split('/'))
      mkdirSync(dirname(to), { recursive: true })
      copyFileSync(join(target.dir, ...rel.split('/')), to)
      written++
    }
    // Files that were added after the snapshot go away; ignored files (.env, node_modules...) are never listed, so they stay.
    for (const rel of listToolFiles(toolDir)) {
      if (keep.has(rel)) continue
      rmSync(join(toolDir, ...rel.split('/')), { force: true })
      removed++
    }
  } catch (err) {
    return { ok: false, error: `Revert stopped part-way (${(err as Error).message}). Run it again, or restore from ${previous.dir}.` }
  }
  return { ok: true, restoredFrom: target, previous, written, removed }
}
