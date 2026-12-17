import { existsSync, lstatSync, unlinkSync, rmSync, readFileSync } from 'fs'
import { join } from 'path'
import { execSync } from 'child_process'
import type { ToolManifest, InstallResult, ManagedFileManifest } from '../../shared/types'
import { getDetectionPathsForVersion } from './install-detector'
import { expandPath } from './path-resolver'
import { getLedgerEntries, normalizeLedgerPath, removeLedgerEntry, type LedgerEntry } from './install-ledger'
import { isManagedFigmaDir } from './install-strategies/figma-plugin'
import { HubConfig } from '../../shared/hub.config'
import { hostTargetNeedsVersion, hostToolDirs, runHostPreUninstall, toolHostTarget } from '../hosts/registry'
import { emptiedDirs, isInsideDir, plannedDests, shippedFiles, underLink } from './install-files'
import { deleteWithElevation, removeEmptyDirs, removePath } from './file-removal'
import { cleanupStrayInstalls } from './stray-installs'

const exists = (p: string): boolean => {
  try {
    lstatSync(p)
    return true
  } catch {
    return false
  }
}

/** Delete exactly the files a ledger entry recorded (never anything outside its install folder or behind a link). */
async function removeRecorded(entry: LedgerEntry, tool: ToolManifest): Promise<boolean> {
  if (!entry.installPath || !entry.files?.length) return false
  // Entries from older versions also recorded files found on disk, which can be the artist's own.
  // When the source is at hand, only remove what it ships.
  const source = !entry.exact && !entry.linked ? tool._toolDir : undefined
  const shipped = source ? shippedFiles(tool, entry.installPath, source) : null
  const shippedKeys = shipped ? new Set(shipped.map(normalizeLedgerPath)) : null
  let removed = false
  const gone: string[] = []
  for (const f of entry.files) {
    if (shippedKeys && !shippedKeys.has(normalizeLedgerPath(f))) continue
    if (!isInsideDir(entry.installPath, f) || underLink(entry.installPath, f) || !exists(f)) continue
    await removePath(f)
    gone.push(f)
    removed = true
  }
  removeEmptyDirs(emptiedDirs(entry.installPath, gone))
  return removed
}

/**
 * Uninstall a tool that lives in a host folder (any `toolType` that maps to a host target, or `host_tool`).
 *
 * Folders come from the same resolver install and detection use (`hostToolDirs`). In each, the
 * files the ledger recorded are removed; installs the ledger has no file list for (older installs)
 * fall back to the tool's known layout plus its detection path.
 */
async function uninstallHosted(tool: ToolManifest, hostId: string, target: string, appPath?: string): Promise<InstallResult> {
  if (hostTargetNeedsVersion(hostId, target) && !appPath) return { success: false, error: 'App path required' }

  const dirs = hostToolDirs(hostId, target, appPath || undefined)
  const dirKeys = new Set(dirs.map(normalizeLedgerPath))
  const entries = getLedgerEntries(tool.id).filter(
    (e) => e.hostId === hostId && !!e.installPath && dirKeys.has(normalizeLedgerPath(e.installPath))
  )

  let removed = false
  const covered = new Set<string>()
  for (const e of entries) {
    if (await removeRecorded(e, tool)) removed = true
    if (e.files?.length) covered.add(normalizeLedgerPath(e.installPath))
  }

  // No file list for this folder: remove what an install of this tool puts there.
  const fallback = new Set<string>()
  for (const d of dirs) {
    if (covered.has(normalizeLedgerPath(d))) continue
    for (const p of plannedDests(tool, d)) fallback.add(p)
  }
  if (covered.size === 0) for (const p of getDetectionPathsForVersion(tool, appPath ?? '')) fallback.add(p)
  for (const p of fallback) {
    if (!exists(p)) continue
    await removePath(p)
    removed = true
  }

  // Copies an earlier hub version left where the host never loads from: ours to remove, but not an install.
  const stray = await cleanupStrayInstalls(tool, appPath)
  if (stray.failed.length > 0) return { success: false, error: `Could not remove ${stray.failed.join(', ')}.` }

  if (!removed && entries.length === 0 && stray.removed.length === 0) return { success: false, error: 'Tool files not found' }

  await runHostPreUninstall(hostId, target, appPath)
  for (const e of entries) removeLedgerEntry(tool.id, { hostId: e.hostId, installPath: e.installPath })
  return { success: true }
}

export async function uninstallTool(
  tool: ToolManifest,
  appPath?: string
): Promise<InstallResult> {
  try {
    // Everything installed into a host app's folder goes through one resolver, whatever the manifest form.
    const ht = toolHostTarget(tool)
    if (ht && ht.hostId !== 'os' && ht.hostId !== 'figma') {
      return await uninstallHosted(tool, ht.hostId, ht.target, appPath)
    }

    switch (tool.toolType) {
      case 'os_tool': {
        const rawPath = tool.installDetection.absolutePath
        const absPath = typeof rawPath === 'string'
          ? rawPath
          : rawPath
            ? process.platform === 'win32' ? rawPath.windows : rawPath.mac
            : undefined
        if (!absPath || !existsSync(absPath)) return { success: false, error: 'File not found' }
        await deleteWithElevation(absPath)
        break
      }

      case 'figma_plugin': {
        // Only the staged copy is ours to delete; a live-linked workspace folder is left alone.
        const entry = getLedgerEntries(tool.id)[0]
        if (entry?.installPath && !entry.linked && isManagedFigmaDir(entry.installPath)) {
          rmSync(entry.installPath, { recursive: true, force: true })
        }
        break
      }

      case 'bundle': {
        // Bundle uninstall:
        //   1. Run preUninstall script if present (LaunchAgent removal etc).
        //   2. Delete every file listed in .install-manifest.json that isn't
        //      under a preserveOnUpdate prefix.
        //   3. Leave projects/, node_modules/, and the install root itself
        //      in place. The user can `rm -rf` it explicitly if they want.
        const rawRoot =
          process.platform === 'win32' ? tool.installRoot?.windows : tool.installRoot?.mac
        const installRoot = rawRoot ? expandPath(rawRoot) : null
        if (!installRoot || !existsSync(installRoot)) {
          return { success: false, error: 'Install root not found' }
        }

        // 1. preUninstall (best-effort)
        const preRaw = process.platform === 'win32'
          ? tool.preUninstall?.windows
          : tool.preUninstall?.mac
        if (preRaw) {
          const preAbs = preRaw.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(preRaw)
            ? preRaw
            : join(installRoot, preRaw)
          if (existsSync(preAbs)) {
            try {
              if (process.platform === 'win32') {
                execSync(`"${preAbs}"`, {
                  cwd: installRoot,
                  env: { ...process.env, [`${HubConfig.installerEnvVarPrefix}_QUIET`]: '1' },
                  stdio: 'ignore',
                })
              } else {
                execSync(`bash "${preAbs}"`, {
                  cwd: installRoot,
                  env: { ...process.env, [`${HubConfig.installerEnvVarPrefix}_QUIET`]: '1' },
                  stdio: 'ignore',
                })
              }
            } catch {
              // Best-effort — don't abort uninstall on a preUninstall failure.
            }
          }
        }

        // 2. Manifest-driven file deletion
        const manifestPath = join(installRoot, '.install-manifest.json')
        if (existsSync(manifestPath)) {
          try {
            const manifest = JSON.parse(
              readFileSync(manifestPath, 'utf8')
            ) as ManagedFileManifest
            const preserve = manifest.preserveOnUpdate || []
            for (const f of manifest.files) {
              if (preserve.some((p) => f.path === p.replace(/\/$/, '') || f.path.startsWith(p))) continue
              const abs = join(installRoot, f.path)
              if (existsSync(abs)) {
                try {
                  unlinkSync(abs)
                } catch {
                  /* ignore */
                }
              }
            }
            unlinkSync(manifestPath)
          } catch {
            return { success: false, error: 'Failed to parse install manifest' }
          }
        }

        // 3. Channel marker is no longer meaningful without a manifest.
        const channelFile = join(installRoot, '.install-channel.json')
        if (existsSync(channelFile)) {
          try {
            unlinkSync(channelFile)
          } catch {
            /* ignore */
          }
        }
        break
      }

      default:
        return { success: false, error: `Unknown tool type: ${tool.toolType}` }
    }

    removeLedgerEntry(tool.id)
    return { success: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    return { success: false, error: message }
  }
}
