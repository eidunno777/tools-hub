import { execFile } from 'child_process'
import { existsSync, chmodSync } from 'fs'
import { join } from 'path'
import type { ToolManifest } from '../../../shared/types'

export async function installOsTool(
  tool: ToolManifest,
  downloadedPath: string
): Promise<void> {
  const platform = process.platform
  const installer = tool.platformInstaller

  if (!installer) {
    throw new Error(`No platform installer configured for ${tool.name}`)
  }

  if (platform === 'win32' && installer.windows) {
    const installerPath = join(downloadedPath, installer.windows.path)
    if (!existsSync(installerPath)) {
      throw new Error(`Installer not found: ${installerPath}`)
    }

    const { type } = installer.windows
    await runExecFile(
      type === 'bat'
        ? ['cmd.exe', ['/c', installerPath]]
        : type === 'ps1'
          ? ['powershell.exe', ['-ExecutionPolicy', 'Bypass', '-File', installerPath]]
          : [installerPath, []],
      downloadedPath
    )
  } else if (platform === 'darwin' && installer.mac) {
    const installerPath = join(downloadedPath, installer.mac.path)
    if (!existsSync(installerPath)) {
      throw new Error(`Installer not found: ${installerPath}`)
    }

    if (installer.mac.type === 'pkg') {
      // Launch the macOS Installer GUI and wait for it to close
      await runExecFile(['open', ['-W', installerPath]], downloadedPath)
    } else {
      // Ensure executable bit is set (common on extracted zips)
      try { chmodSync(installerPath, 0o755) } catch { /* ignore */ }
      await runExecFile([installerPath, []], downloadedPath)
    }
  } else {
    throw new Error(`No installer available for platform: ${platform}`)
  }
}

/** Wraps execFile in a Promise. Accepts [cmd, args] tuple. */
function runExecFile(
  [cmd, args]: [string, string[]],
  cwd: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd }, (error) => {
      if (error) reject(error)
      else resolve()
    })
  })
}
