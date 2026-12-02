import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import type { HostDef } from '../../shared/host-defs'
import type { HostInstall } from './types'
import { defineBuiltinHost, resolveFromDef } from './builtin'

const USER_ADDONS = {
  windows: '{appData}/Blender Foundation/Blender/{version}/scripts/addons',
  mac: '{appData}/Blender/{version}/scripts/addons',
}

/**
 * `addons` is the user's own scripts folder for the selected Blender version
 * (no admin needed). `app-addons` is the folder inside the Blender install.
 * Linux has no template (`~/.config/blender/<ver>/...`); the `resolve` hook covers it.
 */
export const BLENDER_DEF: HostDef = {
  id: 'blender',
  displayName: 'Blender',
  targets: {
    addons: { path: USER_ADDONS },
    'user-addons': { path: USER_ADDONS },
    'app-addons': { path: '{installPath}/scripts/addons' },
    scripts: { path: '{installPath}/scripts' },
  },
}

function getBlenderBases(): string[] {
  if (process.platform === 'win32') {
    const pf = process.env['ProgramFiles'] ?? 'C:\\Program Files'
    const pf86 = process.env['ProgramFiles(x86)']
    const bases = [join(pf, 'Blender Foundation')]
    if (pf86) bases.push(join(pf86, 'Blender Foundation'))
    return bases
  }
  if (process.platform === 'darwin') {
    return ['/Applications']
  }
  return ['/usr/bin', '/usr/local/bin', join(homedir(), '.local', 'share', 'blender')]
}

function scanBlender(): HostInstall[] {
  const found: HostInstall[] = []
  for (const base of getBlenderBases()) {
    if (!existsSync(base)) continue
    try {
      readdirSync(base, { withFileTypes: true })
        .filter((e) => e.isDirectory() && /blender/i.test(e.name))
        .forEach((e) => {
          const m = e.name.match(/(\d+\.\d+)/)
          found.push({ version: m ? m[1] : 'Unknown', installPath: join(base, e.name) })
        })
    } catch { /* ignore */ }
  }
  return found.sort((a, b) => b.version.localeCompare(a.version))
}

/** `<install>/<version>/scripts/addons` (the version folder holds the bundled scripts). */
function getAppAddonsDir(installPath: string): string {
  try {
    const versionDir = readdirSync(installPath, { withFileTypes: true }).find(
      (e) => e.isDirectory() && /^\d+\.\d+/.test(e.name)
    )
    if (versionDir) return join(installPath, versionDir.name, 'scripts', 'addons')
  } catch {
    /* fall through */
  }
  return join(installPath, 'scripts', 'addons')
}

export const BlenderAdapter = defineBuiltinHost(BLENDER_DEF, {
  async detect(overrides = {}): Promise<HostInstall[]> {
    if (overrides['blender']) {
      const p = overrides['blender']
      if (existsSync(p)) {
        const m = p.match(/(\d+\.\d+)/)
        return [{ version: m ? m[1] : 'Custom', installPath: p }]
      }
    }
    return scanBlender()
  },

  resolve(target, install) {
    switch (target) {
      case 'addons':
      case 'user-addons': {
        // Blender's user folder is major.minor, even when the install folder says 4.2.1.
        const version = install.version.match(/^\d+\.\d+/)?.[0]
        if (!version) return null
        if (process.platform === 'linux') return join(homedir(), '.config', 'blender', version, 'scripts', 'addons')
        return resolveFromDef(BLENDER_DEF, target, { ...install, version })
      }
      case 'app-addons':
        return install.installPath ? getAppAddonsDir(install.installPath) : null
      default:
        return undefined
    }
  },
})
