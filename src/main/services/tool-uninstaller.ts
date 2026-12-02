import { existsSync, unlinkSync, rmSync, accessSync, constants, readFileSync, statSync } from 'fs'
import { runElevatedPowerShell, psQuote } from './win-elevate'
import { hostVersionLabel } from '../hosts/registry'
import { join, dirname } from 'path'
import { homedir } from 'os'
import { exec, execSync } from 'child_process'
import type { ToolManifest, InstallResult, ManagedFileManifest } from '../../shared/types'
import { getDetectionPathsForVersion } from './install-detector'
import { expandPath } from './path-resolver'
import { getLedgerEntries, removeLedgerEntry } from './install-ledger'
import { isManagedFigmaDir } from './install-strategies/figma-plugin'
import { HubConfig } from '../../shared/hub.config'
import { removeLinkIfPresent } from './dev-link'

function isWritable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

function ensureWritable(dir: string): Promise<void> {
  if (process.platform !== 'darwin' || isWritable(dir)) return Promise.resolve()

  return new Promise((resolve, reject) => {
    const escaped = dir.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    exec(
      `osascript -e 'do shell script "chmod -R g+w \\"${escaped}\\"" with administrator privileges'`,
      (error) => {
        if (error) reject(new Error(`Failed to set directory permissions: ${error.message}`))
        else resolve()
      }
    )
  })
}

/** Delete a file, elevating to admin if needed */
function deleteWithElevation(filePath: string): Promise<void> {
  if (removeLinkIfPresent(filePath)) return Promise.resolve()
  try {
    unlinkSync(filePath)
    return Promise.resolve()
  } catch (err: unknown) {
    const error = err as NodeJS.ErrnoException
    if (error.code === 'EACCES' || error.code === 'EPERM') {
      if (process.platform === 'win32') {
        return new Promise((resolve, reject) => {
          runElevatedPowerShell(`$ErrorActionPreference='Stop'; Remove-Item -LiteralPath ${psQuote(filePath)} -Force`).then(
            resolve,
            (e: Error) => reject(new Error(`Admin delete failed: ${e.message}`))
          )
        })
      } else {
        return ensureWritable(dirname(filePath)).then(() => {
          unlinkSync(filePath)
        })
      }
    }
    throw err
  }
}

/** Delete a folder, elevating to admin if needed */
function deleteFolderWithElevation(dirPath: string): Promise<void> {
  // A dev-install link: remove only the link, never the workspace source behind it.
  if (removeLinkIfPresent(dirPath)) return Promise.resolve()
  try {
    rmSync(dirPath, { recursive: true, force: true })
    return Promise.resolve()
  } catch (err: unknown) {
    const error = err as NodeJS.ErrnoException
    if (error.code === 'EACCES' || error.code === 'EPERM') {
      if (process.platform === 'win32') {
        return new Promise((resolve, reject) => {
          runElevatedPowerShell(
            `$ErrorActionPreference='Stop'; Remove-Item -LiteralPath ${psQuote(dirPath)} -Recurse -Force`
          ).then(resolve, (e: Error) => reject(new Error(`Admin delete failed: ${e.message}`)))
        })
      } else {
        return ensureWritable(dirname(dirPath)).then(() => {
          rmSync(dirPath, { recursive: true, force: true })
        })
      }
    }
    throw err
  }
}

export async function uninstallTool(
  tool: ToolManifest,
  appPath?: string
): Promise<InstallResult> {
  try {
    switch (tool.toolType) {
      case 'jsx_script':
      case 'ae_template':
      case 'ae_preset':
      case 'ae_plugin': {
        if (!appPath) return { success: false, error: 'App path required' }
        const candidates = getDetectionPathsForVersion(tool, appPath)
        let removed = false
        for (const p of candidates) {
          if (existsSync(p)) {
            await deleteWithElevation(p)
            removed = true
          }
        }
        if (!removed) return { success: false, error: 'File not found' }
        break
      }

      case 'cep_extension': {
        const cepDir =
          process.platform === 'win32'
            ? join(homedir(), 'AppData', 'Roaming', 'Adobe', 'CEP', 'extensions')
            : join(homedir(), 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions')
        const extDir = join(cepDir, tool.folderName || tool.id)
        if (!existsSync(extDir)) return { success: false, error: 'Extension not found' }
        await deleteFolderWithElevation(extDir)
        break
      }

      case 'c4d_plugin':
      case 'c4d_script': {
        if (!appPath) return { success: false, error: 'App path required' }
        const candidates = getDetectionPathsForVersion(tool, appPath)
        let removed = false
        for (const p of candidates) {
          if (existsSync(p)) {
            await deleteFolderWithElevation(p)
            removed = true
          }
        }
        if (!removed) return { success: false, error: 'Plugin not found' }
        break
      }

      case 'houdini_package': {
        if (!appPath) return { success: false, error: 'App path required' }
        if (tool.files && tool.files.length > 0) {
          // Contents-install: remove exactly what was copied into packages/.
          let removed = false
          for (const f of tool.files) {
            const p = join(appPath, 'packages', f.destination)
            if (!existsSync(p)) continue
            if (statSync(p).isDirectory()) await deleteFolderWithElevation(p)
            else await deleteWithElevation(p)
            removed = true
          }
          if (!removed) return { success: false, error: 'Package not found' }
          break
        }
        const pkgJson = join(appPath, 'packages', tool.installDetection.relativePath || `${tool.id}.json`)
        const pkgDir = join(appPath, 'packages', tool.folderName || tool.id)
        if (!existsSync(pkgJson) && !existsSync(pkgDir)) {
          return { success: false, error: 'Package not found' }
        }
        if (existsSync(pkgJson)) await deleteWithElevation(pkgJson)
        if (existsSync(pkgDir)) await deleteFolderWithElevation(pkgDir)
        break
      }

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

      case 'host_tool': {
        const candidates = getDetectionPathsForVersion(tool, appPath ?? '')
        let removed = false
        for (const p of candidates) {
          if (!existsSync(p)) continue
          if (statSync(p).isDirectory()) await deleteFolderWithElevation(p)
          else await deleteWithElevation(p)
          removed = true
        }
        if (!removed) return { success: false, error: 'Tool files not found' }
        removeLedgerEntry(tool.id, hostVersionLabel(appPath))
        return { success: true }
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

    // Remove ledger entries for this tool (optionally filtered by host version)
    const hostVersion = appPath ? (appPath.match(/(\d{4}|\d+\.\d+)/)?.[1] ?? '') : undefined
    removeLedgerEntry(tool.id, hostVersion)

    return { success: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    return { success: false, error: message }
  }
}
