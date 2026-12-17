import type { HostDef } from '../../shared/host-defs'
import { isWin, programFiles, scanInstalls, withOverride } from './util'
import { defineBuiltinHost } from './builtin'

/**
 * Nuke reads the per-user `~/.nuke` folder (`%USERPROFILE%\.nuke` on Windows) in every version.
 * It is on both the plugin path and sys.path, so a `.gizmo` there appears under its own menu entry
 * and a `.py` there is importable from `menu.py` / `init.py` with no path edits.
 * Installs live in `Nuke<major>.<minor>v<n>` folders (also holds NukeX, Nuke Studio, Nuke Indie).
 */
export const NUKE_DEF: HostDef = {
  id: 'nuke',
  displayName: 'Nuke',
  targets: {
    gizmos: { path: '{home}/.nuke' },
    python: { path: '{home}/.nuke' },
  },
}

function scan() {
  const bases = isWin ? programFiles() : ['/Applications']
  return scanInstalls(bases, /^Nuke\d/i, /(\d+\.\d+)/).map((i) => ({
    ...i,
    version: i.version === 'Unknown' ? 'Installed' : i.version,
  }))
}

export const NukeAdapter = defineBuiltinHost(NUKE_DEF, {
  async detect(overrides = {}) {
    return withOverride('nuke', overrides, scan)
  },
})
