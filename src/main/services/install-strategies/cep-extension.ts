import { mkdirSync, cpSync } from 'fs'
import { join } from 'path'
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

  // PlayerDebugMode (needed for unsigned panels) is enabled by the host adapter's postInstall,
  // which tool-installer runs for every CEP install (see hosts/cep.ts).
}
