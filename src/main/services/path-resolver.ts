import { join, basename } from 'path'
import { homedir } from 'os'
import { existsSync, readdirSync } from 'fs'
import type { ToolType } from '../../shared/types'

const isWin = process.platform === 'win32'

/** Expand ~ and single-level globs (* in directory names) in a path. Also
 *  expands the Windows-style env-var syntax %USERPROFILE% / %APPDATA% /
 *  %LOCALAPPDATA% used in some bundle-type catalog entries. */
export function expandPath(p: string): string | null {
  let resolved = p

  // Expand Windows env vars like %USERPROFILE% / %LOCALAPPDATA% / %APPDATA%
  // regardless of platform — mac/linux installs of these tools are rare,
  // but our catalog entries are cross-platform and we want a clean failure
  // mode (return null) rather than half-resolved paths.
  resolved = resolved.replace(/%([^%]+)%/g, (_, name) => {
    const fromEnv = process.env[name]
    if (fromEnv) return fromEnv
    if (name === 'USERPROFILE') return homedir()
    if (name === 'APPDATA') return join(homedir(), 'AppData', 'Roaming')
    if (name === 'LOCALAPPDATA') return join(homedir(), 'AppData', 'Local')
    return ''
  })

  // Expand ~
  if (resolved.startsWith('~')) resolved = resolved.replace(/^~/, homedir())

  // Normalize backslashes to forward slashes for glob walking. join()
  // re-normalizes per platform at the end.
  resolved = resolved.replace(/\\/g, '/')

  // If no glob, return as-is (existence check is caller's job)
  if (!resolved.includes('*')) return resolved

  // Expand the first glob segment
  const parts = resolved.split('/')
  let built = ''
  for (const part of parts) {
    if (!part) {
      built = '/'
      continue
    }
    if (part.includes('*')) {
      const pattern = new RegExp('^' + part.replace(/\*/g, '.*') + '$')
      try {
        const entries = readdirSync(built || '/', { withFileTypes: true })
        const match = entries.find((e) => e.isDirectory() && pattern.test(e.name))
        if (!match) return null
        built = join(built, match.name)
      } catch {
        return null
      }
    } else {
      built = join(built, part)
    }
  }

  return built
}

/** Find the C4D user preferences plugins directory for a given app path */
function resolveC4dUserPluginsDir(appPath: string): string {
  return resolveC4dUserDir(appPath, 'prefs', 'plugins') || join(appPath, 'plugins')
}

/** Find a C4D user preferences subdirectory for a given app path */
function resolveC4dUserDir(appPath: string, ...subPath: string[]): string {
  const appName = basename(appPath)
  const maxonDir = isWin
    ? join(homedir(), 'AppData', 'Roaming', 'Maxon')
    : join(homedir(), 'Library', 'Preferences', 'Maxon')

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

/** Resolve the AE subdirectory — on Windows it's nested under "Support Files", on Mac it's flat */
function aeDir(appPath: string, ...subPath: string[]): string {
  return isWin
    ? join(appPath, 'Support Files', ...subPath)
    : join(appPath, ...subPath)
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
        ? join(aeDir(appPath, 'Scripts'), 'ScriptUI Panels')
        : aeDir(appPath, 'Scripts')

    case 'cep_extension':
      return isWin
        ? join(homedir(), 'AppData', 'Roaming', 'Adobe', 'CEP', 'extensions')
        : join(homedir(), 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions')

    case 'ae_preset':
      if (!appPath) throw new Error('App path required for ae_preset')
      return aeDir(appPath, 'User Presets')

    case 'ae_template':
      if (!appPath) throw new Error('App path required for ae_template')
      return aeDir(appPath, 'Scripts')

    case 'ae_plugin':
      if (!appPath) throw new Error('App path required for ae_plugin')
      return aeDir(appPath, 'Plug-ins')

    case 'c4d_plugin':
      if (!appPath) throw new Error('App path required for c4d_plugin')
      return resolveC4dUserPluginsDir(appPath)

    case 'c4d_script':
      if (!appPath) throw new Error('App path required for c4d_script')
      return resolveC4dUserDir(appPath, 'library', 'scripts')

    case 'houdini_package':
      if (!appPath) throw new Error('App path required for houdini_package')
      return join(appPath, 'packages')

    case 'figma_plugin':
      return ''

    case 'os_tool':
      return ''

    default:
      throw new Error(`Unknown tool type: ${toolType}`)
  }
}
