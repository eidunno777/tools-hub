import { join, basename } from 'path'
import { homedir } from 'os'
import { existsSync, readdirSync } from 'fs'
import type { ToolType } from '../../shared/types'

const isWin = process.platform === 'win32'

/** Find the C4D user preferences plugins directory for a given app path */
function resolveC4dUserPluginsDir(appPath: string): string {
  return resolveC4dUserDir(appPath, 'prefs', 'plugins') || join(appPath, 'plugins')
}

/** Find a C4D user preferences subdirectory for a given app path */
function resolveC4dUserDir(appPath: string, ...subPath: string[]): string {
  const appName = basename(appPath)
  const maxonDir = join(homedir(), 'AppData', 'Roaming', 'Maxon')

  if (existsSync(maxonDir)) {
    try {
      const match = readdirSync(maxonDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name.startsWith(appName))
        .map((e) => join(maxonDir, e.name, ...subPath))
        .find((p) => existsSync(p))
      if (match) return match
    } catch {
      // fall through
    }
  }

  return join(appPath, ...subPath)
}

export function resolveInstallPath(
  toolType: ToolType,
  appPath?: string,
  isScriptUIPanel?: boolean
): string {
  switch (toolType) {
    case 'jsx_script':
      if (!appPath) throw new Error('App path required for jsx_script')
      return isScriptUIPanel
        ? join(appPath, 'Support Files', 'Scripts', 'ScriptUI Panels')
        : join(appPath, 'Support Files', 'Scripts')

    case 'cep_extension':
      return isWin
        ? join(homedir(), 'AppData', 'Roaming', 'Adobe', 'CEP', 'extensions')
        : join(homedir(), 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions')

    case 'ae_preset':
      if (!appPath) throw new Error('App path required for ae_preset')
      return join(appPath, 'Support Files', 'User Presets')

    case 'ae_template':
      if (!appPath) throw new Error('App path required for ae_template')
      return join(appPath, 'Support Files', 'Scripts')

    case 'ae_plugin':
      if (!appPath) throw new Error('App path required for ae_plugin')
      return join(appPath, 'Support Files', 'Plug-ins')

    case 'c4d_plugin':
      if (!appPath) throw new Error('App path required for c4d_plugin')
      return resolveC4dUserPluginsDir(appPath)

    case 'c4d_script':
      if (!appPath) throw new Error('App path required for c4d_script')
      return resolveC4dUserDir(appPath, 'library', 'scripts')

    case 'figma_plugin':
      return ''

    case 'os_tool':
      return ''

    default:
      throw new Error(`Unknown tool type: ${toolType}`)
  }
}
