import type { HostAdapter, HostInstall } from './types'

/**
 * OS adapter — covers os_tool and bundle toolTypes.
 *
 * OS tools and bundles don't target a specific app's directory; they install
 * to a path defined in the manifest's installDetection or installRoot fields.
 * The adapter itself doesn't resolve a path — the installer strategies read
 * the manifest directly for these types.
 */
export const OsAdapter: HostAdapter = {
  id: 'os',
  displayName: 'OS / System',

  async detect(): Promise<HostInstall[]> {
    // OS tools don't have a specific host app to detect.
    return [{ version: process.platform, installPath: '' }]
  },

  resolveTarget(target: string): string | null {
    // os_tool and bundle strategies read installRoot from the manifest directly.
    if (target === 'installer' || target === 'bundle') return null
    return null
  },
}
