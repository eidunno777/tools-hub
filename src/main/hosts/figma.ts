import type { HostAdapter, HostInstall } from './types'

/**
 * Figma adapter — Figma plugins are web-based and have no local install path.
 * The "install" action just opens the plugin's URL in the default browser.
 * The adapter returns no detected installs (figma is always "available").
 */
export const FigmaAdapter: HostAdapter = {
  id: 'figma',
  displayName: 'Figma',

  async detect(): Promise<HostInstall[]> {
    // Figma is a web/desktop app with no detectable local installation path
    // that varies by tool. Return a synthetic "always-available" entry so
    // the card can still show an action button.
    return [{ version: 'web', installPath: '' }]
  },

  resolveTarget(target: string): string | null {
    // Figma tools are opened via browser; there's no filesystem install path.
    if (target === 'plugin') return null
    return null
  },
}
