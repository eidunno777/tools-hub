import { shell } from 'electron'
import type { ToolManifest } from '../../../shared/types'

export async function installFigmaPlugin(tool: ToolManifest): Promise<void> {
  const url = tool.openUrl || tool.downloadUrl
  if (url) {
    await shell.openExternal(url)
  }
}
