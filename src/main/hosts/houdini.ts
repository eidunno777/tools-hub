import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import type { HostAdapter, HostInstall } from './types'

function detectHoudiniInstalls(): HostInstall[] {
  const home = homedir()
  const roots: string[] =
    process.platform === 'win32'
      ? [join(home, 'Documents')]
      : process.platform === 'darwin'
        ? [join(home, 'Library', 'Preferences', 'houdini')]
        : [home]

  const found: HostInstall[] = []
  for (const root of roots) {
    if (!existsSync(root)) continue
    try {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        const m = entry.isDirectory() && entry.name.match(/^(?:houdini)?(\d+\.\d+)$/i)
        if (!m) continue
        const prefsPath = join(root, entry.name)
        found.push({
          version: m[1],
          installPath: prefsPath, // for Houdini, installPath IS the pref dir
          prefsPath,
        })
      }
    } catch { /* ignore unreadable roots */ }
  }

  return found.sort((a, b) => parseFloat(b.version) - parseFloat(a.version))
}

export const HoudiniAdapter: HostAdapter = {
  id: 'houdini',
  displayName: 'Houdini',

  async detect(overrides = {}): Promise<HostInstall[]> {
    if (overrides['houdini']) {
      const p = overrides['houdini']
      if (existsSync(p)) {
        const m = p.match(/(\d+\.\d+)/)
        return [{ version: m ? m[1] : 'Custom', installPath: p, prefsPath: p }]
      }
    }
    return detectHoudiniInstalls()
  },

  resolveTarget(target: string, install: HostInstall): string | null {
    const prefsPath = install.prefsPath ?? install.installPath
    switch (target) {
      case 'packages':
        return join(prefsPath, 'packages')
      default:
        return null
    }
  },
}
