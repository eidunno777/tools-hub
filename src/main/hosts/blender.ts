import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import type { HostAdapter, HostInstall } from './types'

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

function getAddonsDir(installPath: string): string {
  // Blender <version>/scripts/addons relative to install
  const versionDir = readdirSync(installPath, { withFileTypes: true })
    .find((e) => e.isDirectory() && /^\d+\.\d+/.test(e.name))
  if (versionDir) return join(installPath, versionDir.name, 'scripts', 'addons')
  return join(installPath, 'scripts', 'addons')
}

function getUserAddonsDir(): string {
  if (process.platform === 'win32') {
    return join(homedir(), 'AppData', 'Roaming', 'Blender Foundation', 'Blender')
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'Blender')
  }
  return join(homedir(), '.config', 'blender')
}

export const BlenderAdapter: HostAdapter = {
  id: 'blender',
  displayName: 'Blender',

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

  resolveTarget(target: string, install: HostInstall): string | null {
    switch (target) {
      case 'addons': {
        try {
          return getAddonsDir(install.installPath)
        } catch {
          return join(install.installPath, 'scripts', 'addons')
        }
      }
      case 'scripts':
        return join(install.installPath, 'scripts')
      case 'user-addons':
        return getUserAddonsDir()
      default:
        return null
    }
  },
}
