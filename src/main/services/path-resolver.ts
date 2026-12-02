import { join } from 'path'
import { homedir } from 'os'
import { readdirSync } from 'fs'
import type { ToolType } from '../../shared/types'
import { C4D_PREFS_MISSING } from '../hosts/c4d-paths'
import { hostTargetNeedsVersion, resolveHostToolDir, toolHostTarget } from '../hosts/registry'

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

/**
 * Install folder for a legacy `toolType`. A thin wrapper over the host resolver
 * (`toolTypeToHostTarget` → `resolveHostToolDir`), so it can't drift from what
 * detect and uninstall use. Returns '' for types with no host folder (figma, os_tool).
 */
export function resolveInstallPath(
  toolType: ToolType,
  appPath?: string,
  isScriptUIPanel?: boolean
): string {
  const ht = toolHostTarget({ toolType, isScriptUIPanel })
  if (!ht) throw new Error(`Unknown tool type: ${toolType}`)
  if (ht.hostId === 'figma' || ht.hostId === 'os') return ''

  const dir = resolveHostToolDir(ht.hostId, ht.target, appPath)
  if (dir) return dir
  if (hostTargetNeedsVersion(ht.hostId, ht.target) && !appPath) throw new Error(`App path required for ${toolType}`)
  if (ht.hostId === 'cinema4d') throw new Error(C4D_PREFS_MISSING)
  throw new Error(`Unknown tool type: ${toolType}`)
}
