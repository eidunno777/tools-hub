import { existsSync, readdirSync } from 'fs'
import { join } from 'path'
import type { HostDef } from '../../shared/host-defs'
import type { HostInstall } from './types'
import { isWin, programFiles, scanInstalls, withOverride } from './util'
import { defineBuiltinHost } from './builtin'

/**
 * Engine targets live inside the selected engine version (Epic's launcher install is under Program Files,
 * so writes go through the admin prompt). Unreal has no per-user plugin folder; `project-*` targets
 * install into a project instead: point Settings > Host Apps > Unreal at the project folder (the one with the .uproject).
 */
export const UNREAL_DEF: HostDef = {
  id: 'unreal',
  displayName: 'Unreal Engine',
  targets: {
    plugins: { path: '{installPath}/Engine/Plugins/Marketplace' },
    python: { path: '{installPath}/Engine/Content/Python' },
    'project-plugins': { path: '{installPath}/Plugins' },
    'project-python': { path: '{installPath}/Content/Python' },
  },
}

function scan(): HostInstall[] {
  const bases = isWin
    ? programFiles().map((p) => join(p, 'Epic Games'))
    : ['/Users/Shared/Epic Games']
  return scanInstalls(bases, /^UE_/i, /(\d+\.\d+)/)
}

function isProject(dir: string): boolean {
  try {
    return !!dir && existsSync(dir) && readdirSync(dir).some((f) => f.toLowerCase().endsWith('.uproject'))
  } catch {
    return false
  }
}

export const UnrealAdapter = defineBuiltinHost(UNREAL_DEF, {
  async detect(overrides = {}) {
    return withOverride('unreal', overrides, scan)
  },

  resolve(target, install) {
    if (target.startsWith('project-')) return isProject(install.installPath) ? undefined : null
    return undefined
  },
})
