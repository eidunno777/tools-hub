import { mkdirSync, cpSync } from 'fs'
import { join } from 'path'
import { execSync } from 'child_process'
import type { ToolManifest } from '../../../shared/types'

export async function installCepExtension(
  tool: ToolManifest,
  downloadedPath: string,
  installDir: string
): Promise<void> {
  const extensionDir = join(installDir, tool.folderName || tool.id)
  mkdirSync(extensionDir, { recursive: true })

  // Copy extracted folder contents to extension directory
  cpSync(downloadedPath, extensionDir, { recursive: true })

  // Enable unsigned CEP extensions in debug mode (required for sideloaded panels)
  if (process.platform === 'win32') {
    try {
      for (const version of ['11', '10', '9']) {
        execSync(
          `reg add "HKCU\\Software\\Adobe\\CSXS.${version}" /v PlayerDebugMode /t REG_SZ /d 1 /f`,
          { stdio: 'ignore' }
        )
      }
    } catch {
      // Non-critical
    }
  } else if (process.platform === 'darwin') {
    try {
      for (const version of ['11', '10', '9']) {
        execSync(
          `defaults write com.adobe.CSXS.${version} PlayerDebugMode 1`,
          { stdio: 'ignore' }
        )
      }
    } catch {
      // Non-critical
    }
  }
}
