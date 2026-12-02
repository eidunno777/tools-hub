import { copyFileSync, mkdirSync, existsSync, statSync, accessSync, constants } from 'fs'
import { join, basename, dirname } from 'path'
import { exec } from 'child_process'
import { runElevatedPowerShell, psQuote } from '../win-elevate'
import type { ToolManifest } from '../../../shared/types'

function resolveSourceFile(sourcePath: string, fileName: string): string {
  if (existsSync(sourcePath) && statSync(sourcePath).isDirectory()) {
    const fileInDir = join(sourcePath, fileName)
    if (existsSync(fileInDir)) return fileInDir
    throw new Error(`File ${fileName} not found in ${sourcePath}`)
  }
  return sourcePath
}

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

function copyWithElevation(src: string, dest: string): Promise<void> {
  try {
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
        const dir = join(dest, '..')
        return ensureWritable(dir).then(() => {
          copyFileSync(src, dest)
        })
      }
    }
    throw err
  }
}

export async function installAeTemplate(
  tool: ToolManifest,
  downloadedPath: string,
  installDir: string
): Promise<void> {
  mkdirSync(installDir, { recursive: true })

  if (tool.files && tool.files.length > 0) {
    const pairs = tool.files.map((file) => {
      const dest = join(installDir, file.destination)
      mkdirSync(dirname(dest), { recursive: true })
      return { src: resolveSourceFile(join(downloadedPath, file.source), file.source), dest }
    })
    // Windows: issue copies together so elevated ones share one UAC prompt.
    if (process.platform === 'win32') {
      await Promise.all(pairs.map((p) => copyWithElevation(p.src, p.dest)))
    } else {
      for (const p of pairs) await copyWithElevation(p.src, p.dest)
    }
  } else {
    const fileName = tool.fileName || basename(downloadedPath)
    const src = resolveSourceFile(downloadedPath, fileName)
    const dest = join(installDir, fileName)
    await copyWithElevation(src, dest)
  }
}
