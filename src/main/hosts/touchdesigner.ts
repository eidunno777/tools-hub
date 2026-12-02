import type { HostDef } from '../../shared/host-defs'
import { isWin, programFiles, scanInstalls, withOverride } from './util'
import { defineBuiltinHost } from './builtin'
import { join } from 'path'

/** Per-user TouchDesigner folder; Palette and Plugins here load in every version. */
export const TOUCHDESIGNER_DEF: HostDef = {
  id: 'touchdesigner',
  displayName: 'TouchDesigner',
  targets: {
    palette: { path: '{documents}/Derivative/Palette' },
    plugins: { path: '{documents}/Derivative/Plugins' },
  },
}

function scan() {
  const bases = isWin ? programFiles().map((p) => join(p, 'Derivative')) : ['/Applications']
  return scanInstalls(bases, /^TouchDesigner/i, /(\d{4}\.\d+)/).map((i) => ({
    ...i,
    version: i.version === 'Unknown' ? 'Installed' : i.version,
  }))
}

export const TouchDesignerAdapter = defineBuiltinHost(TOUCHDESIGNER_DEF, {
  async detect(overrides = {}) {
    return withOverride('touchdesigner', overrides, scan)
  },
})
