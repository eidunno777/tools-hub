import { existsSync, lstatSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync } from 'fs'
import { basename, join } from 'path'
import type { ToolManifest } from '../../shared/types'

/**
 * Dev install: after the normal install has put a tool into its host folder,
 * replace the installed copy with a live link back to the workspace source so
 * edits show up in the host app without reinstalling.
 *
 *   directories → junction on Windows (no admin needed), symlink elsewhere
 *   single files → symlink (Windows needs Developer Mode; otherwise the copy stays)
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
  /** Every mapping ended up as a link. */
  linked: boolean
  /** Why something stayed a copy. */
  note?: string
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

/** Remove a link without touching what it points at. Returns true if one was removed. */
export function removeLinkIfPresent(path: string): boolean {
  if (!isLink(path)) return false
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

export function applyLinks(maps: LinkMapping[]): LinkOutcome {
  if (maps.length === 0) return { linked: false, note: 'Installed. If you edit this tool in the future, re-install it afterward.' }
  let note: string | undefined
  let allLinked = true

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
      symlinkSync(m.src, m.dest, m.kind === 'dir' ? 'junction' : 'file')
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
        code === 'EPERM' && process.platform === 'win32' && m.kind === 'file'
          ? 'Installed. If you edit this tool in the future, re-install it afterward (or enable Windows Developer Mode to skip that).'
          : 'Installed. If you edit this tool in the future, re-install it afterward.'
    }
  }
  return allLinked ? { linked: true } : { linked: false, note }
}
