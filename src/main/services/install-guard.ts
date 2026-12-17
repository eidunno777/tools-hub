import { existsSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import type { ToolManifest } from '../../shared/types'

/**
 * Checks around an install into a host folder. Pure Node (no electron) so it can be unit tested.
 */

/** Nearest folder at or above `dir` that exists. */
function nearestExisting(dir: string): string {
  let d = dir
  while (!existsSync(d)) {
    const up = dirname(d)
    if (up === d) break
    d = up
  }
  return d
}

/**
 * True when writing into `dir` as the normal user is denied on Windows (Program Files). Probes with a
 * real file, because `access(W_OK)` ignores folder permissions on Windows. Always false elsewhere:
 * macOS installs fix folder permissions themselves and links work afterwards.
 */
export function needsElevationToWrite(dir: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== 'win32') return false
  const probe = join(nearestExisting(dir), `.hub-write-probe-${process.pid}-${Date.now()}`)
  try {
    writeFileSync(probe, '')
    rmSync(probe, { force: true })
    return false
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return code === 'EPERM' || code === 'EACCES'
  }
}

/** What to tell the artist when a protected folder got a plain copy instead of a live link. */
export function protectedCopyNote(dir: string): string {
  return `Copied into ${dir}, which needs administrator rights, so it is not linked to your workspace. Editing the source will show "Update available"; reinstall to apply it.`
}

/** Files the install was supposed to leave in `dir`: its planned destinations, else the detection file. */
export function expectedInstalledPaths(tool: ToolManifest, dir: string, dests: string[]): string[] {
  if (dests.length > 0) return dests
  const rel = tool.installDetection?.relativePath
  return rel && tool.installDetection?.method !== 'custom' ? [join(dir, rel)] : []
}

/**
 * Fail unless everything the install should have written exists where the host loads from.
 * Runs after copy/link, before the ledger records the install, so "installed" always means
 * "present in the host's folder". `existsSync` follows links, so a broken link also fails.
 */
export function verifyInstalledAt(tool: ToolManifest, dir: string, dests: string[]): void {
  const missing = expectedInstalledPaths(tool, dir, dests).filter((p) => !existsSync(p))
  if (missing.length === 0) return
  throw new Error(
    `"${tool.name}" was not found in ${dir} after installing (missing: ${missing.join(', ')}). It was not marked as installed.`
  )
}
