import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import { exec } from 'child_process'
import type { AppVersion, DetectedApps } from '../../shared/types'

function scanDirectory(basePath: string, pattern: RegExp): AppVersion[] {
  if (!existsSync(basePath)) return []

  try {
    return readdirSync(basePath, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && pattern.test(entry.name))
      .map((entry) => {
        const match = entry.name.match(/(\d{4})/)
        return {
          name: entry.name,
          year: match ? match[1] : 'Unknown',
          path: join(basePath, entry.name)
        }
      })
      .sort((a, b) => b.year.localeCompare(a.year))
  } catch {
    return []
  }
}

/**
 * Houdini installs are per-user-pref-dir (houdini21.0, houdini22.0, ...).
 * `path` is the pref dir, which is where packages/ lives and so where
 * tools get installed. Only dirs that already exist (Houdini has been
 * launched at least once) are returned.
 */
function detectHoudini(): AppVersion[] {
  const home = homedir()
  const roots =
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
    } catch {
      // ignore unreadable roots
    }
  }
  return found.sort((a, b) => parseFloat(b.year) - parseFloat(a.year))
}

export function detectApps(): DetectedApps {
  const isWin = process.platform === 'win32'

  const afterEffects: AppVersion[] = []
  const cinema4d: AppVersion[] = []

  if (isWin) {
    afterEffects.push(...scanDirectory('C:\\Program Files\\Adobe', /Adobe After Effects/i))
    cinema4d.push(...scanDirectory('C:\\Program Files\\Maxon', /Cinema 4D/i))
    // Some installs place C4D directly in Program Files
    cinema4d.push(
      ...scanDirectory('C:\\Program Files', /Maxon Cinema 4D/i)
    )
  } else {
    afterEffects.push(...scanDirectory('/Applications', /Adobe After Effects/i))
    cinema4d.push(...scanDirectory('/Applications', /Maxon Cinema 4D/i))
    cinema4d.push(...scanDirectory('/Applications/Maxon', /Cinema 4D/i))
  }

  // Deduplicate C4D by path
  const uniqueC4D = new Map<string, AppVersion>()
  for (const v of cinema4d) uniqueC4D.set(v.path, v)

  return {
    afterEffects,
    cinema4d: Array.from(uniqueC4D.values()),
    houdini: detectHoudini(),
    // Pull from the cached value populated at startup. We deliberately
    // do NOT do a sync `execSync('node --version')` here — Electron's
    // GUI process inherits a sparse PATH, and on some macOS setups the
    // posix_spawn(2) lookup for `node` blocked indefinitely (the IPC
    // hang on "Loading tools…"). See detectNodeVersionAsync() below.
    node: cachedNodeVersion
  }
}

// ─── Async, fire-and-forget Node detection ────────────────────────────
//
// Started at module-load time and cached. detectApps() reads the
// cache; if the probe hasn't finished yet, callers see `null` and
// either (a) bundle tools that don't require Node ignore it, or
// (b) the renderer's "Install Node X" CTA shows pessimistically.
// Once the probe resolves we update the cache; the next render after
// the user clicks Refresh picks up the real value.
let cachedNodeVersion: { version: string } | null = null

export function detectNodeVersionAsync(): Promise<{ version: string } | null> {
  return new Promise((resolve) => {
    // Use a login-style shell so it picks up the user's PATH
    // (Homebrew / nvm / volta etc.) the same way Terminal does.
    // Hard 1.5s timeout so a hung lookup never blocks detection.
    // On macOS use a login-style bash so it picks up Homebrew/nvm/volta PATH.
    // On Windows /bin/bash doesn't exist; pass undefined so exec uses cmd.exe.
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
    // Belt-and-suspenders: if the timeout fires, exec() emits 'error'
    // but it's still worth killing the child explicitly.
    child.on('error', () => resolve(null))
  })
}

/** Return the cached system Node version (null until the probe finishes). */
export function getCachedNodeVersion(): { version: string } | null {
  return cachedNodeVersion
}

// Kick off detection eagerly so by the time the renderer asks for
// detectedApps the value is usually already cached.
detectNodeVersionAsync()
