import { existsSync, readdirSync, statSync } from 'fs'
import { basename, join } from 'path'
import { homedir } from 'os'

export const C4D_PREFS_MISSING =
  'Cinema 4D has no user preferences folder yet. Launch Cinema 4D once, close it, then try again.'

export function maxonPrefsDir(): string {
  return process.platform === 'win32'
    ? join(homedir(), 'AppData', 'Roaming', 'Maxon')
    : join(homedir(), 'Library', 'Preferences', 'Maxon')
}

/**
 * The per-user prefs folder of one Cinema 4D install, e.g. `Maxon Cinema 4D 2026_1ABCDC12`.
 * User plugins (`plugins`) and scripts (`library/scripts`) live here, never under Program Files
 * (not writable without admin). Newest folder wins if there are several builds of one version.
 * Null when the version has never been launched.
 */
export function c4dPrefsDir(installPath: string): string | null {
  const appName = basename(installPath)
  const base = maxonPrefsDir()
  if (!appName || !existsSync(base)) return null
  try {
    const matches = readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.startsWith(appName))
      .map((e) => ({ path: join(base, e.name), mtime: statSync(join(base, e.name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
    return matches[0]?.path ?? null
  } catch {
    return null
  }
}

/** Install target inside the user prefs folder. Not required to exist yet; installers create it. */
export function c4dUserDir(installPath: string, ...sub: string[]): string | null {
  const prefs = c4dPrefsDir(installPath)
  return prefs ? join(prefs, ...sub) : null
}
