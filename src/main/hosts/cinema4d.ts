import { readdirSync, existsSync } from 'fs'
import { join, basename } from 'path'
import { homedir } from 'os'
import type { HostAdapter, HostInstall } from './types'

function maxonPrefsDir(): string {
  return process.platform === 'win32'
    ? join(homedir(), 'AppData', 'Roaming', 'Maxon')
    : join(homedir(), 'Library', 'Preferences', 'Maxon')
}

function scanInstalls(base: string): HostInstall[] {
  if (!existsSync(base)) return []
  try {
    return readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /Cinema 4D/i.test(e.name))
      .map((e) => {
        const m = e.name.match(/(\d{4})/)
        return {
          version: m ? m[1] : 'Unknown',
          installPath: join(base, e.name),
        }
      })
      .sort((a, b) => b.version.localeCompare(a.version))
  } catch {
    return []
  }
}

function resolveUserPluginsDir(installPath: string): string {
  const appName = basename(installPath)
  const prefsBase = maxonPrefsDir()
  if (existsSync(prefsBase)) {
    try {
      const match = readdirSync(prefsBase, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name.startsWith(appName))
        .map((e) => join(prefsBase, e.name, 'prefs', 'plugins'))
        .find((p) => existsSync(p))
      if (match) return match
    } catch { /* fall through */ }
  }
  return join(installPath, 'plugins')
}

function resolveUserScriptsDir(installPath: string): string {
  const appName = basename(installPath)
  const prefsBase = maxonPrefsDir()
  if (existsSync(prefsBase)) {
    try {
      const match = readdirSync(prefsBase, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name.startsWith(appName))
        .map((e) => join(prefsBase, e.name, 'library', 'scripts'))
        .find((p) => existsSync(p))
      if (match) return match
    } catch { /* fall through */ }
  }
  return join(installPath, 'library', 'scripts')
}

export const Cinema4DAdapter: HostAdapter = {
  id: 'cinema4d',
  displayName: 'Cinema 4D',

  async detect(overrides = {}): Promise<HostInstall[]> {
    if (overrides['cinema4d']) {
      const p = overrides['cinema4d']
      if (existsSync(p)) {
        const m = p.match(/(\d{4})/)
        return [{ version: m ? m[1] : 'Custom', installPath: p }]
      }
    }

    const installs: HostInstall[] = []
    if (process.platform === 'win32') {
      installs.push(...scanInstalls('C:\\Program Files\\Maxon'))
      installs.push(...scanInstalls('C:\\Program Files'))
    } else {
      installs.push(...scanInstalls('/Applications'))
      installs.push(...scanInstalls('/Applications/Maxon'))
    }

    // De-duplicate by installPath
    const seen = new Map<string, HostInstall>()
    for (const i of installs) seen.set(i.installPath, i)
    return Array.from(seen.values()).sort((a, b) => b.version.localeCompare(a.version))
  },

  resolveTarget(target: string, install: HostInstall): string | null {
    switch (target) {
      case 'plugins':
        return resolveUserPluginsDir(install.installPath)
      case 'scripts':
        return resolveUserScriptsDir(install.installPath)
      default:
        return null
    }
  },
}
