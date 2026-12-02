import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { dirname, isAbsolute, join, relative } from 'path'
import type { ToolManifest } from '../../shared/types'
import type { EditContextFile } from '../../shared/authoring-types'
import { loadToolIgnore, listToolFiles } from './tool-files'
import { MANIFEST_FILE, readRawManifest, type Result } from './tool-publisher'
import { validateManifest } from './catalog-scanner'

/**
 * Changing an existing tool: read its files for an edit prompt, and apply a set of
 * replacement files in place. Used by "Edit with AI" (drop-back and MCP `update_tool`).
 * Pure Node (no electron) so the MCP server can use it too.
 */

const MAX_EDIT_FILES = 300

function fail(code: string, error: string, details?: string[]): { ok: false; code: string; error: string; details?: string[] } {
  return { ok: false, code, error, details }
}

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return !!rel && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Files of a tool for the edit prompt: manifest first, text inlined when it is small enough. */
export function readEditFiles(toolDir: string, maxFileBytes: number): EditContextFile[] {
  const rels = listToolFiles(toolDir).slice(0, MAX_EDIT_FILES)
  rels.sort((a, b) => Number(b === MANIFEST_FILE) - Number(a === MANIFEST_FILE) || a.localeCompare(b))
  return rels.map((path) => {
    const abs = join(toolDir, ...path.split('/'))
    let size = 0
    try {
      size = statSync(abs).size
    } catch {
      return { path, size }
    }
    if (size > maxFileBytes) return { path, size }
    try {
      const data = readFileSync(abs)
      return data.includes(0) ? { path, size } : { path, size, text: data.toString('utf-8') }
    } catch {
      return { path, size }
    }
  })
}

export interface IncomingFile {
  /** Path inside the tool folder, forward slashes. */
  rel: string
  read: () => Buffer
}

export interface PlannedWrite {
  rel: string
  data: Buffer
}

export interface UpdatePlan {
  /** Only files that differ from what is on disk. */
  writes: PlannedWrite[]
  /** Incoming files identical to what is already there. */
  unchanged: number
  /** Incoming paths dropped because the hub never stores them (node_modules, .env, ...). */
  skipped: string[]
}

/** Manifest as it will be stored: the tool keeps its id and version (and hub-filled publish fields). */
export function mergeManifestForUpdate(existing: Record<string, unknown>, incoming: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...incoming, id: existing.id, version: existing.version }
  for (const k of ['publishedAt', 'publishedBy']) {
    if (existing[k] === undefined) delete merged[k]
    else merged[k] = existing[k]
  }
  for (const k of Object.keys(merged)) if (k.startsWith('_') && !k.startsWith('//')) delete merged[k]
  return merged
}

function manifestBuffer(m: Record<string, unknown>): Buffer {
  return Buffer.from(JSON.stringify(m, null, 2) + '\n')
}

/** Work out what applying `incoming` over `toolDir` would change, without touching disk. Validates the resulting manifest. */
export function planToolUpdate(toolDir: string, incoming: IncomingFile[]): Result<UpdatePlan> {
  const existing = readRawManifest(toolDir)
  if (!existing) return fail('no_manifest', 'The tool has no readable manifest.')
  const ignore = loadToolIgnore(toolDir)

  const writes: PlannedWrite[] = []
  const skipped: string[] = []
  let unchanged = 0
  const seen = new Set<string>()

  for (const f of incoming) {
    const rel = f.rel.replace(/\\/g, '/').replace(/^\/+/, '')
    const target = join(toolDir, ...rel.split('/'))
    if (!rel || rel.split('/').some((s) => s === '..' || s === '') || /^[a-zA-Z]:/.test(rel) || !isInside(target, toolDir)) {
      return fail('bad_path', `"${f.rel}" is outside the tool folder.`)
    }
    if (seen.has(rel)) continue
    seen.add(rel)
    if (rel !== MANIFEST_FILE && ignore.ignores(rel, false)) {
      skipped.push(rel)
      continue
    }

    let data = f.read()
    if (rel === MANIFEST_FILE) {
      let parsed: unknown
      try {
        parsed = JSON.parse(data.toString('utf-8'))
      } catch {
        return fail('invalid_manifest', 'tool.manifest.json is not valid JSON.')
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fail('invalid_manifest', 'tool.manifest.json must be a JSON object.')
      const merged = mergeManifestForUpdate(existing, parsed as Record<string, unknown>)
      const errors = validateManifest(merged)
      if (errors.length) return fail('invalid_manifest', 'The updated manifest is not valid, so nothing was changed.', errors)
      data = manifestBuffer(merged)
    }

    let same = false
    try {
      same = existsSync(target) && readFileSync(target).equals(data)
    } catch {
      same = false
    }
    if (same) unchanged++
    else writes.push({ rel, data })
  }
  return { ok: true, writes, unchanged, skipped }
}

/**
 * Write planned files into the tool folder. Each file is swapped in with a rename, the manifest goes
 * last, and everything is rolled back if any write fails. Files not in the plan are left alone, so
 * ignored files (.env, node_modules, .hubignore) and anything the AI did not return survive.
 */
export function applyToolUpdate(toolDir: string, writes: PlannedWrite[]): Result<{ changed: number; manifest: ToolManifest }> {
  const ordered = [...writes].sort((a, b) => Number(a.rel === MANIFEST_FILE) - Number(b.rel === MANIFEST_FILE))
  const undo: Array<() => void> = []
  try {
    for (const w of ordered) {
      const to = join(toolDir, ...w.rel.split('/'))
      const hadFile = existsSync(to)
      const before = hadFile ? readFileSync(to) : null
      const createdDirs = !existsSync(dirname(to))
      mkdirSync(dirname(to), { recursive: true })
      const tmp = `${to}.hub-tmp-${process.pid}`
      try {
        writeFileSync(tmp, w.data)
        renameSync(tmp, to)
      } catch (err) {
        rmSync(tmp, { force: true })
        throw err
      }
      undo.push(() => {
        if (before) writeFileSync(to, before)
        else {
          rmSync(to, { force: true })
          if (createdDirs) rmSync(dirname(to), { recursive: true, force: true })
        }
      })
    }
  } catch (err) {
    for (const u of undo.reverse()) {
      try {
        u()
      } catch {
        /* best effort */
      }
    }
    return fail('write_failed', `Could not update the tool: ${(err as Error).message}`)
  }
  const manifest = readRawManifest(toolDir)
  return { ok: true, changed: writes.length, manifest: manifest as unknown as ToolManifest }
}

/** Plan and apply in one go. */
export function updateToolFiles(toolDir: string, incoming: IncomingFile[]): Result<{ changed: number; skipped: string[]; manifest: ToolManifest }> {
  const plan = planToolUpdate(toolDir, incoming)
  if (!plan.ok) return plan
  if (plan.writes.length === 0) {
    return { ok: true, changed: 0, skipped: plan.skipped, manifest: readRawManifest(toolDir) as unknown as ToolManifest }
  }
  const res = applyToolUpdate(toolDir, plan.writes)
  return res.ok ? { ...res, skipped: plan.skipped } : res
}
