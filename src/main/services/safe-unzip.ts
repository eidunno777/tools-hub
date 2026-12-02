import { mkdirSync } from 'fs'
import { isAbsolute, relative, resolve } from 'path'
import AdmZip from 'adm-zip'

/** True when `child` resolves to `root` itself or somewhere inside it. */
export function isInsideDir(root: string, child: string): boolean {
  const rel = relative(resolve(root), resolve(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * Extract a zip into `destDir`, rejecting (before writing anything) any entry
 * whose resolved path escapes it (zip-slip).
 */
export function extractZipSafe(zipPath: string, destDir: string): string {
  const zip = new AdmZip(zipPath)
  mkdirSync(destDir, { recursive: true })

  for (const entry of zip.getEntries()) {
    if (!isInsideDir(destDir, resolve(destDir, entry.entryName))) {
      throw new Error(`Zip path traversal attempt detected: ${entry.entryName}`)
    }
  }

  zip.extractAllTo(destDir, true)
  return destDir
}
