import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import type { HostAdapter, HostInstall } from './types'

function getAdobeBase(): string {
  if (process.platform === 'win32') {
    return join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Adobe')
  }
  return '/Applications'
}

function scanInstalls(): HostInstall[] {
  const base = getAdobeBase()
  if (!existsSync(base)) return []
  try {
    return readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /Adobe Photoshop/i.test(e.name))
      .map((e) => {
        const m = e.name.match(/(\d{4})/)
        return { version: m ? m[1] : 'Unknown', installPath: join(base, e.name) }
      })
      .sort((a, b) => b.version.localeCompare(a.version))
  } catch {
    return []
  }
}

function presetsDir(installPath: string, ...sub: string[]): string {
  return process.platform === 'win32'
    ? join(installPath, 'Presets', ...sub)
    : join(installPath, 'Presets', ...sub)
}

function getUserPresetsDir(installPath: string, ...sub: string[]): string {
  // Adobe stores user presets in Documents/Adobe/<app>/Presets on Windows
  const docs = process.platform === 'win32'
    ? join(homedir(), 'Documents', 'Adobe', 'Photoshop')
    : join(homedir(), 'Library', 'Application Support', 'Adobe', 'Adobe Photoshop')
  const version = installPath.match(/(\d{4})/)?.[1] ?? ''
  return join(docs, version ? `${version} Settings` : 'Settings', ...sub)
}

export const PhotoshopAdapter: HostAdapter = {
  id: 'photoshop',
  displayName: 'Photoshop',

  async detect(overrides = {}): Promise<HostInstall[]> {
    if (overrides['photoshop']) {
      const p = overrides['photoshop']
      if (existsSync(p)) {
        const m = p.match(/(\d{4})/)
        return [{ version: m ? m[1] : 'Custom', installPath: p }]
      }
    }
    return scanInstalls()
  },

  resolveTarget(target: string, install: HostInstall): string | null {
    switch (target) {
      case 'scripts':
        return presetsDir(install.installPath, 'Scripts')
      case 'actions':
        return presetsDir(install.installPath, 'Actions')
      case 'patterns':
        return presetsDir(install.installPath, 'Patterns')
      case 'brushes':
        return presetsDir(install.installPath, 'Brushes')
      case 'plugins':
        return join(install.installPath, 'Plug-ins')
      case 'user-scripts':
        return getUserPresetsDir(install.installPath, 'Scripts')
      default:
        return null
    }
  },
}
