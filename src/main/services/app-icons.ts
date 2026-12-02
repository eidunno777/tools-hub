import { app } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import type { AppVersion, DetectedApps } from '../../shared/types'

/**
 * Hosts with no bundled artwork in the renderer (see renderer/src/lib/app-icons.tsx):
 * their icon is pulled from the installed executable instead. Bundled artwork is
 * preferred elsewhere because the OS only returns 32-48px icons, and some apps
 * (e.g. Cinema 4D) return the generic Windows application icon.
 */
const EXE_FOR_HOST: Record<string, string[]> = {
  zbrush: ['ZBrush.exe'],
  touchdesigner: ['bin/TouchDesigner.exe'],
  cavalry: ['Cavalry.exe'],
}

/** Smaller icons are almost always the generic "application" placeholder. */
const MIN_SIZE = 48

function iconTarget(hostId: string, install: AppVersion): string | null {
  if (process.platform === 'darwin') {
    return install.path.endsWith('.app') && existsSync(install.path) ? install.path : null
  }
  for (const rel of EXE_FOR_HOST[hostId] ?? []) {
    const p = join(install.path, ...rel.split('/'))
    if (existsSync(p)) return p
  }
  return null
}

/** Returns `{ [hostId]: dataUrl }` for installed hosts whose icon could be extracted. */
export async function extractAppIcons(apps: DetectedApps): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const hostId of Object.keys(EXE_FOR_HOST)) {
    for (const install of apps.hosts?.[hostId] ?? []) {
      const target = iconTarget(hostId, install)
      if (!target) continue
      try {
        const img = await app.getFileIcon(target, { size: 'large' })
        if (!img.isEmpty() && img.getSize().width >= MIN_SIZE) {
          out[hostId] = img.toDataURL()
          break
        }
      } catch {
        /* fall through to the next install */
      }
    }
  }
  return out
}
