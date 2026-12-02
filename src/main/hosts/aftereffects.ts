import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import type { HostDef } from '../../shared/host-defs'
import type { HostInstall } from './types'
import { defineBuiltinHost } from './builtin'
import { enableCepDebugMode } from './cep'

export const AE_DEF: HostDef = {
  id: 'aftereffects',
  displayName: 'After Effects',
  targets: {
    scripts: { path: { windows: '{installPath}/Support Files/Scripts', mac: '{installPath}/Scripts' } },
    scriptui: { path: { windows: '{installPath}/Support Files/Scripts/ScriptUI Panels', mac: '{installPath}/Scripts/ScriptUI Panels' } },
    presets: { path: { windows: '{installPath}/Support Files/User Presets', mac: '{installPath}/User Presets' } },
    templates: { path: { windows: '{installPath}/Support Files/Scripts', mac: '{installPath}/Scripts' } },
    plugins: { path: { windows: '{installPath}/Support Files/Plug-ins', mac: '{installPath}/Plug-ins' } },
    // CEP panels are per-user and shared by every Adobe app; no version needed.
    cep: { path: '{appData}/Adobe/CEP/extensions' },
  },
}

function scanInstalls(base: string): HostInstall[] {
  if (!existsSync(base)) return []
  try {
    return readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /Adobe After Effects/i.test(e.name))
      .map((e) => {
        const m = e.name.match(/(\d{4})/)
        return {
          version: m ? m[1] : 'Unknown',
          installPath: join(base, e.name),
        }
      })
      .sort((a, b) => b.version.localeCompare(a.version))
  } catch {
    return []
  }
}

export const AfterEffectsAdapter = defineBuiltinHost(AE_DEF, {
  async detect(overrides = {}): Promise<HostInstall[]> {
    if (overrides['aftereffects']) {
      const p = overrides['aftereffects']
      if (existsSync(p)) {
        const m = p.match(/(\d{4})/)
        return [{ version: m ? m[1] : 'Custom', installPath: p }]
      }
    }
    const base = process.platform === 'win32' ? 'C:\\Program Files\\Adobe' : '/Applications'
    return scanInstalls(base)
  },

  async postInstall(target: string): Promise<void> {
    if (target === 'cep') await enableCepDebugMode()
  },
})
