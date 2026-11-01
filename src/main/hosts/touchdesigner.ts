import { join } from 'path'
import { homedir } from 'os'
import type { HostAdapter, HostInstall } from './types'
import { isWin, programFiles, scanInstalls, withOverride } from './util'

function scan(): HostInstall[] {
  const bases = isWin ? programFiles().map((p) => join(p, 'Derivative')) : ['/Applications']
  return scanInstalls(bases, /^TouchDesigner/i, /(\d{4}\.\d+)/).map((i) => ({
    ...i,
    version: i.version === 'Unknown' ? 'Installed' : i.version,
  }))
}

/** Per-user TouchDesigner folder; Palette and Plugins here load in every version. */
function userDir(): string {
  return join(homedir(), 'Documents', 'Derivative')
}

export const TouchDesignerAdapter: HostAdapter = {
  id: 'touchdesigner',
  displayName: 'TouchDesigner',

  async detect(overrides = {}) {
    return withOverride('touchdesigner', overrides, scan)
  },

  resolveTarget(target) {
    switch (target) {
      case 'palette':
        return join(userDir(), 'Palette')
      case 'plugins':
        return join(userDir(), 'Plugins')
      default:
        return null
    }
  },
}
