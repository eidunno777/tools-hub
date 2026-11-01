import { join } from 'path'
import type { HostAdapter, HostInstall } from './types'
import { isWin, programFiles, scanInstalls, withOverride } from './util'

function scan(): HostInstall[] {
  const bases = isWin
    ? programFiles().flatMap((p) => [p, join(p, 'Maxon'), join(p, 'Pixologic')])
    : ['/Applications', '/Applications/Maxon', '/Applications/Pixologic']
  return scanInstalls(bases, /ZBrush/i, /(\d{4})/)
}

export const ZBrushAdapter: HostAdapter = {
  id: 'zbrush',
  displayName: 'ZBrush',

  async detect(overrides = {}) {
    return withOverride('zbrush', overrides, scan)
  },

  resolveTarget(target, install) {
    switch (target) {
      case 'plugins':
        return join(install.installPath, 'ZStartup', 'ZPlugs64')
      case 'scripts':
        return join(install.installPath, 'ZScripts')
      default:
        return null
    }
  },
}
