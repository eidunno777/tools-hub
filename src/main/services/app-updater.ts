/**
 * app-updater.ts
 *
 * Checks for a newer release in the public `eidunno777/tools-hub-releases` GitHub
 * repo and, when one is found, downloads and launches the installer.
 *
 * - Windows: downloads the NSIS .exe and spawns it, then quits the app.
 * - Mac:     downloads the .dmg and opens it with the system file handler (user
 *            drags to /Applications manually since the build is unsigned).
 */

import { app, shell } from 'electron'
import { createWriteStream, existsSync, mkdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { spawn } from 'child_process'
import https from 'https'
import http from 'http'
import { HubConfig } from '../../shared/hub.config'

const API_URL = `https://api.github.com/repos/${HubConfig.releasesRepo}/releases/latest`
const CHECK_TIMEOUT_MS = 10_000

// ─── Public types ─────────────────────────────────────────────────────────────

export interface UpdateInfo {
  /** Semver string from the release tag, e.g. "1.2.0" */
  version: string
  /** Direct download URL for the platform-appropriate installer */
  downloadUrl: string
  /** HTML release page URL (opened in browser for release notes) */
  releaseUrl: string
}

// ─── Semver helpers ───────────────────────────────────────────────────────────

function parseSemver(v: string): [number, number, number] {
  const m = v.replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!m) return [0, 0, 0]
  return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)]
}

function isNewerThan(available: string, current: string): boolean {
  const [aMaj, aMin, aPat] = parseSemver(available)
  const [cMaj, cMin, cPat] = parseSemver(current)
  if (aMaj !== cMaj) return aMaj > cMaj
  if (aMin !== cMin) return aMin > cMin
  return aPat > cPat
}

// ─── HTTPS helpers ────────────────────────────────────────────────────────────

function getJson(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': `${HubConfig.tempFolderName}/${app.getVersion()}` } },
      (res) => {
        if ((res.statusCode === 301 || res.statusCode === 302) && res.headers.location) {
          getJson(res.headers.location).then(resolve).catch(reject)
          return
        }
        let data = ''
        res.on('data', (chunk: string) => (data += chunk))
        res.on('end', () => {
          try {
            resolve(JSON.parse(data))
          } catch {
            reject(new Error('Failed to parse JSON response'))
          }
        })
      }
    )
    req.on('error', reject)
    req.setTimeout(CHECK_TIMEOUT_MS, () => {
      req.destroy()
      reject(new Error('Update check timed out'))
    })
  })
}

function downloadFile(url: string, destPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const follow = (location: string) => {
      const protocol = location.startsWith('https') ? https : http
      const file = createWriteStream(destPath)
      protocol
        .get(location, { headers: { 'User-Agent': `${HubConfig.tempFolderName}/${app.getVersion()}` } }, (res) => {
          if ((res.statusCode === 301 || res.statusCode === 302) && res.headers.location) {
            file.close()
            follow(res.headers.location)
            return
          }
          res.pipe(file)
          file.on('finish', () => file.close(() => resolve()))
          file.on('error', reject)
        })
        .on('error', (err) => {
          file.close()
          reject(err)
        })
    }
    follow(url)
  })
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Checks GitHub for a newer release. Returns UpdateInfo if available, null if
 * already up to date or if the check fails.
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  try {
    const current = app.getVersion()
    const data = (await getJson(API_URL)) as {
      tag_name: string
      html_url: string
      assets: Array<{ name: string; browser_download_url: string }>
    }

    const tag = data.tag_name ?? ''
    const version = tag.replace(/^v/, '')
    if (!isNewerThan(version, current)) return null

    // Pick the asset for this platform
    const ext = process.platform === 'win32' ? '.exe' : '.dmg'
    const asset = data.assets?.find((a) => a.name.endsWith(ext))
    if (!asset) return null

    return {
      version,
      downloadUrl: asset.browser_download_url,
      releaseUrl: data.html_url
    }
  } catch (err) {
    console.warn('[updater] Update check failed:', err)
    return null
  }
}

/**
 * Downloads the installer and launches it:
 * - Windows: spawns the NSIS .exe (requests elevation itself), then quits.
 * - Mac:     opens the .dmg with the system file handler so the user can drag
 *            to /Applications.
 */
export async function downloadAndInstallUpdate(
  downloadUrl: string,
  version: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const ext = process.platform === 'win32' ? '.exe' : '.dmg'
    const tmpDir = join(tmpdir(), `${HubConfig.tempFolderName}-update`)
    mkdirSync(tmpDir, { recursive: true })
    const destPath = join(tmpDir, `${HubConfig.productName.replace(/\s+/g, '-')}-${version}${ext}`)

    console.log(`[updater] Downloading ${downloadUrl} → ${destPath}`)
    await downloadFile(downloadUrl, destPath)
    console.log('[updater] Download complete')

    if (!existsSync(destPath)) throw new Error('Downloaded file not found')

    if (process.platform === 'win32') {
      // Spawn the NSIS installer and quit — the installer restarts the app.
      spawn(destPath, [], { detached: true, stdio: 'ignore' }).unref()
      setTimeout(() => app.quit(), 500)
    } else {
      // Open the DMG so the user can drag to Applications.
      await shell.openPath(destPath)
    }

    return { success: true }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[updater] Install failed:', message)
    return { success: false, error: message }
  }
}
