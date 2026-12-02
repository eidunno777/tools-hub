import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import { c4dUserDir } from './c4d-paths'
import type { HostAdapter, HostInstall } from './types'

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
        return c4dUserDir(install.installPath, 'plugins')
      case 'scripts':
        return c4dUserDir(install.installPath, 'library', 'scripts')
      default:
        return null
    }
  },
}
