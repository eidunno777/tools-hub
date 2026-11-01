import { existsSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import type { HostAdapter, HostInstall } from './types'
import { appData, isWin, withOverride, scanInstalls } from './util'

function scan(): HostInstall[] {
  const bases = isWin
    ? [join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Unity', 'Hub', 'Editor')]
    : ['/Applications/Unity/Hub/Editor']
  return scanInstalls(bases, /^\d+\./, /(\d+\.\d+\.\d+)/)
}

function isProject(p: string): boolean {
  return existsSync(join(p, 'ProjectSettings'))
}

/** Unity Asset Store cache; .unitypackage files here show under Package Manager > My Assets. */
function assetStoreDir(): string {
  return isWin
    ? join(appData(), 'Unity', 'Asset Store-5.x')
    : join(homedir(), 'Library', 'Unity', 'Asset Store-5.x')
}

/**
 * Targets:
 *   asset-store — user-level, no version needed (for .unitypackage files)
 *   packages / assets — project-level. Set Settings > Host App Overrides >
 *   Unity to a project folder (one containing ProjectSettings/).
 */
export const UnityAdapter: HostAdapter = {
  id: 'unity',
  displayName: 'Unity',

  async detect(overrides = {}) {
    return withOverride('unity', overrides, scan)
  },

  resolveTarget(target, install) {
    switch (target) {
      case 'asset-store':
        return assetStoreDir()
      case 'packages':
        return isProject(install.installPath) ? join(install.installPath, 'Packages') : null
      case 'assets':
        return isProject(install.installPath) ? join(install.installPath, 'Assets') : null
      default:
        return null
    }
  },
}
