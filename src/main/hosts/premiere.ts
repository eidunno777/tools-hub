import { join } from 'path'
import type { HostDef } from '../../shared/host-defs'
import type { HostInstall } from './types'
import { isWin, programFiles, scanInstalls, withOverride } from './util'
import { defineBuiltinHost } from './builtin'
import { enableCepDebugMode } from './cep'

export const PREMIERE_DEF: HostDef = {
  id: 'premiere',
  displayName: 'Premiere Pro',
  targets: {
    // Shared Adobe MediaCore plug-ins folder (effects/transitions). Needs write access.
    plugins: {
      path: {
        windows: '{programFiles}/Adobe/Common/Plug-ins/7.0/MediaCore',
        mac: '/Library/Application Support/Adobe/Common/Plug-ins/7.0/MediaCore',
      },
    },
    cep: { path: '{appData}/Adobe/CEP/extensions' },
    uxp: { path: '{appData}/Adobe/UXP/Plugins/External' },
  },
}

function scan(): HostInstall[] {
  const bases = isWin ? [join(programFiles()[0], 'Adobe')] : ['/Applications']
  return scanInstalls(bases, /Adobe Premiere Pro/i, /(\d{4})/)
}

export const PremiereAdapter = defineBuiltinHost(PREMIERE_DEF, {
  async detect(overrides = {}) {
    return withOverride('premiere', overrides, scan)
  },

  async postInstall(target: string): Promise<void> {
    if (target === 'cep') await enableCepDebugMode()
  },
})
