/**
 * app-detector.ts — bridges the HostAdapter registry to the DetectedApps
 * type that the renderer consumes via IPC.
 *
 * The sync detection helpers are kept here (same logic as before) while the
 * host adapters in src/main/hosts/ expose the same detection as an async
 * interface for Phase 2 and beyond.
 */

import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import { exec } from 'child_process'
import type { AppVersion, DetectedApps } from '../../shared/types'

// ─── Synchronous helpers (used by detectApps) ─────────────────────────────────

function scanDir(base: string, pattern: RegExp): AppVersion[] {
  if (!existsSync(base)) return []
  try {
    return readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory() && pattern.test(e.name))
      .map((e) => {
        const m = e.name.match(/(\d{4})/)
        return { name: e.name, year: m ? m[1] : 'Unknown', path: join(base, e.name) }
      })
      .sort((a, b) => b.year.localeCompare(a.year))
  } catch {
    return []
  }
}

function detectHoudini(): AppVersion[] {
  const home = homedir()
  const roots: string[] =
    process.platform === 'win32'
      ? [join(home, 'Documents')]
      : process.platform === 'darwin'
        ? [join(home, 'Library', 'Preferences', 'houdini')]
        : [home]
  const found: AppVersion[] = []
  for (const root of roots) {
    if (!existsSync(root)) continue
    try {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        const m = entry.isDirectory() && entry.name.match(/^houdini(\d+\.\d+)$/i)
        if (!m) continue
        found.push({ name: `Houdini ${m[1]}`, year: m[1], path: join(root, entry.name) })
      }
    } catch { /* ignore unreadable roots */ }
  }
  return found.sort((a, b) => parseFloat(b.year) - parseFloat(a.year))
}

// ─── Public sync API ──────────────────────────────────────────────────────────

export function detectApps(): DetectedApps {
  const afterEffects: AppVersion[] = []
  const cinema4d: AppVersion[] = []

  if (process.platform === 'win32') {
    afterEffects.push(...scanDir('C:\\Program Files\\Adobe', /Adobe After Effects/i))
    const c4dSeen = new Map<string, AppVersion>()
    for (const v of [
      ...scanDir('C:\\Program Files\\Maxon', /Cinema 4D/i),
      ...scanDir('C:\\Program Files', /Maxon Cinema 4D/i),
    ]) c4dSeen.set(v.path, v)
    cinema4d.push(...Array.from(c4dSeen.values()).sort((a, b) => b.year.localeCompare(a.year)))
  } else {
    afterEffects.push(...scanDir('/Applications', /Adobe After Effects/i))
    const c4dSeen = new Map<string, AppVersion>()
    for (const v of [
      ...scanDir('/Applications', /Maxon Cinema 4D/i),
      ...scanDir('/Applications/Maxon', /Cinema 4D/i),
    ]) c4dSeen.set(v.path, v)
    cinema4d.push(...Array.from(c4dSeen.values()).sort((a, b) => b.year.localeCompare(a.year)))
  }

  return {
    afterEffects,
    cinema4d,
    houdini: detectHoudini(),
    node: cachedNodeVersion,
  }
}

// ─── Async Node detection ─────────────────────────────────────────────────────

let cachedNodeVersion: { version: string } | null = null

export function detectNodeVersionAsync(): Promise<{ version: string } | null> {
  return new Promise((resolve) => {
    const shellOpt: string | undefined = process.platform === 'win32' ? undefined : '/bin/bash'
    const child = exec(
      'node --version',
      { timeout: 1500, shell: shellOpt },
      (err: Error | null, stdout: string) => {
        if (err || !stdout) {
          resolve(null)
          return
        }
        const raw = stdout.toString().trim()
        const version = raw.startsWith('v') ? raw.slice(1) : raw
        const result = version ? { version } : null
        cachedNodeVersion = result
        resolve(result)
      }
    )
    child.on('error', () => resolve(null))
  })
}

/** Return the cached system Node version (null until the probe finishes). */
export function getCachedNodeVersion(): { version: string } | null {
  return cachedNodeVersion
}

detectNodeVersionAsync()
