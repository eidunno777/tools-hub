import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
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
      .filter((e) => e.isDirectory() && /Adobe Illustrator/i.test(e.name))
      .map((e) => {
        const m = e.name.match(/(\d{4})/)
        return { version: m ? m[1] : 'Unknown', installPath: join(base, e.name) }
      })
      .sort((a, b) => b.version.localeCompare(a.version))
  } catch {
    return []
  }
}

function resolveScriptsDir(installPath: string): string {
  // Illustrator scripts live in Presets/<locale>/Scripts. Prefer en_US, fall back to first locale dir.
  const presetsBase = join(installPath, 'Presets')
  if (existsSync(presetsBase)) {
    try {
      const locales = readdirSync(presetsBase, { withFileTypes: true })
        .filter((e) => e.isDirectory())
      const preferred = locales.find((e) => /en[_-]US/i.test(e.name)) ?? locales[0]
      if (preferred) return join(presetsBase, preferred.name, 'Scripts')
    } catch { /* fall through */ }
  }
  return join(installPath, 'Presets', 'en_US', 'Scripts')
}

export const IllustratorAdapter: HostAdapter = {
  id: 'illustrator',
  displayName: 'Illustrator',

  async detect(overrides = {}): Promise<HostInstall[]> {
    if (overrides['illustrator']) {
      const p = overrides['illustrator']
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
        return resolveScriptsDir(install.installPath)
      case 'plugins':
        return join(install.installPath, 'Plug-ins')
      default:
        return null
    }
  },
}
