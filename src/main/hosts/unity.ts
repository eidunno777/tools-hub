import { existsSync } from 'fs'
import { join } from 'path'
import type { HostDef } from '../../shared/host-defs'
import { isWin, withOverride, scanInstalls } from './util'
import { defineBuiltinHost } from './builtin'

/**
 * Targets:
 *   asset-store: user-level, no version needed (for .unitypackage files). Shows under Package Manager > My Assets.
 *   packages / assets: project-level. Set Settings > Host Apps > Unity to a project folder (one containing ProjectSettings/).
 */
export const UNITY_DEF: HostDef = {
  id: 'unity',
  displayName: 'Unity',
  targets: {
    'asset-store': { path: { windows: '{appData}/Unity/Asset Store-5.x', mac: '{home}/Library/Unity/Asset Store-5.x' } },
    packages: { path: '{installPath}/Packages' },
    assets: { path: '{installPath}/Assets' },
  },
}

function scan() {
  const bases = isWin
    ? [join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Unity', 'Hub', 'Editor')]
    : ['/Applications/Unity/Hub/Editor']
  return scanInstalls(bases, /^\d+\./, /(\d+\.\d+\.\d+)/)
}

function isProject(p: string): boolean {
  return existsSync(join(p, 'ProjectSettings'))
}

export const UnityAdapter = defineBuiltinHost(UNITY_DEF, {
  async detect(overrides = {}) {
    return withOverride('unity', overrides, scan)
  },

  resolve(target, install) {
    if (target === 'packages' || target === 'assets') return isProject(install.installPath) ? undefined : null
    return undefined
  },
})
