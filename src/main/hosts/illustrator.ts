import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import type { HostDef } from '../../shared/host-defs'
import type { HostInstall } from './types'
import { defineBuiltinHost } from './builtin'

/**
 * Illustrator only loads File > Scripts from `<app>/Presets/<locale>/Scripts`.
 * Adobe documents no per-user scripts folder, so there is no user-level default
 * (unlike Photoshop); installs into Program Files go through the admin prompt.
 * The locale folder is found by the `resolve` hook.
 */
export const ILLUSTRATOR_DEF: HostDef = {
  id: 'illustrator',
  displayName: 'Illustrator',
  targets: {
    scripts: { path: '{installPath}/Presets/en_US/Scripts' },
    plugins: { path: '{installPath}/Plug-ins' },
  },
}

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
  // Prefer en_US, fall back to the first locale folder that exists.
  const presetsBase = join(installPath, 'Presets')
  if (existsSync(presetsBase)) {
    try {
      const locales = readdirSync(presetsBase, { withFileTypes: true }).filter((e) => e.isDirectory())
      const preferred = locales.find((e) => /en[_-]US/i.test(e.name)) ?? locales[0]
      if (preferred) return join(presetsBase, preferred.name, 'Scripts')
    } catch { /* fall through */ }
  }
  return join(installPath, 'Presets', 'en_US', 'Scripts')
}

export const IllustratorAdapter = defineBuiltinHost(ILLUSTRATOR_DEF, {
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

  resolve(target, install) {
    if (target === 'scripts') return install.installPath ? resolveScriptsDir(install.installPath) : null
    return undefined
  },
})
