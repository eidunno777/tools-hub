import { existsSync, unlinkSync, rmSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import { exec } from 'child_process'
import type { ToolManifest, InstallResult } from '../../shared/types'
import { getDetectionPathsForVersion } from './install-detector'

/** Delete a file, elevating to admin on Windows if needed */
function deleteWithElevation(filePath: string): Promise<void> {
  try {
    unlinkSync(filePath)
    return Promise.resolve()
  } catch (err: unknown) {
    const error = err as NodeJS.ErrnoException
    if (error.code === 'EPERM' && process.platform === 'win32') {
      return new Promise((resolve, reject) => {
        const escaped = filePath.replace(/'/g, "''")
        const cmd = `Start-Process powershell -WindowStyle Hidden -ArgumentList '-Command "Remove-Item -Path ''${escaped}'' -Force"' -Verb RunAs -Wait`
        exec(`powershell -Command "${cmd}"`, (error) => {
          if (error) reject(new Error(`Admin delete failed: ${error.message}`))
          else resolve()
        })
      })
    }
    throw err
  }
}

/** Delete a folder, elevating to admin on Windows if needed */
function deleteFolderWithElevation(dirPath: string): Promise<void> {
  try {
    rmSync(dirPath, { recursive: true, force: true })
    return Promise.resolve()
  } catch (err: unknown) {
    const error = err as NodeJS.ErrnoException
    if (error.code === 'EPERM' && process.platform === 'win32') {
      return new Promise((resolve, reject) => {
        const escaped = dirPath.replace(/'/g, "''")
        const cmd = `Start-Process powershell -WindowStyle Hidden -ArgumentList '-Command "Remove-Item -Path ''${escaped}'' -Recurse -Force"' -Verb RunAs -Wait`
        exec(`powershell -Command "${cmd}"`, (error) => {
          if (error) reject(new Error(`Admin delete failed: ${error.message}`))
          else resolve()
        })
      })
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

      case 'os_tool': {
        const absPath = tool.installDetection.absolutePath
        if (!absPath || !existsSync(absPath)) return { success: false, error: 'File not found' }
        await deleteWithElevation(absPath)
        break
      }

      case 'figma_plugin':
        return { success: false, error: 'Cannot uninstall Figma plugins locally' }

      default:
        return { success: false, error: `Unknown tool type: ${tool.toolType}` }
    }

    return { success: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    return { success: false, error: message }
  }
}
