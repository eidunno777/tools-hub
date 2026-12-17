import { copyFileSync, mkdirSync, existsSync, statSync, accessSync, constants } from 'fs'
import { join, basename, dirname } from 'path'
import { exec, execSync } from 'child_process'
import { runElevatedPowerShell, psQuote } from '../win-elevate'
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

/** Check if a directory is writable */
function isWritable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** On Mac, fix directory permissions so future installs don't need elevation */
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

/** Copy file, with platform-appropriate elevation if needed */
function copyWithElevation(src: string, dest: string): Promise<void> {
  try {
    mkdirSync(dirname(dest), { recursive: true }) // package files may sit in sub-folders
    copyFileSync(src, dest)
    return Promise.resolve()
  } catch (err: unknown) {
    const error = err as NodeJS.ErrnoException
    if (error.code === 'EACCES' || error.code === 'EPERM') {
      if (process.platform === 'win32') {
        return new Promise((resolve, reject) => {
          runElevatedPowerShell(
            `$ErrorActionPreference='Stop'; New-Item -ItemType Directory -Force -Path (Split-Path ${psQuote(dest)}) | Out-Null; Copy-Item -LiteralPath ${psQuote(src)} -Destination ${psQuote(dest)} -Force`
          ).then(resolve, (e: Error) => reject(new Error(`Admin copy failed: ${e.message}`)))
        })
      } else {
        // Mac: fix directory permissions first, then retry copy (no more prompts after this)
        const dir = join(dest, '..')
        return ensureWritable(dir).then(() => {
          copyFileSync(src, dest)
        })
      }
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
    const pairs = tool.files.map((file) => ({
      src: resolveSourceFile(
        existsSync(join(downloadedPath, file.source))
          ? join(downloadedPath, file.source)
          : downloadedPath,
        file.source
      ),
      dest: join(installDir, file.destination)
    }))
    // Windows: issue copies together so elevated ones share one UAC prompt.
    if (process.platform === 'win32') {
      await Promise.all(pairs.map((p) => copyWithElevation(p.src, p.dest)))
    } else {
      for (const p of pairs) await copyWithElevation(p.src, p.dest)
    }
  } else {
    // Single file install
    const fileName = tool.fileName || basename(downloadedPath)
    const src = resolveSourceFile(downloadedPath, fileName)
    const dest = join(installDir, fileName)
    await copyWithElevation(src, dest)
  }
}
