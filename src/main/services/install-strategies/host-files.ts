import { cpSync, existsSync, mkdirSync, statSync } from 'fs'
import { basename, join } from 'path'
import type { ToolManifest } from '../../../shared/types'

/**
 * Generic copy strategy for `toolType: "host_tool"`.
 *
 *   manifest.files     → copy each { source, destination } into destDir
 *   manifest.fileName  → copy that single file into destDir
 *   otherwise          → copy the whole tool folder to destDir/<folderName || id>
 *
 * `installDetection.relativePath` is relative to destDir, e.g. "Script.jsx"
 * or "MyPlugin/MyPlugin.uplugin".
 */
export function installHostFiles(tool: ToolManifest, source: string, destDir: string): void {
  mkdirSync(destDir, { recursive: true })
  const sourceIsDir = statSync(source).isDirectory()

  try {
    if (tool.files && tool.files.length > 0) {
      for (const f of tool.files) {
        const src = sourceIsDir ? join(source, f.source) : source
        if (!existsSync(src)) throw new Error(`File not found in tool source: ${f.source}`)
        const dest = join(destDir, f.destination)
        mkdirSync(join(dest, '..'), { recursive: true })
        cpSync(src, dest, { recursive: true })
      }
    } else if (tool.fileName) {
      const src = sourceIsDir ? join(source, tool.fileName) : source
      if (!existsSync(src)) throw new Error(`File not found in tool source: ${tool.fileName}`)
      cpSync(src, join(destDir, basename(tool.fileName)))
    } else {
      if (!sourceIsDir) {
        cpSync(source, join(destDir, basename(source)))
      } else {
        cpSync(source, join(destDir, tool.folderName || tool.id), { recursive: true })
      }
    }
  } catch (err) {
    const e = err as NodeJS.ErrnoException
    if (e.code === 'EACCES' || e.code === 'EPERM') {
      throw new Error(
        `No write permission for ${destDir}. This host folder needs administrator rights; ` +
          `run the app as administrator once, or install manually.`
      )
    }
    throw err
  }
}
