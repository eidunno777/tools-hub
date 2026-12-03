import { createHash } from 'crypto'
import { readFileSync, statSync } from 'fs'
import { homedir } from 'os'
import { basename, isAbsolute, parse as parsePath, relative, resolve } from 'path'
import { lineEndingFor, listToolFiles, loadToolIgnore, resolveInsideToolDir } from './tool-files'
import { MANIFEST_FILE } from './tool-publisher'

/**
 * File plumbing for the MCP server: copying files from a path on this computer (`fromPath`) instead of
 * passing contents through the tool call, sha256 digests for verification without download, and
 * line-ending normalisation for installer scripts. Pure Node (no electron).
 */

export const FROM_PATH_MAX_FILES = 2000
export const FROM_PATH_MAX_BYTES = 100 * 1024 * 1024

export class FromPathError extends Error {}

export interface SourceFile {
  /** Destination inside the tool folder, forward slashes. */
  rel: string
  abs: string
  size: number
}

const normRel = (p: string): string => p.replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/+$/, '')

function isSameOrAncestor(dir: string, of: string): boolean {
  const rel = relative(resolve(dir), resolve(of))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * Files named by a `fromPath` argument, with their destinations in the tool folder. Accepts an absolute
 * folder or file path, or a list of them and `{ from, to }` entries (`to` is the destination folder for a
 * folder, or the destination path for a file). Folders are copied without the files the hub never stores
 * (.git, node_modules, .env, ...). Nothing is read yet.
 */
export function collectFromPath(arg: unknown, opts: { protect?: string[] } = {}): SourceFile[] {
  const entries = Array.isArray(arg) ? arg : [arg]
  if (entries.length === 0) throw new FromPathError('"fromPath" is empty.')
  const out = new Map<string, SourceFile>()
  let bytes = 0

  const add = (rel: string, abs: string, size: number): void => {
    const prev = out.get(rel)
    bytes += size - (prev?.size ?? 0)
    out.set(rel, { rel, abs, size })
    if (out.size > FROM_PATH_MAX_FILES) throw new FromPathError(`"fromPath" has more than ${FROM_PATH_MAX_FILES} files. Point it at the tool's own folder.`)
    if (bytes > FROM_PATH_MAX_BYTES) throw new FromPathError(`"fromPath" is larger than ${FROM_PATH_MAX_BYTES / 1024 / 1024} MB. Point it at the tool's own folder.`)
  }

  for (const entry of entries) {
    const from = typeof entry === 'string' ? entry : entry && typeof entry === 'object' ? (entry as { from?: unknown }).from : undefined
    const toRaw = entry && typeof entry === 'object' && !Array.isArray(entry) ? (entry as { to?: unknown }).to : undefined
    if (typeof from !== 'string' || !from.trim()) throw new FromPathError('Each "fromPath" entry must be an absolute path or { from, to }.')
    if (toRaw !== undefined && typeof toRaw !== 'string') throw new FromPathError(`"to" for "${from}" must be a string.`)
    const src = from.trim()
    if (!isAbsolute(src)) throw new FromPathError(`"${src}" is not an absolute path. Pass the full path of a folder or file on this computer.`)
    const to = toRaw ? normRel(toRaw) : ''
    if (to.split('/').some((s) => s === '..') || /^[a-zA-Z]:/.test(to)) throw new FromPathError(`"to" for "${src}" must stay inside the tool folder.`)

    let st
    try {
      st = statSync(src)
    } catch {
      throw new FromPathError(`"${src}" does not exist or cannot be read by Tools Hub.`)
    }

    if (st.isDirectory()) {
      const abs = resolve(src)
      if (parsePath(abs).root === abs || abs === resolve(homedir())) throw new FromPathError(`"${src}" is a drive root or home folder. Point "fromPath" at the tool's own folder.`)
      const shielded = (opts.protect ?? []).find((p) => p && isSameOrAncestor(abs, p))
      if (shielded) throw new FromPathError(`"${src}" contains ${shielded}. Point "fromPath" at the tool's own folder.`)
      for (const rel of listToolFiles(abs, loadToolIgnore(abs))) {
        const file = resolve(abs, ...rel.split('/'))
        add(to ? `${to}/${rel}` : rel, file, statSync(file).size)
      }
    } else if (st.isFile()) {
      add(to || basename(src), resolve(src), st.size)
    } else {
      throw new FromPathError(`"${src}" is not a file or folder.`)
    }
  }
  return [...out.values()]
}

// ─── Hashes ──────────────────────────────────────────────────────────────────

export function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

export function sha256File(abs: string): string | null {
  try {
    return sha256(readFileSync(abs))
  } catch {
    return null
  }
}

// ─── Verification ────────────────────────────────────────────────────────────

export interface VerifyReport {
  allMatch: boolean
  matched: number
  /** Same content apart from the line endings the hub normalises on write (.bat/.cmd CRLF, .sh LF). */
  lineEndingsOnly: string[]
  differ: Array<{ path: string; expected: string; actual: string }>
  missing: string[]
  /** fromPath mode: files in the tool that are not in the source (stale or extra). */
  extraInTool?: string[]
}

/** Compare a tool folder with expected sha256 digests, keyed by tool-relative path. */
export function verifyToolFiles(toolDir: string, expected: Map<string, string>, opts: { reportExtra?: boolean } = {}): VerifyReport {
  const report: VerifyReport = { allMatch: true, matched: 0, lineEndingsOnly: [], differ: [], missing: [] }
  const ignore = loadToolIgnore(toolDir)
  for (const [rawRel, want] of expected) {
    const rel = normRel(rawRel)
    const abs = resolveInsideToolDir(toolDir, rel)
    if (!abs || ignore.ignores(rel, false)) {
      report.missing.push(rel)
      continue
    }
    let data: Buffer
    try {
      data = readFileSync(abs)
    } catch {
      report.missing.push(rel)
      continue
    }
    const actual = sha256(data)
    const wanted = want.trim().toLowerCase()
    if (actual === wanted) report.matched++
    else if (lineEndingFor(rel) && !data.includes(0) && [toLf(data), toCrlf(data)].some((b) => sha256(b) === wanted)) report.lineEndingsOnly.push(rel)
    else report.differ.push({ path: rel, expected: wanted, actual })
  }
  if (opts.reportExtra) {
    const listed = new Set([...expected.keys()].map(normRel))
    report.extraInTool = listToolFiles(toolDir, ignore).filter((f) => f !== MANIFEST_FILE && !listed.has(f))
  }
  report.allMatch = report.differ.length === 0 && report.missing.length === 0
  return report
}

const toLf = (b: Buffer): Buffer => Buffer.from(b.toString('utf-8').replace(/\r\n/g, '\n'), 'utf-8')
const toCrlf = (b: Buffer): Buffer => Buffer.from(b.toString('utf-8').replace(/\r?\n/g, '\r\n'), 'utf-8')
