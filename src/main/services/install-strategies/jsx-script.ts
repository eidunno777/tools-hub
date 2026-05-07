import { copyFileSync, mkdirSync, existsSync, statSync } from 'fs'
import { join, basename } from 'path'
import { exec } from 'child_process'
import type { ToolManifest } from '../../../shared/types'

/** Resolve the actual source file path — handles both file and directory sources */
function resolveSourceFile(sourcePath: string, fileName: string): string {
  if (existsSync(sourcePath) && statSync(sourcePath).isDirectory()) {
    // Source is a directory — look for the file inside it
    const fileInDir = join(sourcePath, fileName)
    if (existsSync(fileInDir)) return fileInDir
    throw new Error(`File ${fileName} not found in ${sourcePath}`)
  }
  return sourcePath
}

/** Copy with admin elevation on Windows if needed */
function copyWithElevation(src: string, dest: string): Promise<void> {
  try {
    copyFileSync(src, dest)
    return Promise.resolve()
  } catch (err: unknown) {
    const error = err as NodeJS.ErrnoException
    if (error.code === 'EPERM' && process.platform === 'win32') {
      // Elevate using PowerShell
      return new Promise((resolve, reject) => {
        const escapedSrc = src.replace(/'/g, "''")
        const escapedDest = dest.replace(/'/g, "''")
        const cmd = `Start-Process powershell -WindowStyle Hidden -ArgumentList '-Command "Copy-Item -Path ''${escapedSrc}'' -Destination ''${escapedDest}'' -Force"' -Verb RunAs -Wait`
        exec(`powershell -Command "${cmd}"`, (error) => {
          if (error) reject(new Error(`Admin copy failed: ${error.message}`))
          else resolve()
        })
      })
    }
    throw err
  }
}

export async function installJsxScript(
  tool: ToolManifest,
  downloadedPath: string,
  installDir: string
): Promise<void> {
  mkdirSync(installDir, { recursive: true })

  if (tool.files && tool.files.length > 0) {
    // Multi-file install (e.g., Missing Assets Scan with FolderPicker.exe)
    for (const file of tool.files) {
      const src = resolveSourceFile(
        existsSync(join(downloadedPath, file.source))
          ? join(downloadedPath, file.source)
          : downloadedPath,
        file.source
      )
      const dest = join(installDir, file.destination)
      await copyWithElevation(src, dest)
    }
  } else {
    // Single file install
    const fileName = tool.fileName || basename(downloadedPath)
    const src = resolveSourceFile(downloadedPath, fileName)
    const dest = join(installDir, fileName)
    await copyWithElevation(src, dest)
  }
}
