import { mkdir, cp, rm, writeFile } from 'fs/promises'
import { join, basename, dirname } from 'path'
import type { ToolManifest } from '../../../shared/types'

const SKIP = new Set(['.git', '.githooks', '__pycache__', 'node_modules'])
const skipFilter = (src: string): boolean => !SKIP.has(basename(src))

/**
 * Houdini package install.
 *
 * `packagesDir` is `<houdiniPrefs>/packages`.
 *
 * Default: the tool folder is copied to `packages/<folderName|id>/` and a package
 * json named after `installDetection.relativePath` (e.g. my_tool.json) is written
 * next to it pointing HOUDINI_PATH at that folder. The json is also the
 * installed-detection marker.
 *
 * With `files` ({ source, destination } pairs): only those entries are copied,
 * each into `packages/<destination>`, and nothing is generated. Use this for
 * vendor packages that ship their own package json and expect to sit directly
 * in `packages/` (e.g. `Foo.json` + `foo/`). Set `installDetection.relativePath`
 * to one of the destinations.
 */
export async function installHoudiniPackage(
  tool: ToolManifest,
  source: string,
  packagesDir: string
): Promise<void> {
  // Async fs: the source is usually a Drive-streamed folder whose files hydrate
  // on first read. Sync copies here block the main process (UI freezes 10-20s).
  await mkdir(packagesDir, { recursive: true })

  if (tool.files && tool.files.length > 0) {
    for (const f of tool.files) {
      const dest = join(packagesDir, f.destination)
      await mkdir(dirname(dest), { recursive: true })
      await rm(dest, { recursive: true, force: true })
      await cp(join(source, f.source), dest, { recursive: true, filter: skipFilter })
    }
    return
  }

  const folder = tool.folderName || tool.id
  const target = join(packagesDir, folder)
  const pkgName = tool.installDetection.relativePath || `${tool.id}.json`

  await rm(target, { recursive: true, force: true })
  await cp(source, target, { recursive: true, filter: skipFilter })

  const pkg = { path: target.replace(/\\/g, '/') }
  await writeFile(join(packagesDir, pkgName), JSON.stringify(pkg, null, 2), 'utf8')
}
