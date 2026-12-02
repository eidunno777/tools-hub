import type { HostDef } from '../../shared/host-defs'
import { isWin, programFiles, scanInstalls, withOverride } from './util'
import { defineBuiltinHost } from './builtin'

/**
 * User folder (per Cavalry docs, "Scripts menu"): `%APPDATA%\Cavalry\Scripts`
 * on Windows, `~/Library/Application Support/Cavalry/Scripts` on macOS.
 * Scripts are `.js` / `.jsc`; the menu hot-loads them (no restart).
 */
export const CAVALRY_DEF: HostDef = {
  id: 'cavalry',
  displayName: 'Cavalry',
  targets: {
    scripts: { path: '{appData}/Cavalry/Scripts' },
    'user-data': { path: '{appData}/Cavalry' },
  },
}

function scan() {
  const bases = isWin ? programFiles() : ['/Applications']
  return scanInstalls(bases, /^Cavalry/i, /(\d+\.\d+(?:\.\d+)?)/).map((i) => ({
    ...i,
    version: i.version === 'Unknown' ? 'Installed' : i.version,
  }))
}

export const CavalryAdapter = defineBuiltinHost(CAVALRY_DEF, {
  async detect(overrides = {}) {
    return withOverride('cavalry', overrides, scan)
  },
})
