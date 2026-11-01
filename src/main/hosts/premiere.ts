import { join } from 'path'
import type { HostAdapter, HostInstall } from './types'
import { appData, isWin, macSupport, programFiles, scanInstalls, withOverride } from './util'

function scan(): HostInstall[] {
  const bases = isWin ? [join(programFiles()[0], 'Adobe')] : ['/Applications']
  return scanInstalls(bases, /Adobe Premiere Pro/i, /(\d{4})/)
}

export const PremiereAdapter: HostAdapter = {
  id: 'premiere',
  displayName: 'Premiere Pro',

  async detect(overrides = {}) {
    return withOverride('premiere', overrides, scan)
  },

  resolveTarget(target) {
    switch (target) {
      // Shared Adobe MediaCore plug-ins folder (effects/transitions). Needs write access.
      case 'plugins':
        return isWin
          ? join(programFiles()[0], 'Adobe', 'Common', 'Plug-ins', '7.0', 'MediaCore')
          : '/Library/Application Support/Adobe/Common/Plug-ins/7.0/MediaCore'
      case 'cep':
        return isWin
          ? join(appData(), 'Adobe', 'CEP', 'extensions')
          : join(macSupport(), 'Adobe', 'CEP', 'extensions')
      case 'uxp':
        return isWin
          ? join(appData(), 'Adobe', 'UXP', 'Plugins', 'External')
          : join(macSupport(), 'Adobe', 'UXP', 'Plugins', 'External')
      default:
        return null
    }
  },
}
