import { mkdirSync, cpSync } from 'fs'
import { join } from 'path'
import type { ToolManifest } from '../../../shared/types'

export async function installC4dPlugin(
  tool: ToolManifest,
  downloadedPath: string,
  installDir: string
): Promise<void> {
  const pluginDir = join(installDir, tool.folderName || tool.id)
  mkdirSync(pluginDir, { recursive: true })
  cpSync(downloadedPath, pluginDir, { recursive: true })
}
