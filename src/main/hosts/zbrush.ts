import { existsSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import type { HostDef } from '../../shared/host-defs'
import type { HostInstall } from './types'
import { appData, isWin, macSupport, programFiles, scanInstalls, withOverride } from './util'
import { defineBuiltinHost } from './builtin'

/**
 * ZBrush <= 2026.0.1 loads plugins and scripts from the app folder (Program Files / Applications);
 * `app-plugins` always means that. ZBrush 2026.1+ stopped reading the install folder for custom
 * plugins and uses a per-user `ZBrush_<hash>` folder, which the `resolve` hook finds (when it
 * exists) for `plugins`. `scripts` stays in the app folder (ZScripts) for every version.
 */
export const ZBRUSH_DEF: HostDef = {
  id: 'zbrush',
  displayName: 'ZBrush',
  targets: {
    plugins: { path: '{installPath}/ZStartup/ZPlugs64' },
    'app-plugins': { path: '{installPath}/ZStartup/ZPlugs64' },
    scripts: { path: '{installPath}/ZScripts' },
  },
}

function scan(): HostInstall[] {
  const bases = isWin
    ? programFiles().flatMap((p) => [p, join(p, 'Maxon'), join(p, 'Pixologic')])
    : ['/Applications', '/Applications/Maxon', '/Applications/Pixologic']
  return scanInstalls(bases, /ZBrush/i, /(\d{4})/)
}

/** Parent folders of `ZBrush_<hash>` user asset folders (the macOS location varies by report). */
function userAssetBases(): string[] {
  return isWin
    ? [join(appData(), 'Maxon')]
    : [join(macSupport(), 'Maxon'), join(homedir(), 'Library', 'Preferences', 'Maxon')]
}

/** Newest `ZBrush_<hash>` user asset folder, or null when ZBrush has not created one. */
export function zbrushUserAssetDir(): string | null {
  let best: { path: string; mtime: number } | null = null
  for (const base of userAssetBases()) {
    if (!existsSync(base)) continue
    try {
      for (const e of readdirSync(base, { withFileTypes: true })) {
        if (!e.isDirectory() || !/^ZBrush_/i.test(e.name)) continue
        const path = join(base, e.name)
        const mtime = statSync(path).mtimeMs
        if (!best || mtime > best.mtime) best = { path, mtime }
      }
    } catch {
      /* unreadable base */
    }
  }
  return best?.path ?? null
}

export const ZBrushAdapter = defineBuiltinHost(ZBRUSH_DEF, {
  async detect(overrides = {}) {
    return withOverride('zbrush', overrides, scan)
  },

  resolve(target, install) {
    if (target !== 'plugins') return undefined
    if (!install.installPath) return null
    if (Number(install.version) >= 2026) {
      const user = zbrushUserAssetDir()
      if (user) return join(user, 'ZStartup', 'ZPlugs64')
    }
    return undefined
  },
})
