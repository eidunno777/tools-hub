import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'fs'
import { basename, dirname, extname, join, resolve } from 'path'
import type { ToolManifest } from '../../shared/types'
import { bumpSemver, compareSemver, type BumpKind } from '../../shared/semver'
import {
  buildManifestForKind,
  buildStarterFiles,
  getKind,
  toKebab,
} from '../../shared/tool-kinds'
import { copyToolDir, hashToolDir, listToolFiles, normalizeLineEndings } from './tool-files'
import { getPublishRecord, savePublishRecord } from './publish-state'
import { validateManifest } from './catalog-scanner'
import { sameAuthor, sharedCopyAuthor } from './shared-author'

/**
 * Tool authoring: create from a template, validate, publish to a shared
 * folder, and pull a teammate's newer version back. Pure Node (no electron)
 * so the MCP server can use it too.
 */

export const MANIFEST_FILE = 'tool.manifest.json'
const LOCK_STALE_MS = 10 * 60 * 1000

export interface AuthoringContext {
  /** Where publish records live (Electron userData). */
  stateDir: string
  /** Author name stamped into manifests. */
  authorName: string
}

export type Result<T> = ({ ok: true } & T) | { ok: false; code: string; error: string; details?: string[] }

function fail(code: string, error: string, details?: string[]): { ok: false; code: string; error: string; details?: string[] } {
  return { ok: false, code, error, details }
}

// ─── Manifest IO ─────────────────────────────────────────────────────────────

export function readRawManifest(toolDir: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(join(toolDir, MANIFEST_FILE), 'utf-8')) as Record<string, unknown>
  } catch {
    return null
  }
}

export function writeRawManifest(toolDir: string, manifest: Record<string, unknown>): void {
  writeFileSync(join(toolDir, MANIFEST_FILE), JSON.stringify(manifest, null, 2) + '\n')
}

function sanitizeFolderName(name: string): string {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').trim()
}

// ─── Create ──────────────────────────────────────────────────────────────────

export interface CreateToolSpec {
  kindKey: string
  name: string
  id?: string
  description?: string
  /** Write the kind's starter payload files. Default true; false creates a manifest-only scaffold. */
  starter?: boolean
}

export interface CreateToolOk {
  toolDir: string
  manifest: ToolManifest
  files: string[]
  howToTest: string
  binary: boolean
}

/** All tool ids already present in a folder (depth 1-2), to prevent duplicates. */
export function existingToolIds(root: string): Set<string> {
  const ids = new Set<string>()
  walkToolDirs(root, (_dir, m) => {
    if (typeof m.id === 'string') ids.add(m.id)
  })
  return ids
}

/** Folder of the tool with this id under `root` (depth 1-2), or null. */
export function findToolDirById(root: string, id: string): string | null {
  let found: string | null = null
  walkToolDirs(root, (dir, m) => {
    if (!found && m.id === id) found = dir
  })
  return found
}

function walkToolDirs(root: string, onTool: (dir: string, manifest: Record<string, unknown>) => void): void {
  const visit = (dir: string, depth: number): void => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    const m = readRawManifest(dir)
    if (m && typeof m.id === 'string') {
      onTool(dir, m)
      return
    }
    if (depth >= 2) return
    for (const e of entries) {
      if (e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('_') && e.name !== 'node_modules') {
        visit(join(dir, e.name), depth + 1)
      }
    }
  }
  visit(root, 0)
}

export function createTool(
  ctx: AuthoringContext,
  workspacePath: string,
  spec: CreateToolSpec
): Result<CreateToolOk> {
  if (!workspacePath) return fail('no_workspace', 'No workspace folder is set. Choose one in Settings.')
  const kind = getKind(spec.kindKey)
  if (!kind) return fail('unknown_kind', `Unknown tool kind "${spec.kindKey}".`)

  const name = spec.name.trim()
  if (!name) return fail('invalid_name', 'Give the tool a name.')
  const id = spec.id?.trim() || toKebab(name)
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) {
    return fail('invalid_id', 'The id must be lowercase letters, numbers and dashes (e.g. "my-tool").')
  }

  const folder = sanitizeFolderName(name) || id
  const toolDir = join(workspacePath, folder)
  if (existsSync(toolDir)) return fail('exists', `A folder named "${folder}" already exists in the workspace.`)
  if (existingToolIds(workspacePath).has(id)) {
    return fail('duplicate_id', `A tool with id "${id}" already exists in the workspace.`)
  }

  const kspec = {
    id,
    name,
    description: spec.description?.trim() || (kind.hostId === 'os' ? `${name}.` : `${name} for ${kind.hostLabel}.`),
    author: ctx.authorName || 'Unknown',
  }
  const manifest = buildManifestForKind(kind, kspec)
  const starters = spec.starter === false ? [] : buildStarterFiles(kind, kspec)

  try {
    mkdirSync(toolDir, { recursive: true })
    for (const f of starters) {
      const to = join(toolDir, ...f.path.split('/'))
      mkdirSync(dirname(to), { recursive: true })
      writeFileSync(to, normalizeLineEndings(f.path, Buffer.from(f.content, 'utf-8')))
    }
    writeRawManifest(toolDir, manifest as unknown as Record<string, unknown>)
  } catch (err) {
    rmSync(toolDir, { recursive: true, force: true })
    return fail('write_failed', `Could not write the tool: ${(err as Error).message}`)
  }

  return {
    ok: true,
    toolDir,
    manifest,
    files: [MANIFEST_FILE, ...starters.map((s) => s.path)],
    howToTest: kind.howToTest,
    binary: !!kind.binary,
  }
}

// ─── Validate + autofill ─────────────────────────────────────────────────────

/**
 * Fill the fields authors most often get wrong: `fileName`, `folderName` and
 * `installDetection.relativePath`, derived from what is actually in the folder.
 * Returns a human-readable list of what changed.
 */
export function autofillManifest(manifest: Record<string, unknown>, toolDir: string): string[] {
  const changes: string[] = []
  const files = listToolFiles(toolDir).filter((f) => f !== MANIFEST_FILE)
  const det = (manifest.installDetection as Record<string, unknown> | undefined) ?? undefined

  const fileName = typeof manifest.fileName === 'string' ? manifest.fileName : undefined
  if (fileName && !files.includes(fileName)) {
    const ext = extname(fileName).toLowerCase()
    const sameExt = files.filter((f) => !f.includes('/') && extname(f).toLowerCase() === ext)
    if (sameExt.length === 1) {
      manifest.fileName = sameExt[0]
      changes.push(`fileName -> ${sameExt[0]}`)
    }
  }

  if (det) {
    const current = typeof manifest.fileName === 'string' ? manifest.fileName : undefined
    const folderName = typeof manifest.folderName === 'string' ? manifest.folderName : undefined
    const rel = typeof det.relativePath === 'string' ? det.relativePath : undefined
    if (det.method === 'file_exists' && current) {
      const dirPrefix = rel && rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : ''
      const wanted = dirPrefix + current
      if (!rel || (basename(rel) !== current && extname(rel).toLowerCase() === extname(current).toLowerCase())) {
        det.relativePath = wanted
        changes.push(`installDetection.relativePath -> ${wanted}`)
      }
    } else if (det.method === 'folder_exists' && folderName && !rel) {
      det.relativePath = folderName
      changes.push(`installDetection.relativePath -> ${folderName}`)
    }
  }
  return changes
}

export interface ValidationReport {
  errors: string[]
  warnings: string[]
}

export function validateToolDir(toolDir: string): ValidationReport {
  const errors: string[] = []
  const warnings: string[] = []
  const raw = readRawManifest(toolDir)
  if (!raw) {
    errors.push(`${MANIFEST_FILE} is missing or not valid JSON.`)
    return { errors, warnings }
  }
  errors.push(...validateManifest(raw))

  const files = listToolFiles(toolDir).filter((f) => f !== MANIFEST_FILE)
  if (files.length === 0 && !raw.platformInstaller && !raw.files) {
    warnings.push('The tool folder has no files besides the manifest.')
  }
  if (typeof raw.fileName === 'string' && !files.includes(raw.fileName)) {
    warnings.push(`fileName "${raw.fileName}" was not found in the folder.`)
  }
  return { errors, warnings }
}

// ─── Publish ─────────────────────────────────────────────────────────────────

export interface PublishOptions {
  /** Workspace tool folder. */
  toolDir: string
  /** Shared folder (source root) to publish into. */
  targetDir: string
  targetSourceId: string
  bump: BumpKind
  /** Overwrite even if the shared copy has a newer version. */
  force?: boolean
}

export interface PublishOk {
  version: string
  previousVersion: string
  targetPath: string
  fileCount: number
  autofilled: string[]
}

/** Subfolder of the team library a tool belongs in, following its existing layout (Ae, C4D, OS, ...). */
export function categoryFolder(targetDir: string, category: unknown): string {
  const cat = typeof category === 'string' ? category.trim() : ''
  if (!cat || cat.startsWith('.') || /[\\/:*?"<>|]/.test(cat)) return targetDir
  try {
    const hit = readdirSync(targetDir, { withFileTypes: true }).find(
      (e) => e.isDirectory() && e.name.toLowerCase() === cat.toLowerCase() && !existsSync(join(targetDir, e.name, MANIFEST_FILE))
    )
    if (hit) return join(targetDir, hit.name)
  } catch {
    /* fall through to a new folder */
  }
  return join(targetDir, cat.charAt(0).toUpperCase() + cat.slice(1))
}

function lockPathFor(targetDir: string, folder: string): string {
  return join(targetDir, `.${folder}.publish.lock`)
}

function acquireLock(lockPath: string): string | null {
  try {
    if (existsSync(lockPath)) {
      const age = Date.now() - statSync(lockPath).mtimeMs
      if (age < LOCK_STALE_MS) {
        let who = 'someone'
        try {
          who = (JSON.parse(readFileSync(lockPath, 'utf-8')) as { by?: string }).by ?? who
        } catch {
          /* ignore unreadable lock content */
        }
        return `${who} is publishing this tool right now. Try again in a minute.`
      }
      rmSync(lockPath, { force: true })
    }
    writeFileSync(lockPath, JSON.stringify({ by: process.env.USERNAME || process.env.USER || 'unknown', at: new Date().toISOString() }), {
      flag: 'wx',
    })
    return null
  } catch (err) {
    return `Could not lock the team library: ${(err as Error).message}`
  }
}

/** Replace `dest` with the contents of `tmp` using renames only (no half-written tool is ever visible). */
function swapInto(tmp: string, dest: string): void {
  const old = join(dirname(dest), `.${basename(dest)}.publish-old-${process.pid}`)
  const hadDest = existsSync(dest)
  if (hadDest) renameSync(dest, old)
  try {
    renameSync(tmp, dest)
  } catch (err) {
    if (hadDest) renameSync(old, dest)
    throw err
  }
  if (hadDest) rmSync(old, { recursive: true, force: true })
}

export function publishTool(ctx: AuthoringContext, opts: PublishOptions): Result<PublishOk> {
  const { toolDir, targetDir, targetSourceId } = opts
  const raw = readRawManifest(toolDir)
  if (!raw) return fail('no_manifest', `${MANIFEST_FILE} is missing or not valid JSON.`)
  if (!existsSync(targetDir)) {
    return fail('target_missing', `The team library is not available: ${targetDir}`)
  }
  const toolId = String(raw.id ?? '')
  const folder = basename(toolDir)

  const record = getPublishRecord(ctx.stateDir, toolId)
  const recorded = record && record.targetSourceId === targetSourceId ? record.targetPath : null
  // Keep a copy that already lives in a subfolder where it is. New publishes, and copies a
  // previous version dropped loose at the top level, go in the tool's category folder (Ae, C4D, ...).
  const dest = recorded && resolve(dirname(recorded)) !== resolve(targetDir) ? recorded : join(categoryFolder(targetDir, raw.category), folder)
  const legacy = recorded && resolve(recorded) !== resolve(dest) && resolve(dirname(recorded)) === resolve(targetDir) && existsSync(recorded) ? recorded : null

  // Conflict guard: a teammate may have published a newer version.
  const currentVersion = String(raw.version ?? '0.0.0')
  const existing = existsSync(dest) ? dest : legacy
  if (existing) {
    const theirs = readRawManifest(existing)
    if (theirs && theirs.id && theirs.id !== toolId) {
      return fail('id_clash', `"${folder}" in the team library is a different tool (id "${String(theirs.id)}").`)
    }
    if (theirs && typeof theirs.version === 'string' && compareSemver(theirs.version, currentVersion) > 0 && !opts.force) {
      return fail(
        'newer_remote',
        `The shared copy is version ${theirs.version}, newer than yours (${currentVersion}). Pull it into your workspace first.`
      )
    }
    // Overwriting someone else's published tool (e.g. after editing a copy of it) must be deliberate.
    const owner = theirs ? sharedCopyAuthor(theirs) : ''
    if (owner && !sameAuthor(owner, ctx.authorName) && !record?.publishedHere && !opts.force) {
      return fail('other_author', `The shared copy was published by "${owner}", not you ("${ctx.authorName}"). Publishing replaces their version.`)
    }
  }

  const next = { ...raw }
  const autofilled = autofillManifest(next, toolDir)
  next.version = bumpSemver(currentVersion, opts.bump)
  next.publishedAt = new Date().toISOString()
  if (ctx.authorName) next.publishedBy = ctx.authorName
  // Runtime fields never belong on disk.
  for (const k of Object.keys(next)) if (k.startsWith('_') && !k.startsWith('//')) delete next[k]

  const errors = validateManifest(next)
  if (errors.length) return fail('invalid_manifest', 'The manifest has problems.', errors)

  const lockPath = lockPathFor(targetDir, folder)
  const lockErr = acquireLock(lockPath)
  if (lockErr) return fail('locked', lockErr)

  const original = JSON.stringify(raw, null, 2) + '\n'
  const tmp = join(targetDir, `.publish-tmp-${folder}-${process.pid}-${Date.now()}`)
  try {
    writeRawManifest(toolDir, next)
    const fileCount = copyToolDir(toolDir, tmp)
    mkdirSync(dirname(dest), { recursive: true })
    swapInto(tmp, dest)
    if (legacy) rmSync(legacy, { recursive: true, force: true })

    savePublishRecord(ctx.stateDir, {
      toolId,
      version: String(next.version),
      hash: hashToolDir(toolDir),
      targetSourceId,
      targetPath: dest,
      publishedAt: String(next.publishedAt),
      publishedHere: true,
    })
    return {
      ok: true,
      version: String(next.version),
      previousVersion: currentVersion,
      targetPath: dest,
      fileCount,
      autofilled,
    }
  } catch (err) {
    // Roll the workspace manifest back so a failed publish doesn't consume a version.
    try {
      writeFileSync(join(toolDir, MANIFEST_FILE), original)
    } catch {
      /* best effort */
    }
    rmSync(tmp, { recursive: true, force: true })
    return fail('publish_failed', `Publish failed: ${(err as Error).message}`)
  } finally {
    rmSync(lockPath, { force: true })
  }
}

// ─── Pull ────────────────────────────────────────────────────────────────────

/** Copy a published tool back over its workspace folder (used after a `newer_remote` conflict). */
export function pullTool(ctx: AuthoringContext, toolDir: string, sourceDir: string, targetSourceId: string): Result<{ version: string }> {
  const theirs = readRawManifest(sourceDir)
  if (!theirs) return fail('no_manifest', 'The shared copy has no readable manifest.')
  try {
    copyToolDir(sourceDir, toolDir)
    savePublishRecord(ctx.stateDir, {
      toolId: String(theirs.id),
      version: String(theirs.version),
      hash: hashToolDir(toolDir),
      targetSourceId,
      targetPath: sourceDir,
      publishedAt: String(theirs.publishedAt ?? new Date().toISOString()),
    })
    return { ok: true, version: String(theirs.version) }
  } catch (err) {
    return fail('pull_failed', `Pull failed: ${(err as Error).message}`)
  }
}

// ─── Diff ────────────────────────────────────────────────────────────────────

export interface ToolDiff {
  added: string[]
  removed: string[]
  modified: string[]
}

/** File-level diff between the workspace tool and its published copy. */
export function diffToolDirs(toolDir: string, publishedDir: string): ToolDiff {
  const mine = new Set(listToolFiles(toolDir))
  const theirs = new Set(existsSync(publishedDir) ? listToolFiles(publishedDir) : [])
  const added = [...mine].filter((f) => !theirs.has(f))
  const removed = [...theirs].filter((f) => !mine.has(f))
  const modified: string[] = []
  for (const f of mine) {
    if (!theirs.has(f)) continue
    try {
      const a = readFileSync(join(toolDir, ...f.split('/')))
      const b = readFileSync(join(publishedDir, ...f.split('/')))
      if (!a.equals(b)) modified.push(f)
    } catch {
      modified.push(f)
    }
  }
  return { added, removed, modified }
}
