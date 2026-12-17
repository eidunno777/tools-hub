import { copyFileSync, readdirSync, existsSync, statSync } from 'fs'
import { join, basename } from 'path'
import { app, BrowserWindow } from 'electron'
import { extractZipSafe } from './safe-unzip'
import { HubConfig } from '../../shared/hub.config'
import { getLedgerEntry, normalizeLedgerPath, upsertLedgerEntry } from './install-ledger'
import { toolHostTarget, resolveHostToolDir, hostTargetNeedsVersion, hostVersionLabel, runHostPostInstall } from '../hosts/registry'
import { collectInstalledFiles, currentSourceHash, emptiedDirs, listFilesUnder, plannedDests, shippedFiles, staleFiles } from './install-files'
import { removeEmptyDirs, removePath } from './file-removal'
import { installHostFiles } from './install-strategies/host-files'
import { C4D_PREFS_MISSING } from '../hosts/c4d-paths'
import type { ToolManifest, InstallResult, InstallProgress, Catalog } from '../../shared/types'
import { downloadFromGoogleDrive } from './downloader'
import { verifySha256 } from './update-utils'
import { resolveInstallPath, expandPath } from './path-resolver'
import { installJsxScript } from './install-strategies/jsx-script'
import { installCepExtension } from './install-strategies/cep-extension'
import { installAeTemplate } from './install-strategies/ae-template'
import { installC4dPlugin } from './install-strategies/c4d-plugin'
import { installFigmaPlugin, revealFigmaManifest, FIGMA_IMPORT_HINT } from './install-strategies/figma-plugin'
import { installHoudiniPackage } from './install-strategies/houdini-package'
import { installOsTool } from './install-strategies/os-tool'
import { installBundle } from './install-strategies/bundle'
import { applyLinks, clearLinks, linkMappings, moveUnmanagedAside, type LinkMapping } from './dev-link'
import { needsElevationToWrite, protectedCopyNote, verifyInstalledAt } from './install-guard'
import { cleanupStrayInstalls, strayNote } from './stray-installs'

function doneMessage(link?: { linked: boolean; note?: string }): string {
  if (link?.linked) return 'Installed (live link to your workspace)'
  return link?.note ?? 'Installed!'
}

/**
 * Before a live link replaces what is in the host folder, move anything the hub did not write there
 * (an artist's own copy, or a hub copy with files added to it) to `replaced-copies` in the app data
 * folder. Returns a sentence saying where it went, or undefined when nothing was displaced.
 */
function protectHostCopies(tool: ToolManifest, hostId: string, installDir: string, maps: LinkMapping[]): string | undefined {
  if (maps.length === 0) return undefined
  const entry = getLedgerEntry(tool.id, hostId, installDir || undefined)
  const source = tool._toolDir
  // Entries from older versions also recorded files the artist added, so compare against what the source ships.
  const shipped = entry && !entry.exact && source ? shippedFiles(tool, installDir, source) : null
  const owned = new Set((entry?.exact ? (entry.files ?? []) : (shipped ?? [])).map(normalizeLedgerPath))
  const moved = moveUnmanagedAside(maps, {
    keepDir: join(app.getPath('userData'), 'replaced-copies'),
    isReplaceable: (dest) => {
      if (!entry) return false
      const files = listFilesUnder(dest)
      return files.length > 0 && files.every((f) => owned.has(normalizeLedgerPath(f)))
    },
  })
  if (moved.length === 0) return undefined
  return `Your existing ${moved.map((m) => basename(m.from)).join(', ')} was moved to ${moved[0].to.replace(/[\\/][^\\/]*$/, '')} before linking. Copy it back if you still need it.`
}

/** Remove copies an earlier hub version left in a folder the host never loads from. Never fails the install. */
async function tidyStray(tool: ToolManifest, appPath: string | undefined): Promise<string | undefined> {
  try {
    return strayNote(await cleanupStrayInstalls(tool, appPath))
  } catch {
    return undefined
  }
}

function joinNotes(...notes: Array<string | undefined>): string | undefined {
  const out = notes.filter(Boolean).join(' ')
  return out || undefined
}

interface RecordArgs {
  tool: ToolManifest
  hostId: string
  appPath?: string
  /** Host folder written into ('' when the tool has none). */
  installDir: string
  /** Top-level files/folders the install put in `installDir`. */
  dests: string[]
  /** Directory the files were installed from (unset for downloads). */
  source?: string
  linked: boolean
}

/**
 * Write the ledger entry for an install (keyed by tool + host + folder), recording the absolute
 * files the hub wrote (what the source ships, never whatever else sits in the folder) and the source
 * content hash, then delete files an earlier install of the same entry wrote that this version no longer ships.
 */
async function recordInstall(a: RecordArgs): Promise<void> {
  const shipped = !a.linked && a.source ? shippedFiles(a.tool, a.installDir, a.source) : null
  const files = shipped ? [...new Set(shipped)].filter((f) => existsSync(f)).sort() : collectInstalledFiles(a.dests)
  const prior = getLedgerEntry(a.tool.id, a.hostId, a.installDir || undefined)
  const previous = upsertLedgerEntry({
    toolId: a.tool.id,
    version: a.tool.version,
    hostId: a.hostId,
    hostVersion: hostVersionLabel(a.appPath),
    installPath: a.installDir || undefined,
    files,
    exact: true,
    contentHash: a.linked ? undefined : (currentSourceHash(a.tool, 0) ?? undefined),
    linked: a.linked || undefined,
  })

  // An older entry may list files the artist added, so its leftovers are not ours to delete.
  const stale = prior?.exact || prior?.linked ? staleFiles(previous, files) : []
  for (const f of stale) {
    try {
      await removePath(f)
    } catch {
      /* leftover file from an older version; not worth failing the install */
    }
  }
  if (previous?.installPath && stale.length > 0) removeEmptyDirs(emptiedDirs(previous.installPath, stale))
}
function sendProgress(window: BrowserWindow, progress: InstallProgress): void {
  window.webContents.send('install-progress', progress)
}

function extractZip(zipPath: string): string {
  const extractDir = join(app.getPath('temp'), HubConfig.tempFolderName, 'extracted-' + Date.now())
  return extractZipSafe(zipPath, extractDir)
}

function resolveLocalSource(tool: ToolManifest, catalog: Catalog): string | null {
  if (!tool.localSourcePath || !catalog.toolsBasePath) return null

  const rawBase =
    process.platform === 'win32'
      ? catalog.toolsBasePath.windows
      : catalog.toolsBasePath.mac

  const basePath = expandPath(rawBase)
  if (!basePath) return null

  const fullPath = join(basePath, tool.localSourcePath)
  return existsSync(fullPath) ? fullPath : null
}

function parseSemver(v: string): [number, number, number] {
  const m = v.replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!m) return [0, 0, 0]
  return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)]
}

function meetsMinVersion(current: string, required: string): boolean {
  if (!current || !required) return true
  const [cMaj, cMin, cPat] = parseSemver(current)
  const [rMaj, rMin, rPat] = parseSemver(required)
  if (cMaj !== rMaj) return cMaj > rMaj
  if (cMin !== rMin) return cMin > rMin
  return cPat >= rPat
}

export async function installTool(
  tool: ToolManifest,
  appPath: string | undefined,
  window: BrowserWindow,
  catalog?: Catalog,
  /** Local path already resolved via the tool's configured source (Settings). */
  resolvedSource?: string | null
): Promise<InstallResult> {
  // Workspace tools are live-linked into the host so edits show up without reinstalling.
  const devLink = tool._sourceType === 'workspace' && !!tool._toolDir
  try {
    // Enforce minManagerVersion before touching the filesystem
    if (tool.minManagerVersion) {
      const { app } = await import('electron')
      if (!meetsMinVersion(app.getVersion(), tool.minManagerVersion)) {
        return {
          success: false,
          error: `This tool requires Tools Hub v${tool.minManagerVersion} or later. Please update the app first.`
        }
      }
    }

    // Figma plugins can't be installed for the user: stage the files and point them at the manifest.
    if (tool.toolType === 'figma_plugin') {
      const source = resolvedSource ?? (catalog ? resolveLocalSource(tool, catalog) : null) ?? tool._toolDir ?? null
      const res = await installFigmaPlugin(tool, source, devLink)
      if (!res) {
        // Opening a page is not an installation: say so, and record nothing.
        sendProgress(window, { toolId: tool.id, progress: 100, stage: 'done', message: 'Opened in browser (nothing installed)' })
        return { success: true, note: 'Opened the plugin page in your browser. Nothing was installed by Tools Hub.' }
      }
      upsertLedgerEntry({
        toolId: tool.id,
        version: tool.version,
        hostId: 'figma',
        hostVersion: '',
        installPath: res.dir,
        linked: devLink || undefined,
      })
      revealFigmaManifest(res.manifestPath)
      sendProgress(window, { toolId: tool.id, progress: 100, stage: 'done', message: 'Manifest path copied' })
      return { success: true, note: FIGMA_IMPORT_HINT }
    }

    // Try local source first (shared drive)
    const localSource = resolvedSource ?? (catalog ? resolveLocalSource(tool, catalog) : null)

    let installSource: string

    if (localSource) {
      sendProgress(window, {
        toolId: tool.id,
        progress: 50,
        stage: 'installing',
        message: 'Copying from shared drive...'
      })
      installSource = localSource
    } else if (tool._sourceType === 'github') {
      // The GitHub source already tried the download and verified it; a second, unverified try of the same URL is not an option.
      const err = `Could not download "${tool.name}" from ${tool._sourceLabel ?? 'its GitHub source'}. Nothing was installed.`
      sendProgress(window, { toolId: tool.id, progress: 0, stage: 'error', message: err })
      return { success: false, error: err }
    } else if (tool.downloadUrl) {
      sendProgress(window, {
        toolId: tool.id,
        progress: 0,
        stage: 'downloading',
        message: 'Downloading...'
      })

      // Download from Google Drive
      const downloadedPath = await downloadFromGoogleDrive(
        tool.downloadUrl,
        tool.fileName || `${tool.id}.zip`,
        (progress) => {
          const hasTotal = progress.percent >= 0
          sendProgress(window, {
            toolId: tool.id,
            progress: hasTotal ? progress.percent * 0.5 : -1,
            stage: 'downloading',
            message: hasTotal
              ? `Downloading... ${progress.percent}%`
              : `Downloading... ${(progress.received / 1024 / 1024).toFixed(1)} MB`
          })
        }
      )

      // A declared checksum is a promise: a different file is never installed.
      if (tool.sha256) await verifySha256(downloadedPath, tool.sha256)

      sendProgress(window, {
        toolId: tool.id,
        progress: 50,
        stage: 'installing',
        message: 'Installing...'
      })

      // Extract if zip
      installSource = downloadedPath
      if (downloadedPath.endsWith('.zip')) {
        sendProgress(window, {
          toolId: tool.id,
          progress: 55,
          stage: 'extracting',
          message: 'Extracting...'
        })
        installSource = extractZip(downloadedPath)
      }
    } else {
      const err = 'No source files found on Drive and no download URL configured'
      sendProgress(window, { toolId: tool.id, progress: 0, stage: 'error', message: err })
      return { success: false, error: err }
    }

    // Route to install strategy
    //
    // The `bundle` strategy is special: it doesn't use `resolveInstallPath`
    // (which is plugin/AE/C4D-oriented). Instead it reads `tool.installRoot`
    // directly and treats the localSource (the mirrored dist-install/ on
    // Drive) as the source-of-truth bundle root.
    if (tool.toolType === 'bundle') {
      const rawRoot =
        process.platform === 'win32' ? tool.installRoot?.windows : tool.installRoot?.mac
      const installRoot = rawRoot ? expandPath(rawRoot) : null
      if (!installRoot) {
        return { success: false, error: 'tool.installRoot missing for this platform' }
      }
      sendProgress(window, {
        toolId: tool.id,
        progress: 60,
        stage: 'installing',
        message: 'Installing bundle...'
      })
      await installBundle({
        source: installSource,
        installRoot,
        tool,
        window
      })
      sendProgress(window, {
        toolId: tool.id,
        progress: 100,
        stage: 'done',
        message: 'Installed!'
      })
      upsertLedgerEntry({
        toolId: tool.id,
        version: tool.version,
        hostId: 'os',
        hostVersion: '',
        installPath: installRoot,
      })
      return { success: true }
    }

    // Generic adapter-driven install: manifest declares `host` + `target`.
    if (tool.toolType === 'host_tool') {
      if (!tool.host || !tool.target) {
        throw new Error('host_tool manifests need both `host` and `target`')
      }
      const dir = resolveHostToolDir(tool.host, tool.target, appPath)
      if (!dir) {
        if (tool.host === 'cinema4d' && appPath) throw new Error(C4D_PREFS_MISSING)
        throw new Error(
          hostTargetNeedsVersion(tool.host, tool.target)
            ? `Select a ${tool.host} version to install into (or set a path in Settings > Host Apps).`
            : `Unknown target "${tool.target}" for host "${tool.host}"`
        )
      }
      // A folder that needs admin rights (Program Files) gets a copy: the link step runs unelevated and would fail.
      const needsAdmin = devLink && needsElevationToWrite(dir)
      const hostMaps = devLink && !needsAdmin ? linkMappings(tool, tool._toolDir!, dir) : []
      clearLinks(hostMaps)
      const keptNote = protectHostCopies(tool, tool.host, dir, hostMaps)
      sendProgress(window, { toolId: tool.id, progress: 60, stage: 'installing', message: 'Installing files...' })
      await installHostFiles(tool, installSource, dir)
      const hostLink = needsAdmin ? { linked: false, note: protectedCopyNote(dir) } : devLink ? applyLinks(hostMaps) : undefined
      const dests = plannedDests(tool, dir, installSource)
      verifyInstalledAt(tool, dir, dests)
      await runHostPostInstall(tool.host, tool.target, appPath)
      sendProgress(window, { toolId: tool.id, progress: 100, stage: 'done', message: doneMessage(hostLink) })
      await recordInstall({
        tool,
        hostId: tool.host,
        appPath,
        installDir: dir,
        dests,
        source: installSource,
        linked: !!hostLink?.linked,
      })
      const strayMsg = await tidyStray(tool, appPath)
      return { success: true, linked: hostLink?.linked, note: joinNotes(hostLink?.note, keptNote, strayMsg) }
    }

    const installDir = resolveInstallPath(tool.toolType, appPath, tool.isScriptUIPanel)
    const needsAdmin = devLink && !!installDir && needsElevationToWrite(installDir)
    const maps: LinkMapping[] = devLink && !needsAdmin ? linkMappings(tool, tool._toolDir!, installDir) : []
    clearLinks(maps)
    const ht = toolHostTarget(tool)
    const keptNote = protectHostCopies(tool, ht?.hostId ?? 'os', installDir, maps)

    sendProgress(window, {
      toolId: tool.id,
      progress: 60,
      stage: 'installing',
      message: 'Installing files...'
    })

    switch (tool.toolType) {
      case 'jsx_script':
        await installJsxScript(tool, installSource, installDir)
        break
      case 'cep_extension':
        await installCepExtension(tool, installSource, installDir)
        break
      case 'ae_template':
        await installAeTemplate(tool, installSource, installDir)
        break
      case 'ae_preset':
      case 'ae_plugin':
        await installJsxScript(tool, installSource, installDir) // same copy logic
        break
      case 'c4d_plugin':
      case 'c4d_script':
        await installC4dPlugin(tool, installSource, installDir)
        break
      case 'houdini_package':
        await installHoudiniPackage(tool, installSource, installDir)
        break
      case 'os_tool':
        sendProgress(window, {
          toolId: tool.id,
          progress: -1,
          stage: 'installing',
          message: 'Running installer script...'
        })
        await installOsTool(tool, installSource)
        break
      default:
        throw new Error(`Unknown tool type: ${tool.toolType}`)
    }

    const link = needsAdmin ? { linked: false, note: protectedCopyNote(installDir) } : devLink ? applyLinks(maps) : undefined
    const dests = plannedDests(tool, installDir, installSource)
    if (ht && installDir) verifyInstalledAt(tool, installDir, dests)

    // Same post-install hook the host_tool path runs (CEP debug mode, ...).
    if (ht && installDir) await runHostPostInstall(ht.hostId, ht.target, appPath)

    sendProgress(window, {
      toolId: tool.id,
      progress: 100,
      stage: 'done',
      message: doneMessage(link)
    })

    // Record the install in the ledger so update checks compare versions and content hashes
    // instead of MD5-hashing Drive files, and uninstall removes exactly what was written.
    await recordInstall({
      tool,
      hostId: ht?.hostId ?? 'os',
      appPath,
      installDir,
      dests,
      source: installSource,
      linked: !!link?.linked,
    })

    const strayMsg = ht && ht.hostId !== 'os' && ht.hostId !== 'figma' ? await tidyStray(tool, appPath) : undefined
    return { success: true, linked: link?.linked, note: joinNotes(link?.note, keptNote, strayMsg) }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    sendProgress(window, {
      toolId: tool.id,
      progress: 0,
      stage: 'error',
      message
    })
    return { success: false, error: message }
  }
}
