import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import type { HostDef } from '../../shared/host-defs'
import type { HostInstall } from './types'
import { defineBuiltinHost } from './builtin'
import { expandHostPath } from './host-paths'

const userPresets = (sub: string): string => `{appData}/Adobe/Adobe Photoshop {version}/Presets/${sub}`
const appPresets = (sub: string): string => `{installPath}/Presets/${sub}`

/**
 * Where Photoshop loads from, per target. A target must point at a folder the host really reads:
 * a copy anywhere else installs "successfully" and never shows up.
 *
 * Scripts: File > Scripts is built from `<Photoshop install folder>\Presets\Scripts` only (Program Files
 * on Windows, Applications on macOS). A per-user Presets\Scripts folder is NOT scanned, so `scripts`
 * always resolves to the app folder. Writing there needs admin rights on Windows (UAC prompt).
 *
 * Actions, patterns and brushes default to the user's own Presets folders (no admin needed); the
 * `app-*` targets write into the install folder instead.
 */
export const PHOTOSHOP_DEF: HostDef = {
  id: 'photoshop',
  displayName: 'Photoshop',
  targets: {
    scripts: { path: appPresets('Scripts') },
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

  /**
   * Hub versions from 2026-12-02 on installed scripts into the per-user Presets\Scripts folder,
   * which Photoshop never reads. Tools left there are cleaned up on reinstall/uninstall.
   */
  stray(target, install) {
    if (!install.version) return []
    if (target !== 'scripts' && target !== 'app-scripts') return []
    const dir = expandHostPath(userPresets('Scripts'), { installPath: install.installPath, version: install.version })
    return dir ? [dir] : []
  },
})
