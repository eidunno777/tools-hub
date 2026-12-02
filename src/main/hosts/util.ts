import { existsSync, readdirSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import type { HostInstall } from './types'

export const isWin = process.platform === 'win32'
export const isMac = process.platform === 'darwin'

export function hasOwn(o: object, k: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, k)
}

export function programFiles(): string[] {
  const dirs = [process.env['ProgramFiles'] ?? 'C:\\Program Files']
  const x86 = process.env['ProgramFiles(x86)']
  if (x86) dirs.push(x86)
  return dirs
}

export function appData(): string {
  return process.env['APPDATA'] ?? join(homedir(), 'AppData', 'Roaming')
}

export function macSupport(): string {
  return join(homedir(), 'Library', 'Application Support')
}

/**
 * Scan `bases` for sub-directories (or, on macOS, `.app` bundles) whose name
 * matches `pattern`. The version label is the first capture of `versionRe`
 * applied to the folder name.
 */
export function scanInstalls(
  bases: string[],
  pattern: RegExp,
  versionRe: RegExp = /(\d{4}(?:\.\d+)*|\d+\.\d+(?:\.\d+)?)/
): HostInstall[] {
  const found: HostInstall[] = []
  for (const base of bases) {
    if (!existsSync(base)) continue
    try {
      for (const e of readdirSync(base, { withFileTypes: true })) {
        if (!e.isDirectory() || !pattern.test(e.name)) continue
        const m = e.name.match(versionRe)
        found.push({ version: m ? m[1] : 'Unknown', installPath: join(base, e.name) })
      }
    } catch { /* unreadable base */ }
  }
  return found.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))
}

/** Honour a manual path override from Settings, falling back to auto-detection. */
export function withOverride(
  id: string,
  overrides: Record<string, string>,
  scan: () => HostInstall[]
): HostInstall[] {
  const p = overrides[id]
  if (p && existsSync(p)) {
    const m = p.match(/(\d{4}(?:\.\d+)*|\d+\.\d+(?:\.\d+)?)/)
    return [{ version: m ? m[1] : 'Custom', installPath: p }]
  }
  return scan()
}
