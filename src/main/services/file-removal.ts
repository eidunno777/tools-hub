import { accessSync, constants, lstatSync, rmSync, unlinkSync, readdirSync, rmdirSync } from 'fs'
import { dirname } from 'path'
import { exec } from 'child_process'
import { runElevatedPowerShell, psQuote } from './win-elevate'
import { removeLinkIfPresent } from './dev-link'

/** Deleting files the hub installed, elevating to admin where the host folder needs it. */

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

const isDenied = (err: unknown): boolean => {
  const code = (err as NodeJS.ErrnoException).code
  return code === 'EACCES' || code === 'EPERM'
}

/** Delete a file, elevating to admin if needed. A link is removed without touching its target. */
export function deleteWithElevation(filePath: string): Promise<void> {
  if (removeLinkIfPresent(filePath)) return Promise.resolve()
  try {
    unlinkSync(filePath)
    return Promise.resolve()
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return Promise.resolve()
    if (!isDenied(err)) throw err
    if (process.platform === 'win32') {
      return runElevatedPowerShell(`$ErrorActionPreference='Stop'; Remove-Item -LiteralPath ${psQuote(filePath)} -Force`).catch(
        (e: Error) => {
          throw new Error(`Admin delete failed: ${e.message}`)
        }
      )
    }
    return ensureWritable(dirname(filePath)).then(() => {
      unlinkSync(filePath)
    })
  }
}

/** Delete a folder, elevating to admin if needed. A link (dev install) is removed without touching its target. */
export function deleteFolderWithElevation(dirPath: string): Promise<void> {
  if (removeLinkIfPresent(dirPath)) return Promise.resolve()
  try {
    rmSync(dirPath, { recursive: true, force: true })
    return Promise.resolve()
  } catch (err: unknown) {
    if (!isDenied(err)) throw err
    if (process.platform === 'win32') {
      return runElevatedPowerShell(
        `$ErrorActionPreference='Stop'; Remove-Item -LiteralPath ${psQuote(dirPath)} -Recurse -Force`
      ).catch((e: Error) => {
        throw new Error(`Admin delete failed: ${e.message}`)
      })
    }
    return ensureWritable(dirname(dirPath)).then(() => {
      rmSync(dirPath, { recursive: true, force: true })
    })
  }
}

/** Delete whatever is at `p` (file, folder or link). Missing paths are fine. */
export async function removePath(p: string): Promise<void> {
  let st
  try {
    st = lstatSync(p)
  } catch {
    return
  }
  if (st.isDirectory() && !st.isSymbolicLink()) await deleteFolderWithElevation(p)
  else await deleteWithElevation(p)
}

/** Remove `dirs` (deepest first) that are now empty. Best effort. */
export function removeEmptyDirs(dirs: string[]): void {
  for (const d of dirs) {
    try {
      if (readdirSync(d).length === 0) rmdirSync(d)
    } catch {
      /* not empty, gone, or not ours to remove */
    }
  }
}
