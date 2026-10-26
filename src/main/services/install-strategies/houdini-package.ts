import { mkdirSync, cpSync, rmSync, writeFileSync, existsSync } from 'fs'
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

  mkdirSync(packagesDir, { recursive: true })
  if (existsSync(target)) rmSync(target, { recursive: true, force: true })
  cpSync(source, target, {
    recursive: true,
    filter: (src) => !SKIP.has(basename(src))
  })

  const pkg = { path: target.replace(/\\/g, '/') }
  writeFileSync(join(packagesDir, pkgName), JSON.stringify(pkg, null, 2), 'utf8')
}
