import { join } from 'path'
import type { HostAdapter, HostInstall } from './types'
import { isWin, programFiles, scanInstalls, withOverride } from './util'

function scan(): HostInstall[] {
  const bases = isWin
    ? programFiles().map((p) => join(p, 'Epic Games'))
    : ['/Users/Shared/Epic Games']
  return scanInstalls(bases, /^UE_/i, /(\d+\.\d+)/)
}

/** Engine-level installs. Targets resolve inside the selected engine version. */
export const UnrealAdapter: HostAdapter = {
  id: 'unreal',
  displayName: 'Unreal Engine',

  async detect(overrides = {}) {
    return withOverride('unreal', overrides, scan)
  },

  resolveTarget(target, install) {
    switch (target) {
      case 'plugins':
        return join(install.installPath, 'Engine', 'Plugins', 'Marketplace')
      case 'python':
        return join(install.installPath, 'Engine', 'Content', 'Python')
      default:
        return null
    }
  },
}
