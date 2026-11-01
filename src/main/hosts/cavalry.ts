import { join } from 'path'
import type { HostAdapter, HostInstall } from './types'
import { appData, isWin, macSupport, programFiles, scanInstalls, withOverride } from './util'

function scan(): HostInstall[] {
  const bases = isWin ? programFiles() : ['/Applications']
  return scanInstalls(bases, /^Cavalry/i, /(\d+\.\d+(?:\.\d+)?)/).map((i) => ({
    ...i,
    version: i.version === 'Unknown' ? 'Installed' : i.version,
  }))
}

function userDir(): string {
  return isWin ? join(appData(), 'Cavalry') : join(macSupport(), 'Cavalry')
}

/** NOTE: user-data paths follow Cavalry's documented per-user folder; verify on your install. */
export const CavalryAdapter: HostAdapter = {
  id: 'cavalry',
  displayName: 'Cavalry',

  async detect(overrides = {}) {
    return withOverride('cavalry', overrides, scan)
  },

  resolveTarget(target) {
    switch (target) {
      case 'scripts':
        return join(userDir(), 'Scripts')
      case 'user-data':
        return userDir()
      default:
        return null
    }
  },
}
