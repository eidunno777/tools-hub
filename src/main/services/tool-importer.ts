import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  appendFileSync,
  openSync,
  readSync,
  closeSync,
} from 'fs'
import type { IncomingFile } from './tool-update'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'path'
import AdmZip from 'adm-zip'
import type { ToolManifest } from '../../shared/types'
import type {
  ImportAnalysis,
  InferredManifest,
  ManifestOverrides,
  UnmanagedItem,
} from '../../shared/authoring-types'
import { toKebab } from '../../shared/tool-kinds'
import {
  DEFAULT_IGNORES,
  copyToolDir,
  createIgnoreMatcher,
  listToolFiles,
  loadToolIgnore,
  parseIgnoreFile,
  type IgnoreMatcher,
} from './tool-files'
import { planToolUpdate, updateToolFiles } from './tool-update'
import { inferTool, invalidKeysFromErrors, repairManifest } from './tool-inferrer'
import {
  MANIFEST_FILE,
  readRawManifest,
  writeRawManifest,
  type AuthoringContext,
  type Result,
} from './tool-publisher'
import { validateManifest } from './catalog-scanner'

/**
 * Bring-your-own-tools: analyse a dropped folder / file / zip, copy it into the
 * workspace (or a chosen folder) and write a manifest, or generate a manifest
 * in place for tools already sitting in a shared folder. Pure Node.
 */

const MAX_READ_BYTES = 64 * 1024
const MAX_FILES = 600
const MAX_DEPTH = 4
const MAX_ZIP_BYTES = 1024 * 1024 * 1024
const HUBIGNORE = '.hubignore'

/** Single files we are willing to treat as a tool when found loose in a folder. */
const LOOSE_EXTS = new Set([
  '.jsx', '.jsxbin', '.ffx', '.aep', '.mogrt', '.aex', '.pyp', '.hda', '.otl',
  '.unitypackage', '.tox', '.atn', '.abr', '.pat', '.zxp',
])

const SKIP_DIR_NAMES = new Set(['node_modules', '.git', '_archive', '_ai-context', 'hosts'])

function fail(code: string, error: string, details?: string[]): { ok: false; code: string; error: string; details?: string[] } {
  return { ok: false, code, error, details }
}

function sanitizeFolderName(name: string): string {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').trim()
}

function readHead(abs: string): string | null {
  let fd: number | null = null
  try {
    fd = openSync(abs, 'r')
    const buf = Buffer.alloc(MAX_READ_BYTES)
    const n = readSync(fd, buf, 0, MAX_READ_BYTES, 0)
    const slice = buf.subarray(0, n)
    if (slice.includes(0)) return null
    return slice.toString('utf-8')
  } catch {
    return null
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

function isInside(child: string, parent: string): boolean {
  const rel = relative(resolve(parent), resolve(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function uniqueDir(parent: string, name: string): string {
  let candidate = join(parent, name)
  for (let i = 2; existsSync(candidate) && i < 1000; i++) candidate = join(parent, `${name} (${i})`)
  return candidate
}

/** Non-ignored files below `dir`, bounded so a huge bundle cannot stall a scan. */
function collectFiles(dir: string, matcher: IgnoreMatcher = loadToolIgnore(dir)): string[] {
  const out: string[] = []
  const walk = (abs: string, rel: string, depth: number): void => {
    if (out.length >= MAX_FILES || depth > MAX_DEPTH) return
    let entries
    try {
      entries = readdirSync(abs, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (out.length >= MAX_FILES) return
      const childRel = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (!matcher.ignores(childRel, true)) walk(join(abs, e.name), childRel, depth + 1)
      } else if (e.isFile() && !matcher.ignores(childRel, false)) {
        out.push(childRel)
      }
    }
  }
  walk(dir, '', 0)
  return out.sort()
}

// ─── Analysis ────────────────────────────────────────────────────────────────

/** A tool already in the workspace, so a matching drop can update it instead of being rejected as a duplicate. */
export interface WorkspaceToolRef {
  id: string
  name: string
  dir: string
}

export interface ImportContext {
  author: string
  existingIds: Set<string>
  workspaceTools?: WorkspaceToolRef[]
}

// ─── Updating an existing tool ───────────────────────────────────────────────

/** Files of `toolDir` a loose file could replace: same name, anywhere in the tool (never the manifest). */
function looseTargets(toolDir: string, file: string): string[] {
  const base = basename(file)
  return listToolFiles(toolDir).filter((rel) => rel !== MANIFEST_FILE && basename(rel) === base)
}

function zipManifest(zipPath: string): Record<string, unknown> | null {
  try {
    const listing = listZip(new AdmZip(zipPath))
    if ('error' in listing) return null
    const entry = listing.entries.get(MANIFEST_FILE)
    return entry ? (JSON.parse(entry.getData().toString('utf-8')) as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** What a dropped folder, zip or loose file would write into `toolDir`. */
function incomingFromPath(src: string, toolDir: string): Result<{ files: IncomingFile[] }> {
  let st
  try {
    st = statSync(src)
  } catch {
    return fail('not_found', `Cannot read ${src}`)
  }
  if (st.isDirectory()) {
    if (isInside(src, toolDir) || isInside(toolDir, src)) return fail('already_there', 'That folder is the tool itself.')
    return { ok: true, files: listToolFiles(src).map((rel) => ({ rel, read: () => readFileSync(join(src, ...rel.split('/'))) })) }
  }
  if (extname(src).toLowerCase() === '.zip') {
    let zip: AdmZip
    try {
      zip = new AdmZip(src)
    } catch {
      return fail('bad_zip', 'That zip file could not be opened.')
    }
    const listing = listZip(zip)
    if ('error' in listing) return fail('zip_too_large', listing.error)
    return { ok: true, files: listing.files.map((rel) => ({ rel, read: () => listing.entries.get(rel)!.getData() })) }
  }
  const targets = looseTargets(toolDir, src)
  if (targets.length !== 1) {
    return fail('no_match', targets.length ? `Several files in the tool are named "${basename(src)}".` : `The tool has no file named "${basename(src)}".`)
  }
  return { ok: true, files: [{ rel: targets[0], read: () => readFileSync(src) }] }
}

type UpdateMatch = Pick<ImportAnalysis, 'updatesToolId' | 'updatesToolName' | 'changedFiles'>

/** Does this drop belong to a tool already in the workspace? Folders and zips match by manifest id, loose files by file name. */
function detectUpdate(ctx: ImportContext, src: string, kind: 'folder' | 'zip' | 'file', manifestId?: string): UpdateMatch {
  const tools = ctx.workspaceTools
  if (!tools?.length) return {}
  let tool: WorkspaceToolRef | undefined
  if (kind === 'file') {
    const hits = tools.flatMap((t) =>
      looseTargets(t.dir, src)
        .filter((rel) => resolve(join(t.dir, ...rel.split('/'))) !== resolve(src))
        .map(() => t)
    )
    tool = hits.length === 1 ? hits[0] : undefined
  } else if (manifestId) {
    tool = tools.find((t) => t.id === manifestId)
    if (tool && kind === 'folder' && (isInside(src, tool.dir) || isInside(tool.dir, src))) tool = undefined
  }
  if (!tool) return {}
  const incoming = incomingFromPath(src, tool.dir)
  const plan = incoming.ok ? planToolUpdate(tool.dir, incoming.files) : null
  return { updatesToolId: tool.id, updatesToolName: tool.name, changedFiles: plan?.ok ? plan.writes.length : undefined }
}

/**
 * Update an existing workspace tool from a dropped folder, zip or loose file. The tool keeps its id and
 * version; files that are not in the drop stay as they are.
 */
export function replaceToolFiles(opts: { path: string; toolDir: string }): Result<{ toolDir: string; manifest: ToolManifest; changed: number }> {
  const existing = readRawManifest(opts.toolDir)
  if (!existing) return fail('no_manifest', 'The tool has no readable manifest.')
  const incoming = incomingFromPath(opts.path, opts.toolDir)
  if (!incoming.ok) return incoming

  const droppedManifest = incoming.files.find((f) => f.rel === MANIFEST_FILE)
  if (droppedManifest) {
    try {
      const theirs = JSON.parse(droppedManifest.read().toString('utf-8')) as { id?: unknown }
      if (theirs.id !== existing.id) return fail('id_mismatch', `That looks like a different tool (id "${String(theirs.id)}", expected "${String(existing.id)}").`)
    } catch {
      return fail('invalid_manifest', 'tool.manifest.json in the drop is not valid JSON.')
    }
  }

  const res = updateToolFiles(opts.toolDir, incoming.files)
  if (!res.ok) return res
  return { ok: true, toolDir: opts.toolDir, manifest: res.manifest, changed: res.changed }
}

function inferFolder(dir: string, ctx: ImportContext, forceKindKey?: string): { draft: InferredManifest; fileCount: number } {
  const files = collectFiles(dir)
  const draft = inferTool({
    name: basename(dir),
    files,
    read: (rel) => readHead(join(dir, ...rel.split('/'))),
    author: ctx.author,
    existingIds: ctx.existingIds,
    forceKindKey,
  })
  return { draft, fileCount: files.length }
}

function inferFile(file: string, ctx: ImportContext, forceKindKey?: string): InferredManifest {
  const name = basename(file, extname(file))
  const base = basename(file)
  return inferTool({
    name,
    files: [base],
    read: (rel) => (rel === base ? readHead(file) : null),
    author: ctx.author,
    existingIds: ctx.existingIds,
    forceKindKey,
  })
}

interface ZipListing {
  files: string[]
  /** Leading folder to strip when the zip wraps everything in one directory. */
  strip: string
  entries: Map<string, AdmZip.IZipEntry>
}

function safeEntryPath(name: string): string | null {
  const norm = name.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!norm || norm.split('/').some((s) => s === '..') || /^[a-zA-Z]:/.test(norm)) return null
  if (norm.startsWith('__MACOSX/') || basename(norm) === '.DS_Store') return null
  return norm
}

function listZip(zip: AdmZip): ZipListing | { error: string } {
  const entries = new Map<string, AdmZip.IZipEntry>()
  let total = 0
  for (const e of zip.getEntries()) {
    if (e.isDirectory) continue
    const p = safeEntryPath(e.entryName)
    if (!p) continue
    total += e.header.size
    if (total > MAX_ZIP_BYTES) return { error: 'This zip is larger than 1 GB uncompressed.' }
    entries.set(p, e)
  }
  const all = [...entries.keys()]
  const tops = new Set(all.map((p) => p.split('/')[0]))
  const hasRootFiles = all.some((p) => !p.includes('/'))
  const strip = tops.size === 1 && !hasRootFiles ? [...tops][0] : ''
  const rel = new Map<string, AdmZip.IZipEntry>()
  for (const [p, e] of entries) rel.set(strip ? p.slice(strip.length + 1) : p, e)
  // Same defaults as tool folders; a zip has no .hubignore of its own yet.
  const matcher = createIgnoreMatcher(DEFAULT_IGNORES)
  const files = [...rel.keys()].filter((f) => !matcher.ignores(f, false)).sort().slice(0, MAX_FILES)
  return { files, strip, entries: rel }
}

function inferZip(zipPath: string, ctx: ImportContext, forceKindKey?: string): Result<{ draft: InferredManifest; fileCount: number }> {
  let zip: AdmZip
  try {
    zip = new AdmZip(zipPath)
  } catch {
    return fail('bad_zip', 'That zip file could not be opened.')
  }
  const listing = listZip(zip)
  if ('error' in listing) return fail('zip_too_large', listing.error)
  if (listing.files.length === 0) return fail('empty_zip', 'The zip has no usable files.')
  const stem = basename(zipPath, extname(zipPath))
  const name = listing.strip || stem
  const draft = inferTool({
    name,
    files: listing.files,
    read: (rel) => {
      const e = listing.entries.get(rel)
      if (!e) return null
      try {
        const data = e.getData().subarray(0, MAX_READ_BYTES)
        return data.includes(0) ? null : data.toString('utf-8')
      } catch {
        return null
      }
    },
    author: ctx.author,
    existingIds: ctx.existingIds,
    forceKindKey,
  })
  return { ok: true, draft, fileCount: listing.files.length }
}

function analyzeOne(p: string, ctx: ImportContext, forceKindKey?: string): Result<{ items: ImportAnalysis[] }> {
  let st
  try {
    st = statSync(p)
  } catch {
    return fail('not_found', `Cannot read ${p}`)
  }

  if (st.isFile()) {
    if (extname(p).toLowerCase() === '.zip') {
      const z = inferZip(p, ctx, forceKindKey)
      if (!z.ok) return z
      const alreadyManaged = new AdmZip(p).getEntries().some((e) => /(^|\/)tool\.manifest\.json$/i.test(e.entryName))
      const zipId = alreadyManaged ? zipManifest(p)?.id : undefined
      const update = detectUpdate(ctx, p, 'zip', typeof zipId === 'string' ? zipId : undefined)
      return {
        ok: true,
        items: [{ path: p, name: z.draft.manifest.name, isFile: true, isZip: true, fileCount: z.fileCount, alreadyManaged, draft: z.draft, ...update }],
      }
    }
    const draft = inferFile(p, ctx, forceKindKey)
    const update = detectUpdate(ctx, p, 'file')
    return {
      ok: true,
      items: [{ path: p, name: draft.manifest.name, isFile: true, isZip: false, fileCount: 1, alreadyManaged: false, draft, ...update }],
    }
  }

  if (!st.isDirectory()) return fail('unsupported', 'Only folders, files and zips can be added.')

  const folderId = (dir: string): string | undefined => {
    const id = readRawManifest(dir)?.id
    return typeof id === 'string' ? id : undefined
  }
  const alreadyManaged = existsSync(join(p, MANIFEST_FILE))
  const { draft, fileCount } = inferFolder(p, ctx, forceKindKey)
  const own: ImportAnalysis = {
    path: p,
    name: draft.manifest.name,
    isFile: false,
    isZip: false,
    fileCount,
    alreadyManaged,
    draft,
    ...(alreadyManaged ? detectUpdate(ctx, p, 'folder', folderId(p)) : {}),
  }

  // A plain grouping folder (e.g. "Ae/" holding several tool folders): offer each child instead.
  let entries: import('fs').Dirent[] = []
  try {
    entries = readdirSync(p, { withFileTypes: true })
  } catch {
    /* fall through to the single item */
  }
  if (!alreadyManaged && !forceKindKey && isGroupingFolder(entries)) {
    const children: ImportAnalysis[] = []
    const seen = new Set(ctx.existingIds)
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name.startsWith('_') || SKIP_DIR_NAMES.has(e.name)) continue
      const childPath = join(p, e.name)
      const managed = existsSync(join(childPath, MANIFEST_FILE))
      const c = inferFolder(childPath, { ...ctx, existingIds: seen })
      if (managed || c.draft.kindKey) {
        seen.add(c.draft.manifest.id)
        const update = managed ? detectUpdate(ctx, childPath, 'folder', folderId(childPath)) : {}
        children.push({ path: childPath, name: c.draft.manifest.name, isFile: false, isZip: false, fileCount: c.fileCount, alreadyManaged: managed, draft: c.draft, ...update })
      }
    }
    if (children.length) return { ok: true, items: children }
  }
  return { ok: true, items: [own] }
}

export function analyzeImports(paths: string[], ctx: ImportContext, forceKindKey?: string): Result<{ items: ImportAnalysis[] }> {
  const items: ImportAnalysis[] = []
  const ids = new Set(ctx.existingIds)
  const errors: string[] = []
  for (const p of paths) {
    const r = analyzeOne(p, { ...ctx, existingIds: ids }, forceKindKey)
    if (!r.ok) {
      errors.push(r.error)
      continue
    }
    for (const it of r.items) {
      ids.add(it.draft.manifest.id)
      items.push(it)
    }
  }
  if (items.length === 0) return fail('nothing_to_import', errors[0] ?? 'Nothing to add.', errors)
  return { ok: true, items }
}

// ─── Manifest assembly ───────────────────────────────────────────────────────

const VERSION_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/

function applyOverrides(
  draft: InferredManifest,
  overrides: ManifestOverrides | undefined,
  existingIds: Set<string>
): Result<{ manifest: Record<string, unknown> }> {
  if (!draft.kindKey) return fail('needs_host', 'Choose the host app and tool type first.')
  const m: Record<string, unknown> = { ...draft.manifest }
  if (overrides?.name?.trim()) m.name = overrides.name.trim()
  if (overrides?.description?.trim()) m.description = overrides.description.trim()
  if (overrides?.version?.trim()) {
    if (!VERSION_RE.test(overrides.version.trim())) return fail('invalid_version', 'Version must look like 1.0.0.')
    m.version = overrides.version.trim()
  }
  const wantedId = overrides?.id?.trim()
  if (wantedId && wantedId !== m.id) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(wantedId)) return fail('invalid_id', 'The id must be lowercase letters, numbers and dashes.')
    m.id = wantedId
  } else if (overrides?.name?.trim() && !wantedId && draft.manifest.id === toKebab(draft.manifest.name)) {
    // Renamed with no explicit id: keep the id in step with the name unless it would collide.
    const next = toKebab(overrides.name)
    if (next && !existingIds.has(next)) m.id = next
  }
  if (existingIds.has(m.id as string)) return fail('duplicate_id', `A tool with id "${m.id}" already exists.`)
  const errors = validateManifest(m)
  if (errors.length) return fail('invalid_manifest', 'The generated manifest is not valid.', errors)
  return { ok: true, manifest: m }
}

// ─── Import (copy into a destination folder) ─────────────────────────────────

export interface ImportOptions {
  path: string
  /** Absolute folder the new tool folder is created in. */
  targetDir: string
  kindKey?: string
  overrides?: ManifestOverrides
  existingIds: Set<string>
}

export function importPath(ctx: AuthoringContext, opts: ImportOptions): Result<{ toolDir: string; manifest: ToolManifest }> {
  const { path: src, targetDir } = opts
  if (!targetDir) return fail('no_workspace', 'No workspace folder is set. Choose one in Settings.')
  if (isInside(src, targetDir)) {
    return fail('already_there', 'That item is already inside your workspace. Use "Needs setup" to generate its manifest.')
  }
  const analysis = analyzeImports([src], { author: ctx.authorName, existingIds: opts.existingIds }, opts.kindKey)
  if (!analysis.ok) return analysis
  if (analysis.items.length !== 1) return fail('ambiguous', 'That folder holds several tools. Add them one at a time.')
  const item = analysis.items[0]

  try {
    mkdirSync(targetDir, { recursive: true })
  } catch (err) {
    return fail('write_failed', `Cannot create ${targetDir}: ${(err as Error).message}`)
  }

  let manifest: Record<string, unknown> | null = null
  if (item.alreadyManaged) {
    manifest = null // copied as is; checked after the copy
  } else {
    const built = applyOverrides(item.draft, opts.overrides, opts.existingIds)
    if (!built.ok) return built
    manifest = built.manifest
  }

  const folderName = sanitizeFolderName(item.isFile || item.isZip ? String((manifest ?? item.draft.manifest).name) : basename(src)) || 'New Tool'
  const dest = uniqueDir(targetDir, folderName)

  try {
    mkdirSync(dest, { recursive: true })
    if (item.isZip) {
      extractZip(src, dest)
    } else if (item.isFile) {
      copyFileSync(src, join(dest, basename(src)))
    } else {
      copyToolDir(src, dest)
    }
    if (manifest) {
      writeRawManifest(dest, manifest)
    } else {
      const existing = readRawManifest(dest)
      if (!existing || typeof existing.id !== 'string') throw new Error('The copied manifest is unreadable.')
      if (opts.existingIds.has(existing.id)) {
        rmSync(dest, { recursive: true, force: true })
        return fail('duplicate_id', `A tool with id "${existing.id}" already exists.`)
      }
      manifest = existing
    }
  } catch (err) {
    rmSync(dest, { recursive: true, force: true })
    return fail('write_failed', `Could not add the tool: ${(err as Error).message}`)
  }
  return { ok: true, toolDir: dest, manifest: manifest as unknown as ToolManifest }
}

function extractZip(zipPath: string, dest: string): void {
  const zip = new AdmZip(zipPath)
  const listing = listZip(zip)
  if ('error' in listing) throw new Error(listing.error)
  const matcher = createIgnoreMatcher(DEFAULT_IGNORES)
  for (const [rel, entry] of listing.entries) {
    if (matcher.ignores(rel, false)) continue
    const to = join(dest, ...rel.split('/'))
    if (!isInside(to, dest)) continue // belt and braces against zip-slip
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, entry.getData())
  }
}

// ─── Generate in place ───────────────────────────────────────────────────────

export interface GenerateOptions {
  path: string
  kindKey?: string
  overrides?: ManifestOverrides
  existingIds: Set<string>
}

/** Write a manifest next to an existing folder; a loose file is moved into its own folder first. */
export function generateInPlace(ctx: AuthoringContext, opts: GenerateOptions): Result<{ toolDir: string; manifest: ToolManifest }> {
  const src = opts.path
  let st
  try {
    st = statSync(src)
  } catch {
    return fail('not_found', 'That item no longer exists.')
  }
  const ictx = { author: ctx.authorName, existingIds: opts.existingIds }

  if (st.isDirectory()) {
    if (existsSync(join(src, MANIFEST_FILE))) return fail('has_manifest', 'This folder already has a manifest.')
    const { draft } = inferFolder(src, ictx, opts.kindKey)
    const built = applyOverrides(draft, opts.overrides, opts.existingIds)
    if (!built.ok) return built
    try {
      writeRawManifest(src, built.manifest)
    } catch (err) {
      return fail('write_failed', `Could not write the manifest (is the folder read-only?): ${(err as Error).message}`)
    }
    return { ok: true, toolDir: src, manifest: built.manifest as unknown as ToolManifest }
  }

  const draft = inferFile(src, ictx, opts.kindKey)
  const built = applyOverrides(draft, opts.overrides, opts.existingIds)
  if (!built.ok) return built
  const folder = uniqueDir(dirname(src), sanitizeFolderName(String(built.manifest.name)) || basename(src, extname(src)))
  try {
    mkdirSync(folder, { recursive: true })
    renameSync(src, join(folder, basename(src)))
    writeRawManifest(folder, built.manifest)
  } catch (err) {
    return fail('write_failed', `Could not set up the tool: ${(err as Error).message}`)
  }
  return { ok: true, toolDir: folder, manifest: built.manifest as unknown as ToolManifest }
}

// ─── Unmanaged scan ──────────────────────────────────────────────────────────

export interface UnmanagedScanOptions {
  author: string
  existingIds: Set<string>
  sourceId: string
  sourceLabel: string
}

/** A plain container: no files of its own (bar READMEs etc.), only sub-folders. */
function isGroupingFolder(entries: import('fs').Dirent[]): boolean {
  const topFiles = entries.filter((c) => c.isFile() && !isNoise(c.name))
  const childDirs = entries.filter((c) => c.isDirectory() && !c.name.startsWith('.') && !c.name.startsWith('_'))
  return topFiles.length === 0 && childDirs.length > 0
}

function readHubIgnore(root: string): IgnoreMatcher {
  const file = join(root, HUBIGNORE)
  let patterns: string[] = []
  try {
    if (existsSync(file)) patterns = parseIgnoreFile(readFileSync(file, 'utf-8'))
  } catch {
    /* unreadable: ignore nothing */
  }
  return createIgnoreMatcher(patterns)
}

function isNoise(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.startsWith('readme') || lower.endsWith('.md') || lower === 'hub.json' || lower === HUBIGNORE || lower === '.ds_store' || lower === 'thumbs.db' || lower === 'desktop.ini'
}

/**
 * Folders and loose files in a source root that look like tools but have no
 * manifest. Depth matches the catalog scan: tools sit at depth 1, or depth 2
 * inside a plain grouping folder.
 */
export function scanForUnmanaged(root: string, opts: UnmanagedScanOptions): UnmanagedItem[] {
  const out: UnmanagedItem[] = []
  if (!root || !existsSync(root)) return out
  const hubIgnore = readHubIgnore(root)
  const ids = new Set(opts.existingIds)
  const ictx = { author: opts.author, existingIds: ids }

  const add = (path: string, isFile: boolean, draft: InferredManifest, name: string): void => {
    ids.add(draft.manifest.id)
    out.push({ path, name, isFile, sourceId: opts.sourceId, sourceLabel: opts.sourceLabel, draft })
  }

  const visit = (dir: string, depth: number): void => {
    let entries: import('fs').Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const abs = join(dir, e.name)
      const rel = relative(root, abs).split(sep).join('/')
      if (e.name.startsWith('.') || e.name.startsWith('_')) continue
      if (hubIgnore.ignores(rel, e.isDirectory())) continue

      if (e.isFile()) {
        if (depth !== 1 || !LOOSE_EXTS.has(extname(e.name).toLowerCase())) continue
        const draft = inferFile(abs, ictx)
        if (draft.kindKey) add(abs, true, draft, draft.manifest.name)
        continue
      }
      if (!e.isDirectory() || SKIP_DIR_NAMES.has(e.name) || e.name.startsWith('dist-install')) continue
      if (existsSync(join(abs, MANIFEST_FILE))) continue

      let children: import('fs').Dirent[] = []
      try {
        children = readdirSync(abs, { withFileTypes: true })
      } catch {
        continue
      }
      if (depth < 2 && isGroupingFolder(children)) {
        visit(abs, depth + 1) // grouping folder
        continue
      }
      const { draft } = inferFolder(abs, ictx)
      if (draft.kindKey) add(abs, false, draft, draft.manifest.name)
    }
  }
  visit(root, 1)
  return out
}

/** Append a path (relative to the source root) to the source's `.hubignore`. */
export function addToHubIgnore(root: string, absPath: string): Result<{ pattern: string }> {
  if (!isInside(absPath, root) || resolve(absPath) === resolve(root)) {
    return fail('outside_source', 'That item is not inside the source folder.')
  }
  const pattern = relative(root, absPath).split(sep).join('/')
  const file = join(root, HUBIGNORE)
  try {
    let prefix = ''
    if (existsSync(file)) {
      const cur = readFileSync(file, 'utf-8')
      if (parseIgnoreFile(cur).includes(pattern)) return { ok: true, pattern }
      if (cur.length && !cur.endsWith('\n')) prefix = '\n'
    }
    appendFileSync(file, `${prefix}${pattern}\n`)
  } catch (err) {
    return fail('write_failed', `Could not update .hubignore: ${(err as Error).message}`)
  }
  return { ok: true, pattern }
}

// ─── Manifest repair ─────────────────────────────────────────────────────────

/** Re-run inference for a tool folder and fill only missing or invalid manifest fields. */
export function repairManifestFile(
  ctx: AuthoringContext,
  manifestPath: string,
  existingIds: Set<string> = new Set()
): Result<{ changed: string[]; remainingErrors: string[] }> {
  const dir = dirname(manifestPath)
  const raw = readRawManifest(dir)
  if (!raw) return fail('unreadable', 'The manifest is not valid JSON, so it cannot be repaired automatically.')

  const before = validateManifest(raw)
  if (before.length === 0) return { ok: true, changed: [], remainingErrors: [] }

  const nameHint = typeof raw.name === 'string' && raw.name ? raw.name : basename(dir)
  const files = collectFiles(dir)
  const inferred = inferTool({
    name: nameHint,
    files: files.filter((f) => f !== MANIFEST_FILE),
    read: (rel) => readHead(join(dir, ...rel.split('/'))),
    author: ctx.authorName,
    existingIds,
  })
  const { manifest, changed } = repairManifest(raw, inferred, invalidKeysFromErrors(before))
  if (changed.length === 0) return { ok: true, changed: [], remainingErrors: before }
  try {
    writeRawManifest(dir, manifest)
  } catch (err) {
    return fail('write_failed', `Could not write the manifest: ${(err as Error).message}`)
  }
  return { ok: true, changed, remainingErrors: validateManifest(manifest) }
}
