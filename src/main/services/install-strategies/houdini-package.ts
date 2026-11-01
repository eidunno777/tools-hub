import { mkdir, cp, rm, writeFile } from 'fs/promises'
import { join, basename } from 'path'
import type { ToolManifest } from '../../../shared/types'

const SKIP = new Set(['.git', '.githooks', '__pycache__', 'node_modules'])

/**
 * Houdini package install.
 *
 * `packagesDir` is `<houdiniPrefs>/packages`. The tool folder is copied to
 * `packages/<folderName|id>/` and a package json named after
 * `installDetection.relativePath` (e.g. ewl_flow.json) is written next to
 * it pointing HOUDINI_PATH at that folder. The json is also the
 * installed-detection marker.
 */
export async function installHoudiniPackage(
  tool: ToolManifest,
  source: string,
  packagesDir: string
): Promise<void> {
  const folder = tool.folderName || tool.id
  const target = join(packagesDir, folder)
  const pkgName = tool.installDetection.relativePath || `${tool.id}.json`

  // Async fs: the source is usually a Drive-streamed folder whose files hydrate
  // on first read. Sync copies here block the main process (UI freezes 10-20s).
  await mkdir(packagesDir, { recursive: true })
  await rm(target, { recursive: true, force: true })
  await cp(source, target, {
    recursive: true,
    filter: (src) => !SKIP.has(basename(src))
  })

  const pkg = { path: target.replace(/\\/g, '/') }
  await writeFile(join(packagesDir, pkgName), JSON.stringify(pkg, null, 2), 'utf8')
}
