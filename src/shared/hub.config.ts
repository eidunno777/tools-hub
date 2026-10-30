/**
 * hub.config.ts — single file to edit when forking the hub for a new team.
 *
 * A fork replaces these values and the contents of logo/. Everything else
 * in the codebase picks them up automatically.
 */
export const HubConfig = {
  /** Human-readable product name shown in the UI and window title. */
  productName: 'EWL Tools Manager',

  /** Electron appId used for packaging and system notifications. */
  appId: 'com.ewl.tools',

  /**
   * GitHub "<owner>/<repo>" that hosts release assets for self-update.
   * Releases must be in the format produced by the CI workflow.
   */
  releasesRepo: 'eidunno777/ewl-tools-releases',

  /**
   * Sub-folder inside os.tmpdir() used for downloaded installers and
   * extracted files. Keep it short and filesystem-safe.
   */
  tempFolderName: 'ewl-tools',

  /**
   * Prefix for environment variables injected into post-install scripts.
   * E.g. QUIET mode: `${installerEnvVarPrefix}_QUIET=1`
   */
  installerEnvVarPrefix: 'HZOS_INSTALLER',

  /**
   * String written to `.install-channel.json` inside bundle installs so
   * the installed app knows it was deployed by this hub.
   */
  installChannelName: 'ewl-tools',

  /**
   * Suggested default source paths used during first-run onboarding.
   * These are globs / absolute paths that expandPath() understands.
   * The hub will try them in order, showing the first that exists.
   */
  defaultSourcePaths: {
    windows: 'G:\\My Drive\\Tools\\EWL-Tools-Manager',
    mac: '~/Library/CloudStorage/GoogleDrive-*/My Drive/Tools/EWL-Tools-Manager',
  },
} as const
