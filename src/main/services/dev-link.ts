import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'fs'
import { basename, extname, join } from 'path'
import type { ToolManifest } from '../../shared/types'

/**
 * Dev install: after the normal install has put a tool into its host folder,
 * replace the installed copy with a live link back to the workspace source so
 * edits show up in the host app without reinstalling.
 *
 *   directories → junction on Windows (no admin needed), symlink elsewhere
 *   single files → symlink; on Windows without Developer Mode (file symlinks need it)
 *                  a small loader stub is written instead. The stub runs the workspace
 *                  file ($.evalFile for .jsx, runpy for .py, api.load for .js), so edits
 *                  still show up. File types with no loader stay a plain copy.
 *
 * Pure Node (no electron) so it can be unit tested.
 */

export interface LinkMapping {
  /** Where the host app looks for it. */
  dest: string
  /** The workspace file or folder. */
  src: string
  kind: 'file' | 'dir'
}

export interface LinkOutcome {
  /** Every mapping ended up as a link (or a loader stub). */
  linked: boolean
  /** Why something stayed a copy. */
  note?: string
  /** Destinations that got a loader stub instead of a symlink. */
  stubs?: string[]
}

export function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

function kindOf(path: string): 'file' | 'dir' {
  return statSync(path).isDirectory() ? 'dir' : 'file'
}

// ─── Loader stubs ─────────────────────────────────────────────────────────────

/** First-line marker of a loader stub; what makes it recognisable (and safe to delete) later. */
export const STUB_MARKER = 'hub-dev-link:'

const STUB_MAX_BYTES = 4096

function lit(path: string): string {
  // Forward slashes work in ExtendScript, Python and Cavalry on Windows and avoid escape pitfalls.
  return JSON.stringify(path.replace(/\\/g, '/'))
}

/** The bl_info dict of a Blender add-on, copied so Blender can list an add-on whose code lives elsewhere. */
function blInfoBlock(src: string): string {
  try {
    return readFileSync(src, 'utf-8').match(/^bl_info\s*=\s*\{[\s\S]*?^\}/m)?.[0] ?? ''
  } catch {
    return ''
  }
}

/**
 * Text of a loader stub that runs `src` from the workspace, or null when the file type has no loader.
 * Hosts re-read the stub's target on every launch/run, so workspace edits show up.
 */
export function loaderStub(src: string): string | null {
  const head = (c: string): string => `${c} ${STUB_MARKER} ${src.replace(/[\r\n]/g, ' ')}\n`
  switch (extname(src).toLowerCase()) {
    case '.jsx':
      return `${head('//')}$.evalFile(File(${lit(src)}));\n`
    case '.py': {
      const info = blInfoBlock(src)
      return (
        `${head('#')}${info ? `${info}\n` : ''}import runpy as _runpy\n` +
        `globals().update(_runpy.run_path(${lit(src)}, run_name=__name__))\n`
      )
    }
    case '.js':
      return `${head('//')}api.load(${lit(src)});\n`
    default:
      return null
  }
}

/** The workspace file a loader stub points at, or null if `path` is not one of our stubs. */
export function readStubTarget(path: string): string | null {
  try {
    const st = lstatSync(path)
    if (!st.isFile() || st.size > STUB_MAX_BYTES) return null
    const first = readFileSync(path, 'utf-8').split(/\r?\n/, 1)[0]
    const at = first.indexOf(STUB_MARKER)
    return at >= 0 && /^(\/\/|#)\s*$/.test(first.slice(0, at)) ? first.slice(at + STUB_MARKER.length).trim() : null
  } catch {
    return null
  }
}

export function isLinkStub(path: string): boolean {
  return readStubTarget(path) !== null
}

// ─── Mappings ─────────────────────────────────────────────────────────────────

/**
 * The installed paths that mirror a workspace tool, per tool type. Mirrors the
 * layout the install strategies produce. `installDir` is the host folder the
 * strategy installed into. Types that run scripts or unpack archives return [].
 */
export function linkMappings(tool: ToolManifest, toolDir: string, installDir: string): LinkMapping[] {
  if (!installDir || !toolDir) return []
  const folder = tool.folderName || tool.id
  const out: LinkMapping[] = []

  const fromFiles = (): boolean => {
    if (tool.files && tool.files.length > 0) {
      for (const f of tool.files) {
        const src = join(toolDir, f.source)
        if (existsSync(src)) out.push({ dest: join(installDir, f.destination), src, kind: kindOf(src) })
      }
      return true
    }
    return false
  }

  switch (tool.toolType) {
    case 'jsx_script':
    case 'ae_preset':
    case 'ae_plugin': {
      if (fromFiles()) break
      if (tool.fileName) {
        const src = join(toolDir, tool.fileName)
        if (existsSync(src)) out.push({ dest: join(installDir, tool.fileName), src, kind: 'file' })
      }
      break
    }
    case 'cep_extension':
    case 'c4d_plugin':
    case 'c4d_script':
    case 'houdini_package':
      if (tool.toolType === 'houdini_package' && fromFiles()) break
      out.push({ dest: join(installDir, folder), src: toolDir, kind: 'dir' })
      break
    case 'host_tool': {
      if (fromFiles()) break
      if (tool.fileName) {
        const src = join(toolDir, tool.fileName)
        if (existsSync(src)) out.push({ dest: join(installDir, basename(tool.fileName)), src, kind: 'file' })
      } else {
        out.push({ dest: join(installDir, folder), src: toolDir, kind: 'dir' })
      }
      break
    }
    default:
      break
  }
  return out
}

/** Remove a link or loader stub without touching what it points at. Returns true if one was removed. */
export function removeLinkIfPresent(path: string): boolean {
  if (!isLink(path)) {
    if (!isLinkStub(path)) return false
    rmSync(path, { force: true })
    return true
  }
  try {
    unlinkSync(path)
  } catch {
    // Some Windows junctions refuse unlink; rmSync without `recursive` removes the link only.
    rmSync(path, { force: true })
  }
  return true
}

/**
 * Before any install, drop links left by an earlier dev install. Otherwise a
 * strategy would copy the source onto itself through the link.
 */
export function clearLinks(maps: LinkMapping[]): void {
  for (const m of maps) removeLinkIfPresent(m.dest)
}

export interface MovedAside {
  from: string
  to: string
}

export interface ProtectOptions {
  /** True when `dest` is a copy the hub wrote and nobody has added to, so replacing it loses nothing. */
  isReplaceable: (dest: string) => boolean
  /** Folder outside the host's scan path where displaced copies are kept. */
  keepDir: string
  now?: () => number
}

function moveTo(from: string, to: string): void {
  try {
    renameSync(from, to)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
    cpSync(from, to, { recursive: true })
    rmSync(from, { recursive: true, force: true })
  }
}

/**
 * Before a live-link install touches `maps`, move any existing destination the hub does not own
 * (an artist's own copy, or a hub copy someone added files to) out of the way into `keepDir`, so
 * linking never deletes it. Links and loader stubs are not copies and are left for clearLinks.
 * Throws, leaving everything in place, when a copy cannot be moved.
 */
export function moveUnmanagedAside(maps: LinkMapping[], opts: ProtectOptions): MovedAside[] {
  const moved: MovedAside[] = []
  const stamp = new Date((opts.now ?? Date.now)()).toISOString().replace(/[:.]/g, '-')
  for (const m of maps) {
    if (!existsSync(m.dest) || isLink(m.dest) || isLinkStub(m.dest) || opts.isReplaceable(m.dest)) continue
    mkdirSync(opts.keepDir, { recursive: true })
    let to = join(opts.keepDir, `${basename(m.dest)}.${stamp}`)
    for (let i = 2; existsSync(to); i++) to = join(opts.keepDir, `${basename(m.dest)}.${stamp}-${i}`)
    try {
      moveTo(m.dest, to)
    } catch (err) {
      throw new Error(`Could not move your existing copy of ${basename(m.dest)} out of the way (${(err as Error).message}). Nothing was changed.`)
    }
    moved.push({ from: m.dest, to })
  }
  return moved
}

export interface ApplyLinksOptions {
  platform?: NodeJS.Platform
  /** Override for tests (to simulate Windows without Developer Mode). */
  symlink?: typeof symlinkSync
}

export function applyLinks(maps: LinkMapping[], opts: ApplyLinksOptions = {}): LinkOutcome {
  if (maps.length === 0) return { linked: false, note: 'Installed. If you edit this tool in the future, re-install it afterward.' }
  const platform = opts.platform ?? process.platform
  const link = opts.symlink ?? symlinkSync
  let note: string | undefined
  let allLinked = true
  const stubs: string[] = []

  for (const m of maps) {
    const backup = `${m.dest}.hub-bak-${process.pid}`
    let movedAside = false
    try {
      if (!existsSync(m.src)) throw new Error(`source missing: ${m.src}`)
      if (existsSync(m.dest) || isLink(m.dest)) {
        if (isLink(m.dest)) removeLinkIfPresent(m.dest)
        else {
          renameSync(m.dest, backup)
          movedAside = true
        }
      }
      try {
        link(m.src, m.dest, m.kind === 'dir' ? 'junction' : 'file')
      } catch (err) {
        const stub = m.kind === 'file' && platform === 'win32' ? loaderStub(m.src) : null
        if (!stub) throw err
        writeFileSync(m.dest, stub)
        stubs.push(m.dest)
      }
      if (movedAside) rmSync(backup, { recursive: true, force: true })
    } catch (err) {
      allLinked = false
      if (movedAside && !existsSync(m.dest)) {
        try {
          renameSync(backup, m.dest)
        } catch {
          /* leave the backup in place rather than lose files */
        }
      }
      const code = (err as NodeJS.ErrnoException).code
      note =
        code === 'EPERM' && platform === 'win32' && m.kind === 'file'
          ? 'Installed. If you edit this tool in the future, re-install it afterward (or enable Windows Developer Mode to skip that).'
          : 'Installed. If you edit this tool in the future, re-install it afterward.'
    }
  }
  const outcome: LinkOutcome = allLinked ? { linked: true } : { linked: false, note }
  if (stubs.length > 0) outcome.stubs = stubs
  return outcome
}
