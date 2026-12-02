import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import type { HostDef } from '../../shared/host-defs'
import type { HostInstall } from './types'
import { defineBuiltinHost } from './builtin'

const userPresets = (sub: string): string => `{appData}/Adobe/Adobe Photoshop {version}/Presets/${sub}`
const appPresets = (sub: string): string => `{installPath}/Presets/${sub}`

/**
 * Default targets are the user's own Presets folders (no admin needed).
 * The `app-*` targets write into the Photoshop install folder (Program Files / Applications) instead.
 *
 * Scripts: the user-level `Presets/Scripts` folder is documented for Windows only. On macOS,
 * Photoshop 2024 has been reported to ignore it, so `scripts` stays in the app folder there;
 * use `user-scripts` to force the user folder.
 */
export const PHOTOSHOP_DEF: HostDef = {
  id: 'photoshop',
  displayName: 'Photoshop',
  targets: {
    scripts: { path: { windows: userPresets('Scripts'), mac: appPresets('Scripts') } },
    'user-scripts': { path: userPresets('Scripts') },
    'app-scripts': { path: appPresets('Scripts') },
    actions: { path: userPresets('Actions') },
    'app-actions': { path: appPresets('Actions') },
    patterns: { path: userPresets('Patterns') },
    'app-patterns': { path: appPresets('Patterns') },
    brushes: { path: userPresets('Brushes') },
    'app-brushes': { path: appPresets('Brushes') },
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

export const PhotoshopAdapter = defineBuiltinHost(PHOTOSHOP_DEF, {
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

  /** `user-scripts` has no `app-user-scripts`; the app folder copy is `app-scripts`. */
  legacy(target, install) {
    return target === 'user-scripts' && install.installPath ? [join(install.installPath, 'Presets', 'Scripts')] : []
  },
})
