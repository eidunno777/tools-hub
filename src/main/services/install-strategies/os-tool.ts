import { exec, execSync } from 'child_process'
import { existsSync } from 'fs'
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

    if (installer.windows.requiresAdmin) {
      const escaped = installerPath.replace(/'/g, "''")
      const cmd =
        installer.windows.type === 'bat'
          ? `Start-Process cmd -WindowStyle Hidden -ArgumentList '/c ""${escaped}""' -Verb RunAs -Wait`
          : `Start-Process powershell -WindowStyle Hidden -ArgumentList '-File ""${escaped}""' -Verb RunAs -Wait`

      return new Promise((resolve, reject) => {
        exec(`powershell -Command "${cmd}"`, { cwd: downloadedPath }, (error) => {
          if (error) reject(error)
          else resolve()
        })
      })
    } else {
      execSync(`"${installerPath}"`, { cwd: downloadedPath })
    }
  } else if (platform === 'darwin' && installer.mac) {
    const installerPath = join(downloadedPath, installer.mac.path)
    if (!existsSync(installerPath)) {
      throw new Error(`Installer not found: ${installerPath}`)
    }

    execSync(`chmod +x "${installerPath}"`)
    execSync(`"${installerPath}"`, { cwd: downloadedPath })
  } else {
    throw new Error(`No installer available for platform: ${platform}`)
  }
}
