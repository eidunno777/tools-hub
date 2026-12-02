import { readdirSync, existsSync } from 'fs'
import { basename, join } from 'path'
import type { HostDef } from '../../shared/host-defs'
import { c4dUserDir, maxonPrefsDir } from './c4d-paths'
import type { HostInstall } from './types'
import { defineBuiltinHost } from './builtin'

/**
 * Targets live in the per-user Maxon prefs folder of the selected install
 * (e.g. `Maxon Cinema 4D 2026_1ABCDC12`), which a template can't name: the
 * `resolve` hook finds it. The paths below describe the shape.
 */
export const C4D_DEF: HostDef = {
  id: 'cinema4d',
  displayName: 'Cinema 4D',
  targets: {
    plugins: { path: { windows: '{appData}/Maxon/<Cinema 4D prefs folder>/plugins', mac: '{home}/Library/Preferences/Maxon/<Cinema 4D prefs folder>/plugins' } },
    scripts: { path: { windows: '{appData}/Maxon/<Cinema 4D prefs folder>/library/scripts', mac: '{home}/Library/Preferences/Maxon/<Cinema 4D prefs folder>/library/scripts' } },
  },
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

/** Every Maxon prefs folder belonging to this install (several builds of one version can exist). */
function prefsDirsFor(installPath: string): string[] {
  const base = maxonPrefsDir()
  const appName = basename(installPath)
  if (!appName || !existsSync(base)) return []
  try {
    return readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.startsWith(appName))
      .map((e) => join(base, e.name))
  } catch {
    return []
  }
}

export const Cinema4DAdapter = defineBuiltinHost(C4D_DEF, {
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

  resolve(target, install) {
    switch (target) {
      case 'plugins':
        return c4dUserDir(install.installPath, 'plugins')
      case 'scripts':
        return c4dUserDir(install.installPath, 'library', 'scripts')
      default:
        return null
    }
  },

  /** Older installs: `<prefs>/prefs/plugins`, the app's own `plugins/`, and other builds' prefs folders. */
  legacy(target, install) {
    if (!install.installPath) return []
    const prefs = prefsDirsFor(install.installPath)
    if (target === 'plugins') {
      return [
        join(install.installPath, 'plugins'),
        ...prefs.flatMap((p) => [join(p, 'prefs', 'plugins'), join(p, 'plugins')]),
      ]
    }
    if (target === 'scripts') return prefs.map((p) => join(p, 'library', 'scripts'))
    return []
  },
})
