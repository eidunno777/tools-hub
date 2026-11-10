/**
 * hub.config.ts — single file to edit when forking the hub for a new team.
 *
 * A fork replaces these values and the contents of logo/. Everything else
 * in the codebase picks them up automatically.
 */
export const HubConfig = {
  /** Human-readable product name shown in the UI and window title. */
  productName: 'Tools Hub',

  /** Electron appId used for packaging and system notifications. */
  appId: 'com.toolshub.app',

  /**
   * GitHub "<owner>/<repo>" whose Releases host the installers used for
   * self-update. Releases must be in the format produced by release.yml.
   */
  releasesRepo: 'eidunno777/tools-hub',

  /**
   * Sub-folder inside os.tmpdir() used for downloaded installers and
   * extracted files. Keep it short and filesystem-safe.
   */
  tempFolderName: 'tools-hub',

  /**
   * Prefix for environment variables injected into post-install scripts.
   * E.g. QUIET mode: `${installerEnvVarPrefix}_QUIET=1`
   */
  installerEnvVarPrefix: 'TOOLS_HUB_INSTALLER',

  /**
   * String written to `.install-channel.json` inside bundle installs so
   * the installed app knows it was deployed by this hub.
   */
  installChannelName: 'tools-hub',

  /** Folder name suggested inside a cloud-synced root (Drive, Dropbox, ...). */
  sharedFolderName: 'Tools Hub',

  /** Folder name suggested for a user's private workspace (inside Documents). */
  workspaceFolderName: 'Tools Hub Workspace',

  /**
   * Userdata folder names used by earlier builds. On first launch, settings
   * and the install ledger are copied from the first one found.
   */
  legacyUserDataNames: ['ewl-tools', 'EWL Tools Manager'],
} as const
