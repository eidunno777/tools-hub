/**
 * types.ts — core interfaces for host-application adapters.
 *
 * A HostAdapter encapsulates everything the hub needs to know about one
 * host application (After Effects, Cinema 4D, Houdini, etc.):
 *
 *   detect()          — find installed versions on this machine
 *   resolveTarget()   — map a logical target name to an absolute install path
 *   postInstall()     — optional side-effects after a file copy (e.g. CEP registry)
 *   preUninstall()    — optional cleanup before file deletion
 *
 * Adding a new host means creating one file that implements this interface
 * and registering it in registry.ts. No other file needs to change.
 */
import type { HostDef } from '../../shared/host-defs'

export interface HostInstall {
  /** Version label shown in the UI, e.g. '2024', '2025', '21.0'. */
  version: string
  /**
   * Primary installation directory of the host app.
   * For Houdini this is the install path (not the pref dir).
   */
  installPath: string
  /**
   * Separate user-preferences directory when it differs from installPath.
   * Used for Houdini where tools go into the pref dir.
   */
  prefsPath?: string
}

export interface HostAdapter {
  readonly id: string
  readonly displayName: string

  /** Declarative description (targets as path templates). Built-in hosts expose theirs so they read like custom hosts. */
  readonly def?: HostDef

  /**
   * Return all detected installations of this host on the current machine.
   * Pass a non-empty `overrides` map to substitute one or more paths
   * from the user's Settings instead of auto-detecting them.
   */
  detect(overrides?: Record<string, string>): Promise<HostInstall[]>

  /**
   * Map a logical target name (e.g. 'scripts', 'cep', 'plugins') to the
   * absolute filesystem path where the tool should be installed for the
   * given host installation.  Returns null when the target is unknown.
   */
  resolveTarget(target: string, install: HostInstall): string | null

  /**
   * Other folders where a tool for `target` may already live: where earlier
   * Tools Hub versions installed it, or the explicit alternative folder.
   * Used only to detect and uninstall, never to install.
   */
  legacyTargetDirs?(target: string, install: HostInstall): string[]

  /**
   * Folders an earlier Tools Hub version installed `target` into although the host never loads
   * from them. A copy there is not an install: it never counts as installed, and installing or
   * uninstalling the tool removes the hub's own copies and links from it.
   */
  strayTargetDirs?(target: string, install: HostInstall): string[]

  /**
   * Optional callback run AFTER the files have been copied/installed.
   * Use for side effects like enabling CEP debug mode or registering
   * a LaunchAgent.
   */
  postInstall?(target: string, install: HostInstall): Promise<void>

  /**
   * Optional callback run BEFORE files are deleted on uninstall.
   * Use for cleanup like disabling registry keys or stopping services.
   */
  preUninstall?(target: string, install: HostInstall): Promise<void>
}
