import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import { exec } from 'child_process'
import type { HostAdapter, HostInstall } from './types'

const CSXS_VERSIONS = ['12', '11', '10', '9']

function aeDir(installPath: string, ...sub: string[]): string {
  return process.platform === 'win32'
    ? join(installPath, 'Support Files', ...sub)
    : join(installPath, ...sub)
}

function cepDir(): string {
  return process.platform === 'win32'
    ? join(homedir(), 'AppData', 'Roaming', 'Adobe', 'CEP', 'extensions')
    : join(homedir(), 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions')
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

async function enableCepDebugMode(): Promise<void> {
  for (const v of CSXS_VERSIONS) {
    if (process.platform === 'win32') {
      await new Promise<void>((resolve) => {
        exec(
          `reg add "HKCU\\Software\\Adobe\\CSXS.${v}" /v PlayerDebugMode /t REG_SZ /d 1 /f`,
          () => resolve()
        )
      })
    } else {
      await new Promise<void>((resolve) => {
        exec(`defaults write com.adobe.CSXS.${v} PlayerDebugMode 1`, () => resolve())
      })
    }
  }
}

export const AfterEffectsAdapter: HostAdapter = {
  id: 'aftereffects',
  displayName: 'After Effects',

  async detect(overrides = {}): Promise<HostInstall[]> {
    if (overrides['aftereffects']) {
      const p = overrides['aftereffects']
      if (existsSync(p)) {
        const m = p.match(/(\d{4})/)
        return [{ version: m ? m[1] : 'Custom', installPath: p }]
      }
    }
    const base =
      process.platform === 'win32'
        ? 'C:\\Program Files\\Adobe'
        : '/Applications'
    return scanInstalls(base)
  },

  resolveTarget(target: string, install: HostInstall): string | null {
    switch (target) {
      case 'scripts':
        return aeDir(install.installPath, 'Scripts')
      case 'scriptui':
        return join(aeDir(install.installPath, 'Scripts'), 'ScriptUI Panels')
      case 'presets':
        return aeDir(install.installPath, 'User Presets')
      case 'templates':
        return aeDir(install.installPath, 'Scripts')
      case 'plugins':
        return aeDir(install.installPath, 'Plug-ins')
      case 'cep':
        return cepDir()
      default:
        return null
    }
  },

  async postInstall(target: string): Promise<void> {
    if (target === 'cep') {
      await enableCepDebugMode()
    }
  },
}
