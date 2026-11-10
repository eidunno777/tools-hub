/**
 * app-updater.ts
 *
 * Checks the project's GitHub Releases for a newer version and installs it
 * without needing a code-signing certificate.
 *
 * - Windows: downloads the NSIS .exe, verifies its sha256 and runs it.
 * - macOS:   downloads the .zip itself (so it is never quarantined), verifies
 *            the sha256, unpacks with `ditto`, then a detached script swaps the
 *            .app after this process exits and relaunches. If the app folder is
 *            not writable it reveals the unpacked app instead.
 *            Older releases that only ship a .dmg fall back to opening it.
 */

import { app, shell } from 'electron'
import { createWriteStream, existsSync, mkdirSync, rmSync, readdirSync, writeFileSync, chmodSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { spawn, execFile } from 'child_process'
import { promisify } from 'util'
import https from 'https'
import http from 'http'
import { HubConfig } from '../../shared/hub.config'
import {
  CHECKSUM_ASSET,
  isNewerThan,
  parseChecksums,
  pickAsset,
  verifySha256,
  type ReleaseAsset,
  type UpdateKind
} from './update-utils'
import { buildSwapScript, bundlePathFromExec, canSwapInPlace } from './mac-swap'

const execFileAsync = promisify(execFile)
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

/** Expected hashes for the URLs offered by the last check (kept in main, not sent to the renderer). */
const expectedHashes = new Map<string, string>()
/** Only URLs returned by checkForUpdate may be downloaded. */
const offeredUrls = new Set<string>()

// ─── HTTPS helpers ────────────────────────────────────────────────────────────

const UA = (): string => `${HubConfig.tempFolderName}/${app.getVersion()}`

function getText(url: string, redirects = 5): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA() } }, (res) => {
      if ([301, 302, 307, 308].includes(res.statusCode ?? 0) && res.headers.location) {
        res.resume()
        if (redirects <= 0) return reject(new Error('Too many redirects'))
        getText(res.headers.location, redirects - 1).then(resolve).catch(reject)
        return
      }
      if (res.statusCode !== 200) {
        res.resume()
        return reject(new Error(`HTTP ${res.statusCode}`))
      }
      let data = ''
      res.setEncoding('utf-8')
      res.on('data', (chunk: string) => (data += chunk))
      res.on('end', () => resolve(data))
    })
    req.on('error', reject)
    req.setTimeout(CHECK_TIMEOUT_MS, () => {
      req.destroy()
      reject(new Error('Update check timed out'))
    })
  })
}

function downloadFile(url: string, destPath: string, redirects = 5): Promise<void> {
  return new Promise((resolve, reject) => {
    const protocol = url.startsWith('https') ? https : http
    protocol
      .get(url, { headers: { 'User-Agent': UA() } }, (res) => {
        if ([301, 302, 307, 308].includes(res.statusCode ?? 0) && res.headers.location) {
          res.resume()
          if (redirects <= 0) return reject(new Error('Too many redirects'))
          downloadFile(res.headers.location, destPath, redirects - 1).then(resolve).catch(reject)
          return
        }
        if (res.statusCode !== 200) {
          res.resume()
          return reject(new Error(`Download failed (HTTP ${res.statusCode})`))
        }
        const file = createWriteStream(destPath)
        res.pipe(file)
        file.on('finish', () => file.close(() => resolve()))
        file.on('error', reject)
        res.on('error', reject)
      })
      .on('error', reject)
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
    const data = JSON.parse(await getText(API_URL)) as {
      tag_name: string
      html_url: string
      assets: ReleaseAsset[]
    }

    const version = (data.tag_name ?? '').replace(/^v/, '')
    if (!isNewerThan(version, current)) return null

    const picked = pickAsset(data.assets ?? [], process.platform, process.arch)
    if (!picked) return null

    // Checksums are optional for old releases but verified whenever published.
    const sums = data.assets?.find((a) => a.name === CHECKSUM_ASSET)
    if (sums) {
      try {
        const hash = parseChecksums(await getText(sums.browser_download_url)).get(picked.asset.name)
        if (hash) expectedHashes.set(picked.asset.browser_download_url, hash)
      } catch (err) {
        console.warn('[updater] Could not read checksums:', err)
      }
    }

    offeredUrls.add(picked.asset.browser_download_url)
    return {
      version,
      downloadUrl: picked.asset.browser_download_url,
      releaseUrl: data.html_url
    }
  } catch (err) {
    console.warn('[updater] Update check failed:', err)
    return null
  }
}

function kindOfUrl(url: string): UpdateKind {
  const path = url.split('?')[0].toLowerCase()
  if (path.endsWith('.exe')) return 'exe'
  if (path.endsWith('.zip')) return 'zip'
  return 'dmg'
}

async function installMacZip(zipPath: string, tmpDir: string): Promise<{ success: boolean; error?: string }> {
  const extractDir = join(tmpDir, `unpacked-${Date.now()}`)
  mkdirSync(extractDir, { recursive: true })
  await execFileAsync('ditto', ['-x', '-k', zipPath, extractDir])

  const newApp = readdirSync(extractDir).find((n) => n.endsWith('.app'))
  if (!newApp) throw new Error('The update did not contain an app.')
  const newAppPath = join(extractDir, newApp)

  const bundle = app.isPackaged ? bundlePathFromExec(app.getPath('exe')) : null
  if (!bundle || !canSwapInPlace(bundle)) {
    // Dev build, or an install location this user cannot write to.
    shell.showItemInFolder(newAppPath)
    return {
      success: false,
      error: bundle
        ? `Tools Hub can't replace itself in ${bundle}. The new version was unpacked; drag it into Applications.`
        : 'Updates are installed automatically only in packaged builds. The new version was unpacked for you.'
    }
  }

  const script = join(tmpDir, 'swap-app.sh')
  writeFileSync(script, buildSwapScript())
  chmodSync(script, 0o755)
  spawn('/bin/sh', [script, String(process.pid), bundle, newAppPath], { detached: true, stdio: 'ignore' }).unref()
  setTimeout(() => app.quit(), 300)
  return { success: true }
}

/**
 * Downloads the update, verifies its checksum and installs it.
 * The renderer only supplies the URL returned by `checkForUpdate`.
 */
export async function downloadAndInstallUpdate(
  downloadUrl: string,
  version: string
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!offeredUrls.has(downloadUrl)) throw new Error('Unknown update. Check for updates again.')
    const kind = kindOfUrl(downloadUrl)
    const tmpDir = join(tmpdir(), `${HubConfig.tempFolderName}-update`)
    rmSync(tmpDir, { recursive: true, force: true })
    mkdirSync(tmpDir, { recursive: true })
    const destPath = join(tmpDir, `${HubConfig.productName.replace(/\s+/g, '-')}-${version}.${kind}`)

    console.log(`[updater] Downloading ${downloadUrl} → ${destPath}`)
    await downloadFile(downloadUrl, destPath)
    if (!existsSync(destPath)) throw new Error('Downloaded file not found')

    const expected = expectedHashes.get(downloadUrl)
    if (expected) await verifySha256(destPath, expected)
    else console.warn('[updater] No published checksum for this release; skipping verification')

    if (kind === 'exe') {
      // Spawn the NSIS installer and quit — the installer restarts the app.
      spawn(destPath, [], { detached: true, stdio: 'ignore' }).unref()
      setTimeout(() => app.quit(), 500)
      return { success: true }
    }
    if (kind === 'zip') return await installMacZip(destPath, tmpDir)

    // Legacy .dmg release: let the user drag it to Applications.
    await shell.openPath(destPath)
    return { success: true }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[updater] Install failed:', message)
    return { success: false, error: message }
  }
}
